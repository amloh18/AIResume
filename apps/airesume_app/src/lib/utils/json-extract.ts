/**
 * Robust JSON extraction for AI responses.
 *
 * Why not `text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)`?
 * That greedy slice breaks in the two situations that actually happen with
 * local models:
 *
 *   1. a short preamble or code fence before the object;
 *   2. a trailing explanation, example, or second object after it.
 *
 * The first `{`…last `}` span then contains prose, and JSON.parse throws — the
 * caller treats a perfectly good answer as "the model did nothing". This module
 * walks the string once, respects strings/escapes, and returns the first
 * balanced top-level object.
 */

/** Return the first balanced top-level `{...}` in `text`, or null. */
export function extractFirstJsonObject(text: string): string | null {
  if (!text) return null;

  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      if (start === -1) start = i;
      depth += 1;
      continue;
    }

    if (char === '}' && start !== -1) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null;
}

/** Remove common model noise and trailing commas. */
function tidyJson(json: string): string {
  return json
    .replace(/^\uFEFF/, '')
    // Trailing commas before a closing brace/bracket are the most common
    // small-model JSON defect.
    .replace(/,\s*([}\]])/g, '$1')
    .trim();
}

/**
 * Parse the first JSON object in a model response, tolerating code fences,
 * preambles and trailing prose. Returns null instead of throwing.
 */
export function parseJsonObjectLoose<T = any>(content: string): T | null {
  if (typeof content !== 'string' || !content.trim()) return null;

  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(tidyJson(fenced[1])) as T;
    } catch {
      // Fall through to the balanced-object scan.
    }
  }

  const trimmed = content.trim();
  try {
    const direct = JSON.parse(tidyJson(trimmed));
    if (direct && typeof direct === 'object') return direct as T;
  } catch {
    // Not a bare object.
  }

  const candidate = extractFirstJsonObject(content);
  if (!candidate) return null;

  try {
    return JSON.parse(tidyJson(candidate)) as T;
  } catch {
    return null;
  }
}
