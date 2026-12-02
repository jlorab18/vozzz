// Espectro medio de una grabación y diagnóstico de EQ de la voz.
// Sin dependencias del navegador (se prueba en Node con señales sintéticas).
//
//   longTermSpectrum(x, sr)     potencia media por bin en los tramos que suenan
//   bandLevels(spec)            nivel por tercio de octava (dB)
//   findResonances(spec, f0s)   picos estrechos (resonancias de sala o del micro)
//   diagnoseVoice(spec, opts)   problemas: barro, caja, nasal, dureza, presencia…
//   eqFromDiagnosis(diag)       ajustes del bloque EQ que los corrigen

import { addPowerSpectrum } from './fft.js';

export const THIRD_OCTAVES = [
  31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000,
  6300, 8000, 10000, 12500, 16000,
];

// Curva orientativa de una voz principal bien grabada y mezclada (nivel por
// tercio de octava, dB relativos): cuerpo en 200–500 Hz y caída suave de unos
// 3 dB por octava hacia los agudos. Solo importa la forma, no el nivel.
export const VOCAL_TARGET = {
  31.5: -36, 40: -31, 50: -26, 63: -21, 80: -16, 100: -12, 125: -8, 160: -4, 200: -2, 250: -0.5, 315: 0, 400: 0, 500: -0.5,
  630: -1.5, 800: -2.5, 1000: -3.5, 1250: -4.5, 1600: -5.5, 2000: -6.5, 2500: -7.5, 3150: -8.5, 4000: -9.5, 5000: -11,
  6300: -13, 8000: -15, 10000: -18, 12500: -21, 16000: -26,
};

const dbPow = (p) => (p > 1e-20 ? 10 * Math.log10(p) : -200);

/**
 * Potencia media por bin de las ventanas que suenan (las más flojas que el
 * pico - 30 dB, o por debajo de -65 dBFS, no cuentan: silencios y respiraciones).
 * Devuelve { power: Float64Array(n/2+1), n, sr, frames } o null si no suena.
 */
export function longTermSpectrum(x, sr, { n = 4096, maxFrames = 500 } = {}) {
  const hop = n / 2;
  const count = Math.floor((x.length - n) / hop) + 1;
  if (count < 1) return null;
  const levels = new Float64Array(count);
  let loudest = -200;
  for (let f = 0; f < count; f++) {
    let e = 0;
    const s = f * hop;
    for (let i = s; i < s + n; i += 4) e += x[i] * x[i];
    levels[f] = dbPow(e / (n / 4));
    loudest = Math.max(loudest, levels[f]);
  }
  const gate = Math.max(-65, loudest - 30);
  const active = [];
  for (let f = 0; f < count; f++) if (levels[f] > gate) active.push(f);
  if (!active.length) return null;
  const step = Math.max(1, active.length / maxFrames);
  const power = new Float64Array(n / 2 + 1);
  const scratch = { re: new Float64Array(n), im: new Float64Array(n) };
  let used = 0;
  for (let k = 0; k < active.length; k += step) {
    addPowerSpectrum(x, active[Math.floor(k)] * hop, n, power, scratch);
    used++;
  }
  for (let k = 0; k < power.length; k++) power[k] /= used;
  return { power, n, sr, frames: used };
}

const binOf = (spec, f) => (f * spec.n) / spec.sr;

// Suma de potencia entre dos frecuencias
function bandPower(spec, lo, hi) {
  const a = Math.max(1, Math.ceil(binOf(spec, lo)));
  const b = Math.min(spec.power.length - 1, Math.floor(binOf(spec, hi)));
  let p = 0;
  for (let k = a; k <= b; k++) p += spec.power[k];
  // Bandas más estrechas que un bin: el bin más cercano, proporcional
  if (b < a) p = spec.power[Math.min(spec.power.length - 1, Math.round(binOf(spec, (lo + hi) / 2)))] * ((hi - lo) / (spec.sr / spec.n));
  return p;
}

// Nivel (dB) por tercio de octava: { [centro]: dB }
export function bandLevels(spec) {
  const out = {};
  const edge = Math.pow(2, 1 / 6);
  for (const fc of THIRD_OCTAVES) {
    if (fc * edge > spec.sr / 2) continue;
    out[fc] = dbPow(bandPower(spec, fc / edge, fc * edge));
  }
  return out;
}

// Densidad media (dB) en ±1/(2·fraction) de octava alrededor de f
function smoothedDensity(spec, f, fraction) {
  const e = Math.pow(2, 1 / (2 * fraction));
  const a = Math.max(1, Math.floor(binOf(spec, f / e)));
  const b = Math.min(spec.power.length - 1, Math.max(a, Math.ceil(binOf(spec, f * e))));
  let p = 0;
  for (let k = a; k <= b; k++) p += spec.power[k];
  return dbPow(p / (b - a + 1));
}

