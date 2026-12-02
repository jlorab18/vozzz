// Guardado de proyectos en el navegador (IndexedDB).
//
// - Al arrancar se abre el último proyecto.
// - Autoguardado unos segundos después de cada cambio (nunca durante una toma).
// - Una sesión vacía no se guarda hasta que tiene alguna pista.
// - Si cierras la pestaña con cambios sin guardar, el navegador avisa.

import { useCallback, useEffect, useRef, useState } from 'react';
import { engine } from '../audio/AudioEngine.js';
import { loadProjectState } from './actions.js';
import {
  deleteProject,
  getLastProjectId,
  listProjects,
  loadProject,
  newProjectMeta,
  pruneOrphanAudio,
  requestPersistence,
  saveProject,
} from '../storage/projects.js';

const AUTOSAVE_MS = 1500;

export function useProjectPersistence({ state, dispatch, recording, notify }) {
  const [meta, setMeta] = useState(null); // { id, name, createdAt, saved }
  const [status, setStatus] = useState('loading'); // loading | idle | dirty | saving | saved | error
  const [savedAt, setSavedAt] = useState(null);
  const savedAudio = useRef(new Set());
  const stateRef = useRef(state);
  stateRef.current = state;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const dirtyRef = useRef(false);
  const savingRef = useRef(null); // promesa del guardado en curso
  const skipNextChange = useRef(false);

  const save = useCallback(async () => {
    const m = metaRef.current;
    if (!m) return;
    const s = stateRef.current;
    if (!s.tracks.length && !m.saved) return; // nada que guardar todavía
    if (savingRef.current) await savingRef.current;
    dirtyRef.current = false;
    setStatus('saving');
    const job = saveProject(m, s, savedAudio.current)
      .then((record) => {
        setMeta((cur) => (cur?.id === record.id ? { ...cur, createdAt: record.createdAt, saved: true } : cur));
        setSavedAt(record.updatedAt);
        setStatus(dirtyRef.current ? 'dirty' : 'saved');
      })
      .catch((err) => {
        console.error(err);
        dirtyRef.current = true;
        setStatus('error');
        const full = err?.name === 'QuotaExceededError';
        notify(
          full
            ? 'No queda espacio para guardar. Borra proyectos viejos en Archivo → Abrir proyecto.'
            : `No se pudo guardar el proyecto: ${err?.message ?? err}`,
          'error',
        );
      })
      .finally(() => {
        savingRef.current = null;
      });
    savingRef.current = job;
    await job;
  }, [notify]);

  const open = useCallback(
    async (id, { quiet = false } = {}) => {
      if (dirtyRef.current) await save();
      setStatus('loading');
      engine.resetAudio();
      try {
        const { record, missing } = await loadProject(id);
        savedAudio.current = new Set((record.audioIds ?? []).filter((a) => !missing.includes(a)));
        skipNextChange.current = true;
        dispatch(loadProjectState(record.state));
        setMeta({ id: record.id, name: record.name, createdAt: record.createdAt, saved: true });
        setSavedAt(record.updatedAt);
        setStatus('saved');
        if (missing.length) {
          notify(`«${record.name}» abierto, pero faltan ${missing.length} audios que no se han podido recuperar.`, 'error');
        } else if (!quiet) {
          notify(`Proyecto «${record.name}» abierto.`, 'ok');
        }
        return true;
      } catch (err) {
        console.error(err);
        if (!quiet) notify(`No se pudo abrir el proyecto: ${err?.message ?? err}`, 'error');
        setMeta(newProjectMeta());
        setStatus('idle');
        return false;
      }
    },
    [dispatch, notify, save],
  );

  const newProject = useCallback(async () => {
    if (dirtyRef.current) await save();
    engine.resetAudio();
    savedAudio.current = new Set();
    skipNextChange.current = true;
    dispatch(loadProjectState({}));
    setMeta(newProjectMeta());
    setSavedAt(null);
    setStatus('idle');
  }, [dispatch, save]);

  const rename = useCallback((name) => {
    const clean = name.trim().slice(0, 80);
    if (!clean) return;
    dirtyRef.current = true;
    setStatus('dirty');
    setMeta((m) => (m ? { ...m, name: clean } : m));
  }, []);

  const remove = useCallback(
    async (id) => {
      await deleteProject(id);
      if (metaRef.current?.id === id) {
        dirtyRef.current = false;
        await newProject();
      }
    },
    [newProject],
  );

  // Al arrancar: abrir el último proyecto
  useEffect(() => {
    requestPersistence();
    const last = getLastProjectId();
    if (last) {
      open(last, { quiet: true }).then((ok) => {
        if (ok) notify('Proyecto recuperado: sigues donde lo dejaste.', 'ok');
      });
    } else {
      setMeta(newProjectMeta());
      setStatus('idle');
    }
    pruneOrphanAudio().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autoguardado: cualquier cambio de la canción (no del cursor ni del zoom)
  const { tracks, bpm, grid, songKey, loop, master, reference } = state;
  useEffect(() => {
    if (!meta || status === 'loading') return undefined;
    if (skipNextChange.current) {
      skipNextChange.current = false;
      return undefined;
    }
    if (!tracks.length && !meta.saved) return undefined;
    dirtyRef.current = true;
    setStatus((s) => (s === 'saving' ? s : 'dirty'));
    if (recording) return undefined; // se guarda al terminar la toma
    const t = setTimeout(save, AUTOSAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, bpm, grid, songKey, master, reference, loop.start, loop.end, meta?.name, recording]);

  // Avisar al cerrar la pestaña si hay cambios sin guardar
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!dirtyRef.current && !savingRef.current) return;
      save();
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [save]);

  return { meta, status, savedAt, save, open, newProject, rename, remove, list: listProjects };
}
