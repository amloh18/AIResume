/**
 * Local VPS model client (Ollama-compatible HTTP API).
 *
 * This is provider #1 in `ai-router`: the deployment's own model runs first,
 * Gemini is the first fallback, the VPS OpenAI-compatible gateway is the second.
 *
 * Configuration is read at CALL time (never at module load) so a container can
 * pick up an env change without a redeploy, and tests can point it at a mock:
 *
 *   OLLAMA_BASE_URL / AI_LOCAL_BASE_URL   e.g. http://127.0.0.1:11434
 *   OLLAMA_MODEL / AI_LOCAL_MODEL         default: gemma3:4b
 *
 * `format: 'json'` is sent when the caller asks for JSON. Ollama constrains
 * grammar for supported models, which is what keeps a small local model from
 * answering a structured request with prose.
 *
 * A completion stopped by `num_predict` (`done_reason: "length"`) is reported
 * as `truncated`. Truncated JSON is unusable, and the router uses that flag to
 * fall through to Gemini instead of handing the caller half an object.
 */

const DEFAULT_OLLAMA_BASE_URL = 'http://192.168.1.8:11434';
const DEFAULT_OLLAMA_MODEL = 'gemma3:4b';

/** Health results are cached briefly so a down local model costs one probe, not one per AI call. */
const HEALTH_TTL_MS = 15_000;
const HEALTH_TIMEOUT_MS = 2_500;

let healthCache: { ok: boolean; at: number } | null = null;

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Send `format: "json"` so the model is grammar-constrained to JSON. */
  responseFormat?: 'json';
}

export function getOllamaBaseUrl(): string {
  const raw =
    process.env.OLLAMA_BASE_URL?.trim() ||
    process.env.AI_LOCAL_BASE_URL?.trim() ||
    '';
  return (raw || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
}

export function getOllamaModel(): string {
  return (
    process.env.OLLAMA_MODEL?.trim() ||
    process.env.AI_LOCAL_MODEL?.trim() ||
    DEFAULT_OLLAMA_MODEL
  );
}

/**
 * True when the local model was explicitly configured for this deployment.
 * The default LAN address is kept for backward compatibility, but it must not
 * make an unconfigured deployment report AI as available.
 */
export function isLocalModelConfigured(): boolean {
  return Boolean(
    process.env.OLLAMA_BASE_URL?.trim() ||
      process.env.AI_LOCAL_BASE_URL?.trim()
  );
}

export async function ollamaChat({
  messages,
  temperature = 0.7,
  maxTokens = 2048,
  timeoutMs = 60_000,
  responseFormat,
}: ChatOptions) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${getOllamaBaseUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: getOllamaModel(),
        messages,
        stream: false,
        ...(responseFormat ? { format: responseFormat } : {}),
        options: { temperature, num_predict: maxTokens },
      }),
    });

    if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const content = data?.message?.content || '';
    const doneReason = typeof data?.done_reason === 'string' ? data.done_reason : '';
    return {
      content,
      model: getOllamaModel(),
      provider: 'ollama' as const,
      truncated: doneReason === 'length',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function ollamaHealthCheck(force = false): Promise<boolean> {
  const now = Date.now();
  if (!force && healthCache && now - healthCache.at < HEALTH_TTL_MS) {
    return healthCache.ok;
  }

  let ok = false;
  try {
    const res = await fetch(`${getOllamaBaseUrl()}/api/tags`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }

  healthCache = { ok, at: Date.now() };
  return ok;
}

/** Test/ops helper: forget the cached health result. */
export function resetOllamaHealthCache(): void {
  healthCache = null;
}
