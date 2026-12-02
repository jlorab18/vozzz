// Estado del proyecto: la única fuente de verdad de la interfaz.
// Solo contiene datos serializables (los AudioBuffer viven en el motor,
// indexados por el id de la pista), lo que hace posible deshacer/rehacer.

import { createContext, useContext, useReducer } from 'react';
import {
  ADD_TRACK,
  REMOVE_TRACK,
  UPDATE_TRACK,
  SELECT_TRACK,
  SET_CURSOR,
  SET_ZOOM,
  UNDO,
  REDO,
  SET_EFFECT_PARAM,
  SET_EFFECT_BYPASS,
  SET_CHAIN_BYPASS,
  APPLY_PRESET,
  SELECT_CLIP,
  SET_SONG_KEY,
  SET_BPM,
  SET_GRID,
  SET_LOOP,
  SET_PUNCH,
  LOAD_PROJECT,
  SET_MASTER,
  SET_REFERENCE,
} from './actions.js';
import { DEFAULT_MASTER, normalizeMaster } from '../audio/master/masterDefaults.js';
import { DEFAULT_BPM, MAX_BPM, MIN_BPM } from '../utils/grid.js';
import { migrateColor } from '../utils/colors.js';
import { emptyHistory, recordHistory, redoState, undoState } from './history.js';
import { DEFAULT_PARAMS, defaultEffects, ensureEffects, presetEffects } from '../audio/effects/presets.js';

// Aplica fn(efectos) a los efectos de una pista
function mapEffects(state, id, fn) {
  if (!state.tracks.some((t) => t.id === id)) return state;
  return {
    ...state,
    tracks: state.tracks.map((t) =>
      t.id === id ? { ...t, effects: fn(ensureEffects(t.effects ?? defaultEffects(t.kind))) } : t,
    ),
  };
}

/*
  Pista:
  {
    id, name,
    kind: 'base' | 'voice',
    color,
    clips: [ { id, src, start, in, len, fadeIn, fadeOut } ],  // lo que suena, ver clips.js
    takes: [ { id, name, src, start, in, len } ],              // tomas para el comping
    muted, solo,
    volumeDb,   // volumen de la pista en dB (0 = sin cambio)
    reverbSend, // 0..1: cuánto manda a la reverb compartida del máster («Sala»)
    recording,  // true mientras se graba en ella
    effects: {  // cadena de efectos (ver audio/effects/presets.js)
      preset, presetDirty, chainBypass,
      compressor|eq|fx|reverb|volume: { bypass, params },
    },
  }
*/
export const initialState = {
  tracks: [],
  selectedTrackId: null,
  selectedClipId: null,
  cursor: 0, // segundos
  zoom: 40, // píxeles por segundo
  bpm: DEFAULT_BPM,
  grid: 'beat', // ver utils/grid.js
  songKey: null, // { key, scale }: tonalidad de la canción (la usan las voces nuevas)
  // Zona de bucle (s). on: reproducir/grabar en bucle. Sin zona: start = end = 0
  loop: { start: 0, end: 0, on: false },
  punch: false, // grabar solo dentro de la zona, sobre la pista seleccionada
  master: DEFAULT_MASTER, // bus final: reverb compartida, pegamento, limitador (ver master/masterDefaults.js)
  reference: null, // canción de referencia (Reference Studio): { src, name }
  history: emptyHistory,
};

// Mezcla un cambio parcial en los ajustes del máster
function mergeMaster(master, patch) {
  const next = { ...master };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === 'outputDb') {
      if (Number.isFinite(value)) next.outputDb = value;
    } else if (master[key] && value && typeof value === 'object') {
      next[key] = { ...master[key], ...value, params: { ...master[key].params, ...value.params } };
    }
  }
  return next;
}

