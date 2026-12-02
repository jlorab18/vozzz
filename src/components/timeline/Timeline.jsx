// Línea de tiempo: regla + pistas + cursor. Admite soltar archivos de audio.
// Zoom: Ctrl + rueda (o los botones de la esquina). Desplazamiento: Mayús + rueda.
// Los clips se editan directamente en cada pista (ver TrackLane).

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { selectClip, selectTrack, setCursor, setLoop, setZoom } from '../../state/actions.js';
import TakeLane from './TakeLane.jsx';
import { projectDuration } from '../../state/selectors.js';
import { importAudioFiles } from '../../state/importAudio.js';
import { clamp } from '../../utils/time.js';
import Icon from '../controls/Icon.jsx';
import Ruler from './Ruler.jsx';
import TrackLane from './TrackLane.jsx';
import Playhead from './Playhead.jsx';
import { HEADER_W, MAX_ZOOM, MIN_ZOOM, RULER_H } from './constants.js';

export default function Timeline({ transport, notify, onImportClick, onAddLayer, locked }) {
  const { state, dispatch } = useProject();
  const { tracks, zoom, cursor, selectedTrackId, selectedClipId, bpm, grid, loop } = state;

  // Pistas con las tomas desplegadas
  const [openTakes, setOpenTakes] = useState(() => new Set());
  const toggleTakes = (id) =>
    setOpenTakes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const scrollRef = useRef(null);
  const pendingScroll = useRef(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewW, setViewW] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const laneW = Math.max(0, viewW - HEADER_W);
  const duration = projectDuration(tracks);
  const contentW = Math.max(laneW, (duration + 8) * zoom);

  // Medir el ancho visible
  useEffect(() => {
    const el = scrollRef.current;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // ---------- Zoom ----------
  const zoomAround = useCallback(
    (newZoom, anchorX) => {
      const el = scrollRef.current;
      const z = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
      const t = (el.scrollLeft + anchorX) / zoomRef.current;
      pendingScroll.current = Math.max(0, t * z - anchorX);
      dispatch(setZoom(z));
    },
    [dispatch],
  );

  const fitToView = useCallback(() => {
    if (!laneW || !duration) return;
    pendingScroll.current = 0;
    dispatch(setZoom(clamp(laneW / (duration * 1.04), MIN_ZOOM, MAX_ZOOM)));
  }, [laneW, duration, dispatch]);

  // Tras cambiar el zoom, recolocar el scroll para mantener el punto de anclaje
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (pendingScroll.current != null) {
      el.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
    setScrollLeft(el.scrollLeft);
  }, [zoom]);

  // Ctrl + rueda = zoom (necesita listener no pasivo)
  useEffect(() => {
    const el = scrollRef.current;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const anchor = Math.max(0, e.clientX - r.left - HEADER_W);
      zoomAround(zoomRef.current * Math.exp(-e.deltaY * 0.0015), anchor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAround]);

  // Ajustar a la vista al cargar la primera base
  const prevCount = useRef(0);
  useEffect(() => {
    if (prevCount.current === 0 && tracks.length > 0) fitToView();
    prevCount.current = tracks.length;
  }, [tracks.length, fitToView]);

  // ---------- Cursor ----------
  const timeAtClientX = (clientX) => {
    const el = scrollRef.current;
    const r = el.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - HEADER_W + el.scrollLeft) / zoom);
  };

  // ---------- Arrastrar y soltar ----------
  const dropHandlers = {
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: (e) => {
      if (e.currentTarget.contains(e.relatedTarget)) return;
      setDragOver(false);
    },
    onDrop: (e) => {
      e.preventDefault();
      setDragOver(false);
      if (locked) return;
      importAudioFiles([...e.dataTransfer.files], { dispatch, notify });
    },
  };

  return (
    <div className={`timeline ${dragOver ? 'drag-over' : ''}`} {...dropHandlers}>
      <div className="timeline-heading">
        <div><span className="timeline-heading-icon"><Icon name="wave" size={18} /></span><b>Sesión</b><span className="timeline-track-count">{tracks.length} {tracks.length === 1 ? 'pista' : 'pistas'}</span></div>
        <div><span className="timeline-hint">Arrastra audio para empezar</span><button className="btn sm" onClick={onAddLayer} disabled={locked}><Icon name="plus" size={15} />Añadir pista</button></div>
      </div>
      <div className="timeline-ruler-row" style={{ height: RULER_H }}>
        <div className="ruler-corner" style={{ width: HEADER_W }}>
          <span className="ruler-corner-label">Pistas</span>
          <button className="icon-btn sm" title="Alejar" onClick={() => zoomAround(zoom / 1.5, laneW / 2)}>
            <Icon name="minus" size={16} />
          </button>
          <button className="icon-btn sm" title="Acercar (Ctrl + rueda)" onClick={() => zoomAround(zoom * 1.5, laneW / 2)}>
            <Icon name="plus" size={16} />
          </button>
          <button className="icon-btn sm" title="Ajustar a la vista" onClick={fitToView} disabled={!duration}>
            <Icon name="fit" size={16} />
          </button>
        </div>
        <Ruler
          width={laneW}
          zoom={zoom}
          scrollLeft={scrollLeft}
          cursor={cursor}
          bpm={bpm}
          grid={grid}
          loop={loop}
          onLoop={locked ? null : (patch) => dispatch(setLoop(patch))}
          onSeek={transport.seek}
          onScrub={(t) => {
            if (!transport.playing) dispatch(setCursor(t));
          }}
        />
      </div>

      <div
        className="timeline-scroll"
        ref={scrollRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
      >
        <div className="timeline-content" style={{ width: HEADER_W + contentW }}>
          {tracks.map((track) => {
            const showTakes = openTakes.has(track.id) && (track.takes?.length ?? 0) > 0;
            return (
              <Fragment key={track.id}>
                <TrackLane
                  track={track}
                  selected={track.id === selectedTrackId}
                  selectedClipId={selectedClipId}
                  zoom={zoom}
                  bpm={bpm}
                  grid={grid}
                  scrollLeft={scrollLeft}
                  laneWidth={laneW}
                  contentWidth={contentW}
                  locked={locked}
                  timeAt={timeAtClientX}
                  onSelect={() => dispatch(selectTrack(track.id))}
                  onSeek={transport.seek}
                  takesOpen={showTakes}
                  onToggleTakes={() => toggleTakes(track.id)}
                />
                {showTakes &&
                  track.takes.map((take) => (
                    <TakeLane
                      key={take.id}
                      track={track}
                      take={take}
                      zoom={zoom}
                      bpm={bpm}
                      grid={grid}
                      scrollLeft={scrollLeft}
                      laneWidth={laneW}
                      contentWidth={contentW}
                      locked={locked}
                      timeAt={timeAtClientX}
                    />
                  ))}
              </Fragment>
            );
          })}
          {tracks.length > 0 && (
            <div
              className="timeline-filler"
              onPointerDown={(e) => {
                if (e.button === 0 && e.clientX - e.currentTarget.getBoundingClientRect().left > HEADER_W) {
                  dispatch(selectClip(null));
                  transport.seek(timeAtClientX(e.clientX));
                }
              }}
            />
          )}
        </div>

        {tracks.length === 0 && (
          <div className="timeline-empty">
            <div className="empty-wave" aria-hidden="true">{[12, 23, 38, 19, 48, 66, 37, 54, 25, 43, 19, 29, 12].map((height, i) => <i key={i} style={{ height }} />)}</div>
            <span className="eyebrow">TU PRÓXIMO TEMA EMPIEZA AQUÍ</span>
            <h1>Dale voz a tu idea.</h1>
            <p>Arrastra una base, conecta tu micro y crea algo tuyo.</p>
            <button className="btn primary" onClick={onImportClick}>
              <Icon name="plus" size={17} /> Importar mi primera base
            </button>
            <span className="empty-file-hint">WAV, MP3 y otros formatos de audio</span>
            <div className="empty-steps"><span><b>01</b> Importa tu base</span><i /><span><b>02</b> Graba tu voz</span><i /><span><b>03</b> Encuentra tu sonido</span></div>
          </div>
        )}
      </div>

      {tracks.length > 0 && loop.end - loop.start > 0 && (
        <div className="loop-layer" style={{ left: HEADER_W, width: laneW }}>
          <div
            className={`loop-zone ${loop.on ? 'on' : ''}`}
            style={{ left: loop.start * zoom - scrollLeft, width: (loop.end - loop.start) * zoom }}
          />
        </div>
      )}

      {tracks.length > 0 && (
        <Playhead zoom={zoom} cursor={cursor} scrollRef={scrollRef} width={laneW} />
      )}
    </div>
  );
}
