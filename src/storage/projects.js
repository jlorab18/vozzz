// Guardar y abrir proyectos.
//
// Del estado se guarda lo que define la canción (pistas, clips, tomas,
// efectos, tempo, bucle…), no el historial de deshacer ni lo que está pasando
// ahora (grabación en curso). El audio va aparte y solo se escribe el que
// aún no está guardado: cada audio tiene un id fijo (clip.src) y no cambia.

import { engine } from '../audio/AudioEngine.js';
import { decodeFile } from '../audio/decode.js';
import { projectDuration } from '../state/selectors.js';
import { newId } from '../utils/id.js';
import { get, getAll, getAllKeys, write } from './db.js';

const LAST_KEY = 'vozzz.lastProject';

export const getLastProjectId = () => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};
export const setLastProjectId = (id) => {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* sin almacenamiento */
  }
};

// Ids de audio que usa el proyecto (composición + tomas + el original de las
// notas editadas en el editor de afinación + la canción de referencia)
export function audioIdsOf(tracks, reference = null) {
  const ids = new Set();
  for (const t of tracks) {
    for (const c of t.clips ?? []) {
      ids.add(c.src);
      if (c.tune?.origSrc) ids.add(c.tune.origSrc);
    }
    for (const k of t.takes ?? []) ids.add(k.src);
  }
  if (reference?.src) ids.add(reference.src);
  ids.delete(null);
  ids.delete(undefined);
  return [...ids];
}

// Parte del estado que se guarda
export function snapshotOf(state) {
  return {
    tracks: state.tracks.map((t) => ({ ...t, recording: false, recSrc: null })),
    selectedTrackId: state.selectedTrackId,
    cursor: state.cursor,
    zoom: state.zoom,
    bpm: state.bpm,
    grid: state.grid,
    songKey: state.songKey,
    master: state.master,
    reference: state.reference ?? null,
    loop: { ...state.loop, on: false },
    punch: false,
  };
}

function audioRecord(id) {
  const source = engine.getSource(id);
  if (source) return { id, kind: 'file', blob: source.blob, name: source.name, type: source.blob.type };
  const buffer = engine.getBuffer(id);
  if (!buffer) return null;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice().buffer);
  return { id, kind: 'pcm', sampleRate: buffer.sampleRate, channels };
}

/**
 * Guarda el proyecto. `saved` = Set de ids de audio ya escritos (se actualiza).
 * Devuelve el registro del proyecto guardado.
 */
export async function saveProject({ id, name, createdAt }, state, saved) {
  const audioIds = audioIdsOf(state.tracks, state.reference);
  const missing = audioIds.filter((a) => !saved.has(a));
  const audio = missing.map(audioRecord).filter(Boolean);
  const now = Date.now();
  const record = {
    id,
    name,
    createdAt: createdAt ?? now,
    updatedAt: now,
    duration: projectDuration(state.tracks),
    trackCount: state.tracks.length,
    state: snapshotOf(state),
    audioIds,
  };
  await write({ put: { projects: [record], audio } });
  for (const a of audio) saved.add(a.id);
  setLastProjectId(id);
  return record;
}

export async function listProjects() {
  const all = await getAll('projects');
  // Sin el estado completo: la lista solo necesita lo de arriba
  return all
    .map(({ state: _s, ...meta }) => meta)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Abre un proyecto: carga su audio en el motor y devuelve
 * { record, missing } (missing = audios que no se han podido recuperar).
 */
export async function loadProject(id, onProgress) {
  const record = await get('projects', id);
  if (!record) throw new Error('Ese proyecto ya no existe.');
  const ctx = engine.ensureContext();
  const missing = [];
  let done = 0;
  for (const audioId of record.audioIds ?? []) {
    try {
      const a = await get('audio', audioId);
      if (!a) throw new Error('falta');
      if (a.kind === 'file') {
        const file = new File([a.blob], a.name ?? 'audio', { type: a.type || a.blob.type });
        engine.setBuffer(audioId, await decodeFile(ctx, file));
        engine.setSource(audioId, { blob: a.blob, name: a.name });
      } else {
        const len = a.channels[0].byteLength / 4;
        const buffer = ctx.createBuffer(a.channels.length, len, a.sampleRate);
        a.channels.forEach((ch, c) => buffer.copyToChannel(new Float32Array(ch), c));
        engine.setBuffer(audioId, buffer);
      }
    } catch (err) {
      console.error('No se pudo recuperar el audio', audioId, err);
      missing.push(audioId);
    }
    onProgress?.(++done / record.audioIds.length);
  }
  setLastProjectId(id);
  return { record, missing };
}

// Borra el proyecto y el audio que ningún otro proyecto use
export async function deleteProject(id) {
  const all = await getAll('projects');
  const target = all.find((p) => p.id === id);
  if (!target) return;
  const usedElsewhere = new Set(all.filter((p) => p.id !== id).flatMap((p) => p.audioIds ?? []));
  const orphan = (target.audioIds ?? []).filter((a) => !usedElsewhere.has(a));
  await write({ del: { projects: [id], audio: orphan } });
  if (getLastProjectId() === id) setLastProjectId(null);
}

// Limpieza: audio guardado que ya no usa ningún proyecto (tomas borradas…)
export async function pruneOrphanAudio() {
  const [projects, audioKeys] = await Promise.all([getAll('projects'), getAllKeys('audio')]);
  const used = new Set(projects.flatMap((p) => p.audioIds ?? []));
  const orphan = audioKeys.filter((k) => !used.has(k));
  if (orphan.length) await write({ del: { audio: orphan } });
  return orphan.length;
}

export const newProjectMeta = (name = 'Sesión sin título') => ({ id: newId(), name, createdAt: Date.now() });

// Pide al navegador que no borre los datos si falta espacio
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.();
    }
  } catch {
    /* no soportado */
  }
}

export async function storageEstimate() {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { used: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch {
    return null;
  }
}
