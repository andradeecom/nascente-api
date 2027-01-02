import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { captureGeneration } from './analytics.js';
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

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** Billed as output, but not part of `outputTokens`. */
  thoughtTokens?: number;
}

export interface Completion extends Usage {
  text: string;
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
  inputPerMillion: 1.5,
  outputPerMillion: 7.5,
};

@Injectable()
export class Models {
  constructor(
    @Inject(MODEL_ADAPTERS) private readonly adapters: readonly ModelAdapter[],
  ) {
    for (const feature of ['study', 'plan'] as const) {
      const config = this.select(feature);
      if (
        config.model === defaults.model &&
        (config.inputPerMillion < defaults.inputPerMillion ||
          config.outputPerMillion < defaults.outputPerMillion)
      )
        console.warn(
          JSON.stringify({
            event: 'ai_model_rates_outdated',
            variable: 'AI_' + feature.toUpperCase() + '_MODEL',
          }),
        );
    }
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
        let used: Usage | undefined;
        let failed = true;
        try {
          const result = await adapter.generate(config.model, input);
          used = result;
          failed = false;
          const cost =
            (result.inputTokens * config.inputPerMillion +
              (result.outputTokens + (result.thoughtTokens ?? 0)) *
                config.outputPerMillion) /
            1000000;
          return { ...result, cost };
        } catch (error) {
          if (error instanceof GeminiFailure) used = error.usage;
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
          captureGeneration({
            user,
            provider: config.provider,
            model: config.model,
            kind,
            locale,
            startedAt: start,
            usage: used,
            failed,
          });
        }
      },
    };
  }
}
