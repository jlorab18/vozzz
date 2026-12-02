// Una fila de la línea de tiempo: cabecera de pista + clips.
// Con el ratón sobre un clip: arrastrar = mover, bordes = recortar,
// asas de arriba = fundidos. Alt mientras arrastras = sin imán de rejilla.

import { useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { useProject } from '../../state/projectStore.jsx';
import {
  removeTrack,
  renameTrack,
  selectClip,
  setClips,
  setTrackVolume,
  updateTrack,
} from '../../state/actions.js';
import { isEmptyLayer } from '../../state/tracks.js';
import { snapTime } from '../../utils/grid.js';
import Icon from '../controls/Icon.jsx';
import Meter from '../controls/Meter.jsx';
import Waveform from './Waveform.jsx';
import { CURSORS, applyDrag, hitTest } from './clipDrag.js';
import { DRAG_THRESHOLD, HEADER_W, LANE_H } from './constants.js';

// Mientras se graba, fuerza un redibujado frecuente para ver crecer la onda
function useLiveTick(active) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 80);
    return () => clearInterval(id);
  }, [active]);
  return tick;
}

const formatDb = (db) => (db <= -40 ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);

function TrackHeader({ track, onSelect, takesOpen, onToggleTakes }) {
  const { dispatch } = useProject();
  const [editing, setEditing] = useState(false);
  const volumeDb = track.volumeDb ?? 0;

  const commitName = (value) => {
    const name = value.trim();
    if (name && name !== track.name) dispatch(renameTrack(track.id, name));
    setEditing(false);
  };

  return (
    <div
      className="track-header"
      style={{ width: HEADER_W, '--track-color': track.color }}
      onPointerDown={onSelect}
    >
      <div className="track-top">
        <div className="track-meta">
          {editing ? (
            <input
              className="track-name-input"
              autoFocus
              defaultValue={track.name}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => commitName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setEditing(false);
              }}
            />
          ) : (
            <div
              className="track-name"
              title="Doble clic para renombrar"
              onDoubleClick={() => setEditing(true)}
            >
              {track.name}
            </div>
          )}
          <div className="track-kind">
            {track.recording ? (
              <span className="rec-badge">● Grabando</span>
            ) : track.kind === 'base' ? (
              'Base'
            ) : (
              'Voz'
            )}
          </div>
        </div>

        <div className="track-buttons">
          {(track.takes?.length ?? 0) > 1 && (
            <button
              className={`tbtn ${takesOpen ? 'on-takes' : ''}`}
              title="Ver las tomas para elegir el mejor trozo de cada una (comping)"
              onClick={onToggleTakes}
            >
              {track.takes.length} {takesOpen ? '▴' : '▾'}
            </button>
          )}
          <button
            className={`tbtn ${track.muted ? 'on-mute' : ''}`}
            title="Silenciar"
            onClick={() => dispatch(updateTrack(track.id, { muted: !track.muted }))}
          >
            M
          </button>
          <button
            className={`tbtn ${track.solo ? 'on-solo' : ''}`}
            title="Solo"
            onClick={() => dispatch(updateTrack(track.id, { solo: !track.solo }))}
          >
            S
          </button>
          <button
            className="tbtn danger"
            title="Borrar pista (se puede deshacer)"
            onClick={() => dispatch(removeTrack(track.id))}
            disabled={track.recording}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      </div>

      <div className="track-vol" title="Volumen de la pista (doble clic: 0 dB)">
        <input
          type="range"
          min={-40}
          max={6}
          step={0.5}
          value={volumeDb}
          onChange={(e) => dispatch(setTrackVolume(track.id, Number(e.target.value)))}
          onDoubleClick={() => dispatch(setTrackVolume(track.id, 0))}
        />
        <span className="track-db">{formatDb(volumeDb)} dB</span>
      </div>

      <Meter read={() => engine.getTrackLevel(track.id)} title="Nivel de la pista" />
    </div>
  );
}

const MERGE = { history: 'merge' };

