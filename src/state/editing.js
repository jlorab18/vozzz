// Comandos de edición de clips (cortar, borrar, duplicar, empujar).
// Cada uno devuelve un mensaje para el usuario y despacha un único paso de deshacer.

import { selectClip, setClips } from './actions.js';
import { clipAt, clipEnd, findClip, makeClip, splitClip } from './clips.js';
import { gridStep } from '../utils/grid.js';

// Corta en el cursor el clip seleccionado o, si no lo contiene, los clips de la
// pista seleccionada que estén bajo el cursor.
export function splitAtCursor(state, dispatch) {
  const t = state.cursor;
  const sel = findClip(state.tracks, state.selectedClipId);
  let track = null;
  let targets = [];
  if (sel && t > sel.clip.start && t < clipEnd(sel.clip)) {
    track = sel.track;
    targets = [sel.clip];
  } else {
    track = state.tracks.find((x) => x.id === state.selectedTrackId);
    const c = track && clipAt(track.clips ?? [], t);
    if (c) targets = [c];
  }
  if (!targets.length) return { ok: false, msg: 'Pon el cursor encima de un clip para cortarlo (S).' };

  let rightId = null;
  const clips = track.clips.flatMap((c) => {
    if (!targets.includes(c)) return [c];
    const parts = splitClip(c, t);
    if (!parts) return [c];
    rightId = parts[1].id;
    return parts;
  });
  if (!rightId) return { ok: false, msg: 'Demasiado cerca del borde del clip para cortar.' };
  dispatch(setClips(track.id, clips));
  dispatch(selectClip(rightId, track.id));
  return { ok: true };
}

export function deleteSelectedClip(state, dispatch) {
  const sel = findClip(state.tracks, state.selectedClipId);
  if (!sel) return { ok: false, msg: 'Selecciona un clip para borrarlo (Supr).' };
  dispatch(setClips(sel.track.id, sel.track.clips.filter((c) => c.id !== sel.clip.id)));
  dispatch(selectClip(null));
  return { ok: true };
}

// Copia el clip justo detrás de sí mismo (ideal para repetir un ad-lib o un coro)
export function duplicateSelectedClip(state, dispatch) {
  const sel = findClip(state.tracks, state.selectedClipId);
  if (!sel) return { ok: false, msg: 'Selecciona un clip para duplicarlo (Ctrl+D).' };
  const { track, clip } = sel;
  const { id: _old, ...rest } = clip;
  const copy = makeClip({ ...rest, start: clipEnd(clip) });
  dispatch(setClips(track.id, [...track.clips, copy]));
  dispatch(selectClip(copy.id, track.id));
  return { ok: true };
}

// Mueve el clip seleccionado un paso de rejilla (o 10 ms sin rejilla)
export function nudgeSelectedClip(state, dispatch, direction, fine) {
  const sel = findClip(state.tracks, state.selectedClipId);
  if (!sel) return { ok: false };
  const step = fine ? 0.01 : gridStep(state.bpm, state.grid) || 0.01;
  const start = Math.max(0, sel.clip.start + direction * step);
  if (start === sel.clip.start) return { ok: true };
  dispatch(
    setClips(
      sel.track.id,
      sel.track.clips.map((c) => (c.id === sel.clip.id ? { ...c, start } : c)),
      { coalesce: `nudge:${sel.clip.id}` },
    ),
  );
  return { ok: true };
}
