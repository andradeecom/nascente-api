import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  numeric,
  primaryKey,
  unique,
  date,
  pgEnum,
  bigint,
  foreignKey,
} from 'drizzle-orm/pg-core';
const time = (name: string) => timestamp(name, { withTimezone: true });

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: time('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (table) => [index('account_user_id_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

const id = () => uuid('id').defaultRandom().primaryKey();
const owner = () =>
  text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' });
const created = () => time('created_at').defaultNow().notNull();
const updated = () => time('updated_at').defaultNow().notNull();
export const tier = pgEnum('account_tier', ['free', 'pro']);
export const status = pgEnum('user_plan_status', [
  'active',
  'completed',
  'archived',
]);
export const profiles = pgTable('profiles', {
  id: text('id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  tier: tier().default('free').notNull(),
  proSince: time('pro_since'),
  locale: text().default('pt').notNull(),
  avatar: text(),
  transferredOut: boolean('transferred_out').default(false).notNull(),
  billingEvent: bigint('billing_event', { mode: 'number' }),
  createdAt: created(),
  updatedAt: updated(),
});
const verse = () => ({
  id: id(),
  userId: owner(),
  bookId: integer('book_id').notNull(),
  chapter: integer().notNull(),
  verse: integer().notNull(),
  translation: text().notNull(),
  createdAt: created(),
  updatedAt: updated(),
  deletedAt: time('deleted_at'),
});
type VerseTable = Record<
  'userId' | 'bookId' | 'chapter' | 'verse' | 'updatedAt',
  import('drizzle-orm/pg-core').AnyPgColumn
>;
export const highlights = pgTable(
  'highlights',
  { ...verse(), color: text().notNull() },
  (t) => [
    unique().on(t.userId, t.bookId, t.chapter, t.verse),
    index().on(t.userId, t.updatedAt),
  ],
);
function verseIndexes(t: VerseTable) {
  return [
    unique().on(t.userId, t.bookId, t.chapter, t.verse),
    index().on(t.userId, t.updatedAt),
  ];
}
export const notes = pgTable(
  'notes',
  { ...verse(), body: text().notNull(), verseEnd: integer('verse_end') },
  verseIndexes,
);
export const bookmarks = pgTable('bookmarks', verse(), verseIndexes);
export const progress = pgTable(
  'user_reading_progress',
  {
    userId: owner(),
    kind: text().notNull(),
    value: text().notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.value] })],
);
export const plans = pgTable('reading_plans', {
  id: id(),
  ownerId: text('owner_id').references(() => user.id, { onDelete: 'cascade' }),
  slug: text().unique(),
  title: text().notNull(),
  description: text(),
  lang: text().notNull(),
  totalDays: integer('total_days').notNull(),
  cadence: text().default('daily').notNull(),
  ai: boolean('is_ai_generated').default(false).notNull(),
  createdAt: created(),
  updatedAt: updated(),
});
const planId = () =>
  uuid('plan_id')
    .notNull()
    .references(() => plans.id, { onDelete: 'cascade' });
export const days = pgTable(
  'reading_plan_days',
  {
    id: id(),
    planId: planId(),
    day: integer().notNull(),
    sort: integer('sort_order').default(0).notNull(),
    ref: text('ref_label').notNull(),
    bookId: integer('book_id'),
    start: integer('chapter_start'),
    end: integer('chapter_end'),
    createdAt: created(),
  },
  (t) => [unique().on(t.planId, t.day, t.sort)],
);
export const enrollments = pgTable(
  'user_reading_plans',
  {
    id: id(),
    userId: owner(),
    planId: planId(),
    status: status().notNull().default('active'),
    currentDay: integer('current_day').notNull().default(1),
    startedAt: time('started_at').notNull().defaultNow(),
    completedAt: time('completed_at'),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [unique().on(t.userId, t.planId), unique().on(t.userId, t.id)],
);
export const completions = pgTable(
  'user_reading_plan_completions',
  {
    id: id(),
    userId: owner(),
    enrollment: uuid('user_plan_id').notNull(),
    day: integer().notNull(),
    completedAt: time('completed_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.enrollment, t.day),
    foreignKey({
      columns: [t.userId, t.enrollment],
      foreignColumns: [enrollments.userId, enrollments.id],
    }).onDelete('cascade'),
  ],
);
export const cache = pgTable('ai_cache', {
  id: id(),
  key: text().notNull().unique(),
  model: text().notNull(),
  content: text().notNull(),
  input: integer('input_tokens'),
  output: integer('output_tokens'),
  createdAt: created(),
  translation: text('translation_id').notNull(),
  book: integer('book_id').notNull(),
  chapter: integer().notNull(),
  start: integer('verse_start').notNull(),
  end: integer('verse_end').notNull(),
  locale: text().notNull(),
  prompt: text('prompt_type').notNull(),
  version: integer('prompt_version').notNull(),
});
export const usage = pgTable(
  'ai_usage',
  {
    userId: owner(),
    month: date().notNull(),
    calls: integer('call_count').default(0).notNull(),
    cost: numeric('cost_usd', { precision: 16, scale: 9 })
      .notNull()
      .default('0'),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);
export const planUsage = pgTable(
  'ai_plan_usage',
  {
    userId: owner(),
    cycle: date('cycle_start').notNull(),
    updatedAt: updated(),
    count: integer('plan_count').default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cycle] })],
);
export const sends = pgTable(
  'research_email_sends',
  {
    userId: owner(),
    kind: tier('kind').notNull(),
    sentAt: time('sent_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);
export const optouts = pgTable('research_email_optouts', {
  userId: owner().primaryKey(),
  createdAt: created(),
});
export const events = pgTable('billing_events', {
  id: text().primaryKey(),
  createdAt: created(),
});
export const cleanup = pgTable('avatar_cleanup', {
  key: text().primaryKey(),
  createdAt: created(),
});

export const generations = pgTable('ai_in_flight', {
  userId: owner().primaryKey(),
  token: uuid().notNull(),
  expiresAt: time('expires_at').notNull(),
});
// A purchase can arrive before the corresponding account has been imported.
export const pendingBilling = pgTable('pending_billing', {
  transferredOut: boolean('transferred_out').default(false).notNull(),
  userId: text('user_id').primaryKey(),
  eventAt: bigint('event_at', { mode: 'number' }).notNull(),
  active: boolean().notNull(),
  purchasedAt: time('purchased_at').notNull(),
});
