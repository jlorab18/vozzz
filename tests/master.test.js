// Fase 12: limitador, sonoridad (LUFS) y que el worklet haga lo mismo que src.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LimiterCore, limitChannels, limiterLatencySamples } from '../src/audio/master/limiter.js';
import { kWeighting, measureLoudness } from '../src/audio/master/loudness.js';

const SR = 48000;

function sine(freq, dbfs, seconds, sr = SR) {
  const a = Math.pow(10, dbfs / 20);
  const x = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < x.length; i++) x[i] = a * Math.sin((2 * Math.PI * freq * i) / sr);
  return x;
}

// Ruido con golpes fuertes, reproducible
function loudMusic(seconds, sr = SR) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const n = Math.round(seconds * sr);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const hit = i % 12000 < 300 ? 2.5 : 0.4;
    l[i] = rnd() * hit;
    r[i] = rnd() * hit * 0.8;
  }
  return [l, r];
}

// Carga el worklet (una vez) con los globales mínimos de AudioWorkletGlobalScope
let loading = null;
const loadWorklet = () => (loading ??= importWorklet());
async function importWorklet() {
  const processors = {};
  globalThis.sampleRate = SR;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = { postMessage: (m) => (this.lastMessage = m), onmessage: null };
    }
  };
  globalThis.registerProcessor = (name, cls) => (processors[name] = cls);
  const code = await readFile(new URL('../public/worklets/master-processor.js', import.meta.url), 'utf8');
  await import(`data:text/javascript,${encodeURIComponent(code)}`);
  return processors;
}

test('LUFS: un seno de 1 kHz a -23 dBFS en los dos canales mide -23 LUFS (EBU Tech 3341)', () => {
  const x = sine(1000, -23, 20);
  const m = measureLoudness([x, x], SR);
  assert.ok(Math.abs(m.integrated - -23) < 0.1, `integrada ${m.integrated}`);
  assert.ok(Math.abs(m.shortTermMax - -23) < 0.1, `corto plazo ${m.shortTermMax}`);
  assert.ok(Math.abs(m.peakDb - -23) < 0.01);
});

test('LUFS: la puerta relativa ignora los silencios y las partes muy flojas', () => {
  const loud = sine(1000, -20, 10);
  const quiet = sine(1000, -50, 10);
  const x = new Float32Array(loud.length * 2 + SR * 5);
  x.set(loud, 0);
  x.set(quiet, loud.length + SR * 5);
  const m = measureLoudness([x, x], SR);
  assert.ok(Math.abs(m.integrated - -20) < 0.2, `integrada ${m.integrated}`);
});

test('limitador: ninguna muestra pasa del techo y la señal sale alineada', () => {
  const [l, r] = loudMusic(3);
  const { channels, minGain } = limitChannels([l, r], SR, { gain: 6, ceiling: -1, release: 100 });
  const ceil = Math.pow(10, -1 / 20);
  for (const c of channels) for (const v of c) assert.ok(Math.abs(v) <= ceil + 1e-7);
  assert.ok(minGain < 0.5);
  assert.equal(channels[0].length, l.length);
});

test('limitador: por debajo del techo la señal no cambia (ni se retrasa)', () => {
  const x = sine(440, -12, 1);
  const { channels } = limitChannels([x, x], SR, { gain: 0, ceiling: -1, release: 100 });
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(channels[0][i] - x[i]) < 1e-6);
});

test('limitador: el bypass deja pasar picos por encima de 0 dB', () => {
  const x = sine(440, 3, 0.5);
  const { channels } = limitChannels([x, x], SR, { gain: 0, ceiling: -1, bypass: true });
  assert.ok(Math.max(...channels[0]) > 1.3);
});

test('el limitador del worklet es idéntico al de src', async () => {
  const { 'limiter-processor': Limiter } = await loadWorklet();
  const params = { gain: 9, ceiling: -0.5, release: 80, bypass: false };
  const node = new Limiter({ processorOptions: params });
  const core = new LimiterCore(SR, 2);
  core.setParams(params);
  core.settle();
  const [l, r] = loudMusic(1);
  for (let pos = 0; pos + 128 <= l.length; pos += 128) {
    const inp = [l.subarray(pos, pos + 128), r.subarray(pos, pos + 128)];
    const a = [new Float32Array(128), new Float32Array(128)];
    const b = [new Float32Array(128), new Float32Array(128)];
    node.process([inp], [a]);
    core.process(inp, b, 128);
    for (let c = 0; c < 2; c++) for (let i = 0; i < 128; i++) assert.equal(a[c][i], b[c][i]);
  }
  assert.equal(node.core.L, limiterLatencySamples(SR));
});

