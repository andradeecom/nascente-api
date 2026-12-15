import { Models } from './models.js';
import { GeminiAdapter } from './gemini.adapter.js';
import { currentCycleStart, cycleResetAt } from './prompts.js';
import { validDays } from './contracts.js';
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
  });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    model: 'test',
    store: false,
    input: 'passage',
  });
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
