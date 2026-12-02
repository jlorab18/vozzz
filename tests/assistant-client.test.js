import test from 'node:test';
import assert from 'node:assert/strict';
import { echoableContent, runAssistantTurn } from '../src/assistant/client.js';

const call = (id = 'tool_1', name = 'adjust_mix') => ({ type: 'tool_use', id, name, input: { changes: [{ trackId: 'voice', volumeDb: -3 }] } });
const ctx = (volume = 0) => () => ({ type: 'text', text: `<estado_sesion>{"volume":${volume}}</estado_sesion>` });
const base = (overrides) => ({ messages: [{ role: 'user', content: 'Baja la voz' }], getContext: ctx(), onText() {}, onApplied() {}, ...overrides });

test('tool results and the updated session state reach Claude before its final explanation', async () => {
  const text = [];
  let volume = 0;
  let calls = 0;
  await runAssistantTurn(base({
    getContext: () => ctx(volume)(),
    tools: { adjust_mix: async () => { volume = -3; return { applied: [{ track: 'Voz', changes: ['-3 dB'] }] }; } },
    onText: (t) => text.push(t),
    request: async ({ messages }) => {
      calls++;
      if (calls === 1) return { content: [call()] };
      const last = messages.at(-1);
      assert.equal(last.content[0].type, 'tool_result');
      assert.equal(JSON.parse(last.content[0].content).ok, true);
      // El estado nuevo va después de los resultados, en el mismo mensaje
      assert.match(last.content.at(-1).text, /"volume":-3/);
      return { content: [{ type: 'text', text: 'Voz bajada 3 dB.' }] };
    },
  }));
  assert.deepEqual(text, ['Voz bajada 3 dB.']);
  assert.equal(calls, 2);
});

test('the conversation is append-only and thinking blocks are kept byte-for-byte', async () => {
  const messages = [{ role: 'user', content: 'Analiza mi voz' }];
  const thinking = { type: 'thinking', thinking: '', signature: 'sig-abc', extra: { keep: true } };
  const snapshots = [];
  let calls = 0;
  await runAssistantTurn(base({
    messages,
    tools: { analyze_voice: async () => ({ tracks: [] }) },
    request: async (input) => {
      snapshots.push(JSON.stringify(input.messages));
      return ++calls === 1 ? { content: [thinking, call('a1', 'analyze_voice')] } : { content: [{ type: 'text', text: 'Hecho' }] };
    },
  }));
  // La segunda petición empieza exactamente igual que la primera (solo se añade)
  assert.ok(snapshots[1].startsWith(snapshots[0].slice(0, -1)));
  assert.deepEqual(messages[1].content[0], thinking);
});

test('progress notes in thinking blocks are shown; empty ones are not', async () => {
  const notes = [];
  let calls = 0;
  await runAssistantTurn(base({
    tools: { analyze_voice: async () => ({}) },
    onNote: (n) => notes.push(n),
    request: async () => (++calls === 1
      ? { content: [{ type: 'thinking', thinking: '', signature: 's1' }, { type: 'thinking', thinking: 'Mido tu toma primero.', signature: 's2' }, call('a', 'analyze_voice')] }
      : { content: [{ type: 'text', text: 'Listo' }] }),
  }));
  assert.deepEqual(notes, ['Mido tu toma primero.']);
});

test('after a mid-answer model switch, model-internal blocks before it are not echoed', () => {
  const content = [
    { type: 'thinking', thinking: '', signature: 'a' },
    { type: 'text', text: 'parcial' },
    { type: 'fallback', from: { model: 'x' }, to: { model: 'y' } },
    { type: 'thinking', thinking: '', signature: 'b' },
    { type: 'text', text: 'final' },
  ];
  assert.deepEqual(echoableContent(content).map((b) => b.type), ['text', 'fallback', 'thinking', 'text']);
  assert.equal(echoableContent([{ type: 'text', text: 'x' }]).length, 1);
});

test('failed tools are reported as errors without claiming success', async () => {
  let calls = 0;
  await runAssistantTurn(base({
    tools: { adjust_mix: async () => { throw new Error('La pista ya no existe'); } },
    onApplied: () => assert.fail('Must not claim applied'),
    request: async ({ messages }) => {
      if (++calls === 1) return { content: [call()] };
      assert.equal(messages.at(-1).content[0].is_error, true);
      return { content: [{ type: 'text', text: 'La pista ya no existe.' }] };
    },
  }));
});

test('unknown tools and unknown block types are rejected', async () => {
  let calls = 0;
  await runAssistantTurn(base({
    tools: {},
    request: async ({ messages }) => {
      if (++calls === 1) return { content: [call('t', 'delete_everything')] };
      assert.equal(messages.at(-1).content[0].is_error, true);
      return { content: [{ type: 'text', text: 'No puedo.' }] };
    },
  }));
  await assert.rejects(runAssistantTurn(base({ tools: {}, request: async () => ({ content: [{ type: 'server_secret' }] }) })), /no admitido/);
});

test('duplicate tool IDs are not applied twice', async () => {
  let calls = 0;
  let applied = 0;
  await runAssistantTurn(base({
    tools: { adjust_mix: async () => { applied++; return { applied: [] }; } },
    request: async () => (++calls < 3 ? { content: [call()] } : { content: [{ type: 'text', text: 'Listo' }] }),
  }));
  assert.equal(applied, 1);
});

test('cancellation before a response prevents all changes', async () => {
  const controller = new AbortController();
  const messages = [{ role: 'user', content: 'Ajusta' }];
  await assert.rejects(
    runAssistantTurn(base({ messages, signal: controller.signal, tools: { adjust_mix: () => assert.fail('Must not execute') }, request: async () => { controller.abort(); return { content: [call()] }; } })),
    { name: 'AbortError' },
  );
  assert.equal(messages.length, 1);
});

test('after tools succeed, a connection error leaves a retryable tool_result history', async () => {
  const messages = [{ role: 'user', content: 'Ajusta' }];
  let calls = 0;
  await assert.rejects(
    runAssistantTurn(base({ messages, tools: { adjust_mix: async () => ({ applied: [] }) }, request: async () => { if (++calls === 1) return { content: [call()] }; throw new Error('Network'); } })),
    /Network/,
  );
  assert.equal(messages.at(-1).role, 'user');
  assert.equal(messages.at(-1).content[0].type, 'tool_result');
});

test('agent turns are bounded and the last request disables more tools', async () => {
  let calls = 0;
  let applied = 0;
  await runAssistantTurn(base({
    maxRounds: 5,
    tools: { adjust_mix: async () => { applied++; return { applied: [] }; } },
    request: async ({ allowTools }) => { calls++; return { content: allowTools ? [call(`tool_${calls}`)] : [{ type: 'text', text: 'Listo' }] }; },
  }));
  assert.equal(calls, 5);
  assert.equal(applied, 4);
});

test('a refusal is reported to the user', async () => {
  await assert.rejects(runAssistantTurn(base({ tools: {}, request: async () => ({ content: [{ type: 'text', text: '…' }], stopReason: 'refusal' }) })), /no ha podido ayudar/);
});
