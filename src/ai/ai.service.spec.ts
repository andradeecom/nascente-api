import { AiService } from './ai.service.js';
import type { Principal } from '../auth/principal.js';

it('requests a simple plan schema while validating the generated plan locally', async () => {
  const generate = vi.fn().mockResolvedValue({
    text: JSON.stringify({
      title: 'Hope',
      description: 'Readings',
      days: [1, 2, 3].map((day) => ({
        day,
        book_id: 43,
        chapter_start: day,
        chapter_end: day,
      })),
    }),
    cost: 0,
  });
  const models = { select: () => ({ generate }) };
  const meter = {
    run: (
      _user: unknown,
      _isPlan: boolean,
      work: (charge: (cost: number) => void) => unknown,
    ) => work(() => undefined),
  };
  const service = new AiService({} as never, models as never, meter as never);
  const user = { id: 'test' } as Principal;
  await expect(
    service.create(user, { topic: 'hope', days: 3, locale: 'pt' }),
  ).resolves.toMatchObject({ totalDays: 3 });
  const schema = generate.mock.calls[0][0].jsonSchema;
  expect(schema).toEqual({
    type: 'object',
    properties: {
      title: { type: 'string' },
      description: { type: 'string' },
      days: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            day: { type: 'integer' },
            book_id: { type: 'integer' },
            chapter_start: { type: 'integer' },
            chapter_end: { type: 'integer' },
          },
          required: ['day', 'book_id', 'chapter_start', 'chapter_end'],
        },
      },
    },
    required: ['title', 'description', 'days'],
  });
  generate.mockResolvedValueOnce({
    text: JSON.stringify({ title: '', description: '', days: [] }),
    cost: 0,
  });
  await expect(
    service.create(user, { topic: 'hope', days: 3, locale: 'pt' }),
  ).rejects.toMatchObject({ message: 'INVALID_AI_PLAN' });
});
