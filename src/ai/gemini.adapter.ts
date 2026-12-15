import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import type { Generation, ModelAdapter } from './models.js';

const interaction = z.object({
  steps: z.array(
    z.object({ type: z.string(), content: z.unknown().optional() }),
  ),
  usage: z.object({
    total_input_tokens: z.int().nonnegative(),
    total_output_tokens: z.int().nonnegative(),
  }),
});

@Injectable()
export class GeminiAdapter implements ModelAdapter {
  readonly provider = 'gemini';
  async generate(model: string, request: Generation) {
    const key = process.env.GOOGLE_GEMINI_API_KEY;
    if (!key) throw new ServiceUnavailableException('Model unavailable');
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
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
    if (!response.ok) throw new ServiceUnavailableException();
    const { steps, usage } = interaction.parse(await response.json());
    const parts = z
      .array(z.object({ type: z.string(), text: z.string().optional() }))
      .parse(steps.findLast((s) => s.type === 'model_output')?.content);
    const text = parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join('')
      .trim();
    if (!text) throw new ServiceUnavailableException();
    return {
      text,
      inputTokens: usage.total_input_tokens,
      outputTokens: usage.total_output_tokens,
    };
  }
}
