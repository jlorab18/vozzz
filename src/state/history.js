// Deshacer/rehacer: se guardan instantáneas de la lista de pistas (nombres,
// mute/solo, volumen, clips, efectos…) y de los ajustes del máster.
// El cursor, el zoom y la selección no se deshacen.
// Los AudioBuffer viven en el motor y no se borran, así que deshacer el borrado
// de una pista recupera también su audio.

import {
  ADD_TRACK,
  REMOVE_TRACK,
  UPDATE_TRACK,
  SET_EFFECT_PARAM,
  SET_EFFECT_BYPASS,
  SET_CHAIN_BYPASS,
  APPLY_PRESET,
  SET_SONG_KEY,
  SET_MASTER,
} from './actions.js';

const LIMIT = 100;
const COALESCE_MS = 1000;
const UNDOABLE = new Set([
  ADD_TRACK,
  REMOVE_TRACK,
  UPDATE_TRACK,
  SET_EFFECT_PARAM,
  SET_EFFECT_BYPASS,
  SET_CHAIN_BYPASS,
  APPLY_PRESET,
  SET_SONG_KEY,
  SET_MASTER,
]);

export const emptyHistory = { past: [], future: [], lastKey: null, lastTime: 0 };

// Lo que se guarda en cada paso
const snapshot = (state) => ({ tracks: state.tracks, master: state.master });

// Decide si el cambio prev -> next crea un paso de deshacer
export function recordHistory(prev, next, action) {
  if (!UNDOABLE.has(action.type)) return next;
  if (next.tracks === prev.tracks && next.master === prev.master) return next;
  const meta = action.meta ?? {};
  if (meta.history === 'skip') return next;

  const h = prev.history;
  const now = Date.now();
  const key = meta.coalesce ?? null;
  const merge =
    meta.history === 'merge' || (key && key === h.lastKey && now - h.lastTime < COALESCE_MS);

  return {
    ...next,
    history: {
      past: merge ? h.past : [...h.past, snapshot(prev)].slice(-LIMIT),
      future: [],
      lastKey: key,
      lastTime: now,
    },
  };
}

function fixSelection(state) {
  if (state.tracks.some((t) => t.id === state.selectedTrackId)) return state;
  return { ...state, selectedTrackId: state.tracks.at(-1)?.id ?? null };
}

// Restaura un paso (los pasos antiguos sin master dejan el actual)
const restore = (state, step) => ({ ...state, tracks: step.tracks, master: step.master ?? state.master });

export function undoState(state) {
  const { past, future } = state.history;
  if (!past.length) return state;
  return fixSelection({
    ...restore(state, past[past.length - 1]),
    history: { past: past.slice(0, -1), future: [snapshot(state), ...future], lastKey: null, lastTime: 0 },
  });
}

export function redoState(state) {
  const { past, future } = state.history;
  if (!future.length) return state;
  return fixSelection({
    ...restore(state, future[0]),
    history: { past: [...past, snapshot(state)], future: future.slice(1), lastKey: null, lastTime: 0 },
  });
}
