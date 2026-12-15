if (
  !process.env.TEST_DATABASE_URL ||
  !/^nascente_test_[a-f0-9]{32}$/.test(
    new URL(process.env.TEST_DATABASE_URL).pathname.slice(1),
  )
)
  throw new Error('Integration tests require a disposable database');
process.env.NODE_ENV = 'test';
process.env.JOBS_ENABLED = 'false';
process.env.RESEARCH_EMAILS_ENABLED = 'false';
for (const key of [
  'POSTHOG_API_KEY',
  'GOOGLE_GEMINI_API_KEY',
  'RESEND_API_KEY',
  'REVENUECAT_API_KEY',
  'AI_STUDY_MODEL',
  'AI_PLAN_MODEL',
  'APPLE_CLIENT_SECRET',
  'GOOGLE_CLIENT_SECRET',
])
  delete process.env[key];
