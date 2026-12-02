// Qué parte de un clip hay bajo el ratón y cómo cambia al arrastrar.
//   move     -> cuerpo del clip
//   trimL/R  -> bordes izquierdo/derecho (recortar)
//   fadeIn/Out -> asas de arriba (fundidos)

import { MIN_CLIP_LEN, fixFades } from '../../state/clips.js';
import { EDGE_PX, FADE_HANDLE, HANDLE_ZONE_Y } from './constants.js';

export const CURSORS = {
  move: 'grab',
  trimL: 'w-resize',
  trimR: 'e-resize',
  fadeIn: 'ns-resize',
  fadeOut: 'ns-resize',
};

// t: segundo bajo el ratón, y: px desde arriba de la pista
export function hitTest(clips, t, y, zoom) {
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i];
    const dl = (t - c.start) * zoom; // px desde el borde izquierdo
    const dr = (c.start + c.len - t) * zoom; // px hasta el borde derecho
    if (dl < -2 || dr < -2) continue;

    if (y < HANDLE_ZONE_Y) {
      const di = Math.abs((t - (c.start + c.fadeIn)) * zoom);
      const doo = Math.abs((t - (c.start + c.len - c.fadeOut)) * zoom);
      if (Math.min(di, doo) <= FADE_HANDLE) return { clip: c, mode: di <= doo ? 'fadeIn' : 'fadeOut' };
    }
    if (dl <= EDGE_PX && dl <= dr) return { clip: c, mode: 'trimL' };
    if (dr <= EDGE_PX) return { clip: c, mode: 'trimR' };
    if (dl > 0 && dr > 0) return { clip: c, mode: 'move' };
  }
  return null;
}

// Nuevo clip tras arrastrar dt segundos (t = posición actual del ratón)
export function applyDrag(mode, orig, dt, t, { snap, bufferDuration }) {
  const end = orig.start + orig.len;
  switch (mode) {
    case 'move':
      return { ...orig, start: Math.max(0, snap(orig.start + dt)) };

    case 'trimL': {
      const lo = Math.max(0, orig.start - orig.in); // no se puede pasar del inicio del audio
      const hi = end - MIN_CLIP_LEN;
      const edge = Math.min(hi, Math.max(lo, snap(orig.start + dt)));
      const d = edge - orig.start;
      return fixFades({ ...orig, start: edge, in: orig.in + d, len: orig.len - d });
    }

    case 'trimR': {
      const hi = orig.start + (bufferDuration - orig.in); // ni del final
      const newEnd = Math.min(hi, Math.max(orig.start + MIN_CLIP_LEN, snap(end + dt)));
      return fixFades({ ...orig, len: newEnd - orig.start });
    }

    case 'fadeIn':
      return { ...orig, fadeIn: Math.min(orig.len - orig.fadeOut, Math.max(0, t - orig.start)) };

    case 'fadeOut':
      return { ...orig, fadeOut: Math.min(orig.len - orig.fadeIn, Math.max(0, end - t)) };

    default:
      return orig;
  }
}