function baseReducer(state, action) {
  switch (action.type) {
    // Abrir un proyecto guardado (o empezar uno vacío con snapshot = {}).
    // El historial de deshacer empieza de cero.
    case LOAD_PROJECT: {
      const snap = action.snapshot ?? {};
      return {
        ...initialState,
        ...snap,
        tracks: (snap.tracks ?? []).map((t) => ({
          clips: [],
          takes: [],
          ...t,
          effects: ensureEffects(t.effects),
          color: migrateColor(t.color),
          recording: false,
          recSrc: null,
        })),
        loop: { ...initialState.loop, ...snap.loop },
        master: normalizeMaster(snap.master),
        selectedClipId: null,
        history: emptyHistory,
      };
    }

    case ADD_TRACK: {
      let track = action.track;
      // Las voces nuevas heredan la tonalidad de la canción para el autotune
      if (track.kind === 'voice' && state.songKey && track.effects?.autotune) {
        const at = track.effects.autotune;
        track = {
          ...track,
          effects: { ...track.effects, autotune: { ...at, params: { ...at.params, ...state.songKey } } },
        };
      }
      return { ...state, tracks: [...state.tracks, track] };
    }

    case REMOVE_TRACK: {
      const index = state.tracks.findIndex((t) => t.id === action.id);
      if (index < 0) return state;
      const tracks = state.tracks.filter((t) => t.id !== action.id);
      const selectedTrackId =
        state.selectedTrackId === action.id
          ? (tracks[Math.min(index, tracks.length - 1)]?.id ?? null)
          : state.selectedTrackId;
      return { ...state, tracks, selectedTrackId };
    }

    case UPDATE_TRACK:
      if (!state.tracks.some((t) => t.id === action.id)) return state;
      return {
        ...state,
        tracks: state.tracks.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)),
      };

    case SELECT_TRACK:
      return { ...state, selectedTrackId: action.id };

    case SELECT_CLIP:
      return {
        ...state,
        selectedClipId: action.clipId,
        selectedTrackId: action.trackId ?? state.selectedTrackId,
      };

    case SET_BPM: {
      const bpm = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, action.bpm)) * 10) / 10;
      return Number.isFinite(bpm) ? { ...state, bpm } : state;
    }

    case SET_GRID:
      return { ...state, grid: action.grid };

    case SET_LOOP: {
      const loop = { ...state.loop, ...action.patch };
      if (loop.end < loop.start) [loop.start, loop.end] = [loop.end, loop.start];
      loop.start = Math.max(0, loop.start);
      return { ...state, loop };
    }

    case SET_PUNCH:
      return { ...state, punch: action.on };

    case SET_CURSOR:
      return { ...state, cursor: Math.max(0, action.time) };

    case SET_ZOOM:
      return { ...state, zoom: action.zoom };

    case SET_EFFECT_PARAM:
      return mapEffects(state, action.id, (fx) => ({
        ...fx,
        presetDirty: true,
        [action.block]: {
          ...fx[action.block],
          params: { ...fx[action.block].params, [action.key]: action.value },
        },
      }));

    case SET_EFFECT_BYPASS:
      return mapEffects(state, action.id, (fx) => ({
        ...fx,
        presetDirty: true,
        [action.block]: { ...fx[action.block], bypass: action.bypass },
      }));

    case SET_CHAIN_BYPASS:
      return mapEffects(state, action.id, (fx) => ({ ...fx, chainBypass: action.bypass }));

    case APPLY_PRESET:
      return mapEffects(state, action.id, (fx) => presetEffects(action.presetId, fx, state.bpm));

    case SET_SONG_KEY:
      return {
        ...state,
        songKey: { key: action.key, scale: action.scale },
        tracks: state.tracks.map((t) => {
          if (t.kind !== 'voice') return t;
          const fx = t.effects ?? defaultEffects(t.kind);
          const at = fx.autotune ?? { bypass: true, params: { ...DEFAULT_PARAMS.autotune } };
          return {
            ...t,
            effects: { ...fx, autotune: { ...at, params: { ...at.params, key: action.key, scale: action.scale } } },
          };
        }),
      };

    case SET_MASTER:
      return { ...state, master: mergeMaster(state.master, action.patch) };

    case SET_REFERENCE:
      return { ...state, reference: action.reference ?? null };

    case UNDO:
      return undoState(state);

    case REDO:
      return redoState(state);

    default:
      return state;
  }
}

export function projectReducer(state, action) {
  return recordHistory(state, baseReducer(state, action), action);
}

const ProjectContext = createContext(null);

export function ProjectProvider({ children }) {
  const [state, dispatch] = useReducer(projectReducer, initialState);
  // Solo en desarrollo: estado visible desde la consola para depurar y probar
  if (import.meta.env.DEV) window.__vozzz = { state, dispatch, engine: window.__vozzzEngine };
  return <ProjectContext.Provider value={{ state, dispatch }}>{children}</ProjectContext.Provider>;
}

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject debe usarse dentro de ProjectProvider');
  return ctx;
}
