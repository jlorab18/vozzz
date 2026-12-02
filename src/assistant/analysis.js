// Medidas del audio para el productor IA. Todo se calcula aquí, en el
// navegador: a Claude solo le llegan números, nunca el audio.
//
// Por pista (composición actual, señal sin efectos):
//   nivel (pico, RMS cuando suena), ruido de fondo entre frases, relación
//   señal/ruido, diferencia de nivel con la base, sibilancia (energía por
//   encima de 5 kHz), muestras saturadas y, en las voces, la afinación respecto
//   a la escala de la canción (YIN cada 40 ms sobre los tramos con voz).
// En la base, además, la tonalidad estimada.

import { engine } from '../audio/AudioEngine.js';
import { detectKey } from '../audio/keyDetect.js';
import { NOTE_NAMES, SCALES, scaleMask } from '../audio/effects/autotune.js';
import { voiceTone } from '../audio/analysis/measure.js';

const SR = 16000; // frecuencia de análisis
const FRAME = 0.05; // ventana de nivel (s)
const MAX_SECONDS = 180;
const MIN_F0 = 75;
const MAX_F0 = 1000;

const db = (x) => (x > 1e-12 ? 10 * Math.log10(x) : -120);
const r1 = (v) => Math.round(v * 10) / 10;
const percentile = (arr, p) => {
  if (!arr.length) return -120;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

// Mezcla mono de los clips de la pista entre from y to, a SR (promediando
// muestras para no meter aliasing). Pico y saturación se miden sobre el original.
function renderTrack(track, from, to) {
  const n = Math.max(0, Math.floor((to - from) * SR));
  const out = new Float32Array(n);
  const covered = new Uint8Array(n);
  let peak = 0;
  let clipped = 0;
  for (const c of track.clips ?? []) {
    const buf = engine.getBuffer(c.src);
    if (!buf) continue;
    const a = Math.max(from, c.start);
    const b = Math.min(to, c.start + c.len);
    if (b <= a) continue;
    const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    const ratio = buf.sampleRate / SR;
    const span = Math.max(1, Math.floor(ratio));
    for (let i = Math.floor((a - from) * SR); i < Math.min(n, Math.floor((b - from) * SR)); i++) {
      const t = from + i / SR; // tiempo de la línea
      const s0 = Math.floor((c.in + (t - c.start)) * buf.sampleRate);
      let sum = 0;
      for (let k = 0; k < span; k++) {
        const idx = s0 + k;
        if (idx >= buf.length) break;
        let v = 0;
        for (const ch of chans) v += ch[idx];
        v /= chans.length;
        const av = Math.abs(v);
        if (av > peak) peak = av;
        if (av >= 0.99) clipped++;
        sum += v;
      }
      out[i] += sum / span;
      covered[i] = 1;
    }
  }
  return { x: out, covered, peak, clipped };
}

// Paso alto de 2.º orden (RBJ) en el sitio
function highpass(x, f) {
  const w0 = (2 * Math.PI * f) / SR;
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  const b0 = (1 + cos) / 2 / a0;
  const b1 = -(1 + cos) / a0;
  const b2 = b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const y = new Float32Array(x.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + z1;
    z1 = b1 * x[i] - a1 * v + z2;
    z2 = b2 * x[i] - a2 * v;
    y[i] = v;
  }
  return y;
}

// Tono por YIN sobre una ventana (x a 8 kHz). Devuelve Hz o 0 si no hay tono claro.
function yin(x, start, W, tauMin, tauMax, diff) {
  diff[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let d = 0;
    for (let j = 0; j < W; j++) {
      const v = x[start + j] - x[start + j + tau];
      d += v * v;
    }
    running += d;
    diff[tau] = running > 0 ? (d * tau) / running : 1;
    if (tau > tauMin + 1 && diff[tau - 1] < 0.15 && diff[tau - 1] <= diff[tau]) {
      const t = tau - 1;
      const a = diff[t - 1];
      const b = diff[t];
      const c = diff[t + 1];
      const den = a - 2 * b + c;
      return 8000 / (t + (den ? (0.5 * (a - c)) / den : 0));
    }
  }
  return 0;
}

function pitchStats(x, frames, active, tuning) {
  // Diezmar a 8 kHz (media de pares)
  const x8 = new Float32Array(Math.floor(x.length / 2));
  for (let i = 0; i < x8.length; i++) x8[i] = 0.5 * (x[2 * i] + x[2 * i + 1]);
  const W = 256;
  const tauMax = Math.floor(8000 / MIN_F0);
  const tauMin = Math.floor(8000 / MAX_F0);
  const diff = new Float32Array(tauMax + 2);
  const hop = 0.04;
  const mask = tuning ? scaleMask(tuning.key, tuning.scale) : new Array(12).fill(true);
  const devs = [];
  let outOfScale = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t + (W + tauMax + 2) / 8000 < x8.length / 8000; t += hop) {
    const f = Math.floor(t / FRAME);
    if (!active[f]) continue;
    const s = Math.floor(t * 8000);
    const hz = yin(x8, s, W, tauMin, tauMax, diff);
    if (!hz || hz < MIN_F0 || hz > MAX_F0) continue;
    const midi = 69 + 12 * Math.log2(hz / 440);
    // Nota de la escala más cercana
    let best = null;
    for (let k = 0; k <= 6 && best === null; k++) {
      for (const m of [Math.round(midi) - k, Math.round(midi) + k]) {
        if (mask[((m % 12) + 12) % 12] && (best === null || Math.abs(m - midi) < Math.abs(best - midi))) best = m;
      }
    }
    const chromatic = Math.round(midi);
    if (!mask[((chromatic % 12) + 12) % 12] && Math.abs(midi - chromatic) < 0.3) outOfScale++;
    devs.push((midi - best) * 100);
    lo = Math.min(lo, midi);
    hi = Math.max(hi, midi);
  }
  if (devs.length < 5) return null;
  const abs = devs.map(Math.abs);
  const name = (m) => `${NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;
  return {
    voicedSeconds: r1(devs.length * hop),
    withinTwentyCentsPct: Math.round((abs.filter((d) => d <= 20).length / abs.length) * 100),
    meanAbsCents: Math.round(abs.reduce((s, v) => s + v, 0) / abs.length),
    // positivo = tiende a cantar alto (sostenido); negativo = bajo (calado)
    meanBiasCents: Math.round(devs.reduce((s, v) => s + v, 0) / devs.length),
    outOfScaleNotesPct: Math.round((outOfScale / devs.length) * 100),
    range: `${name(lo)}–${name(hi)}`,
  };
}

function analyzeOne(track, from, to, tuning) {
  const { x, covered, peak, clipped } = renderTrack(track, from, to);
  const fl = Math.floor(FRAME * SR);
  const frames = [];
  const hpFrames = [];
  const hp = highpass(x, 5000);
  for (let i = 0; i + fl <= x.length; i += fl) {
    let cov = 0;
    let e = 0;
    let eh = 0;
    for (let k = i; k < i + fl; k++) {
      cov += covered[k];
      e += x[k] * x[k];
      eh += hp[k] * hp[k];
    }
    frames.push(cov > fl / 2 ? { e: e / fl, eh: eh / fl } : null);
  }
  const levels = frames.filter(Boolean).map((f) => db(f.e));
  if (!levels.length) return null;
  const floor = percentile(levels, 10);
  const top = percentile(levels, 98);
  // Audio continuo (una base, una voz sin pausas): todo cuenta como «sonando»
  const thr = top - floor < 12 ? floor - 1 : Math.max(floor + 10, top - 35, -60);
  const active = frames.map((f) => !!f && db(f.e) > thr);
  const act = frames.filter((f, i) => active[i]);
  const quiet = frames.filter((f, i) => f && !active[i]);
  const activeE = act.reduce((s, f) => s + f.e, 0) / Math.max(1, act.length);
  hpFrames.push(...act.map((f) => db(f.eh) - db(f.e)));
  const actLevels = act.map((f) => db(f.e));
  const result = {
    name: track.name,
    kind: track.kind,
    analyzedSeconds: r1(levels.length * FRAME),
    activeSeconds: r1(act.length * FRAME),
    peakDbfs: r1(20 * Math.log10(Math.max(peak, 1e-6))),
    clippedSamples: clipped,
    activeRmsDbfs: r1(db(activeE)),
    // Dinámica: partes flojas (p10) y fuertes (p90) de lo que suena, en ventanas de 50 ms
    activeP10Dbfs: r1(percentile(actLevels, 10)),
    activeP90Dbfs: r1(percentile(actLevels, 90)),
    // Ruido de fondo: nivel típico de los tramos sin voz (solo si los hay)
    noiseFloorDbfs: track.kind === 'voice' && quiet.length >= 4 ? r1(percentile(quiet.map((f) => db(f.e)), 50)) : null,
  };
  if (result.noiseFloorDbfs !== null) result.signalToNoiseDb = r1(result.activeRmsDbfs - result.noiseFloorDbfs);
  if (track.kind === 'voice') {
    result.sibilance = {
      meanDb: r1(hpFrames.reduce((s, v) => s + v, 0) / Math.max(1, hpFrames.length)),
      peakDb: r1(percentile(hpFrames, 95)),
    };
    result.pitch = pitchStats(x, frames, active, tuning);
  }
  return { result, activeE };
}

/**
 * Analiza pistas de la sesión. input: { trackIds?, from?, to? }
 * Devuelve un objeto pequeño y serializable para Claude.
 */
export async function analyzeTracks(state, input = {}) {
  const withAudio = state.tracks.filter((t) => t.clips?.length);
  const tracks = input.trackIds ? withAudio.filter((t) => input.trackIds.includes(t.id)) : withAudio;
  if (!tracks.length) return { error: 'No hay pistas con audio que analizar.' };
  const end = Math.max(...withAudio.map((t) => t.clips.reduce((m, c) => Math.max(m, c.start + c.len), 0)));
  const from = Math.max(0, input.from ?? 0);
  const to = Math.min(end, input.to ?? end, from + MAX_SECONDS);
  if (to - from < 0.5) return { error: 'El tramo a analizar es demasiado corto.' };

  // Dejar respirar a la interfaz antes del cálculo
  await new Promise((r) => setTimeout(r, 0));
  const out = { from: r1(from), to: r1(to), tracks: [] };
  const base = state.tracks.find((t) => t.kind === 'base' && t.clips?.length);
  let baseE = null;
  if (base) {
    const b = analyzeOne(base, from, to, null);
    baseE = b?.activeE ?? null;
  }
  for (const t of tracks) {
    const at = t.effects?.autotune?.params;
    const tuning = state.songKey ?? (at ? { key: at.key, scale: at.scale } : null);
    const a = analyzeOne(t, from, to, tuning);
    if (!a) {
      out.tracks.push({ trackId: t.id, name: t.name, error: 'Sin audio en ese tramo.' });
      continue;
    }
    const r = { trackId: t.id, ...a.result };
    if (t.kind === 'voice' && baseE > 1e-12) r.levelVsBaseDb = r1(db(a.activeE) - db(baseE));
    if (t.kind === 'voice' && input.tone !== false) {
      // EQ inteligente: problemas de tono medidos y la EQ que los corrige
      const tone = voiceTone(t);
      if (tone) {
        r.tone = {
          issues: tone.diag.issues.map(({ id, label, freq, amountDb }) => ({ id, label, freqHz: freq, amountDb })),
          resonances: tone.diag.resonances.map((x) => ({ freqHz: x.freq, prominenceDb: x.prominenceDb })),
          suggestedEq: { params: tone.eq.params, changes: tone.eq.changes },
        };
      }
    }
    if (t.kind === 'voice' && tuning) {
      const scale = SCALES.find((s) => s.id === tuning.scale);
      r.pitchReference = `${NOTE_NAMES[tuning.key]} ${scale?.label.toLowerCase() ?? tuning.scale}`;
    }
    out.tracks.push(r);
  }
  // Tonalidad de la base (sobre el audio completo del clip más largo)
  if (base) {
    let best = null;
    for (const c of base.clips) {
      const b = engine.getBuffer(c.src);
      if (b && (!best || b.duration > best.duration)) best = b;
    }
    const k = best ? detectKey(best) : null;
    if (k) {
      const label = (key, scale) => `${NOTE_NAMES[key]} ${scale === 'major' ? 'mayor' : 'menor'}`;
      out.baseKey = {
        estimate: label(k.key, k.scale),
        sameNotesAs: label(k.relative.key, k.relative.scale),
        key: k.key,
        scale: k.scale,
        confidence: Math.round(k.confidence * 100) / 100,
      };
    }
  }
  out.reference =
    'Orientación: voz activa típica -24..-14 dBFS; pico ideal por debajo de -1 dBFS; ruido de fondo > -50 dBFS se nota (puerta/limpieza); relación señal/ruido < 30 dB es pobre; sibilancia media > -12 dB o pico > -6 dB suele pitar (de-esser); voz más de 6 dB por debajo de la base suele quedar enterrada; afinación: >80 % dentro de ±20 cents es muy afinada, <50 % pide autotune. tone.issues son problemas de EQ medidos frente a una voz profesional (freqHz = banda peor, amountDb = cuánto se pasa o le falta); tone.suggestedEq.params es una EQ completa que los corrige (bandas b1–b3 = cortes en campana) y se puede aplicar tal cual o moderar.';
  return out;
}

// Para «trim_silence»: tramo con sonido dentro de un clip (segundos de la línea)
export function findSoundInClip(clip, thresholdDb) {
  const buf = engine.getBuffer(clip.src);
  if (!buf) return null;
  const sr = buf.sampleRate;
  const ch = buf.getChannelData(0);
  const win = Math.floor(0.02 * sr);
  const thr = Math.pow(10, thresholdDb / 10);
  const s0 = Math.floor(clip.in * sr);
  const s1 = Math.min(buf.length, Math.floor((clip.in + clip.len) * sr));
  const energy = (a) => {
    let e = 0;
    let n = 0;
    for (let k = a; k < Math.min(s1, a + win); k += 2) {
      e += ch[k] * ch[k];
      n++;
    }
    return n ? e / n : 0;
  };
  let first = -1;
  for (let a = s0; a < s1; a += win) {
    if (energy(a) > thr) {
      first = a;
      break;
    }
  }
  if (first < 0) return null;
  let last = first;
  for (let a = s1 - win; a > first; a -= win) {
    if (energy(a) > thr) {
      last = a + win;
      break;
    }
  }
  return { start: clip.start + (first - s0) / sr, end: clip.start + (Math.min(last, s1) - s0) / sr };
}
