// «Igualar volumen»: busca cuánto empujar el limitador para que la canción
// quede en unos LUFS integrados concretos (p. ej. -14 para Spotify).
//
// Se renderiza la mezcla una sola vez hasta la entrada del limitador y
// después se prueba el limitador en JS (el mismo algoritmo que suena en
// directo) con distintos empujes: búsqueda binaria, ~1 s para una canción.

import { normalizeMaster } from './masterDefaults.js';
import { limitChannels } from './limiter.js';
import { measureLoudness } from './loudness.js';

export const MIN_GAIN = -12;
export const MAX_GAIN = 24;
const TOLERANCE = 0.1; // LU

const pause = () => new Promise((r) => setTimeout(r, 0));

function loudnessWith(channels, sampleRate, limiter, gain) {
  const { channels: out } = limitChannels(channels, sampleRate, { ...limiter.params, gain, bypass: false });
  return measureLoudness(out, sampleRate).integrated;
}

/**
 * raw: { channels, sampleRate } de renderRaw (mezcla con sala y pegamento)
 * Devuelve { patch, integrated, reached }: patch es el cambio del máster
 * (limitador activo con el empuje encontrado y volumen final a 0 dB).
 */
export async function matchLoudness(raw, master, target, onStep) {
  const { limiter } = normalizeMaster(master);
  const { channels, sampleRate } = raw;
  const patch = (gain) => ({ outputDb: 0, limiter: { bypass: false, params: { gain } } });
  const round = (g) => Math.round(g * 10) / 10;

  let lo = MIN_GAIN;
  let hi = MAX_GAIN;
  // Muy floja incluso empujando al máximo
  const loudest = loudnessWith(channels, sampleRate, limiter, hi);
  if (!Number.isFinite(loudest)) throw new Error('La mezcla está en silencio: no hay nada que medir.');
  if (loudest < target) return { patch: patch(hi), integrated: loudest, reached: false };
  const quietest = loudnessWith(channels, sampleRate, limiter, lo);
  if (quietest > target) return { patch: patch(lo), integrated: quietest, reached: false };

  let best = { gain: hi, lufs: loudest };
  for (let i = 0; i < 14; i++) {
    await pause(); // deja respirar a la interfaz
    const mid = (lo + hi) / 2;
    const lufs = loudnessWith(channels, sampleRate, limiter, mid);
    onStep?.(i / 14);
    if (Math.abs(lufs - target) < Math.abs(best.lufs - target)) best = { gain: mid, lufs };
    if (Math.abs(lufs - target) <= TOLERANCE) break;
    if (lufs < target) lo = mid;
    else hi = mid;
  }
  const gain = round(best.gain);
  return { patch: patch(gain), integrated: loudnessWith(channels, sampleRate, limiter, gain), reached: true };
}
