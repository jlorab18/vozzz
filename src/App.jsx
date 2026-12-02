import { useCallback, useEffect, useRef, useState } from 'react';
import { engine } from './audio/AudioEngine.js';
import { ProjectProvider, useProject } from './state/projectStore.jsx';
import { useAudioSync } from './state/useAudioSync.js';
import { useAutoStop, useTransport } from './state/useTransport.js';
import { addEmptyLayer, useRecording } from './state/useRecording.js';
import { redo, setLoop, setPunch, undo } from './state/actions.js';
import { barSeconds } from './utils/grid.js';
import { projectDuration, selectedTrack } from './state/selectors.js';
import ExportDialog from './components/export/ExportDialog.jsx';
import { findClip, trackHasAudio } from './state/clips.js';
import {
  deleteSelectedClip,
  duplicateSelectedClip,
  nudgeSelectedClip,
  splitAtCursor,
} from './state/editing.js';
import { importAudioFiles } from './state/importAudio.js';
import TopBar from './components/layout/TopBar.jsx';
import BottomBar from './components/layout/BottomBar.jsx';
import Timeline from './components/timeline/Timeline.jsx';
import EffectChain from './components/chain/EffectChain.jsx';
import RecordingPanel from './components/recording/RecordingPanel.jsx';
import MonitorWarning from './components/recording/MonitorWarning.jsx';
import StudioHeader from './components/layout/StudioHeader.jsx';
import Sidebar from './components/layout/Sidebar.jsx';
import MixAssistant from './components/layout/MixAssistant.jsx';
import { useAssistant } from './assistant/useAssistant.js';
import KeyboardHelp from './components/layout/KeyboardHelp.jsx';
import Icon from './components/controls/Icon.jsx';
import { PRESETS } from './audio/effects/presets.js';
import { useProjectPersistence } from './state/useProjectPersistence.js';
import ProjectsDialog from './components/project/ProjectsDialog.jsx';

export default function App() {
  return (
    <ProjectProvider>
      <Studio />
    </ProjectProvider>
  );
}

// Texto del estado de guardado para la cabecera («Guardado hace 5 s»…)
function useSaveLabel({ status, savedAt }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 10000);
    return () => clearInterval(id);
  }, []);
  if (status === 'loading') return 'Abriendo proyecto…';
  if (status === 'saving') return 'Guardando…';
  if (status === 'error') return 'Sin guardar (error)';
  if (status === 'dirty') return 'Cambios sin guardar';
  if (status === 'saved' && savedAt) {
    const s = Math.round((Date.now() - savedAt) / 1000);
    return s < 10 ? 'Guardado' : s < 60 ? `Guardado hace ${s} s` : `Guardado hace ${Math.round(s / 60)} min`;
  }
  return 'Sin guardar todavía';
}

// Interruptor de la interfaz que se recuerda entre visitas (localStorage)
function useStoredFlag(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved == null ? initial : saved === '1';
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value ? '1' : '0');
    } catch {
      /* sin almacenamiento: solo dura esta visita */
    }
  }, [key, value]);
  return [value, setValue];
}

// Barra fina que queda con los efectos ocultos: pista seleccionada y su preset
function EffectsBar({ track, onOpen }) {
  const preset = track ? PRESETS.find((p) => p.id === track.effects?.preset) : null;
  const active = track
    ? ['autotune', 'compressor', 'eq', 'fx', 'reverb'].filter((b) => track.effects?.[b] && !track.effects[b].bypass).length
    : 0;
  return (
    <button className="effects-bar" onClick={onOpen} title="Mostrar los efectos (E)" aria-expanded="false">
      <span className="effects-bar-title">
        <Icon name="eq" size={16} /> Efectos
      </span>
      {track ? (
        <span className="effects-bar-info">
          <i style={{ background: track.color }} />
          {track.name}
          {preset && <em>· {preset.name}{track.effects.presetDirty ? ' (modificado)' : ''}</em>}
          <em>· {track.effects?.chainBypass ? 'cadena en bypass' : `${active} ${active === 1 ? 'efecto activo' : 'efectos activos'}`}</em>
        </span>
      ) : (
        <span className="effects-bar-info">Selecciona una pista para ver sus efectos</span>
      )}
      <span className="effects-bar-open">
        Mostrar <span aria-hidden="true">▴</span>
      </span>
    </button>
  );
}

function useNotice() {
  const [notice, setNotice] = useState(null);
  const notify = useCallback((text, kind = 'info') => {
    setNotice({ text, kind, id: Date.now() + Math.random() });
  }, []);
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), notice.kind === 'error' ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [notice]);
  return [notice, notify];
}

