// Clips: trozos de audio colocados en una pista.
//
//   clip = {
//     id,
//     src,      // id del AudioBuffer en el motor (varios clips pueden compartirlo)
//     start,    // segundo de la línea de tiempo donde empieza
//     in,       // segundo del audio original donde empieza (recorte izquierdo)
//     len,      // duración del clip en segundos
//     fadeIn, fadeOut, // fundidos en segundos
//   }
//
// La edición no es destructiva: cortar o recortar solo cambia in/len, el audio
// original sigue entero y se puede volver a estirar.

import { newId } from '../utils/id.js';

export const MIN_CLIP_LEN = 0.05;

export function makeClip(fields) {
  const c = { src: null, start: 0, in: 0, len: 0, fadeIn: 0, fadeOut: 0, ...fields };
  if (!c.id) c.id = newId(); // también si viene `id: undefined` al copiar otro clip
  return c;
}

export const clipEnd = (c) => c.start + c.len;

export const trackEnd = (t) => (t.clips ?? []).reduce((m, c) => Math.max(m, clipEnd(c)), 0);

export const trackHasAudio = (t) => (t.clips?.length ?? 0) > 0;

export const trackStart = (t) =>
  (t.clips ?? []).reduce((m, c) => Math.min(m, c.start), Infinity);

// Clip que contiene el instante t (el último dibujado gana si se solapan)
export function clipAt(clips, t) {
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i];
    if (t > c.start && t < clipEnd(c)) return c;
  }
  return null;
}

// Fundidos siempre válidos para la longitud del clip
export function fixFades(c) {
  const fadeIn = Math.max(0, Math.min(c.fadeIn, c.len));
  const fadeOut = Math.max(0, Math.min(c.fadeOut, c.len - fadeIn));
  return fadeIn === c.fadeIn && fadeOut === c.fadeOut ? c : { ...c, fadeIn, fadeOut };
}

// Corta un clip en t. Devuelve [izquierda, derecha] o null si t no cae dentro.
export function splitClip(c, t) {
  if (t <= c.start + MIN_CLIP_LEN || t >= clipEnd(c) - MIN_CLIP_LEN) return null;
  const leftLen = t - c.start;
  const left = fixFades({ ...c, len: leftLen, fadeOut: 0 });
  const right = fixFades(
    makeClip({ src: c.src, start: t, in: c.in + leftLen, len: c.len - leftLen, fadeIn: 0, fadeOut: c.fadeOut }),
  );
  return [left, right];
}

// ---------- Tomas y composición (comping) ----------
// Una toma es como un clip: { id, name, src, start, in, len }. La composición
// son los clips de la pista; cada trozo apunta a una toma. Un clip «sale» de
// una toma si comparte audio y la misma correspondencia tiempo -> audio.

export const clipFromTake = (clip, take) =>
  clip.src === take.src && Math.abs(clip.in - clip.start - (take.in - take.start)) < 1e-4;

// Quita de `clips` todo lo que suene entre a y b (partiendo los que crucen)
export function carveRange(clips, a, b) {
  const out = [];
  for (const c of clips) {
    const end = clipEnd(c);
    if (end <= a + 1e-6 || c.start >= b - 1e-6) {
      out.push(c);
      continue;
    }
    if (c.start < a - 0.01) out.push(fixFades({ ...c, len: a - c.start, fadeOut: 0 }));
    if (end > b + 0.01) {
      out.push(fixFades(makeClip({ ...c, id: undefined, start: b, in: c.in + (b - c.start), len: end - b, fadeIn: 0 })));
    }
  }
  return out;
}

// La composición pasa a usar la toma entre a y b (limitado a lo que dura la toma)
export function compRange(clips, take, a, b) {
  const lo = Math.max(a, take.start);
  const hi = Math.min(b, take.start + take.len);
  if (hi - lo < MIN_CLIP_LEN) return clips;
  const piece = makeClip({ src: take.src, start: lo, in: take.in + (lo - take.start), len: hi - lo });
  return [...carveRange(clips, lo, hi), piece].sort((x, y) => x.start - y.start);
}

// Tramos de la composición que vienen de esta toma: [[a, b], …]
export function takeUsage(clips, take) {
  return clips.filter((c) => clipFromTake(c, take)).map((c) => [c.start, clipEnd(c)]);
}

export function nextTakeNumber(track) {
  const nums = (track?.takes ?? []).map((t) => Number(/(\d+)$/.exec(t.name)?.[1] ?? 0));
  return nums.length ? Math.max(...nums) + 1 : 1;
}

export function findClip(tracks, clipId) {
  for (const t of tracks) {
    const c = t.clips?.find((x) => x.id === clipId);
    if (c) return { track: t, clip: c };
  }
  return null;
}
