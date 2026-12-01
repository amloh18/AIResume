/**
 * One place that turns an AI failure into something a user can act on.
 *
 * The AI chain reports why each provider failed, and those reasons are useful in a log
 * ("gemini: Gemini 402: {…}") but unreadable in a toast: the analysis panel once printed
 * a multi-line JSON body from the provider, a 120s timeout notice and a local health
 * check message, all in one red banner. Users cannot act on any of that, and it looks
 * like the app is broken rather than a provider being unavailable.
 *
 * Rules:
 *   - the returned string is ONE sentence, no provider payloads, no stack traces;
 *   - the technical detail still goes to the console where the caller logs it;
 *   - the mapping is by cause, so the same problem always reads the same way.
 *
 * Add a rule here rather than inventing copy at a call site.
 */

const RULES: Array<{ pattern: RegExp; message: string }> = [
  {
    // Billing/quota: Gemini 402 RESOURCE_EXHAUSTED, "prepayment credits are depleted",
    // OpenAI 429 insufficient_quota, a plan cap on a local gateway.
    pattern:
      /RESOURCE_EXHAUSTED|prepayment|credits? (are )?(exhausted|depleted)|insufficient_quota|quota (exceeded|exhausted|reached)|\b402\b|\bbilling\b/i,
    message:
      'AI is temporarily unavailable because the AI provider has run out of usage credits. Please try again later or contact support.',
  },
  {
    pattern: /rate limit|too many requests|\b429\b|busy slots/i,
    message: 'The AI service is busy right now. Please try again in a minute.',
  },
  {
    pattern: /timed out|timeout|aborted|ETIMEDOUT|ECONNRESET|socket hang up/i,
    message: 'The AI took too long to respond. Please try again — if it keeps happening, try a shorter section.',
  },
  {
    pattern: /no ai provider|not configured|GEMINI_API_KEY is not set|API key not valid|unauthorized|\b401\b|\b403\b|forbidden/i,
    message: 'The AI service is not available right now. Please try again later or contact support.',
  },
  {
    pattern: /failed to fetch|networkerror|network error|ENOTFOUND|ECONNREFUSED/i,
    message: "We couldn't reach the AI service. Check your connection and try again.",
  },
  {
    pattern: /unexpected token|unexpected end of json|JSON|failed to parse|truncated/i,
    message: 'The AI returned an unexpected response. Please try again.',
  },
  {
    pattern: /unauthorized|session|sign in/i,
    message: 'Your session may have expired. Please sign in again.',
  },
];

/**
 * Map an error (or a message string) to a short, user-facing sentence.
 *
 * @param error   the thrown value, or the provider's message
 * @param fallback what to say when the cause is unknown — should name the action
 *                 that failed, e.g. "Analysis failed. Please try again."
 */
export function toUserFacingAiError(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : String((error as any)?.message || error || '');

  if (!message.trim()) return fallback;

  for (const rule of RULES) {
    if (rule.pattern.test(message)) return rule.message;
  }

  return fallback;
}