// Atajos: Espacio = reproducir/parar, Inicio = volver al principio, R = grabar,
// Ctrl+Z = deshacer, Ctrl+Y / Ctrl+Mayús+Z = rehacer, Ctrl+E = exportar,
// S = cortar en el cursor, Supr = borrar clip, Ctrl+D = duplicar clip,
// ← → = empujar clip, K = metrónomo, L = bucle, P = punch-in, E = mostrar/ocultar efectos,
// Ctrl+S = guardar ahora, Ctrl+O = abrir proyecto
function useKeyboard(handlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    // Los deslizadores y casillas no cuentan como "escribiendo"
    const isTyping = (el) =>
      (el.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(el.type)) ||
      ['TEXTAREA', 'SELECT'].includes(el.tagName) ||
      el.isContentEditable;
    const onKeyDown = (e) => {
      if (isTyping(e.target)) return;
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'KeyE') {
          e.preventDefault();
          ref.current.openExport();
        } else if (e.code === 'KeyZ' && !e.shiftKey) {
          e.preventDefault();
          ref.current.undo();
        } else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) {
          e.preventDefault();
          ref.current.redo();
        } else if (e.code === 'KeyD') {
          e.preventDefault();
          ref.current.duplicate();
        } else if (e.code === 'KeyS') {
          e.preventDefault();
          ref.current.saveNow();
        } else if (e.code === 'KeyO') {
          e.preventDefault();
          ref.current.openProjects();
        }
        return;
      }
      if (e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) ref.current.togglePlay();
      } else if (e.code === 'Home') {
        e.preventDefault();
        ref.current.toStart();
      } else if (e.code === 'KeyR' && !e.repeat) {
        e.preventDefault();
        ref.current.toggleRecord();
      } else if (e.code === 'KeyS' && !e.repeat) {
        e.preventDefault();
        ref.current.split();
      } else if (e.code === 'KeyK' && !e.repeat) {
        e.preventDefault();
        ref.current.toggleMetronome();
      } else if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        ref.current.toggleEffects();
      } else if (e.code === 'KeyL' && !e.repeat) {
        e.preventDefault();
        ref.current.toggleLoop();
      } else if (e.code === 'KeyP' && !e.repeat) {
        e.preventDefault();
        ref.current.togglePunch();
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        ref.current.remove();
      } else if (
        (e.code === 'ArrowLeft' || e.code === 'ArrowRight') &&
        (e.target === document.body || e.target.closest?.('.timeline'))
      ) {
        // Empujar el clip seleccionado (Mayús = 10 ms)
        e.preventDefault();
        ref.current.nudge(e.code === 'ArrowLeft' ? -1 : 1, e.shiftKey);
      }
    };
    const onKeyUp = (e) => {
      if (e.code === 'Space' && !isTyping(e.target)) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}

