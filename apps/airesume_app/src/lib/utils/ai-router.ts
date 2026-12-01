import { ollamaChat, ollamaHealthCheck } from './ollama-client';
import { gatewayChat, gatewayHealthCheck, isGatewayConfigured } from './ai-gateway-client';
import {
  resolveGeminiModel,
  shouldUseOllama,
} from '@/lib/services/aiModelConfigService';

const OLLAMA_TIMEOUT_MS = 90_000;

/** Gemini key is read per call so an env change (or a test) takes effect. */
function getGeminiApiKey(): string {
  return (
    process.env.gemini_api_key ||
    process.env.GEMINI_API_KEY ||
    process.env.gemini_api_key1 ||
    process.env.GEMINI_API_KEY1 ||
    ''
  ).trim();
}

/**
 * How long a terminal provider failure (billing, quota, revoked key) parks that
 * provider in this process.
 *
 * These errors do not fix themselves between two requests. Without a parking
 * window every analysis first waited on a Gemini call that could only fail —
 * the reported failure was three stacked waits (local probe, Gemini 402, then a
 * 120s gateway timeout) before the user saw anything.
 */
const PROVIDER_DISABLED_MS = 10 * 60_000;
let geminiDisabledUntil = 0;

/**
 * Turn the per-provider failure list into one line the user can act on.
 *
 * The raw form dumped whole provider payloads into the UI (a multi-line JSON
 * error from Google, verbatim). Detail is still included — it is what makes a
 * report diagnosable — but flattened and trimmed, with a plain next step.
 */
function describeRoutingFailure(failures: string[]): string {
  const detail = failures
    .map((failure) => (failure.length > 180 ? `${failure.slice(0, 180)}…` : failure))
    .join('; ');

  const hints: string[] = [];
  if (failures.some((f) => /gemini: .*(402|403|credits\/quota exhausted)/i.test(f))) {
    hints.push(
      'Gemini credits are exhausted — top up the key in AI Studio, or point the app at the local model / gateway in Admin → AI settings'
    );
  }
  if (failures.some((f) => /^local: health check failed/.test(f))) {
    hints.push('the local model did not answer its health check');
  }
  if (failures.some((f) => /^gateway: .*timed out/.test(f))) {
    hints.push('the AI gateway timed out');
  }

  return `No AI provider produced a usable answer (${detail})${
    hints.length ? `. ${hints.join('; ')}.` : ''
  }`;
}

export interface RouteResult {
  content: string;
  model: string;
  provider: 'gateway' | 'ollama' | 'gemini';
  latencyMs: number;
}

/**
 * Optional content check. Return `true` to accept the provider's answer, or a
 * short reason string to reject it and try the next provider.
 *
 * This is what makes a weak local model safe to put first: a prose answer to a
 * JSON request, a truncated object, or a "tailored" CV identical to the input
 * is rejected at the router and the same request continues on Gemini, then on
 * the gateway — instead of being returned to the caller as if it worked.
 */
export type AIRouteValidator = (content: string) => true | string;

export interface AIRouteOptions {
  /**
   * Model hint from the call site. Resolved through aiModelConfigService,
   * which may replace it with the admin-configured primary/fast model.
   */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** `'application/json'` enables JSON mode on every provider. */
  responseMimeType?: string;
  responseSchema?: any;
  validate?: AIRouteValidator;
}

function wantsJson(options?: AIRouteOptions): boolean {
  return /json/i.test(options?.responseMimeType || '');
}

function validateContent(
  content: string,
  validator: AIRouteValidator | undefined
): string | null {
  if (!content || !content.trim()) return 'empty completion';
  if (!validator) return null;
  try {
    const verdict = validator(content);
    return verdict === true ? null : verdict || 'rejected by caller';
  } catch (err: any) {
    return `validator threw: ${err?.message || err}`;
  }
}

/**
 * Route one chat completion through the configured providers.
 *
 * Order (each step only runs if the previous one failed or its output was
 * rejected by `options.validate`):
 *
 *   1. Local VPS model (Ollama)   — the deployment's own model
 *   2. Gemini REST API            — when GEMINI_API_KEY is set
 *   3. VPS OpenAI-compatible gateway — when AI_GATEWAY_BASE_URL/OPENAI_BASE_URL is set
 *
 * Gemini used to be sent `role: "system"` entries, which the generateContent
 * API rejects; system text is now mapped to `systemInstruction`. Structured
 * callers also used to have their `maxTokens`/temperature silently dropped, so
 * an 8000-token CV rewrite ran into a 2048-token default and arrived truncated.
 * Both are fixed here, in the one place every provider is called.
 */
