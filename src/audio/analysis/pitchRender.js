// Editor de afinación: aplica las correcciones nota a nota a un audio.
// Usa el mismo autotune (PSOLA, conserva el timbre) en modo «curva» dentro de
// un OfflineAudioContext. Fuera de las notas tocadas sale el audio original.

import { autotuneLatencySamples, loadAutotune } from '../effects/autotune.js';
import { shiftCurve } from './pitch.js';

const HOP = 256;
const MARGIN = 0.25; // s de margen alrededor del tramo editado

function mono(buffer) {
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / buffer.numberOfChannels;
  }
  return out;
}

/**
 * buffer: AudioBuffer original; notes: [{ start, end, shift }] en segundos del
 * buffer (shift en semitonos). Solo se procesa el tramo [from, to] (con un
 * margen); el resto queda como estaba. Devuelve un AudioBuffer mono nuevo.
 */
export async function renderPitchEdit(buffer, notes, { from = 0, to = buffer.duration } = {}) {
  const sr = buffer.sampleRate;
  const orig = mono(buffer);
  const out = orig.slice();
  const active = notes.filter((n) => n.shift);
  if (!active.length) return toBuffer(out, sr);
  const a = Math.max(0, Math.floor((Math.min(from, ...active.map((n) => n.start)) - MARGIN) * sr));
  const b = Math.min(buffer.length, Math.ceil((Math.max(to, ...active.map((n) => n.end)) + MARGIN) * sr));
  const len = b - a;
  const lat = autotuneLatencySamples(sr);
  const local = active.map((n) => ({ start: n.start - a / sr, end: n.end - a / sr, shift: n.shift }));
  const curve = shiftCurve(local, len, sr, { hop: HOP });
  const ctx = new OfflineAudioContext(1, len + lat, sr);
  await loadAutotune(ctx);
  const node = new AudioWorkletNode(ctx, 'autotune-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { mask: new Array(12).fill(true), speed: 0, amount: 1, bypass: false, curve, curveHop: HOP },
  });
  const piece = ctx.createBuffer(1, len, sr);
  piece.copyToChannel(orig.subarray(a, b), 0);
  const src = ctx.createBufferSource();
  src.buffer = piece;
  src.connect(node);
  node.connect(ctx.destination);
  src.start(0);
  const shifted = (await ctx.startRendering()).getChannelData(0).subarray(lat, lat + len);
  // Fundido entre original y corregida según cuánto se corrige en cada instante
  for (let i = 0; i < len; i++) {
    const x = i / HOP;
    const k = Math.min(curve.length - 2, Math.floor(x));
    const s = curve[k] + (curve[k + 1] - curve[k]) * (x - k);
    const w = Math.min(1, Math.abs(s) / 0.05);
    if (w > 0) out[a + i] = orig[a + i] + (shifted[i] - orig[a + i]) * w;
  }
  return toBuffer(out, sr);
}

function toBuffer(data, sr) {
  const result = new AudioBuffer({ length: data.length, sampleRate: sr, numberOfChannels: 1 });
  result.copyToChannel(data, 0);
  return result;
}
