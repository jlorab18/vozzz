// Utilidades para probar los AudioWorklets de public/worklets en Node:
// carga un archivo con los globales mínimos de AudioWorkletGlobalScope, lo hace
// sonar por bloques de 128 muestras y genera/mide voces sintéticas.

import { readFile } from 'node:fs/promises';

export const SR = 48000;
const cache = new Map();

export async function loadProcessors(file, sr = SR) {
  const key = `${file}@${sr}`;
  if (cache.has(key)) return cache.get(key);
  const processors = {};
  globalThis.sampleRate = sr;
  globalThis.currentFrame = 0;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.messages = [];
      this.port = { postMessage: (m) => this.messages.push(m), onmessage: null };
    }
  };
  globalThis.registerProcessor = (name, cls) => (processors[name] = cls);
  const code = await readFile(new URL(`../../public/worklets/${file}`, import.meta.url), 'utf8');
  // Un sufijo distinto por frecuencia de muestreo: el módulo lee sampleRate al cargarse
  await import(`data:text/javascript,${encodeURIComponent(`${code}\n//${sr}`)}`);
  cache.set(key, processors);
  return processors;
}

// Procesa `input` (Float32Array mono) y devuelve la salida mono
export function run(processor, input, { onBlock } = {}) {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 128) {
    const n = Math.min(128, input.length - i);
    const x = new Float32Array(128);
    x.set(input.subarray(i, i + n));
    const y = new Float32Array(128);
    onBlock?.(i);
    processor.process([[x]], [[y]]);
    out.set(y.subarray(0, n), i);
  }
  return out;
}

export const send = (processor, data) => processor.port.onmessage?.({ data });

// Voz sintética: tren de pulsos glotales (armónicos con caída) por tres
// formantes, con un poco de jitter y de ruido de aire.
// freq(t) en Hz; amp(t) opcional.
export function voice(seconds, freq, { amp = () => 0.3, sr = SR, seed = 7, breath = 0.01 } = {}) {
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  let phase = 0;
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = freq(t) * (1 + 0.002 * rnd());
    phase += f / sr;
    phase -= Math.floor(phase);
    // Pulso glotal: diente de sierra suavizado (rico en armónicos)
    x[i] = (phase < 0.6 ? Math.sin((Math.PI * phase) / 0.6) ** 2 : 0) - 0.4 + breath * rnd();
  }
  // Formantes de una «a»
  let y = new Float32Array(n);
  for (const [fc, bw, g] of [[750, 90, 1], [1200, 110, 0.6], [2600, 160, 0.3]]) {
    const r = Math.exp((-Math.PI * bw) / sr);
    const a1 = -2 * r * Math.cos((2 * Math.PI * fc) / sr);
    const a2 = r * r;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < n; i++) {
      const v = (1 - r) * x[i] - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = v;
      y[i] += g * v;
    }
  }
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) y[i] = (y[i] / peak) * amp(i / sr);
  return y;
}

// Medidor de tono independiente del worklet: YIN a frecuencia completa,
// ventanas de 40 ms. Devuelve [{ t, f }] (f = 0 si no hay tono claro).
export function pitchTrack(x, { sr = SR, hop = 480, minF = 70, maxF = 1100, win = 0.04 } = {}) {
  const W = Math.round(win * sr);
  const tMax = Math.ceil(sr / minF);
  const tMin = Math.floor(sr / maxF);
  const d = new Float64Array(tMax + 2);
  const out = [];
  for (let s = 0; s + W + tMax + 2 < x.length; s += hop) {
    let run = 0;
    let found = -1;
    d[0] = 1;
    for (let tau = 1; tau <= tMax + 1; tau++) {
      let acc = 0;
      for (let j = 0; j < W; j++) {
        const v = x[s + j] - x[s + j + tau];
        acc += v * v;
      }
      run += acc;
      d[tau] = run > 0 ? (acc * tau) / run : 1;
    }
    for (let tau = tMin + 1; tau < tMax; tau++) {
      if (d[tau] < 0.12 && d[tau] <= d[tau - 1] && d[tau] <= d[tau + 1]) {
        found = tau;
        break;
      }
    }
    let f = 0;
    if (found > 0) {
      const a = d[found - 1];
      const b = d[found];
      const c = d[found + 1];
      const den = a - 2 * b + c;
      const tf = found + (den ? (0.5 * (a - c)) / den : 0);
      f = sr / tf;
    }
    out.push({ t: (s + W / 2) / sr, f });
  }
  return out;
}

export const cents = (f, ref) => 1200 * Math.log2(f / ref);
export const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// RMS en ventanas (para ver si el volumen tiembla)
export function rmsTrack(x, { sr = SR, win = 0.02 } = {}) {
  const W = Math.round(win * sr);
  const out = [];
  for (let s = 0; s + W <= x.length; s += W) {
    let e = 0;
    for (let j = 0; j < W; j++) e += x[s + j] * x[s + j];
    out.push(Math.sqrt(e / W));
  }
  return out;
}

export function stats(values) {
  const v = values.filter(Number.isFinite);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return { mean, sd, min: Math.min(...v), max: Math.max(...v), n: v.length };
}