test('el medidor del worklet da la misma integrada que la medida offline', async () => {
  const { 'loudness-processor': Meter } = await loadWorklet();
  const node = new Meter({ processorOptions: kWeighting(SR) });
  const [l, r] = loudMusic(8);
  for (let pos = 0; pos + 128 <= l.length; pos += 128) {
    node.process([[l.subarray(pos, pos + 128), r.subarray(pos, pos + 128)]]);
  }
  const live = node.lastMessage;
  const offline = measureLoudness([l, r], SR);
  assert.equal(live.type, 'loudness');
  assert.ok(Math.abs(live.integrated - offline.integrated) < 0.2, `${live.integrated} vs ${offline.integrated}`);
});

test('«Igualar volumen» deja la mezcla en el objetivo de LUFS', async () => {
  const { matchLoudness } = await import('../src/audio/master/autoLoudness.js');
  const [l, r] = loudMusic(6);
  for (const c of [l, r]) for (let i = 0; i < c.length; i++) c[i] *= 0.1; // mezcla floja
  const result = await matchLoudness({ channels: [l, r], sampleRate: SR }, null, -14);
  assert.ok(result.reached);
  assert.ok(Math.abs(result.integrated - -14) < 0.3, `integrada ${result.integrated}`);
  assert.ok(result.patch.limiter.params.gain > 0);
  assert.equal(result.patch.outputDb, 0);
});

test('deshacer recupera también los ajustes del máster', async () => {
  const { emptyHistory, recordHistory, undoState, redoState } = await import('../src/state/history.js');
  const { DEFAULT_MASTER } = await import('../src/audio/master/masterDefaults.js');
  const before = { tracks: [], master: DEFAULT_MASTER, history: emptyHistory };
  const changed = { ...before, master: { ...DEFAULT_MASTER, outputDb: -6 } };
  const after = recordHistory(before, changed, { type: 'SET_MASTER' });
  assert.equal(after.history.past.length, 1);
  const undone = undoState(after);
  assert.equal(undone.master.outputDb, 0);
  assert.equal(redoState(undone).master.outputDb, -6);
});

test('el productor IA puede ajustar el máster y la sala de cada pista (un solo paso)', async () => {
  const { applyMixTool, projectContext } = await import('../src/assistant/protocol.js');
  const state = { bpm: 100, tracks: [{ id: 'v', name: 'Voz 1', kind: 'voice', clips: [], effects: null }], master: undefined };
  const actions = [];
  const result = applyMixTool(
    state,
    { changes: [{ trackId: 'v', reverbSend: 0.2 }], master: { limiter: { params: { gain: 4 } }, glue: { bypass: false }, outputDb: -1 } },
    (a) => actions.push(a),
  );
  assert.equal(actions.length, 2);
  assert.equal(actions[0].patch.reverbSend, 0.2);
  assert.deepEqual(actions[1].patch, { outputDb: -1, glue: { bypass: false }, limiter: { params: { gain: 4 } } });
  assert.deepEqual(actions[1].meta, { history: 'merge' });
  assert.equal(result.at(-1).track, 'Máster');
  // Fuera de rango: se lleva al límite (24 dB) y se avisa en el resumen
  const clamped = applyMixTool(state, { master: { limiter: { params: { gain: 40 } } } }, () => {});
  assert.ok(clamped.at(-1).changes.some((s) => /ajustado a 24/.test(s)));
  assert.throws(() => applyMixTool(state, { master: { limiter: { params: { gain: 'mucho' } } } }, () => {}));
  assert.throws(() => applyMixTool(state, { master: { reverb: { bypass: true } } }, () => {}));
  const ctx = projectContext(state);
  assert.equal(ctx.master.limiter.params.ceiling, -1);
  assert.equal(ctx.tracks[0].reverbSend, 0);
});
