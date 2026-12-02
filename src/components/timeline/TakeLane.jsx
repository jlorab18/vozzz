// Carril de una toma (debajo de su pista, al desplegar «Tomas»).
// Comping: arrastra sobre la toma para que ese tramo de la canción suene con
// esta toma; un clic sin arrastrar usa la toma entera. Lo que ya suena de esta
// toma se ve resaltado.

import { useMemo, useRef, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { useProject } from '../../state/projectStore.jsx';
import { setClips, updateTrack } from '../../state/actions.js';
import { compRange, takeUsage } from '../../state/clips.js';
import { snapTime } from '../../utils/grid.js';
import Icon from '../controls/Icon.jsx';
import Waveform from './Waveform.jsx';
import { DRAG_THRESHOLD, HEADER_W } from './constants.js';

export const TAKE_H = 48;

export default function TakeLane({ track, take, zoom, bpm, grid, scrollLeft, laneWidth, contentWidth, locked, timeAt }) {
  const { dispatch } = useProject();
  const dragRef = useRef(null);
  const [range, setRange] = useState(null); // [a, b] mientras se arrastra

  const usage = useMemo(() => takeUsage(track.clips ?? [], take), [track.clips, take]);
  const used = usage.reduce((s, [a, b]) => s + (b - a), 0);
  const clips = useMemo(() => {
    const peaks = engine.getPeaks(take.src);
    const whole = { clip: { ...take, fadeIn: 0, fadeOut: 0 }, peaks, ghost: true };
    const parts = usage.map(([a, b], i) => ({
      clip: { id: `${take.id}-u${i}`, src: take.src, start: a, in: take.in + (a - take.start), len: b - a, fadeIn: 0, fadeOut: 0 },
      peaks,
      plain: true,
    }));
    return [whole, ...parts];
  }, [take, usage]);

  const comp = (a, b) => dispatch(setClips(track.id, compRange(track.clips ?? [], take, a, b)));

  const onPointerDown = (e) => {
    if (e.button !== 0 || locked) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* puntero sin captura (p. ej. eventos sintéticos): se sigue igual */
    }
    dragRef.current = { x0: e.clientX, t0: timeAt(e.clientX), moved: false };
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < DRAG_THRESHOLD) return;
    d.moved = true;
    const s = (t) => (e.altKey ? t : snapTime(t, bpm, grid));
    const a = s(Math.min(d.t0, timeAt(e.clientX)));
    const b = s(Math.max(d.t0, timeAt(e.clientX)));
    d.range = [a, b]; // se lee al soltar (el estado de React puede no estar al día)
    setRange(d.range);
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.moved && d.range) comp(d.range[0], d.range[1]);
    else if (!d.moved) comp(take.start, take.start + take.len);
    setRange(null);
  };

  const remove = () => {
    dispatch(updateTrack(track.id, { takes: track.takes.filter((t) => t.id !== take.id) }));
  };

  const viewStart = scrollLeft / zoom;
  return (
    <div className="take-row" style={{ height: TAKE_H, '--track-color': track.color }}>
      <div className="take-header" style={{ width: HEADER_W }}>
        <span className={`take-dot ${used > 0 ? 'on' : ''}`} />
        <span className="take-name">{take.name}</span>
        <button
          className="tbtn"
          title="Usar la toma entera"
          disabled={locked}
          onClick={() => comp(take.start, take.start + take.len)}
        >
          Usar
        </button>
        <button className="tbtn danger" title="Quitar esta toma de la lista" disabled={locked} onClick={remove}>
          <Icon name="close" size={12} />
        </button>
      </div>
      <div
        className="take-lane"
        style={{ width: contentWidth }}
        title="Arrastra para usar este tramo de la toma · clic para usarla entera (Alt: sin imán)"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
          setRange(null);
        }}
      >
        <div className="lane-sticky" style={{ left: HEADER_W, width: laneWidth }}>
          <Waveform
            clips={clips}
            width={laneWidth}
            height={TAKE_H - 1}
            viewStart={viewStart}
            zoom={zoom}
            color={track.color}
            bpm={bpm}
            grid={grid}
          />
          {range && (
            <div
              className="take-range"
              style={{ left: (range[0] - viewStart) * zoom, width: (range[1] - range[0]) * zoom }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
