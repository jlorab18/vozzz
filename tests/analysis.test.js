// EQ inteligente, notas cantadas (editor de afinación), Reference Studio y
// Auto Vocal Mix, medidos con señales sintéticas de las que se sabe la respuesta.

import test from 'node:test';
import assert from 'node:assert/strict';
import { THIRD_OCTAVES, VOCAL_TARGET, diagnoseVoice, eqFromDiagnosis, longTermSpectrum } from '../src/audio/analysis/spectrum.js';
import { segmentNotes, shiftCurve, trackPitch, nearestInScale } from '../src/audio/analysis/pitch.js';
import { compareProfiles, mixProfile } from '../src/audio/analysis/profile.js';
import { autoMixVolume, autoVocalChain } from '../src/audio/analysis/autoMix.js';
import { SR, cents, loadProcessors, pitchTrack, run, voice } from './helpers/worklet.js';

// Ruido «de voz» con la forma de VOCAL_TARGET + `tweak(f)` dB (muchos senos de fase aleatoria)
function shapedNoise(seconds, sr, tweak = () => 0, extra = []) {
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const parts = [];
  for (const fc of THIRD_OCTAVES) {
    if (fc * 1.12 > sr / 2) continue;
    for (let k = 0; k < 24; k++) {
      const f = fc * Math.pow(2, (k / 24 - 0.5) / 3);
      const amp = Math.pow(10, (VOCAL_TARGET[fc] + tweak(f)) / 20) / Math.sqrt(24);
      parts.push([f, amp, rnd() * 2 * Math.PI]);
    }
  }
  parts.push(...extra);
  for (const [f, a, p] of parts) {
    const w = (2 * Math.PI * f) / sr;
    for (let i = 0; i < n; i++) x[i] += a * Math.sin(w * i + p);
  }
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) x[i] *= 0.3 / peak;
  return x;
}
const SR2 = 32000;

test('EQ inteligente: una voz con la curva de referencia no tiene problemas', () => {
  const d = diagnoseVoice(longTermSpectrum(shapedNoise(2, SR2), SR2));
  assert.deepEqual(d.issues.map((i) => i.id), []);
  assert.equal(d.resonances.length, 0);
});

test('EQ inteligente: detecta barro, falta de presencia y una resonancia, y los corrige', () => {
  const bump = (f) => (f > 230 && f < 420 ? 7 : f > 2600 && f < 5000 ? -7 : 0);
  const x = shapedNoise(2, SR2, bump, [[1800, 0.6, 0]]);
  const d = diagnoseVoice(longTermSpectrum(x, SR2));
  const ids = d.issues.map((i) => i.id);
  assert.ok(ids.includes('mud'), `problemas: ${ids}`);
  assert.ok(ids.includes('presence'), `problemas: ${ids}`);
  assert.ok(d.resonances.some((r) => Math.abs(r.freq - 1800) < 60), JSON.stringify(d.resonances));
  const { params, changes } = eqFromDiagnosis(d);
  const cuts = ['b1', 'b2', 'b3'].map((b) => ({ f: params[`${b}Freq`], g: params[`${b}Gain`] }));
  assert.ok(cuts.some((c) => c.f >= 230 && c.f <= 420 && c.g < -2), JSON.stringify(cuts));
  assert.ok(cuts.some((c) => Math.abs(c.f - 1800) < 60 && c.g < -2), JSON.stringify(cuts));
  assert.ok(params.mid > 1 && params.midFreq >= 2500, `presencia ${params.mid} en ${params.midFreq}`);
  assert.ok(changes.length >= 3);
});

test('EQ inteligente: los armónicos de una nota larga no se toman por resonancias', () => {
  const x = voice(2, () => 220);
  const spec = longTermSpectrum(x, SR);
  assert.equal(diagnoseVoice(spec, { f0: 220, f0s: [220] }).resonances.length, 0);
});

test('notas: detecta La3, Do4 y Mi4 con sus tiempos', () => {
  const f = (t) => (t < 0.5 ? 220 : t < 1 ? 261.63 : 329.63);
  const x = voice(1.6, f, { amp: (t) => (t > 1.0 && t < 1.1 ? 0 : 0.3) });
  const notes = segmentNotes(trackPitch(x, SR));
  assert.equal(notes.length, 3, JSON.stringify(notes.map((n) => [n.start.toFixed(2), n.end.toFixed(2), n.midi.toFixed(2)])));
  [57, 60, 64].forEach((m, i) => assert.ok(Math.abs(notes[i].midi - m) < 0.1, `nota ${i}: ${notes[i].midi}`));
  assert.ok(Math.abs(notes[1].start - 0.5) < 0.05 && Math.abs(notes[2].start - 1.1) < 0.05);
  // Do menor: 61,4 (entre Do# y Re) va a Re, la nota de la escala más cercana
  assert.equal(nearestInScale(61.4, [true, false, true, true, false, true, false, true, true, false, true, false]), 62);
});

