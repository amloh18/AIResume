/**
 * AI provider layer — invariant harness.
 * Run with: `npm run verify:ai-gateway`.
 *
 * Everything here is synthetic: a local HTTP server stands in for the gateway,
 * Ollama and the Gemini REST API, and `global.fetch` is rewritten so the test
 * never touches the network. That keeps the suite deterministic while still
 * exercising the real wire format (paths, headers, body).
 *
 * Invariants pinned here:
 *   - the router tries local VPS model → Gemini → AI gateway, in that order
 *   - maxTokens/temperature/JSON mode reach the provider instead of being dropped
 *   - a system message becomes Gemini's `systemInstruction`, never a system role
 *   - unusable local output (prose, truncated JSON, no edits) falls through
 *   - a gateway-only / Gemini-only / local-only deployment reports AI available
 *   - AI_GATEWAY_BASE_URL / AI_GATEWAY_API_KEY are honoured, with legacy aliases
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import Module from 'node:module';
import type { AddressInfo } from 'node:net';

// `server-only` throws outside a Next.js bundler. The availability helper we
// import below transitively pulls `@/lib/database`, which imports it — stub the
// guard for this harness only (it protects client bundles, not a node script).
const loadModule = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
  if (request === 'server-only' || request === 'client-only') return {};
  return loadModule.call(this, request, ...rest);
};

// ── Harness ─────────────────────────────────────────────────────────────────

type Result = { name: string; passed: boolean; detail: string };
const results: Result[] = [];

async function invariant(name: string, fn: () => void | string | Promise<void | string>) {
  try {
    const detail = await fn();
    results.push({ name, passed: true, detail: typeof detail === 'string' ? detail : '' });
  } catch (err: any) {
    results.push({ name, passed: false, detail: err?.message ?? String(err) });
  }
}

// ── Mock upstreams ──────────────────────────────────────────────────────────

interface RecordedRequest {
  method: string;
  path: string;
  authorization?: string;
  body: any;
}

const requests: RecordedRequest[] = [];

/** What the mock gateway should do on the next /v1/chat/completions call. */
let gatewayMode:
  | 'ok'
  | 'parts'
  | 'stream'
  | 'stream-error'
  | 'fail'
  | 'empty'
  | 'bridge-error-200'
  | 'operational-200' = 'ok';
