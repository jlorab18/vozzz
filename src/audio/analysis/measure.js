// Medidas en el navegador sobre el audio de la sesión (usa el motor).
//
//   renderTrackMono(track)      la composición de una pista en mono, sin efectos
//   voiceTone(track)            diagnóstico de EQ de una voz + EQ sugerida
//   renderMix(state)            la mezcla tal como se exporta (con máster)
//   bufferChannels(buffer)      canales de un AudioBuffer (para la referencia)

import { engine } from '../AudioEngine.js';
import { finishMaster, renderRaw } from '../export/renderOffline.js';
import { diagnoseVoice, eqFromDiagnosis, longTermSpectrum } from './spectrum.js';
import { trackPitch } from './pitch.js';

/**
 * Mezcla mono de los clips de la pista a la frecuencia de su audio (sin
 * fundidos ni efectos). Como mucho maxSeconds desde el primer clip.
 * Devuelve { x, sr, start } o null.
 */
export function renderTrackMono(track, { maxSeconds = 180 } = {}) {
  const clips = (track.clips ?? []).map((c) => ({ ...c, buffer: engine.getBuffer(c.src) })).filter((c) => c.buffer && c.len > 0);
  if (!clips.length) return null;
  const sr = clips[0].buffer.sampleRate;
  const start = Math.min(...clips.map((c) => c.start));
  const end = Math.min(start + maxSeconds, Math.max(...clips.map((c) => c.start + c.len)));
  const x = new Float32Array(Math.max(1, Math.floor((end - start) * sr)));
  for (const c of clips) {
    const b = c.buffer;
    const chans = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
    const i0 = Math.max(0, Math.floor((c.start - start) * sr));
    const i1 = Math.min(x.length, Math.floor((c.start + c.len - start) * sr));
    for (let i = i0; i < i1; i++) {
      // Muestra del audio del clip que suena en ese instante (vale aunque su frecuencia sea otra)
      const k = Math.floor((c.in + i / sr + start - c.start) * b.sampleRate);
      if (k >= b.length) break;
      let v = 0;
      for (const ch of chans) v += ch[k];
      x[i] += v / chans.length;
    }
  }
  return { x, sr, start };
}

// Tonos más cantados (Hz): las notas que ocupan al menos un 12 % del tiempo con voz
function commonPitches(midi) {
  const counts = new Map();
  let total = 0;
  for (const m of midi) {
    if (!Number.isFinite(m)) continue;
    const r = Math.round(m);
    counts.set(r, (counts.get(r) ?? 0) + 1);
    total++;
  }
  return [...counts.entries()]
    .filter(([, n]) => n / total >= 0.12)
    .map(([m]) => 440 * Math.pow(2, (m - 69) / 12));
}

/**
 * Diagnóstico de EQ de una voz (EQ inteligente).
 * Devuelve { diag, eq: { params, changes }, f0Median } o null si no hay audio.
 */
export function voiceTone(track, rendered = renderTrackMono(track, { maxSeconds: 120 })) {
  if (!rendered) return null;
  const { x, sr } = rendered;
  const spec = longTermSpectrum(x, sr);
  if (!spec) return null;
  const pitch = trackPitch(x, sr);
  const diag = diagnoseVoice(spec, { f0: pitch.f0Median, f0s: commonPitches(pitch.midi) });
  const eq = eqFromDiagnosis(diag, track.effects?.eq?.params);
  return { diag, eq, f0Median: Math.round(pitch.f0Median) };
}

/** La mezcla completa como se exporta (con máster y limitador). */
export async function renderMix(state, onProgress) {
  const raw = await renderRaw(state.tracks, { getBuffer: (id) => engine.getBuffer(id), master: state.master, onProgress });
  const { channels } = raw.master ? finishMaster(raw.channels, raw.sampleRate, state.master) : raw;
  return { channels, sampleRate: raw.sampleRate };
}

export function bufferChannels(buffer) {
  return Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
}