test('editor de afinación: el autotune en modo curva lleva cada nota a donde se pide', async () => {
  const Proc = (await loadProcessors('autotune-processor.js'))['autotune-processor'];
  const x = voice(2, (t) => (t < 1 ? 220 * Math.pow(2, 40 / 1200) : 261.63 * Math.pow(2, -30 / 1200)));
  const notes = [{ start: 0, end: 1, shift: -0.4 }, { start: 1, end: 2, shift: 2.3 }]; // La3 afinado; Do4-30c -> Re4
  const curve = shiftCurve(notes, x.length, SR);
  const p = new Proc({ processorOptions: { mask: new Array(12).fill(true), speed: 0, amount: 1, bypass: false, curve } });
  const y = run(p, x);
  const lat = p.latency / SR;
  const track = pitchTrack(y).filter((q) => q.f > 0).map((q) => ({ t: q.t - lat, f: q.f }));
  const first = track.filter((q) => q.t > 0.2 && q.t < 0.9).map((q) => cents(q.f, 220));
  const second = track.filter((q) => q.t > 1.2 && q.t < 1.9).map((q) => cents(q.f, 293.66));
  assert.ok(Math.max(...first.map(Math.abs)) < 4, `La3 ${Math.max(...first.map(Math.abs)).toFixed(1)} c`);
  assert.ok(Math.max(...second.map(Math.abs)) < 4, `Re4 ${Math.max(...second.map(Math.abs)).toFixed(1)} c`);
});

test('curva de corrección: escalones suaves y cero fuera de las notas', () => {
  const c = shiftCurve([{ start: 0.5, end: 1, shift: 2 }], SR * 2, SR);
  const at = (t) => c[Math.round((t * SR) / 256)];
  assert.equal(at(0.2), 0);
  assert.ok(Math.abs(at(0.75) - 2) < 1e-6);
  assert.ok(at(0.5) > 0 && at(0.5) < 2);
  assert.equal(at(1.5), 0);
});

test('Reference Studio: sonoridad, anchura y balance, con consejos', () => {
  const n = SR * 4;
  let seed = 9;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const mono = Float32Array.from({ length: n }, () => rnd() * 0.1);
  const wideL = Float32Array.from({ length: n }, () => rnd() * 0.3);
  const wideR = Float32Array.from({ length: n }, () => rnd() * 0.3);
  // Referencia: más fuerte, ancha y con más graves (un seno de 80 Hz)
  for (let i = 0; i < n; i++) {
    const b = 0.4 * Math.sin((2 * Math.PI * 80 * i) / SR);
    wideL[i] += b;
    wideR[i] += b;
  }
  const mine = mixProfile([mono, mono], SR);
  const ref = mixProfile([wideL, wideR], SR);
  assert.ok(mine.width < -40, `mono: ${mine.width}`);
  assert.ok(ref.width > -10, `ancha: ${ref.width}`);
  assert.equal(mine.correlation, 1);
  const cmp = compareProfiles(mine, ref);
  const ids = cmp.advice.map((a) => a.id);
  assert.ok(ids.includes('loud') && ids.includes('width') && ids.includes('tone-bass'), ids.join(','));
  assert.ok(cmp.metrics.find((m) => m.id === 'lufs').diff < -5);
});

test('Auto Vocal Mix: cadena coherente con las medidas y el estilo', () => {
  const voiceMeasures = {
    activeRmsDb: -22, peakDb: -4, noiseFloorDb: -55, p10Db: -30, p90Db: -18,
    sibilance: { meanDb: -12, peakDb: -6 },
    pitch: { withinTwentyCentsPct: 48 },
    eq: { params: { lowCut: 120, b1Freq: 300, b1Gain: -3 }, changes: ['Corte de graves a 120 Hz'] },
  };
  const base = { key: { key: 9, scale: 'minor', confidence: 0.8 } };
  const r = autoVocalChain(voiceMeasures, base, { bpm: 100, style: 'dancehall' });
  const e = r.effects;
  assert.equal(e.gate.bypass, false);
  assert.ok(e.gate.params.threshold > -55 + 6 && e.gate.params.threshold < -30 + 4, `puerta ${e.gate.params.threshold}`);
  assert.equal(e.autotune.bypass, false);
  assert.equal(e.autotune.params.key, 9);
  assert.equal(e.compressor.params.ratio, 5);
  assert.equal(e.eq.params.b1Gain, -3);
  assert.equal(e.deesser.bypass, false);
  assert.equal(e.fx.params.time, 300); // corchea a 100 BPM
  assert.equal(e.fx.params.pingpong, true);
  assert.ok(r.notes.length >= 6);
  // Natural con buena afinación y sin ruido: sin autotune ni puerta
  const clean = autoVocalChain({ ...voiceMeasures, noiseFloorDb: null, pitch: { withinTwentyCentsPct: 92 } }, base, { bpm: 90, style: 'natural' });
  assert.equal(clean.effects.autotune.bypass, true);
  assert.equal(clean.effects.gate.bypass, true);
  assert.equal(clean.effects.fx.bypass, true);
  // Sin «s» que destaquen: el de-esser no se enciende (no recortaría brillo a lo tonto)
  const soft = autoVocalChain({ ...voiceMeasures, sibilance: { meanDb: -28, peakDb: -22 } }, base, { bpm: 100, style: 'dancehall' });
  assert.equal(soft.effects.deesser.bypass, true);
  // Con «s»: el umbral queda por encima del nivel medio de agudos
  const hfMean = voiceMeasures.activeRmsDb + voiceMeasures.sibilance.meanDb + 9;
  assert.ok(e.deesser.params.threshold >= hfMean + 4, `umbral ${e.deesser.params.threshold}`);
  assert.equal(autoMixVolume(-20, -14, -2, 0), 4);
  assert.equal(autoMixVolume(-10, -14, -2, 1), -5);
});
