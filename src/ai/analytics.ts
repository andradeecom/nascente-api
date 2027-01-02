import type { Usage } from './models.js';

/** Reports one model call to PostHog, if configured. Never blocks or fails. */
export function captureGeneration(call: {
  user: string;
  provider: string;
  model: string;
  kind: string;
  locale: string;
  startedAt: number;
  usage?: Usage;
  failed: boolean;
}) {
  const { POSTHOG_API_KEY, POSTHOG_HOST } = process.env;
  if (!POSTHOG_API_KEY) return;
  void fetch((POSTHOG_HOST || 'https://eu.i.posthog.com') + '/capture/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(3000),
    body: JSON.stringify({
      api_key: POSTHOG_API_KEY,
      event: '$ai_generation',
      properties: {
        distinct_id: call.user,
        $ai_trace_id: crypto.randomUUID(),
        $ai_provider: call.provider,
        $ai_model: call.model,
        $ai_input_tokens: call.usage?.inputTokens,
        $ai_output_tokens: call.usage?.outputTokens,
        $ai_reasoning_tokens: call.usage?.thoughtTokens,
        $ai_latency: (Date.now() - call.startedAt) / 1000,
        $ai_is_error: call.failed,
        prompt_type: call.kind,
        locale: call.locale,
      },
    }),
  }).catch(() => undefined);
}