/**
 * Resonancias: picos que sobresalen > minDb de su entorno (curva a 1/12 de
 * octava frente a 1/2 octava), entre 150 Hz y 8 kHz. f0s (opcional): tonos
 * más cantados; se descartan los picos que caen en sus armónicos (en una nota
 * larga los armónicos parecen resonancias, pero no lo son).
 * Devuelve [{ freq, prominenceDb }] de mayor a menor (como mucho 3).
 */
// Densidad media del entorno (1/12 a 1/4 de octava a cada lado), sin el pico
function ringDensity(spec, f) {
  const inner = Math.pow(2, 1 / 12);
  const outer = Math.pow(2, 1 / 4);
  let p = 0;
  let n = 0;
  for (const [lo, hi] of [[f / outer, f / inner], [f * inner, f * outer]]) {
    const a = Math.max(1, Math.floor(binOf(spec, lo)));
    const b = Math.min(spec.power.length - 1, Math.ceil(binOf(spec, hi)));
    for (let k = a; k <= b; k++) {
      p += spec.power[k];
      n++;
    }
  }
  return dbPow(p / Math.max(1, n));
}

// Bin más fuerte a ±1/24 de octava (frecuencia exacta del pico)
function peakFreq(spec, f) {
  const e = Math.pow(2, 1 / 24);
  let best = Math.round(binOf(spec, f));
  for (let k = Math.floor(binOf(spec, f / e)); k <= Math.ceil(binOf(spec, f * e)); k++) if (spec.power[k] > spec.power[best]) best = k;
  return (best * spec.sr) / spec.n;
}

export function findResonances(spec, { f0s = [], minDb = 6 } = {}) {
  const pts = [];
  for (let f = 150; f <= Math.min(8000, spec.sr / 2.2); f *= Math.pow(2, 1 / 48)) {
    pts.push({ f, fine: smoothedDensity(spec, f, 12), wide: ringDensity(spec, f) });
  }
  const peaks = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const prom = p.fine - p.wide;
    if (prom < minDb || p.fine < pts[i - 1].fine || p.fine < pts[i + 1].fine) continue;
    const freq = peakFreq(spec, p.f);
    const harmonic = f0s.some((f0) => {
      const h = Math.round(freq / f0);
      return h >= 1 && Math.abs(freq / (h * f0) - 1) < 0.035;
    });
    if (!harmonic) peaks.push({ freq: Math.round(freq), prominenceDb: Math.round(prom * 10) / 10 });
  }
  peaks.sort((a, b) => b.prominenceDb - a.prominenceDb);
  const kept = [];
  for (const p of peaks) if (!kept.some((k) => Math.abs(Math.log2(k.freq / p.freq)) < 1 / 3)) kept.push(p);
  return kept.slice(0, 3);
}

// Problemas que se buscan: [id, etiqueta, rango de bandas, dirección, umbral dB, Q del corte]
const CHECKS = [
  ['rumble', 'Retumbe por debajo de la voz (golpes, aire acondicionado, pie del micro)', [31.5, 63], 1, 6],
  ['boom', 'Exceso de graves (efecto proximidad: voz «bola»)', [80, 160], 1, 3.5],
  ['mud', 'Barro: graves medios que emborronan la letra', [200, 400], 1, 2.5, 1.2],
  ['box', 'Sonido de «caja» o habitación pequeña', [500, 800], 1, 2.5, 1.4],
  ['nasal', 'Voz nasal', [1000, 1600], 1, 3, 2],
  ['harsh', 'Dureza: agudos medios que cansan el oído', [2500, 5000], 1, 3, 1.8],
  ['presence', 'Falta de presencia: la voz no sale al frente', [2500, 5000], -1, 4],
  ['air', 'Falta de aire y brillo', [8000, 12500], -1, 6],
  ['thin', 'Falta de cuerpo: voz delgada', [125, 250], -1, 6],
  ['sibilance', 'Sibilancia: las «s» destacan demasiado (mejor con de-esser)', [6300, 10000], 1, 4],
];
export const ISSUE_LABELS = Object.fromEntries(CHECKS.map(([id, label]) => [id, label]));

/**
 * Diagnóstico de EQ de una voz.
 * opts.f0 (Hz, tono típico): las comprobaciones de graves ignoran lo que queda
 * por debajo de la voz; opts.f0s: tonos más cantados (para las resonancias).
 * Devuelve { bands: [{ freq, db, diffDb }], issues: [{ id, label, freq, amountDb }], resonances }
 */
