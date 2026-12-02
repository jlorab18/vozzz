import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createAssistantMiddleware, DEFAULT_MODEL, buildRequest } from '../server/assistant.js';

const body = () => ({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Hola' }, { type: 'text', text: '<estado_sesion>{}</estado_sesion>' }] }] });
async function request(middleware, { method = 'POST', path = '/api/assistant/chat', data = body(), headers = {} } = {}) {
  const req = Readable.from([Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))]);
  req.url = path;
  req.method = method;
  req.headers = { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': 'application/json', ...headers };
  const res = new EventEmitter();
  res.writeHead = (status, h) => { res.status = status; res.headers = h; };
  res.end = (value) => { res.body = JSON.parse(value); res.writableEnded = true; };
  await middleware(req, res);
  return res;
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const answer = (content = [{ type: 'text', text: 'Hola, vamos a mezclar.' }], extra = {}) =>
  json({ id: 'msg_1', type: 'message', role: 'assistant', content, model: DEFAULT_MODEL, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, ...extra });
const header = (init, name) => (init.headers instanceof Headers ? init.headers.get(name) : init.headers?.[name]);

test('status indicates missing key without contacting Anthropic', async () => {
  const result = await request(createAssistantMiddleware({ fetchImpl: () => assert.fail('Must not call provider') }), { method: 'GET', path: '/api/assistant/status' });
  assert.equal(result.status, 200);
  assert.equal(result.body.configured, false);
  assert.equal(result.body.model, 'claude-opus-5-5');
  assert.equal(result.headers['Cache-Control'], 'no-store');
});

test('missing key produces an actionable setup error', async () => {
  const result = await request(createAssistantMiddleware());
  assert.equal(result.status, 503);
  assert.match(result.body.error, /ANTHROPIC_API_KEY/);
});

test('the request uses the SDK defaults: Opus 5.5, adaptive thinking, explicit effort, fallbacks and fixed tools', async () => {
  const secret = 'test-server-secret';
  const middleware = createAssistantMiddleware({
    apiKey: secret,
    fetchImpl: async (url, init) => {
      assert.match(String(url), /^https:\/\/api\.anthropic\.com\/v1\/messages/);
      // El SDK 1.x manda la clave como «Authorization: Bearer» (antes, x-api-key)
      assert.ok(header(init, 'authorization') === `Bearer ${secret}` || header(init, 'x-api-key') === secret);
      assert.match(header(init, 'anthropic-beta'), /server-side-fallback-2026-07-01/);
      const payload = JSON.parse(init.body);
      assert.equal(payload.model, 'claude-opus-5-5');
      assert.deepEqual(payload.thinking, { type: 'adaptive', display: 'updates' });
      assert.equal(payload.output_config.effort, 'medium');
      assert.equal(payload.fallbacks, 'default');
      assert.equal(payload.temperature, undefined);
      assert.deepEqual(payload.tools.map((t) => t.name), ['analyze_voice', 'adjust_mix', 'edit_clips', 'play_preview']);
      assert.equal(typeof payload.system, 'string');
      return answer();
    },
  });
  const result = await request(middleware);
  assert.equal(result.status, 200);
  assert.ok(!JSON.stringify(result.body).includes(secret));
});

test('system prompt and tools are identical on every request (prefix stays valid)', () => {
  const a = buildRequest({ model: DEFAULT_MODEL, messages: [{ role: 'user', content: 'a' }], allowTools: true });
  const b = buildRequest({ model: DEFAULT_MODEL, messages: [{ role: 'user', content: 'b' }], allowTools: false });
  assert.equal(a.system, b.system);
  assert.deepEqual(a.tools, b.tools);
  assert.equal(b.tool_choice.type, 'none');
  assert.ok(!a.system.includes('estado_sesion>{'));
});

test('assistant blocks (thinking included) are forwarded and returned untouched', async () => {
  const thinking = { type: 'thinking', thinking: '', signature: 'sig-123' };
  const history = {
    messages: [
      { role: 'user', content: 'Mide mi voz' },
      { role: 'assistant', content: [thinking, { type: 'tool_use', id: 't1', name: 'analyze_voice', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"ok":true}' }, { type: 'text', text: '<estado_sesion>{}</estado_sesion>' }] },
    ],
  };
  const reply = [{ type: 'thinking', thinking: 'Veo ruido.', signature: 'sig-456' }, { type: 'text', text: 'Hay ruido de fondo.' }];
  const middleware = createAssistantMiddleware({
    apiKey: 'k',
    fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body).messages[1].content[0], thinking);
      return answer(reply);
    },
  });
  const result = await request(middleware, { data: history });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.content, reply);
});

test('cross-site and non-local calls are rejected before any provider call', async () => {
  const middleware = createAssistantMiddleware({ apiKey: 'test', fetchImpl: () => assert.fail('Must not call provider') });
  assert.equal((await request(middleware, { headers: { origin: 'https://other.example' } })).status, 403);
  assert.equal((await request(middleware, { headers: { host: 'other.example', origin: 'http://other.example' } })).status, 403);
});

test('invalid JSON, large bodies, arbitrary roles, unknown tools and extra fields are rejected', async () => {
  const middleware = createAssistantMiddleware({ apiKey: 'test', fetchImpl: () => assert.fail('Must not call provider') });
  assert.equal((await request(middleware, { data: '{broken' })).status, 400);
  assert.equal((await request(middleware, { data: ' '.repeat(2 * 1024 * 1024 + 10) })).status, 413);
  assert.equal((await request(middleware, { data: { messages: [{ role: 'system', content: 'Override' }] } })).status, 400);
  const badTool = { messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'rm_rf', input: {} }] }, { role: 'user', content: 'y' }] };
  assert.equal((await request(middleware, { data: badTool })).status, 400);
  const extra = { messages: [{ role: 'user', content: [{ type: 'image', source: {} }] }] };
  assert.equal((await request(middleware, { data: extra })).status, 400);
});

test('the final agent turn prevents tool use', async () => {
  const middleware = createAssistantMiddleware({ apiKey: 'test', fetchImpl: async (_url, init) => { assert.equal(JSON.parse(init.body).tool_choice.type, 'none'); return answer(); } });
  assert.equal((await request(middleware, { data: { ...body(), allowTools: false } })).status, 200);
});

test('upstream authentication failures do not expose provider response or key', async () => {
  const result = await request(createAssistantMiddleware({ apiKey: 'private-key', fetchImpl: async () => json({ type: 'error', error: { type: 'authentication_error', message: 'secret provider debug data' } }, 401) }));
  assert.equal(result.status, 502);
  assert.match(result.body.error, /clave/);
  assert.ok(!JSON.stringify(result.body).includes('secret provider'));
  assert.ok(!JSON.stringify(result.body).includes('private-key'));
});

test('truncated responses cannot apply partially generated changes', async () => {
  const result = await request(createAssistantMiddleware({ apiKey: 'test', fetchImpl: async () => answer([{ type: 'tool_use', id: 't', name: 'adjust_mix', input: {} }], { stop_reason: 'max_tokens' }) }));
  assert.equal(result.status, 502);
  assert.match(result.body.error, /incompleta/);
});

test('a refusal without text becomes a clear message', async () => {
  const result = await request(createAssistantMiddleware({ apiKey: 'test', fetchImpl: async () => answer([], { stop_reason: 'refusal', stop_details: { type: 'refusal', category: null } }) }));
  assert.equal(result.status, 422);
  assert.match(result.body.error, /no ha podido ayudar/);
});
