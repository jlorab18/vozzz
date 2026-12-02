// Tipos y creadores de acciones del proyecto.
//
// `meta` controla el historial de deshacer:
//   { history: 'merge' }  -> se funde con el paso anterior (no crea paso nuevo)
//   { history: 'skip' }   -> no toca el historial
//   { coalesce: 'clave' } -> cambios seguidos con la misma clave (arrastrar un
//                            deslizador) cuentan como un único paso

export const ADD_TRACK = 'ADD_TRACK';
export const REMOVE_TRACK = 'REMOVE_TRACK';
export const UPDATE_TRACK = 'UPDATE_TRACK';
export const SELECT_TRACK = 'SELECT_TRACK';
export const SET_CURSOR = 'SET_CURSOR';
export const SET_ZOOM = 'SET_ZOOM';
export const UNDO = 'UNDO';
export const REDO = 'REDO';
export const SET_EFFECT_PARAM = 'SET_EFFECT_PARAM';
export const SET_EFFECT_BYPASS = 'SET_EFFECT_BYPASS';
export const SET_CHAIN_BYPASS = 'SET_CHAIN_BYPASS';
export const APPLY_PRESET = 'APPLY_PRESET';
export const SELECT_CLIP = 'SELECT_CLIP';
export const SET_SONG_KEY = 'SET_SONG_KEY';
export const SET_LOOP = 'SET_LOOP';
export const SET_PUNCH = 'SET_PUNCH';
export const LOAD_PROJECT = 'LOAD_PROJECT';
export const SET_BPM = 'SET_BPM';
export const SET_GRID = 'SET_GRID';
export const SET_MASTER = 'SET_MASTER';
export const SET_REFERENCE = 'SET_REFERENCE';

export const addTrack = (track, meta) => ({ type: ADD_TRACK, track, meta });
export const removeTrack = (id, meta) => ({ type: REMOVE_TRACK, id, meta });
export const updateTrack = (id, patch, meta) => ({ type: UPDATE_TRACK, id, patch, meta });
export const renameTrack = (id, name) => updateTrack(id, { name });
export const setTrackVolume = (id, volumeDb) =>
  updateTrack(id, { volumeDb }, { coalesce: `vol:${id}` });
export const selectTrack = (id) => ({ type: SELECT_TRACK, id });
export const setCursor = (time) => ({ type: SET_CURSOR, time });
export const setZoom = (zoom) => ({ type: SET_ZOOM, zoom });
// ---------- Clips y tempo ----------
// Sustituye la lista de clips de una pista (mover, cortar, recortar, fundidos…)
export const setClips = (id, clips, meta) => updateTrack(id, { clips }, meta);
export const selectClip = (clipId, trackId) => ({ type: SELECT_CLIP, clipId, trackId });
export const setBpm = (bpm) => ({ type: SET_BPM, bpm });
// Zona de bucle: patch con { start, end, on } (cualquiera de ellos)
export const setLoop = (patch) => ({ type: SET_LOOP, patch });
export const setPunch = (on) => ({ type: SET_PUNCH, on });
// Abrir un proyecto (snapshot de storage/projects.js) o empezar uno vacío ({})
export const loadProjectState = (snapshot) => ({ type: LOAD_PROJECT, snapshot });
export const setGrid = (grid) => ({ type: SET_GRID, grid });

export const undo = () => ({ type: UNDO });
export const redo = () => ({ type: REDO });

// ---------- Efectos ----------
// Arrastrar un mando = un solo paso de deshacer
export const setEffectParam = (id, block, key, value) => ({
  type: SET_EFFECT_PARAM,
  id,
  block,
  key,
  value,
  meta: { coalesce: `fx:${id}:${block}:${key}` },
});
export const setEffectBypass = (id, block, bypass) => ({ type: SET_EFFECT_BYPASS, id, block, bypass });
// Comparar con/sin toda la cadena (no cuenta como paso de deshacer)
export const setChainBypass = (id, bypass) => ({
  type: SET_CHAIN_BYPASS,
  id,
  bypass,
  meta: { history: 'skip' },
});
export const applyPreset = (id, presetId) => ({ type: APPLY_PRESET, id, presetId });
// Tonalidad de la canción: se aplica al autotune de todas las pistas de voz
export const setSongKey = (key, scale) => ({ type: SET_SONG_KEY, key, scale });

// ---------- Máster (fase 12) ----------
// patch: { outputDb } y/o { glue|limiter|reverb: { bypass?, params?: {…} } }
export const setMaster = (patch, meta) => ({ type: SET_MASTER, patch, meta });
export const setMasterParam = (block, key, value) =>
  setMaster({ [block]: { params: { [key]: value } } }, { coalesce: `master:${block}:${key}` });
export const setMasterBypass = (block, bypass) => setMaster({ [block]: { bypass } });
export const setMasterOutput = (outputDb) => setMaster({ outputDb }, { coalesce: 'master:output' });
// Canción de referencia (Reference Studio): { src, name } o null. No es un paso de deshacer.
export const setReference = (reference) => ({ type: SET_REFERENCE, reference });
// Hueco para la voz: cuántos dB baja la base mientras suenan las voces
export const setDuck = (id, db) => updateTrack(id, { duckDb: db }, { coalesce: `duck:${id}` });
// Cuánto manda una pista a la reverb compartida (0..1)
export const setReverbSend = (id, amount) => updateTrack(id, { reverbSend: amount }, { coalesce: `send:${id}` });
