import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import { DatabaseService } from '../database/database.service.js';
import { cache } from '../database/schema.js';
import { preview, validDays } from '../plans/plans.schemas.js';
import {
  planGenerationSchema,
  type planRequest,
  type study,
} from './ai.schemas.js';
import { MeterService } from './meter.service.js';
import { Models } from './models.js';
import { MAX_OUTPUT_TOKENS, planPrompt, studyPrompt } from './prompts.js';

/** Bump to invalidate every cached study answer. */
const PROMPT_VERSION = 8;

@Injectable()
export class AiService {
  constructor(
    private database: DatabaseService,
    private models: Models,
    private meter: MeterService,
  ) {}

  /** A study answer about a passage, shared between users through the cache. */
  generate(user: Principal, input: z.infer<typeof study>) {
    const { promptType, locale, passageText, reference } = input;
    const model = this.models.select('study');
    const key = createHash('sha256')
      .update(
        JSON.stringify([model.provider, model.model, PROMPT_VERSION, input]),
      )
      .digest('hex');
    return this.meter.run<{ content: string; fromCache: boolean }>(
      user,
      false,
      async (charge) => {
        const [cached] = await this.database.db
          .select({ content: cache.content })
          .from(cache)
          .where(eq(cache.key, key));
        if (cached) return { content: cached.content, fromCache: true };
        const result = await model.generate(
          {
            system: studyPrompt(promptType, locale, reference),
            messages: [{ role: 'user', text: passageText }],
            temperature: 0.7,
            maxTokens: MAX_OUTPUT_TOKENS,
          },
          user.id,
          promptType,
          locale,
        );
        charge(result.cost);
        await this.database.db
          .insert(cache)
          .values({
            key,
            model: model.model,
            content: result.text,
            input: result.inputTokens,
            output: result.outputTokens,
            translation: input.translationId,
            book: input.bookId,
            chapter: input.chapter,
            start: input.verseStart,
            end: input.verseEnd,
            locale,
            prompt: promptType,
            version: PROMPT_VERSION,
          })
          .onConflictDoNothing();
        return { content: result.text, fromCache: false };
      },
    );
  }

  /** A reading-plan preview. Nothing is saved until the user posts it to /v1/plans. */
  create(
    user: Principal,
    { topic, days, locale }: z.infer<typeof planRequest>,
  ) {
    return this.meter.run(user, true, async (charge) => {
      const result = await this.models.select('plan').generate(
        {
          system: planPrompt(days, locale),
          messages: [{ role: 'user', text: topic }],
          temperature: 0.8,
          maxTokens: MAX_OUTPUT_TOKENS,
          jsonSchema: planGenerationSchema,
        },
        user.id,
        'plan_generate',
        locale,
      );
      charge(result.cost);
      try {
        const output = preview.parse(JSON.parse(result.text));
        if (!validDays(output.days) || Math.abs(days - output.days.length) > 2)
          throw new Error();
        return { ...output, totalDays: output.days.length };
      } catch {
        throw new ServiceUnavailableException('INVALID_AI_PLAN');
      }
    });
  }
}