export default function TrackLane({
  track,
  selected,
  selectedClipId,
  zoom,
  bpm,
  grid,
  scrollLeft,
  laneWidth,
  contentWidth,
  locked, // true mientras se graba: no se edita
  timeAt, // clientX -> segundo de la línea de tiempo
  onSelect,
  onSeek,
  takesOpen,
  onToggleTakes,
}) {
  const { dispatch } = useProject();
  const liveVersion = useLiveTick(track.recording);
  const empty = isEmptyLayer(track);
  const dragRef = useRef(null);
  const trackRef = useRef(track);
  trackRef.current = track;

  const clips = useMemo(
    () => (track.clips ?? []).map((clip) => ({ clip, peaks: engine.getPeaks(clip.src) })),
    [track.clips],
  );
  const live = track.recording && track.recSrc
    ? { peaks: engine.getPeaks(track.recSrc), start: track.recStart }
    : null;

  const laneY = (e) => e.clientY - e.currentTarget.getBoundingClientRect().top;

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const t = timeAt(e.clientX);
    const hit = locked ? null : hitTest(track.clips ?? [], t, laneY(e), zoom);
    if (!hit) {
      onSelect();
      dispatch(selectClip(null));
      onSeek(t);
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dispatch(selectClip(hit.clip.id, track.id));
    dragRef.current = { ...hit, t0: t, x0: e.clientX, moved: false, committed: false };
    if (hit.mode === 'move') e.currentTarget.style.cursor = 'grabbing';
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) {
      // Solo pasar por encima: cambiar el cursor según la zona
      if (locked) return;
      const hit = hitTest(track.clips ?? [], timeAt(e.clientX), laneY(e), zoom);
      e.currentTarget.style.cursor = hit ? CURSORS[hit.mode] : '';
      return;
    }
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < DRAG_THRESHOLD) return;
    drag.moved = true;
    const t = timeAt(e.clientX);
    const snap = e.altKey ? (x) => x : (x) => snapTime(x, bpm, grid);
    const next = applyDrag(drag.mode, drag.clip, t - drag.t0, t, {
      snap,
      bufferDuration: engine.getBuffer(drag.clip.src)?.duration ?? drag.clip.in + drag.clip.len,
    });
    const current = trackRef.current.clips.find((c) => c.id === drag.clip.id);
    if (!current || ['start', 'in', 'len', 'fadeIn', 'fadeOut'].every((k) => current[k] === next[k])) return;
    // El primer cambio crea el paso de deshacer; el resto del arrastre se funde en él
    dispatch(
      setClips(
        track.id,
        trackRef.current.clips.map((c) => (c.id === next.id ? next : c)),
        drag.committed ? MERGE : undefined,
      ),
    );
    drag.committed = true;
  };

  const onPointerUp = (e) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    e.currentTarget.style.cursor = drag.mode === 'move' ? 'grab' : e.currentTarget.style.cursor;
    // Clic sin arrastrar sobre un clip: además coloca el cursor
    if (!drag.moved && drag.mode === 'move') onSeek(timeAt(e.clientX));
  };

  return (
    <div
      className={`track-row ${selected ? 'selected' : ''} ${track.muted ? 'muted' : ''} ${track.recording ? 'recording' : ''}`}
      style={{ height: LANE_H }}
    >
      <TrackHeader track={track} onSelect={onSelect} takesOpen={takesOpen} onToggleTakes={onToggleTakes} />
      <div
        className="track-lane"
        style={{ width: contentWidth }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <div className="lane-sticky" style={{ left: HEADER_W, width: laneWidth }}>
          <Waveform
            clips={clips}
            live={live}
            width={laneWidth}
            height={LANE_H - 1}
            viewStart={scrollLeft / zoom}
            zoom={zoom}
            color={track.color}
            label={track.name}
            selectedClipId={selectedClipId}
            bpm={bpm}
            grid={grid}
            version={liveVersion}
          />
          {empty && (
            <div className="lane-empty">
              {selected
                ? 'Capa vacía: coloca el cursor y pulsa grabar'
                : 'Capa vacía: selecciónala para grabar en ella'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
