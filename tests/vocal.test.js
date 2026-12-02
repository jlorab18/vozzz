// Dinámica de la voz (public/worklets/vocal-processor.js): compresor, puerta y
// de-esser hacen lo que dicen sus parámetros, y no tocan lo que no deben.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SR, loadProcessors, run, voice } from './helpers/worklet.js';

const P = await loadProcessors('vocal-processor.js');
const db = (x) => 20 * Math.log10(x);
const tone = (f, dbfs, seconds) => {
  const a = Math.pow(10, dbfs / 20);
  return Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));
};
const peak = (x, from = 0, to = x.length) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
};
const rms = (x, from = 0, to = x.length) => {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return Math.sqrt(e / (to - from));
};

test('compresor: 10 dB por encima del umbral a 4:1 deja 2,5 dB (reduce 7,5 dB)', () => {
  const c = new P['compressor-processor']({ processorOptions: { threshold: -20, ratio: 4, attack: 1, release: 100, knee: 0, makeup: 0 } });
  const y = run(c, tone(1000, -10, 1));
  const out = db(peak(y, SR * 0.5));
  assert.ok(Math.abs(out - -17.5) < 0.7, `salida ${out.toFixed(2)} dBFS`);
  const gr = c.messages.filter((m) => m.type === 'info').at(-1).gr;
  assert.ok(Math.abs(gr - -7.5) < 0.7, `medidor ${gr.toFixed(2)} dB`);
});

test('compresor: por debajo del umbral no cambia nada; makeup sube lo indicado', () => {
  const quiet = tone(1000, -30, 0.5);
  const c = new P['compressor-processor']({ processorOptions: { threshold: -20, ratio: 4, attack: 1, release: 100, knee: 0, makeup: 6 } });
  const y = run(c, quiet);
  assert.ok(Math.abs(db(peak(y, SR * 0.25)) - -24) < 0.2);
});

test('puerta: cierra el ruido entre frases y deja la voz intacta', () => {
  const sr = SR;
  const x = voice(2, () => 220, { amp: (t) => (t > 0.5 && t < 1.5 ? 0.3 : 0), breath: 0 });
  let s = 11;
  for (let i = 0; i < x.length; i++) x[i] += 0.001 * (((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1); // -60 dBFS
  const g = new P['gate-processor']({ processorOptions: { threshold: -45, range: -40, attack: 2, hold: 60, release: 100 } });
  const y = run(g, x);
  const noiseIn = rms(x, 0.1 * sr, 0.45 * sr);
  const noiseOut = rms(y, 0.1 * sr, 0.45 * sr);
  assert.ok(db(noiseOut / noiseIn) < -35, `ruido ${db(noiseOut / noiseIn).toFixed(1)} dB`);
  const voiceDiff = db(rms(y, 0.7 * sr, 1.4 * sr) / rms(x, 0.7 * sr, 1.4 * sr));
  assert.ok(Math.abs(voiceDiff) < 0.1, `voz ${voiceDiff.toFixed(2)} dB`);
});

test('de-esser: baja la «s» (8 kHz) y no toca la voz (1 kHz)', () => {
  const opts = { processorOptions: { freq: 6500, threshold: -28, amount: 8 } };
  const v = run(new P['deesser-processor'](opts), tone(1000, -10, 0.5));
  assert.ok(Math.abs(db(peak(v, SR * 0.25)) - -10) < 0.5, 'la voz cambia');
  const s = run(new P['deesser-processor'](opts), tone(8000, -10, 0.5));
  const red = db(peak(s, SR * 0.25)) - -10;
  assert.ok(red < -5 && red > -9, `sibilancia ${red.toFixed(1)} dB`);
});

test('bypass de los tres: la señal sale idéntica', () => {
  const x = voice(0.5, () => 200);
  for (const name of ['compressor-processor', 'gate-processor', 'deesser-processor']) {
    const y = run(new P[name]({ processorOptions: { bypass: true } }), x);
    for (let i = 0; i < x.length; i++) assert.ok(Math.abs(y[i] - x[i]) < 1e-6, name);
  }
});
