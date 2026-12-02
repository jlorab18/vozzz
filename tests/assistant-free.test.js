// Productor IA gratis: Gemini y Ollama con la API compatible con OpenAI.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { assistantOptionsFromEnv, createAssistantMiddleware } from '../server/assistant.js';
import { OPENAI_TOOLS, createOpenAIProvider, fromOpenAIResponse, simplifySchema, toOpenAIMessages } from '../server/openaiProvider.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const completion = (message, finish = 'stop') => json({ model: 'gemini-test', choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: finish }] });

async function request(middleware, { method = 'POST', path = '/api/assistant/chat', data } = {}) {
  const payload = data ?? { messages: [{ role: 'user', content: [{ type: 'text', text: 'Hola' }, { type: 'text', text: '<estado_sesion>{}</estado_sesion>' }] }] };
  const req = Readable.from([Buffer.from(JSON.stringify(payload))]);
  Object.assign(req, { url: path, method, headers: { host: 'localhost:5174', origin: 'http://localhost:5174', 'content-type': 'application/json' } });
  const res = new EventEmitter();
  res.writeHead = (status) => (res.status = status);
  res.end = (value) => {
    res.body = JSON.parse(value);
    res.writableEnded = true;
  };
  await middleware(req, res);
  return res;
}

test('elige el proveedor según .env.local', () => {
  assert.equal(assistantOptionsFromEnv({ GEMINI_API_KEY: 'g' }).provider, 'gemini');
  assert.equal(assistantOptionsFromEnv({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g' }).provider, 'anthropic');
  assert.equal(assistantOptionsFromEnv({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g', AI_PROVIDER: 'gemini' }).provider, 'gemini');
  assert.equal(assistantOptionsFromEnv({ OLLAMA_MODEL: 'qwen3:8b' }).provider, 'ollama');
  assert.equal(assistantOptionsFromEnv({}).provider, 'none');
});

test('los esquemas se simplifican: sin additionalProperties y con los rangos en la descripción', () => {
  const s = simplifySchema({ type: 'object', additionalProperties: false, required: [], properties: { v: { type: 'number', minimum: -40, maximum: 6 } } });
  assert.equal(s.additionalProperties, undefined);
  assert.equal(s.required, undefined);
  assert.match(s.properties.v.description, /-40 a 6/);
  assert.equal(s.properties.v.minimum, undefined);
  assert.deepEqual(OPENAI_TOOLS.map((t) => t.function.name), ['analyze_voice', 'adjust_mix', 'edit_clips', 'play_preview']);
  assert.ok(!JSON.stringify(OPENAI_TOOLS).includes('additionalProperties'));
});

test('ida y vuelta de una llamada a herramienta conservando la firma de Gemini', () => {
  const reply = fromOpenAIResponse({
    choices: [{
      finish_reason: 'tool_calls',
      message: {
        content: null,
        tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'analyze_voice', arguments: '{}' }, extra_content: { google: { thought_signature: 'firma' } } },
          { id: 'c2', type: 'function', function: { name: 'borrar_todo', arguments: '{}' } },
        ],
      },
    }],
  });
  assert.equal(reply.content.length, 1); // la herramienta inventada se descarta
  assert.equal(reply.content[0].type, 'tool_use');
  const messages = toOpenAIMessages('sistema', [
    { role: 'user', content: [{ type: 'text', text: 'Mide mi voz' }] },
    { role: 'assistant', content: reply.content },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{"ok":true}' }, { type: 'text', text: '<estado_sesion>{}</estado_sesion>' }] },
  ]);
  assert.deepEqual(messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'user']);
  assert.equal(messages[2].tool_calls[0].extra_content.google.thought_signature, 'firma');
  assert.equal(messages[3].tool_call_id, 'c1');
});

test('el razonamiento <think> de los modelos locales no llega al chat', () => {
  const r = fromOpenAIResponse({ choices: [{ finish_reason: 'stop', message: { content: '<think>pienso…</think>\nSube la voz 2 dB.' } }] });
  assert.deepEqual(r.content, [{ type: 'text', text: 'Sube la voz 2 dB.' }]);
});

test('Gemini: petición a /chat/completions con la clave y respuesta en bloques', async () => {
  const middleware = createAssistantMiddleware({
    provider: 'gemini',
    geminiKey: 'clave-gemini',
    fetchImpl: async (url, init) => {
      assert.match(String(url), /generativelanguage\.googleapis\.com\/v1beta\/openai\/chat\/completions$/);
      assert.equal(init.headers.Authorization, 'Bearer clave-gemini');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'gemini-3.5-flash-lite');
      assert.equal(body.messages[0].role, 'system');
      assert.equal(body.tool_choice, 'auto');
      return completion({ content: 'Vamos a mezclar.' });
    },
  });
  const status = await request(middleware, { method: 'GET', path: '/api/assistant/status' });
  assert.deepEqual([status.body.configured, status.body.provider], [true, 'Gemini']);
  const result = await request(middleware);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.content, [{ type: 'text', text: 'Vamos a mezclar.' }]);
  assert.ok(!JSON.stringify(result.body).includes('clave-gemini'));
});

test('Gemini: el límite gratuito y las respuestas cortadas dan mensajes claros', async () => {
  const limited = createAssistantMiddleware({ provider: 'gemini', geminiKey: 'k', fetchImpl: async () => json({ error: { message: 'quota' } }, 429) });
  const r1 = await request(limited);
  assert.equal(r1.status, 429);
  assert.match(r1.body.error, /límite gratuito/);
  const cut = createAssistantMiddleware({ provider: 'gemini', geminiKey: 'k', fetchImpl: async () => completion({ content: 'a medias' }, 'length') });
  assert.match((await request(cut)).body.error, /incompleta/);
});

test('Ollama: sin clave, en local, y aviso si no está abierto', async () => {
  const p = createOpenAIProvider({
    provider: 'ollama',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'http://127.0.0.1:11434/v1/chat/completions');
      assert.equal(init.headers.Authorization, undefined);
      assert.equal(JSON.parse(init.body).model, 'qwen3:8b');
      return completion({ content: 'Hola' });
    },
  });
  assert.equal((await p.chat({ system: 's', messages: [{ role: 'user', content: 'x' }], allowTools: true })).content[0].text, 'Hola');
  const off = createAssistantMiddleware({ provider: 'ollama', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.match((await request(off)).body.error, /Ollama/);
});

test('en el último paso no se aceptan herramientas', () => {
  const r = fromOpenAIResponse(
    { choices: [{ finish_reason: 'tool_calls', message: { content: 'Listo.', tool_calls: [{ id: 'c', function: { name: 'adjust_mix', arguments: '{}' } }] } }] },
    { allowTools: false },
  );
  assert.deepEqual(r.content, [{ type: 'text', text: 'Listo.' }]);
});
