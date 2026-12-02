// Detección de la tonalidad de una base.
// 1) Cromagrama: FFT por bloques y se suma la energía de cada una de las 12
//    notas (Do, Do#, …), sin importar la octava.
// 2) Se compara con los perfiles de Krumhansl-Kessler de las 24 tonalidades
//    (12 mayores + 12 menores) y gana la de mayor correlación.
// Es una estimación: con bases muy percusivas o modales puede fallar, por eso
// la interfaz la propone pero deja cambiarla.

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const FFT_N = 4096;
const TARGET_SR = 11025;
const F_MIN = 65; // Do2
const F_MAX = 2100;
const MAX_SECONDS = 120;
const BASS_MAX = 260; // Hz: hasta aquí cuenta como bajo
const BASS_WEIGHT = 0.12;

// FFT radix-2 en el sitio (re, im)
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function chroma(buffer) {
  const sr = buffer.sampleRate;
  const step = Math.max(1, Math.floor(sr / TARGET_SR));
  const fs = sr / step;
  const total = Math.min(buffer.length, Math.floor(MAX_SECONDS * sr));
  // Mono y diezmado (media de `step` muestras: filtro paso bajo sencillo)
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const n = Math.floor(total / step);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const ch of chans) for (let k = 0; k < step; k++) s += ch[i * step + k];
    x[i] = s / (step * chans.length);
  }

  // Tabla bin -> nota
  const binPc = new Int8Array(FFT_N / 2).fill(-1);
  for (let k = 1; k < FFT_N / 2; k++) {
    const f = (k * fs) / FFT_N;
    if (f < F_MIN || f > F_MAX) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    // solo bins cerca del centro de una nota (evita repartir ruido)
    if (Math.abs(midi - Math.round(midi)) < 0.35) binPc[k] = ((Math.round(midi) % 12) + 12) % 12;
  }
  const win = new Float32Array(FFT_N);
  for (let i = 0; i < FFT_N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1));

  const bassMax = Math.floor((BASS_MAX * FFT_N) / fs);
  const out = new Float64Array(12);
  const bass = new Float64Array(12);
  const re = new Float32Array(FFT_N);
  const im = new Float32Array(FFT_N);
  for (let start = 0; start + FFT_N <= n; start += FFT_N / 2) {
    for (let i = 0; i < FFT_N; i++) {
      re[i] = x[start + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const frame = new Float64Array(12);
    const bframe = new Float64Array(12);
    for (let k = 1; k < FFT_N / 2; k++) {
      const pc = binPc[k];
      if (pc < 0) continue;
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      frame[pc] += mag;
      if (k <= bassMax) bframe[pc] += mag;
    }
    // Cada bloque pesa lo mismo (que los golpes fuertes no lo decidan todo)
    const sum = frame.reduce((s, v) => s + v, 0);
    if (sum > 1e-6) for (let pc = 0; pc < 12; pc++) out[pc] += frame[pc] / sum;
    const bsum = bframe.reduce((s, v) => s + v, 0);
    if (bsum > 1e-6) for (let pc = 0; pc < 12; pc++) bass[pc] += bframe[pc] / bsum;
  }
  return { chroma: Array.from(out), bass: Array.from(bass) };
}

// Devuelve { key (0 = Do), scale: 'major'|'minor', relative: { key, scale },
// confidence (0..1) }. `relative` es la tonalidad relativa: mismas notas
// (La menor ↔ Do mayor), así que para el autotune son equivalentes.
export function detectKey(buffer) {
  const { chroma: c, bass } = chroma(buffer);
  if (c.every((v) => v === 0)) return null;
  const bmax = Math.max(...bass) || 1;
  const results = [];
  for (let key = 0; key < 12; key++) {
    const rot = c.map((_, i) => c[(i + key) % 12]);
    // Desempate mayor/menor relativa: el bajo suele insistir en la tónica
    const bonus = BASS_WEIGHT * (bass[key] / bmax);
    results.push({ key, scale: 'major', score: pearson(rot, MAJOR) + bonus });
    results.push({ key, scale: 'minor', score: pearson(rot, MINOR) + bonus });
  }
  results.sort((a, b) => b.score - a.score);
  const best = results[0];
  const relative =
    best.scale === 'major'
      ? { key: (best.key + 9) % 12, scale: 'minor' }
      : { key: (best.key + 3) % 12, scale: 'major' };
  // La segunda opción que NO sea la relativa mide lo segura que es la detección
  const rival = results.find(
    (r) => !(r.key === best.key && r.scale === best.scale) && !(r.key === relative.key && r.scale === relative.scale),
  );
  return {
    key: best.key,
    scale: best.scale,
    relative,
    confidence: Math.max(0, Math.min(1, (best.score - rival.score) * 4)),
  };
}
