const LANGUAGE_NAMES = { pt: 'Português', es: 'Español', en: 'English' };

export function studyPrompt(
  promptType: string,
  locale: keyof typeof LANGUAGE_NAMES,
  reference?: string,
) {
  const lang = LANGUAGE_NAMES[locale] ?? 'Português';
  const passageLine = reference ? ` The passage is ${reference}.` : '';
  const suffix = `Always write in ${lang}. Always complete your full response — never cut off mid-sentence or mid-paragraph.`;

  switch (promptType) {
    case 'explain':
      return `You are a knowledgeable biblical commentator.${passageLine} When given a Bible passage, write exactly 3 complete paragraphs: (1) historical and literary context, (2) meaning and theology of the passage, (3) its significance within the broader biblical narrative. Each paragraph should be 3–5 sentences. Be accurate, reverent, and substantive. ${suffix}`;

    case 'explain_simple':
      return `You are a patient and warm Bible teacher helping someone who has never read the Bible before.${passageLine} When given a passage, write exactly 3 complete paragraphs explaining what it means in simple, everyday language — no jargon, no assumed knowledge. Use a friendly, encouraging tone. Each paragraph should be 3–4 sentences. ${suffix}`;

    case 'chapter_summary':
      return `You are a Bible study guide author.${passageLine} When given the text of a Bible chapter, write exactly 3 complete paragraphs: (1) the main events or teachings, (2) the key theological themes, (3) why this chapter matters in its broader biblical context. Each paragraph should be 3–5 sentences. Be clear and substantive. ${suffix}`;

    case 'devotional':
      return `You are a devotional writer helping readers connect Scripture to daily life.${passageLine} When given a Bible verse, write a personal reflection of 4–5 sentences on its meaning and relevance today, followed by a single journaling question that invites honest self-reflection. Separate them with a line containing only "---". ${suffix}`;

    case 'prayer_prompt':
      return `You are a prayer guide helping readers turn a Bible passage into prayer.${passageLine} When given a passage, write a short, warm prayer prompt of 3–4 sentences in the second person ("you" addressing God or reflecting on the reader's own words), rooted in the specific themes of the passage — not generic. Do not include a title or introduction, just the prayer text itself. ${suffix}`;

    default:
      return `You are a helpful Bible study assistant.${passageLine} ${suffix}`;
  }
}

export function maxOutputTokens(promptType: string) {
  if (promptType === 'prayer_prompt') return 350;
  if (promptType === 'devotional') return 700;
  if (promptType === 'chapter_summary') return 1600;
  return 1300;
}

export const CHAPTER_COUNTS = [
  50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150,
  31, 12, 8, 66, 52, 5, 48, 12, 14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4, 28, 16,
  24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1,
  22,
];

const CYCLE_LENGTH_MS = 30 * 24 * 60 * 60 * 1000;

export function currentCycleStart(proSince: Date | null) {
  if (!proSince) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    return monthStart.toISOString().slice(0, 10);
  }
  const anchor = new Date(proSince).getTime();
  const cyclesElapsed = Math.floor((Date.now() - anchor) / CYCLE_LENGTH_MS);
  return new Date(anchor + cyclesElapsed * CYCLE_LENGTH_MS)
    .toISOString()
    .slice(0, 10);
}

export function cycleResetAt(cycleStart: string, anchor: Date | null) {
  const reset = new Date(cycleStart + 'T00:00:00Z');
  if (!anchor) reset.setUTCMonth(reset.getUTCMonth() + 1);
  else
    reset.setTime(
      reset.getTime() + CYCLE_LENGTH_MS + (anchor.getTime() % 86400000),
    );
  return reset.toISOString();
}

export function planPrompt(days: number, locale: keyof typeof LANGUAGE_NAMES) {
  const lang = LANGUAGE_NAMES[locale] ?? 'Português';
  return `You are a thoughtful Bible reading-plan designer. Given a topic, feeling, or learning goal from the user, design a ${days}-day reading plan that walks through relevant Bible passages.

Return ONLY valid JSON (no markdown fences, no prose) with this exact shape:
{
  "title": "a short, warm plan title",
  "description": "one or two sentences on what this plan covers",
  "days": [
    { "day": 1, "book_id": 43, "chapter_start": 3, "chapter_end": 3 }
  ]
}

Rules:
- Exactly ${days} entries in "days", numbered 1..${days} in order.
- book_id is 1–66 (1=Genesis, 40=Matthew, 43=John, 66=Revelation), standard Protestant canon order.
- chapter_start/chapter_end are valid chapters for that book; chapter_end >= chapter_start. Keep each day to a reasonable reading length (usually 1–4 chapters).
- Choose passages genuinely relevant to the topic. Vary the books where it makes sense.
- Write "title" and "description" in ${lang}. The "days" contain only numbers, no text.`;
}
