import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { GeminiFailure } from './gemini.adapter.js';

export class AiGenerationFailure extends ServiceUnavailableException {
  constructor(
    readonly diagnostic: Record<string, string | number | undefined>,
  ) {
    super('AI_GENERATION_FAILED');
  }
}

export interface Generation {
  system: string;
  messages: { role: 'user' | 'assistant'; text: string }[];
  maxTokens: number;
  temperature: number;
  jsonSchema?: Record<string, unknown>;
}

export interface Completion {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ModelAdapter {
  readonly provider: string;
  generate(model: string, input: Generation): Promise<Completion>;
}

export const MODEL_ADAPTERS = Symbol('MODEL_ADAPTERS');

const settings = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  inputPerMillion: z.number().nonnegative(),
  outputPerMillion: z.number().nonnegative(),
});

const defaults = {
  provider: 'gemini',
  model: 'gemini-3.8-flash',
  inputPerMillion: 0.75,
  outputPerMillion: 3.75,
};

@Injectable()
export class Models {
  constructor(
    @Inject(MODEL_ADAPTERS) private readonly adapters: readonly ModelAdapter[],
  ) {
    this.select('study');
    this.select('plan');
  }
  select(feature: 'study' | 'plan') {
    const raw = process.env['AI_' + feature.toUpperCase() + '_MODEL'];
    const config = raw ? settings.parse(JSON.parse(raw)) : defaults;
    const adapter = this.adapters.find((a) => a.provider === config.provider);
    if (!adapter) throw new Error('Unsupported AI provider for ' + feature);
    return {
      ...config,
      generate: async (
        input: Generation,
        user: string,
        kind: string,
        locale: string,
      ) => {
        const start = Date.now();
        let result: Completion | undefined;
        try {
          result = await adapter.generate(config.model, input);
          const cost =
            (result.inputTokens * config.inputPerMillion +
              result.outputTokens * config.outputPerMillion) /
            1000000;
          return { ...result, cost };
        } catch (error) {
          throw new AiGenerationFailure({
            provider: config.provider,
            model: config.model,
            feature: kind,
            durationMs: Date.now() - start,
            reason:
              error instanceof GeminiFailure ? error.reason : 'adapter_error',
            providerStatus:
              error instanceof GeminiFailure ? error.status : undefined,
            providerCode:
              error instanceof GeminiFailure ? error.providerCode : undefined,
            networkCode:
              error instanceof GeminiFailure ? error.networkCode : undefined,
          });
        } finally {
          const { POSTHOG_API_KEY, POSTHOG_HOST } = process.env;
          if (POSTHOG_API_KEY)
            void fetch(
              (POSTHOG_HOST || 'https://eu.i.posthog.com') + '/capture/',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(3000),
                body: JSON.stringify({
                  api_key: POSTHOG_API_KEY,
                  event: '$ai_generation',
                  properties: {
                    distinct_id: user,
                    $ai_trace_id: crypto.randomUUID(),
                    $ai_provider: config.provider,
                    $ai_model: config.model,
                    $ai_input_tokens: result?.inputTokens,
                    $ai_output_tokens: result?.outputTokens,
                    $ai_latency: (Date.now() - start) / 1000,
                    $ai_is_error: !result,
                    prompt_type: kind,
                    locale,
                  },
                }),
              },
            ).catch(() => undefined);
        }
      },
    };
  }
}
