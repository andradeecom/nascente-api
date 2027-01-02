import { Models } from './models.js';
import { GeminiAdapter } from './gemini.adapter.js';
import { currentCycleStart, cycleResetAt } from './billing-cycle.js';
import { validDays } from '../plans/plans.schemas.js';
import { ApiErrors } from '../common/api-errors.filter.js';
const request = {
  system: 'Study',
  messages: [{ role: 'user' as const, text: 'passage' }],
  maxTokens: 100,
  temperature: 0.7,
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('routes by capability and prices the selected provider independently', async () => {
  vi.stubEnv(
    'AI_PLAN_MODEL',
    JSON.stringify({
      provider: 'alternate',
      model: 'other',
      inputPerMillion: 2,
      outputPerMillion: 10,
    }),
  );
  const generate = vi
    .fn()
    .mockResolvedValue({ text: 'ok', inputTokens: 500, outputTokens: 100 });
  const models = new Models([
    new GeminiAdapter(),
    { provider: 'alternate', generate },
  ]);
  expect(models.select('study').provider).toBe('gemini');
  const output = await models
    .select('plan')
    .generate(request, 'tester', 'plan_generate', 'en');
  expect(generate).toHaveBeenCalledWith('other', request);
  expect(output.cost).toBe(0.002);
});
it('rejects unknown providers during initialization', () => {
  vi.stubEnv(
    'AI_STUDY_MODEL',
    JSON.stringify({
      provider: 'missing',
      model: 'unknown',
      inputPerMillion: 1,
      outputPerMillion: 1,
    }),
  );
  expect(() => new Models([new GeminiAdapter()])).toThrow(
    'Unsupported AI provider',
  );
});
it('extracts the last model output and usage without retaining prompts', async () => {
  vi.stubEnv('GOOGLE_GEMINI_API_KEY', 'fixture');
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'a' },
            { type: 'text', text: 'b' },
          ],
        },
      ],
      usage: { total_input_tokens: 10, total_output_tokens: 2 },
    }),
  );
  vi.stubGlobal('fetch', fetch);
  expect(await new GeminiAdapter().generate('test', request)).toEqual({
    text: 'ab',
    inputTokens: 10,
    outputTokens: 2,
    thoughtTokens: 0,
  });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    model: 'test',
    store: false,
    input: 'passage',
  });
});
const interaction = (status: string, usage: Record<string, number> = {}) =>
  Response.json({
    status,
    steps: [
      { type: 'model_output', content: [{ type: 'text', text: 'Partial' }] },
    ],
    usage: { total_input_tokens: 7, total_output_tokens: 23, ...usage },
  });

it.each([
  [{ total_thought_tokens: 49 }, 49, 0.0005505],
  [{ total_thought_tokens: 0 }, 0, 0.000183],
  [{}, 0, 0.000183],
])(
  'bills thinking tokens as output once (%o)',
  async (usage, thoughtTokens, cost) => {
    vi.stubEnv('GOOGLE_GEMINI_API_KEY', 'fixture');
    vi.stubEnv('AI_STUDY_MODEL', '');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(interaction('completed', usage)),
    );
    const result = await new Models([new GeminiAdapter()])
      .select('study')
      .generate(request, 'user', 'explain', 'pt');
    expect(result).toMatchObject({ outputTokens: 23, thoughtTokens });
    expect(result.cost).toBeCloseTo(cost, 12);
  },
);
it.each(['incomplete', 'failed', 'requires_continuation'])(
  'rejects a %s answer but still reports what it used',
  async (status) => {
    vi.stubEnv('GOOGLE_GEMINI_API_KEY', 'fixture');
    vi.stubEnv('POSTHOG_API_KEY', 'fixture');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(interaction(status, { total_thought_tokens: 49 }))
      .mockResolvedValue(new Response());
    vi.stubGlobal('fetch', fetch);
    await expect(
      new Models([new GeminiAdapter()])
        .select('study')
        .generate(request, 'user', 'explain', 'pt'),
    ).rejects.toMatchObject({
      diagnostic: { reason: 'incomplete', providerCode: status },
    });
    expect(JSON.parse(fetch.mock.calls[1][1].body).properties).toMatchObject({
      $ai_input_tokens: 7,
      $ai_output_tokens: 23,
      $ai_reasoning_tokens: 49,
      $ai_is_error: true,
    });
  },
);
it('warns when an override prices the default model below its current rates', () => {
  vi.stubEnv(
    'AI_STUDY_MODEL',
    JSON.stringify({
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      inputPerMillion: 0.75,
      outputPerMillion: 3.75,
    }),
  );
  vi.stubEnv('AI_PLAN_MODEL', '');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    new Models([new GeminiAdapter()]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({
      event: 'ai_model_rates_outdated',
      variable: 'AI_STUDY_MODEL',
    });
  } finally {
    warn.mockRestore();
  }
});
it('logs a correlated provider failure without logging request or response content', async () => {
  vi.stubEnv('GOOGLE_GEMINI_API_KEY', 'fixture-secret');
  vi.stubEnv('POSTHOG_API_KEY', '');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json(
        {
          error: {
            code: 'invalid_request',
            message: 'private provider detail',
          },
        },
        { status: 400 },
      ),
    ),
  );
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const models = new Models([new GeminiAdapter()]);
    const error = await models
      .select('plan')
      .generate(request, 'user', 'plan_generate', 'pt')
      .catch((error: unknown) => error);
    expect(error).toMatchObject({ message: 'AI_GENERATION_FAILED' });
    const response = {
      getHeader: () => 'request-123',
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    new ApiErrors().catch(error, {
      switchToHttp: () => ({ getResponse: () => response }),
    } as never);
    const entry = JSON.parse(String(log.mock.calls[0][0]));
    expect(entry).toMatchObject({
      event: 'ai_generation_failed',
      requestId: 'request-123',
      reason: 'provider_http',
      providerStatus: 400,
      providerCode: 'invalid_request',
    });
    expect(JSON.stringify(entry)).not.toMatch(
      /fixture-secret|private provider detail|passage/,
    );
  } finally {
    log.mockRestore();
  }
});
it('uses anchored thirty-day cycles and rejects impossible readings', () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-03-05T00:00:00Z'));
  expect(currentCycleStart(new Date('2026-01-01T00:00:00Z'))).toBe(
    '2026-03-02',
  );
  expect(
    validDays([{ day: 1, book_id: 43, chapter_start: 1, chapter_end: 22 }]),
  ).toBe(false);
});

it('reports the same reset instant used to open the next cycle', () => {
  expect(cycleResetAt('2026-02-01', null)).toBe('2026-03-01T00:00:00.000Z');
  expect(cycleResetAt('2026-03-02', new Date('2026-01-01T13:29:00Z'))).toBe(
    '2026-04-01T13:29:00.000Z',
  );
});