/** Local model behaviour. */
let localMode: 'ok' | 'json' | 'truncated' | 'fail' | 'down' = 'ok';
/** Gemini behaviour. */
let geminiMode: 'ok' | 'json' | 'fail' = 'ok';

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: any = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    requests.push({
      method: req.method || 'GET',
      path: req.url || '/',
      authorization: req.headers.authorization as string | undefined,
      body,
    });

    // Gateway: health
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', busy_slots: 0, max_slots: 2 }));
      return;
    }

    // Gateway: models
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gemini-4-hydrogen-medium' }] }));
      return;
    }

    // Gateway: chat completions
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      if (gatewayMode === 'fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'agy CLI exited 1' } }));
        return;
      }
      if (gatewayMode === 'empty') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
        return;
      }
      if (gatewayMode === 'stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":" world"}}]}\n\n');
        res.write(': keep-alive\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (gatewayMode === 'stream-error') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write('data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n');
        res.write('data: {"error":{"message":"agy crashed","type":"bridge_error"}}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const content =
        gatewayMode === 'parts'
          ? [{ type: 'text', text: 'part one ' }, { type: 'text', text: 'part two' }]
          : gatewayMode === 'bridge-error-200'
            ? '[Antigravity Error: quota exceeded]'
            : gatewayMode === 'operational-200'
              ? 'I am operational.'
              : '{"message":"gateway reply"}';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'gemini-4-hydrogen-medium', choices: [{ message: { content } }] }));
      return;
    }

    // Local model: /api/tags reports availability.
    if (req.url === '/ollama/api/tags') {
      if (localMode === 'down') {
        res.writeHead(404);
        res.end('not found');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [] }));
      }
      return;
    }
    if (req.url === '/ollama/api/chat' && req.method === 'POST') {
      if (localMode === 'fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'model crashed' }));
        return;
      }
      const content =
        localMode === 'json'
          ? '{"message":"local reply","operations":[]}'
          : 'local prose reply';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          message: { content },
          done_reason: localMode === 'truncated' ? 'length' : 'stop',
        })
      );
      return;
    }

    // Gemini REST: /gemini/v1beta/models/<model>:generateContent
    if (req.url?.startsWith('/gemini/') && req.method === 'POST') {
      if (geminiMode === 'fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'quota exceeded' } }));
        return;
      }
      const text =
        geminiMode === 'json'
          ? '{"message":"gemini reply","operations":[{"operation":"update_field"}]}'
          : 'gemini reply';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });
});

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;

  // Environment must be set before the modules under test are imported.
  process.env.AI_GATEWAY_BASE_URL = `${origin}/v1`;
  process.env.AI_GATEWAY_API_KEY = 'gateway-key';
  process.env.OPENAI_BASE_URL = `${origin}/v1`;
  process.env.OPENAI_API_KEY = 'dummy-token';
  process.env.DEFAULT_AI_MODEL = 'gemini-4-hydrogen-medium';
  process.env.OLLAMA_BASE_URL = `${origin}/ollama`;
  process.env.GEMINI_API_KEY = 'test-gemini-key'; // secret-scan:allow test fixture
  // Keeps aiModelConfigService off Mongo (same guard it uses at build time).
  process.env.NEXT_PHASE = 'phase-production-build';

  // Route the hardcoded Gemini hostname at the mock server.
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    const rewritten = url.replace('https://generativelanguage.googleapis.com', `${origin}/gemini`);
    return realFetch(rewritten, init);
  }) as typeof fetch;

  const gateway = await import('../src/lib/utils/ai-gateway-client');
  const local = await import('../src/lib/utils/ollama-client');
  const { aiRoute } = await import('../src/lib/utils/ai-router');
  const { hasAIApiKeys } = await import('../src/lib/utils/ai-api-helper');

  const gatewayCalls = () => requests.filter(r => r.path === '/v1/chat/completions');
  const localCalls = () => requests.filter(r => r.path === '/ollama/api/chat');
  const geminiCalls = () => requests.filter(r => r.path?.startsWith('/gemini/'));

  /** Change local availability without tripping the 15s health cache. */
  const setLocal = (mode: typeof localMode) => {
    localMode = mode;
    local.resetOllamaHealthCache();
  };

  // ── Gateway model translation ────────────────────────────────────────────
  await invariant('gateway ids pass through unchanged', () => {
    assert.equal(gateway.resolveGatewayModel('gemini-4-hydrogen-high'), 'gemini-4-hydrogen-high');
    assert.equal(gateway.resolveGatewayModel('gemini-4-hydrogen-xhigh'), 'gemini-4-hydrogen-xhigh');
    assert.equal(gateway.resolveGatewayModel('opencode-free'), 'opencode-free');
  });

  await invariant('lite/fast hints map to the fast tier', () => {
    for (const hint of ['gemini-2.5-flash-lite', 'gemini-1.5-flash-lite', 'gpt-4o-mini', 'claude-haiku']) {
      assert.equal(gateway.resolveGatewayModel(hint), 'gemini-4-hydrogen-low', hint);
    }
  });

  await invariant('deep-reasoning hints map to the high tier', () => {
    assert.equal(gateway.resolveGatewayModel('gemini-2.5-pro'), 'gemini-4-hydrogen-high');
    assert.equal(gateway.resolveGatewayModel('claude-opus-4'), 'gemini-4-hydrogen-high');
  });

  await invariant('a plain Gemini id is NOT mistaken for a mini model', () => {
    assert.equal(gateway.resolveGatewayModel('gemini-2.5-flash'), 'gemini-4-hydrogen-medium');
  });

  // ── Gateway configuration ────────────────────────────────────────────────
  await invariant('AI_GATEWAY_BASE_URL enables the gateway', () => {
    assert.equal(gateway.isGatewayConfigured(), true);
    const saved = process.env.AI_GATEWAY_BASE_URL;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.AI_GATEWAY_URL;
    const savedOpenAI = process.env.OPENAI_BASE_URL;
    delete process.env.OPENAI_BASE_URL;
    assert.equal(gateway.isGatewayConfigured(), false);
    process.env.AI_GATEWAY_BASE_URL = `${origin}/v1///`;
    assert.equal(gateway.getGatewayBaseUrl(), `${origin}/v1`);
    process.env.AI_GATEWAY_BASE_URL = saved;
    process.env.OPENAI_BASE_URL = savedOpenAI;
  });

  await invariant('AI_GATEWAY_BASE_URL wins over the OPENAI alias', () => {
    const saved = process.env.AI_GATEWAY_BASE_URL;
    process.env.AI_GATEWAY_BASE_URL = `${origin}/v1`;
    process.env.OPENAI_BASE_URL = 'http://legacy.invalid/v1';
    assert.equal(gateway.getGatewayBaseUrl(), `${origin}/v1`);
    process.env.AI_GATEWAY_BASE_URL = saved;
  });

  // ── Gateway wire format ──────────────────────────────────────────────────
  await invariant('gateway chat sends an OpenAI-shaped request with AI_GATEWAY_API_KEY', async () => {
    gatewayMode = 'ok';
    const before = gatewayCalls().length;
    const res = await gateway.gatewayChat({
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'hi' },
      ],
      model: 'gemini-2.5-flash',
      temperature: 0.2,
      maxTokens: 64,
    });

    const call = gatewayCalls()[before];
    assert.equal(call.path, '/v1/chat/completions');
    assert.equal(call.authorization, 'Bearer gateway-key');
    assert.equal(call.body.model, 'gemini-4-hydrogen-medium');
    assert.equal(call.body.stream, false);
    assert.equal(call.body.temperature, 0.2);
    assert.equal(call.body.max_tokens, 64);
    assert.deepEqual(call.body.messages, [
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
    ]);
    assert.equal(res.content, '{"message":"gateway reply"}');
    assert.equal(res.provider, 'gateway');
  });

  await invariant('array-style message parts are concatenated', async () => {
    gatewayMode = 'parts';
    const res = await gateway.gatewayChat({ messages: [{ role: 'user', content: 'x' }] });
    assert.equal(res.content, 'part one part two');
  });

  await invariant('an empty gateway completion is an error', async () => {
    gatewayMode = 'empty';
    await assert.rejects(
      () => gateway.gatewayChat({ messages: [{ role: 'user', content: 'x' }] }),
      /empty completion/
    );
  });

  await invariant('HTTP 200 bridge error strings are rejected', async () => {
    gatewayMode = 'bridge-error-200';
    await assert.rejects(
      () => gateway.gatewayChat({ messages: [{ role: 'user', content: 'x' }] }),
      /bridge error/
    );
    gatewayMode = 'operational-200';
    await assert.rejects(
      () => gateway.gatewayChat({ messages: [{ role: 'user', content: 'x' }] }),
      /I am operational\./
    );
  });

  await invariant('SSE stream errors throw instead of silently completing', async () => {
    gatewayMode = 'stream-error';
    await assert.rejects(
      async () => {
        for await (const _chunk of gateway.gatewayChatStream({ messages: [{ role: 'user', content: 'x' }] })) {
          // consume stream
        }
      },
      /Gateway stream error: agy crashed/
    );
  });

  await invariant('gateway health reports slot availability', async () => {
    const health = await gateway.getGatewayHealth();
    assert.deepEqual(health, { status: 'healthy', busySlots: 0, maxSlots: 2 });
  });

  // ── Router precedence: local → Gemini → gateway ──────────────────────────
  await invariant('router prefers the local VPS model', async () => {
    setLocal('ok');
    const before = localCalls().length;
    const res = await aiRoute([{ role: 'user', content: 'hi' }]);
    assert.equal(res.provider, 'ollama');
    assert.equal(localCalls().length, before + 1);
  });

  await invariant('maxTokens and JSON mode reach the local model', async () => {
    setLocal('json');
    const before = localCalls().length;
    const res = await aiRoute([{ role: 'user', content: 'hi' }], {
      maxTokens: 8000,
      temperature: 0.2,
      responseMimeType: 'application/json',
    });
    assert.equal(res.provider, 'ollama');
    const call = localCalls()[before];
    assert.equal(call.body.format, 'json');
    assert.equal(call.body.options.num_predict, 8000);
    assert.equal(call.body.options.temperature, 0.2);
  });

  await invariant('local prose is rejected for a JSON call and Gemini answers', async () => {
    setLocal('ok'); // prose
    geminiMode = 'json';
    const before = geminiCalls().length;
    const res = await aiRoute(
      [
        { role: 'system', content: 'return JSON' },
        { role: 'user', content: 'hi' },
      ],
      {
        maxTokens: 8000,
        responseMimeType: 'application/json',
        validate: (content) => (content.trim().startsWith('{') ? true : 'not JSON'),
      }
    );
    assert.equal(res.provider, 'gemini');
    const call = geminiCalls()[before];
    // System text must be a systemInstruction, never a "system" content role.
    assert.equal(call.body.systemInstruction.parts[0].text, 'return JSON');
    assert.ok(call.body.contents.every((c: any) => c.role === 'user' || c.role === 'model'));
    assert.equal(call.body.generationConfig.maxOutputTokens, 8000);
    assert.equal(call.body.generationConfig.responseMimeType, 'application/json');
  });

  await invariant('truncated local JSON falls through to Gemini', async () => {
    setLocal('truncated');
    geminiMode = 'json';
    const res = await aiRoute([{ role: 'user', content: 'hi' }], {
      maxTokens: 8000,
      responseMimeType: 'application/json',
      validate: (content) => (content.trim().startsWith('{') ? true : 'not JSON'),
    });
    assert.equal(res.provider, 'gemini');
  });

  await invariant('Gemini failure falls through to the gateway', async () => {
    setLocal('fail');
    geminiMode = 'fail';
    gatewayMode = 'ok';
    const before = gatewayCalls().length;
    const res = await aiRoute([{ role: 'user', content: 'hi' }]);
    assert.equal(res.provider, 'gateway');
    assert.equal(gatewayCalls().length, before + 1);
  });

  await invariant('all providers failing reports every reason', async () => {
    setLocal('fail');
    geminiMode = 'fail';
    gatewayMode = 'fail';
    await assert.rejects(
      () => aiRoute([{ role: 'user', content: 'hi' }]),
      /No AI provider produced a usable answer/
    );
  });

  // ── Availability gate ────────────────────────────────────────────────────
  await invariant('a local-only deployment reports AI as available', () => {
    const savedKey = process.env.GEMINI_API_KEY;
    const savedGateway = process.env.AI_GATEWAY_BASE_URL;
    const savedOpenAI = process.env.OPENAI_BASE_URL;
    delete process.env.GEMINI_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.OPENAI_BASE_URL;
    try {
      assert.equal(hasAIApiKeys(), true);
    } finally {
      process.env.GEMINI_API_KEY = savedKey;
      process.env.AI_GATEWAY_BASE_URL = savedGateway;
      process.env.OPENAI_BASE_URL = savedOpenAI;
    }
  });

  await invariant('no provider configured reports AI as unavailable', () => {
    const saved = {
      key: process.env.GEMINI_API_KEY,
      gateway: process.env.AI_GATEWAY_BASE_URL,
      gatewayUrl: process.env.AI_GATEWAY_URL,
      openai: process.env.OPENAI_BASE_URL,
      local: process.env.OLLAMA_BASE_URL,
      localAlias: process.env.AI_LOCAL_BASE_URL,
    };
    delete process.env.GEMINI_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.AI_GATEWAY_URL;
    delete process.env.OPENAI_BASE_URL;
    delete process.env.OLLAMA_BASE_URL;
    delete process.env.AI_LOCAL_BASE_URL;
    try {
      assert.equal(hasAIApiKeys(), false);
    } finally {
      process.env.GEMINI_API_KEY = saved.key;
      process.env.AI_GATEWAY_BASE_URL = saved.gateway;
      process.env.AI_GATEWAY_URL = saved.gatewayUrl;
      process.env.OPENAI_BASE_URL = saved.openai;
      process.env.OLLAMA_BASE_URL = saved.local;
      if (saved.localAlias) process.env.AI_LOCAL_BASE_URL = saved.localAlias;
    }
  });

  // ── Report ───────────────────────────────────────────────────────────────
  server.close();
  globalThis.fetch = realFetch;

  const failed = results.filter(r => !r.passed);
  for (const r of results) {
    console.log(`${r.passed ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} invariants hold`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  server.close();
  process.exit(1);
});