function Studio() {
  const { state, dispatch } = useProject();
  const [notice, notify] = useNotice();
  const fileInputRef = useRef(null);
  const [panelOpen, setPanelOpen] = useState(false);
  // null | { forRecording: boolean }
  const [askMonitor, setAskMonitor] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [activeView, setActiveView] = useState('studio');
  const [effectsOpen, setEffectsOpen] = useStoredFlag('vozzz.ui.effectsOpen', true);

  useAudioSync(state.tracks, state.selectedTrackId, state.bpm, state.loop, state.master);
  const transport = useTransport();
  const recording = useRecording({ notify });
  const { rec } = recording;
  const assistant = useAssistant({ state, dispatch, busy: rec.recording || rec.measuring, enabled: assistantOpen });
  const persistence = useProjectPersistence({ state, dispatch, recording: rec.recording, notify });
  const [projectsOpen, setProjectsOpen] = useState(false);
  const saveLabel = useSaveLabel(persistence);
  const openProjects = () => {
    if (rec.recording) return;
    if (transport.playing) transport.stop();
    setProjectsOpen(true);
  };
  const saveNow = async () => {
    if (rec.recording) return;
    if (!state.tracks.length) {
      notify('Añade una base o graba algo: una sesión vacía no se guarda.');
      return;
    }
    await persistence.save();
    notify(`Guardado «${persistence.meta?.name ?? 'proyecto'}».`, 'ok');
  };
  const newProject = async () => {
    if (rec.recording) return;
    await persistence.newProject();
    notify('Proyecto nuevo. El anterior sigue guardado en Archivo → Abrir proyecto.', 'ok');
  };
  const duration = projectDuration(state.tracks);
  // En bucle no se para al llegar al final de la canción
  useAutoStop(transport.playing && !rec.recording && !state.loop.on, duration);
  const openFilePicker = () => fileInputRef.current?.click();
  const closePanel = useCallback(() => setPanelOpen(false), []);

  const enableMonitor = async () => {
    const recorder = engine.recorder;
    try {
      if (recorder.getState().micStatus !== 'on') await recorder.openMic();
      recorder.setMonitor(true);
      notify('Monitor activado: ya te oyes por los auriculares.', 'ok');
    } catch {
      notify(recorder.getState().error, 'error');
    }
  };

  const toggleMonitor = () => {
    if (rec.monitor) {
      engine.recorder.setMonitor(false);
    } else if (rec.monitorAsked) {
      enableMonitor();
    } else {
      setAskMonitor({ forRecording: false });
    }
  };

  // La primera vez que grabas te pregunta si quieres oírte
  const toggleRecord = () => {
    if (!rec.recording && !rec.monitorAsked) {
      setAskMonitor({ forRecording: true });
      return;
    }
    recording.toggle();
  };

  const onMonitorChoice = async (listen) => {
    const forRecording = askMonitor?.forRecording;
    setAskMonitor(null);
    engine.recorder.markMonitorAsked();
    if (listen) await enableMonitor();
    else engine.recorder.setMonitor(false);
    if (forRecording) recording.start();
  };

  const doUndo = () => {
    if (rec.recording) return;
    if (state.history.past.length) dispatch(undo());
  };
  const doRedo = () => {
    if (rec.recording) return;
    if (state.history.future.length) dispatch(redo());
  };

  const onAddLayer = () => {
    addEmptyLayer(state, dispatch);
    notify('Capa añadida: coloca el cursor y pulsa grabar.', 'ok');
  };

  const canExport = state.tracks.some(trackHasAudio);
  const openExport = () => {
    if (rec.recording || !canExport) return;
    if (transport.playing) transport.pause();
    setExportOpen(true);
  };

  // Edición de clips (bloqueada mientras se graba)
  const runEdit = (fn, ...args) => {
    if (rec.recording) return;
    const r = fn(state, dispatch, ...args);
    if (!r.ok && r.msg) notify(r.msg);
  };
  const edit = {
    split: () => runEdit(splitAtCursor),
    remove: () => runEdit(deleteSelectedClip),
    duplicate: () => runEdit(duplicateSelectedClip),
    nudge: (dir, fine) => runEdit(nudgeSelectedClip, dir, fine),
    hasClip: !!findClip(state.tracks, state.selectedClipId),
  };

  // Bucle: si no hay zona, se crea una (el clip seleccionado o 4 compases desde el cursor)
  const toggleLoop = () => {
    if (rec.recording) return;
    const { loop } = state;
    if (loop.on) {
      dispatch(setLoop({ on: false }));
      return;
    }
    if (loop.end - loop.start > 0.25) {
      dispatch(setLoop({ on: true }));
      return;
    }
    const bar = barSeconds(state.bpm);
    const sel = findClip(state.tracks, state.selectedClipId)?.clip;
    const zone = sel
      ? { start: Math.floor(sel.start / bar) * bar, end: Math.ceil((sel.start + sel.len) / bar) * bar }
      : { start: Math.floor(state.cursor / bar) * bar, end: Math.floor(state.cursor / bar) * bar + 4 * bar };
    dispatch(setLoop({ ...zone, on: true }));
    notify('Bucle creado. Ajusta la zona arrastrando sus bordes en la franja de arriba de la regla.', 'ok');
  };
  const togglePunch = () => {
    if (rec.recording) return;
    dispatch(setPunch(!state.punch));
    if (!state.punch && state.loop.end - state.loop.start <= 0.25) {
      notify('Punch activado: marca la zona a regrabar arrastrando en la franja de arriba de la regla.');
    }
  };

  useKeyboard({
    saveNow,
    openProjects,
    toggleEffects: () => setEffectsOpen((open) => !open),
    toggleLoop,
    togglePunch,
    togglePlay: transport.toggle,
    toStart: transport.toStart,
    toggleRecord,
    undo: doUndo,
    redo: doRedo,
    openExport,
    ...edit,
    toggleMetronome: () => engine.metronome.setEnabled(!engine.metronome.getState().enabled),
  });

  return (
    <div className={`app studio-app ${assistantOpen ? 'with-assistant' : ''} ${effectsOpen ? '' : 'effects-collapsed'}`}>
      <StudioHeader
        trackCount={state.tracks.length}
        recording={rec.recording}
        onImport={openFilePicker}
        onExport={openExport}
        canExport={canExport}
        onAddLayer={onAddLayer}
        onUndo={doUndo}
        onRedo={doRedo}
        canUndo={state.history.past.length > 0}
        canRedo={state.history.future.length > 0}
        onHelp={() => setHelpOpen(true)}
        onSettings={() => setPanelOpen((open) => !open)}
        onToggleAssistant={() => setAssistantOpen((open) => !open)}
        assistantOpen={assistantOpen}
        projectName={persistence.meta?.name}
        onRename={persistence.rename}
        saveLabel={saveLabel}
        saveError={persistence.status === 'error'}
        onNewProject={newProject}
        onOpenProjects={openProjects}
        onSaveNow={saveNow}
      />
      <Sidebar
        onImport={openFilePicker}
        onAddLayer={onAddLayer}
        onExport={openExport}
        canExport={canExport}
        busy={rec.recording}
        activeView={activeView}
        onView={(view) => {
          setActiveView(view);
          // Ir a Efectos o Presets desde la barra lateral los vuelve a mostrar
          if (view !== 'studio') setEffectsOpen(true);
        }}
        onHelp={() => setHelpOpen(true)}
        onSettings={() => setPanelOpen(true)}
      />
      <TopBar
        onImportClick={openFilePicker}
        onAddLayer={onAddLayer}
        onUndo={doUndo}
        onRedo={doRedo}
        canUndo={state.history.past.length > 0}
        canRedo={state.history.future.length > 0}
        busy={rec.recording}
        edit={edit}
        transport={transport}
        rec={rec}
        cursor={state.cursor}
        onToggleRecord={toggleRecord}
        hasTracks={state.tracks.length > 0}
      />

      <main className="timeline-area" id="studio" aria-label="Pistas de audio">
        <Timeline
          transport={transport}
          notify={notify}
          onImportClick={openFilePicker}
          locked={rec.recording}
          onAddLayer={onAddLayer}
        />
      </main>

      {assistantOpen && <MixAssistant assistant={assistant} onClose={() => setAssistantOpen(false)} busy={rec.recording || rec.measuring} />}

      <section className="chain-area" id="effects" aria-label="Efectos de audio">
        {effectsOpen ? (
          <>
            <button
              className="effects-collapse"
              onClick={() => setEffectsOpen(false)}
              title="Ocultar los efectos para ver la sesión completa (E)"
              aria-expanded="true"
            >
              Ocultar efectos <span aria-hidden="true">▾</span>
            </button>
            <EffectChain notify={notify} view={activeView} onView={setActiveView} busy={rec.recording} />
          </>
        ) : (
          <EffectsBar track={selectedTrack(state)} onOpen={() => setEffectsOpen(true)} />
        )}
      </section>

      <BottomBar
        transport={transport}
        recording={recording}
        cursor={state.cursor}
        duration={duration}
        hasTracks={state.tracks.length > 0}
        panelOpen={panelOpen}
        onTogglePanel={() => setPanelOpen((o) => !o)}
        onToggleMonitor={toggleMonitor}
        onToggleRecord={toggleRecord}
        onExport={openExport}
        canExport={canExport}
        loop={state.loop}
        punch={state.punch}
        onToggleLoop={toggleLoop}
        onTogglePunch={togglePunch}
      />

      {projectsOpen && (
        <ProjectsDialog persistence={persistence} busy={rec.recording} onClose={() => setProjectsOpen(false)} />
      )}

      {helpOpen &&<KeyboardHelp onClose={() => setHelpOpen(false)} />}

      {exportOpen && (
        <ExportDialog
          tracks={state.tracks}
          selectedTrack={selectedTrack(state)}
          master={state.master}
          notify={notify}
          onClose={() => setExportOpen(false)}
        />
      )}

      {panelOpen && <RecordingPanel rec={rec} notify={notify} onClose={closePanel} />}

      {askMonitor && (
        <MonitorWarning
          forRecording={askMonitor.forRecording}
          onCancel={() => setAskMonitor(null)}
          onChoose={onMonitorChoice}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3"
        multiple
        hidden
        onChange={(e) => {
          importAudioFiles([...e.target.files], { dispatch, notify });
          e.target.value = '';
        }}
      />

      {notice && (
        <div key={notice.id} className={`toast ${notice.kind}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