export function diagnoseVoice(spec, { f0 = 0, f0s = [] } = {}) {
  const levels = bandLevels(spec);
  const freqs = Object.keys(levels).map(Number);
  // Mismo nivel medio que la curva de referencia en 315 Hz – 2,5 kHz
  const ref = freqs.filter((f) => f >= 315 && f <= 2500);
  const offset = ref.reduce((s, f) => s + levels[f] - VOCAL_TARGET[f], 0) / ref.length;
  const diff = Object.fromEntries(freqs.map((f) => [f, levels[f] - VOCAL_TARGET[f] - offset]));
  const issues = [];
  for (const [id, label, [lo, hi], dir, threshold, q] of CHECKS) {
    let range = freqs.filter((f) => f >= lo && f <= hi);
    // Por debajo del tono de la voz no hay voz: ni «cuerpo» ni «bola» que juzgar
    if ((id === 'thin' || id === 'boom') && f0 > 0) range = range.filter((f) => f >= f0 * 0.9);
    if (!range.length) continue;
    const avg = range.reduce((s, f) => s + diff[f], 0) / range.length;
    if (avg * dir < threshold) continue;
    const worst = range.reduce((a, b) => (diff[b] * dir > diff[a] * dir ? b : a));
    issues.push({ id, label, freq: worst, amountDb: Math.round(Math.abs(avg) * 10) / 10, q });
  }
  const resonances = findResonances(spec, { f0s });
  return {
    bands: freqs.map((f) => ({ freq: f, db: Math.round(levels[f] * 10) / 10, diffDb: Math.round(diff[f] * 10) / 10 })),
    issues,
    resonances,
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * Ajustes del bloque EQ que corrigen el diagnóstico (sobre `base`, los
 * ajustes actuales). Las tres bandas de corrección (b1…b3) se reparten entre
 * los problemas más graves: barro, caja, nasal, dureza y resonancias.
 * Devuelve { params, changes: [texto] }
 */
export function eqFromDiagnosis(diag, base = {}) {
  const p = {
    lowCut: 80, low: 0, mid: 0, midFreq: 1500, high: 0,
    b1Freq: 300, b1Gain: 0, b1Q: 1.4, b2Freq: 1000, b2Gain: 0, b2Q: 1.4, b3Freq: 3500, b3Gain: 0, b3Q: 1.4,
    ...base,
  };
  // Se parte de una EQ neutra: el diagnóstico es de la voz sin efectos
  Object.assign(p, { low: 0, mid: 0, high: 0, b1Gain: 0, b2Gain: 0, b3Gain: 0 });
  const changes = [];
  const has = (id) => diag.issues.find((i) => i.id === id);
  const rumble = has('rumble');
  const boom = has('boom');
  p.lowCut = boom ? 120 : rumble ? 100 : Math.max(80, Math.min(p.lowCut, 100));
  if (rumble || boom) changes.push(`Corte de graves a ${p.lowCut} Hz (${rumble ? 'retumbe' : 'exceso de graves'})`);
  if (boom) {
    p.low = -r1(clamp(boom.amountDb * 0.6, 1, 4));
    changes.push(`Graves ${p.low} dB (voz menos «bola»)`);
  }
  const thin = has('thin');
  if (thin && !boom) {
    p.low = r1(clamp(thin.amountDb * 0.35, 1, 3));
    changes.push(`Graves +${p.low} dB (más cuerpo)`);
  }
  const presence = has('presence');
  if (presence) {
    p.midFreq = clamp(presence.freq, 2500, 5000);
    p.mid = r1(clamp(presence.amountDb * 0.6, 1.5, 4));
    changes.push(`Presencia +${p.mid} dB en ${p.midFreq} Hz`);
  }
  const air = has('air');
  if (air) {
    p.high = r1(clamp(air.amountDb * 0.5, 1.5, 4));
    changes.push(`Aire +${p.high} dB (agudos)`);
  }
  const cuts = [
    ...['mud', 'box', 'nasal', 'harsh'].map(has).filter(Boolean).map((i) => ({ freq: i.freq, gain: -clamp(i.amountDb * 0.7, 1.5, 6), q: i.q, why: i.id })),
    ...diag.resonances.map((r) => ({ freq: r.freq, gain: -clamp(r.prominenceDb * 0.6, 2, 6), q: 5, why: 'resonancia' })),
  ].sort((a, b) => a.gain - b.gain);
  const names = { mud: 'barro', box: 'caja', nasal: 'nasalidad', harsh: 'dureza', resonancia: 'resonancia' };
  cuts.slice(0, 3).forEach((c, i) => {
    const b = `b${i + 1}`;
    p[`${b}Freq`] = Math.round(c.freq);
    p[`${b}Gain`] = r1(c.gain);
    p[`${b}Q`] = c.q;
    changes.push(`Corte ${r1(c.gain)} dB en ${Math.round(c.freq)} Hz (${names[c.why]})`);
  });
  return { params: p, changes };
}
