import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Generation, ModelAdapter, Usage } from './models.js';

const interaction = z.object({
  status: z.string(),
  steps: z
    .array(z.object({ type: z.string(), content: z.unknown().optional() }))
    .default([]),
  usage: z.object({
    total_input_tokens: z.int().nonnegative(),
    total_output_tokens: z.int().nonnegative(),
    total_thought_tokens: z.int().nonnegative().default(0),
  }),
});

export class GeminiFailure extends Error {
  constructor(
    readonly reason:
      | 'missing_key'
      | 'provider_http'
      | 'network'
      | 'invalid_response'
      | 'empty_response'
      | 'incomplete',
    readonly status?: number,
    readonly providerCode?: string,
    readonly networkCode?: string,
    readonly usage?: Usage,
  ) {
    super(reason);
  }
}

@Injectable()
export class GeminiAdapter implements ModelAdapter {
  readonly provider = 'gemini';
  async generate(model: string, request: Generation) {
    const key = process.env.GOOGLE_GEMINI_API_KEY;
    if (!key) throw new GeminiFailure('missing_key');
    let response: Response;
    try {
      response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/interactions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            model,
            system_instruction: request.system,
            store: false,
            input:
              request.messages.length === 1
                ? request.messages[0].text
                : request.messages.map((m) => ({
                    role: m.role === 'assistant' ? 'model' : 'user',
                    content: [{ type: 'text', text: m.text }],
                  })),
            generation_config: {
              temperature: request.temperature,
              max_output_tokens: request.maxTokens,
              thinking_level: 'low',
            },
            response_format: request.jsonSchema
              ? [
                  {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: request.jsonSchema,
                  },
                ]
              : undefined,
          }),
        },
      );
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      const code =
        cause && typeof cause === 'object' && 'code' in cause
          ? cause.code
          : undefined;
      const networkCode =
        typeof code === 'string' &&
        /^(ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/.test(
          code,
        )
          ? code
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'TIMEOUT'
            : undefined;
      throw new GeminiFailure('network', undefined, undefined, networkCode);
    }
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      const parsed = z
        .object({
          error: z.object({
            status: z.string().optional(),
            code: z.string().optional(),
          }),
        })
        .safeParse(body);
      const providerCode = parsed.success
        ? (parsed.data.error.status ?? parsed.data.error.code)
        : undefined;
      const code =
        providerCode && /^[A-Za-z_]{1,64}$/.test(providerCode)
          ? providerCode
          : undefined;
      throw new GeminiFailure('provider_http', response.status, code);
    }
    let parsed: z.infer<typeof interaction>;
    try {
      parsed = interaction.parse(await response.json());
    } catch {
      throw new GeminiFailure('invalid_response');
    }
    const { status, steps } = parsed;
    const usage = {
      inputTokens: parsed.usage.total_input_tokens,
      outputTokens: parsed.usage.total_output_tokens,
      thoughtTokens: parsed.usage.total_thought_tokens,
    };
    if (status !== 'completed')
      throw new GeminiFailure(
        'incomplete',
        undefined,
        status,
        undefined,
        usage,
      );
    const partsResult = z
      .array(z.object({ type: z.string(), text: z.string().optional() }))
      .safeParse(steps.findLast((s) => s.type === 'model_output')?.content);
    if (!partsResult.success) throw new GeminiFailure('invalid_response');
    const text = partsResult.data
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('')
      .trim();
    if (!text) throw new GeminiFailure('empty_response');
    return { text, ...usage };
  }
}
