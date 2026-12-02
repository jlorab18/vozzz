// Tono cantado nota a nota (para el editor de afinación). Sin dependencias del
// navegador.
//
//   trackPitch(x, sr)        curva de tono: { hop, midi: Float32Array (NaN = sin tono), db }
//   segmentNotes(track)      notas: [{ id, start, end, midi, i0, i1 }]
//   shiftCurve(notes, …)     semitonos de corrección cada `hop` muestras, con
//                            transiciones suaves (la usa el autotune en modo «curva»)

const MIN_F = 70;
const MAX_F = 1000;
const THRESHOLD = 0.15;

/**
 * YIN cada `hopS` segundos sobre la señal diezmada a ~12 kHz.
 * Devuelve { hop (s), midi: Float32Array, db: Float32Array, f0Median }
 */
export function trackPitch(x, sr, { hopS = 0.01 } = {}) {
  const d = Math.max(1, Math.round(sr / 12000));
  const dsr = sr / d;
  const n = Math.floor(x.length / d);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < d; k++) s += x[i * d + k];
    y[i] = s / d;
  }
  const W = Math.round(0.025 * dsr);
  const tauMax = Math.ceil(dsr / MIN_F);
  const tauMin = Math.floor(dsr / MAX_F);
  const hop = Math.max(1, Math.round(hopS * dsr));
  const frames = Math.max(0, Math.floor((n - W - tauMax - 1) / hop) + 1);
  const midi = new Float32Array(frames).fill(NaN);
  const db = new Float32Array(frames);
  const diff = new Float64Array(tauMax + 2);
  let loudest = -200;
  for (let f = 0; f < frames; f++) {
    const s = f * hop;
    let e = 0;
    for (let j = 0; j < W; j++) e += y[s + j] * y[s + j];
    db[f] = e > 0 ? 10 * Math.log10(e / W) : -200;
    loudest = Math.max(loudest, db[f]);
  }
  const gate = Math.max(-60, loudest - 40);
  for (let f = 0; f < frames; f++) {
    if (db[f] < gate) continue;
    const s = f * hop;
    let running = 0;
    diff[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let acc = 0;
      for (let j = 0; j < W; j++) {
        const v = y[s + j] - y[s + j + tau];
        acc += v * v;
      }
      running += acc;
      diff[tau] = running > 0 ? (acc * tau) / running : 1;
      if (tau > tauMin + 1 && diff[tau - 1] < THRESHOLD && diff[tau - 1] <= diff[tau]) {
        const t = tau - 1;
        const a = diff[t - 1];
        const b = diff[t];
        const c = diff[t + 1];
        const den = a - 2 * b + c;
        const tf = t + (den ? (0.5 * (a - c)) / den : 0);
        midi[f] = 69 + 12 * Math.log2(dsr / tf / 440);
        break;
      }
    }
  }
  const voiced = [...midi].filter(Number.isFinite).sort((a, b) => a - b);
  const f0Median = voiced.length ? 440 * Math.pow(2, (voiced[voiced.length >> 1] - 69) / 12) : 0;
  // Centro de cada ventana de análisis
  return { hop: hop / dsr, offset: W / 2 / dsr, midi, db, f0Median };
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Notas: tramos con tono continuo. Un hueco de hasta `gap` s sin tono no corta
 * la nota; un cambio de más de `split` semitonos sostenido 3 ventanas, sí.
 * Las notas de menos de `minLen` s se descartan.
 */
export function segmentNotes(track, { gap = 0.03, split = 0.7, minLen = 0.07 } = {}) {
  const { midi, hop, offset = 0 } = track;
  const maxGap = Math.max(1, Math.round(gap / hop));
  const notes = [];
  let cur = null;
  let missing = 0;
  let away = 0;
  const close = (endIndex) => {
    if (cur && (endIndex - cur.i0 + 1) * hop >= minLen) {
      const vals = [];
      for (let i = cur.i0; i <= endIndex; i++) if (Number.isFinite(midi[i])) vals.push(midi[i]);
      notes.push({ i0: cur.i0, i1: endIndex, midi: median(vals) });
    }
    cur = null;
    away = 0;
  };
  for (let i = 0; i < midi.length; i++) {
    const m = midi[i];
    if (!Number.isFinite(m)) {
      if (cur && ++missing > maxGap) close(i - missing);
      continue;
    }
    missing = 0;
    if (!cur) {
      cur = { i0: i, vals: [m] };
      continue;
    }
    const ref = median(cur.vals.slice(-30));
    if (Math.abs(m - ref) > split) {
      if (++away >= 3) {
        const start = i - away + 1;
        close(start - 1);
        cur = { i0: start, vals: [] };
        for (let k = start; k <= i; k++) if (Number.isFinite(midi[k])) cur.vals.push(midi[k]);
      }
    } else {
      away = 0;
      cur.vals.push(m);
    }
  }
  if (cur) close(midi.length - 1 - missing);
  return notes.map((n, k) => ({
    id: `n${k}`,
    i0: n.i0,
    i1: n.i1,
    start: n.i0 * hop + offset - hop / 2,
    end: n.i1 * hop + offset + hop / 2,
    midi: n.midi,
  }));
}

/**
 * Curva de corrección: `shift` semitonos (de cada nota) cada `hop` muestras
 * en `length` muestras, suavizada `smoothS` s en los cambios.
 * notes: [{ start, end, shift }] (segundos desde el inicio del audio).
 */
export function shiftCurve(notes, length, sr, { hop = 256, smoothS = 0.03 } = {}) {
  const count = Math.ceil(length / hop) + 1;
  const step = new Float32Array(count);
  for (const n of notes) {
    if (!n.shift) continue;
    const a = Math.max(0, Math.floor((n.start * sr) / hop));
    const b = Math.min(count - 1, Math.ceil((n.end * sr) / hop));
    for (let i = a; i <= b; i++) step[i] = n.shift;
  }
  // Media móvil: transiciones de ~smoothS entre notas (sin saltos de tono)
  const w = Math.max(1, Math.round((smoothS * sr) / hop));
  const out = new Float32Array(count);
  let acc = 0;
  for (let i = 0; i < count + w; i++) {
    if (i < count) acc += step[i];
    if (i - w >= 0 && i - w < count) acc -= step[i - w];
    const center = i - Math.floor(w / 2);
    if (center >= 0 && center < count) out[center] = acc / w;
  }
  return out;
}

// Nota de la escala más cercana (mask: 12 booleanos, 0 = Do)
export function nearestInScale(midi, mask) {
  const r = Math.round(midi);
  for (let k = 0; k <= 6; k++) {
    const cands = k === 0 ? [r] : [r - k, r + k].sort((a, b) => Math.abs(midi - a) - Math.abs(midi - b));
    for (const m of cands) if (mask[((m % 12) + 12) % 12]) return m;
  }
  return r;
}
