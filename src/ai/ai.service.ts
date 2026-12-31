import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { Models } from './models.js';
import { MeterService } from './meter.service.js';
import { DatabaseService } from '../database/database.service.js';
import { cache } from '../database/schema.js';
import {
  preview,
  plan,
  study,
  validDays,
  planGenerationSchema,
} from './contracts.js';
import { studyPrompt, planPrompt, maxOutputTokens } from './prompts.js';
import type { Principal } from '../auth/session.js';

@Injectable()
export class AiService {
  constructor(
    private database: DatabaseService,
    private models: Models,
    private meter: MeterService,
  ) {}

  generate(user: Principal, input: z.infer<typeof study>) {
    const {
      translationId,
      bookId,
      chapter,
      verseStart,
      verseEnd,
      promptType,
      locale,
      passageText,
      reference,
    } = input;
    const model = this.models.select('study');
    const version = 7;
    const key = createHash('sha256')
      .update(JSON.stringify([model.provider, model.model, version, input]))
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
            maxTokens: maxOutputTokens(promptType),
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
            translation: translationId,
            book: bookId,
            chapter,
            start: verseStart,
            end: verseEnd,
            locale,
            prompt: promptType,
            version,
          })
          .onConflictDoNothing();
        return { content: result.text, fromCache: false };
      },
    );
  }

  create(user: Principal, { topic, days, locale }: z.infer<typeof plan>) {
    return this.meter.run(user, true, async (charge) => {
      const result = await this.models.select('plan').generate(
        {
          system: planPrompt(days, locale),
          messages: [{ role: 'user', text: topic }],
          temperature: 0.8,
          maxTokens: 2400,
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