export async function aiRoute(
  messages: { role: string; content: string }[],
  options?: AIRouteOptions
): Promise<RouteResult> {
  const start = Date.now();
  const failures: string[] = [];
  const jsonMode = wantsJson(options);

  // ── 1. Local VPS model ─────────────────────────────────────────────────────
  // Admin can disable this path in AI settings. Health is cached, so a down
  // local model costs one probe rather than one per request.
  if (await shouldUseOllama()) {
    if (await ollamaHealthCheck()) {
      try {
        const result = await ollamaChat({
          messages: messages as any,
          temperature: options?.temperature,
          maxTokens: options?.maxTokens,
          timeoutMs: OLLAMA_TIMEOUT_MS,
          responseFormat: jsonMode ? 'json' : undefined,
        });

        if (result.truncated && jsonMode) {
          throw new Error('local model output was truncated before the JSON closed');
        }

        const invalid = validateContent(result.content, options?.validate);
        if (invalid) throw new Error(`local output rejected: ${invalid}`);

        return {
          content: result.content,
          model: result.model,
          provider: 'ollama',
          latencyMs: Date.now() - start,
        };
      } catch (err: any) {
        const reason = err?.message || String(err);
        failures.push(`local: ${reason}`);
        console.warn('[ai-router] Local model failed, falling back to Gemini:', reason);
      }
    } else {
      failures.push('local: health check failed');
    }
  }

  // ── 2. Gemini REST (direct) ────────────────────────────────────────────────
  const geminiKey = getGeminiApiKey();
  if (geminiKey && Date.now() < geminiDisabledUntil) {
    const minutes = Math.ceil((geminiDisabledUntil - Date.now()) / 60_000);
    failures.push(`gemini: parked after a terminal error, retrying in ~${minutes} min`);
  } else if (geminiKey) {
    try {
      const model = await resolveGeminiModel(options?.model);
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .filter(Boolean)
        .join('\n\n');

      /**
       * generateContent only knows `user` and `model` roles. Consecutive
       * same-role turns are merged because Gemini expects an alternating
       * conversation and rejects some same-role sequences.
       */
      const contents: Array<{ role: 'user' | 'model'; parts: { text: string }[] }> = [];
      for (const message of messages) {
        if (message.role === 'system') continue;
        const role: 'user' | 'model' = message.role === 'assistant' ? 'model' : 'user';
        if (!message.content) continue;
        const last = contents[contents.length - 1];
        if (last && last.role === role) {
          last.parts[0].text += `\n\n${message.content}`;
        } else {
          contents.push({ role, parts: [{ text: message.content }] });
        }
      }
      if (contents.length === 0) {
        contents.push({ role: 'user', parts: [{ text: 'Follow the system instructions.' }] });
      }

      const generationConfig: Record<string, any> = {};
      if (typeof options?.temperature === 'number') generationConfig.temperature = options.temperature;
      if (typeof options?.maxTokens === 'number') generationConfig.maxOutputTokens = options.maxTokens;
      if (options?.responseMimeType) generationConfig.responseMimeType = options.responseMimeType;
      if (options?.responseSchema) generationConfig.responseSchema = options.responseSchema;
      if (/hydrogen/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'medium' };
      }

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Without a timeout a stalled Gemini request blocks the fallback
          // chain and the user's chat turn. Fail over instead of hanging.
          signal: AbortSignal.timeout(60_000),
          body: JSON.stringify({
            contents,
            ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
            ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
          }),
        }
      );

      if (!res.ok) {
        const errorBody = await res.text();
        const error: any = new Error(
          /RESOURCE_EXHAUSTED|prepayment credits|billing/i.test(errorBody)
            ? `Gemini ${res.status}: credits/quota exhausted`
            : `Gemini ${res.status}: ${errorBody.replace(/\s+/g, ' ').slice(0, 180)}`
        );
        error.status = res.status;
        throw error;
      }
      const data = await res.json();
      const content = data.candidates?.[0]?.content?.parts
        ?.map((part: any) => part?.text || '')
        .join('') || '';
      const finishReason = data.candidates?.[0]?.finishReason;

      // MAX_TOKENS means the JSON almost certainly stopped mid-object.
      if (finishReason === 'MAX_TOKENS' && jsonMode) {
        throw new Error('Gemini output hit the token limit before the JSON closed');
      }

      const invalid = validateContent(content, options?.validate);
      if (invalid) throw new Error(`Gemini output rejected: ${invalid}`);

      return { content, model, provider: 'gemini', latencyMs: Date.now() - start };
    } catch (err: any) {
      const reason = err?.message || String(err);

      /*
        Park Gemini on the errors a retry cannot fix: payment required (402),
        forbidden/revoked key (403), and an invalid key (400). A 429 rate limit or
        a 5xx is transient and stays retryable on the next call.
      */
      const terminal =
        err?.status === 402 ||
        err?.status === 403 ||
        (err?.status === 400 && /API key not valid/i.test(reason));

      if (terminal) {
        geminiDisabledUntil = Date.now() + PROVIDER_DISABLED_MS;
        console.warn(`[ai-router] Gemini parked for ${PROVIDER_DISABLED_MS / 60_000} min:`, reason);
      }

      failures.push(`gemini: ${reason}`);
      console.warn('[ai-router] Gemini failed, falling back to gateway:', reason);
    }
  } else {
    failures.push('gemini: GEMINI_API_KEY is not set');
  }

  // ── 3. VPS OpenAI-compatible bridge gateway ────────────────────────────────
  if (isGatewayConfigured()) {
    /*
      Probe before committing to the long call.

      The gateway fronts CLI-backed models, so its per-request timeout is 120s.
      When the gateway is down or wedged that timeout WAS the whole wait before
      "no provider" (the reported failure sat there for two minutes and then
      produced nothing). A down gateway is now skipped after a 4s probe, and a
      gateway that answers /health but is slow gets a shorter budget instead of
      the full two minutes.
    */
    const gatewayHealthy = await gatewayHealthCheck(4_000).catch(() => false);

    try {
      const result = await gatewayChat({
        messages: messages as any,
        model: options?.model,
        temperature: options?.temperature,
        maxTokens: options?.maxTokens,
        ...(gatewayHealthy ? {} : { timeoutMs: 30_000 }),
      });

      const invalid = validateContent(result.content, options?.validate);
      if (invalid) throw new Error(`gateway output rejected: ${invalid}`);

      return {
        content: result.content,
        model: result.model,
        provider: 'gateway',
        latencyMs: Date.now() - start,
      };
    } catch (err: any) {
      const reason = err?.message || String(err);
      failures.push(`gateway: ${reason}`);
      console.warn('[ai-router] AI gateway failed:', reason);
    }
  } else {
    failures.push('gateway: not configured');
  }

  throw new Error(describeRoutingFailure(failures));
}
