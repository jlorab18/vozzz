// Tempo del proyecto (BPM + «tap»), rejilla, metrónomo y cuenta atrás.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { useProject } from '../../state/projectStore.jsx';
import { setBpm, setGrid } from '../../state/actions.js';
import { GRID_OPTIONS, MAX_BPM, MIN_BPM } from '../../utils/grid.js';
import Icon from '../controls/Icon.jsx';

// Pulsa al ritmo de la base: media de los últimos golpes
function useTapTempo(onBpm) {
  const taps = useRef([]);
  return () => {
    const now = performance.now();
    const list = taps.current.filter((t) => now - t < 2500);
    list.push(now);
    taps.current = list.slice(-8);
    if (taps.current.length >= 3) {
      const iv = [];
      for (let i = 1; i < taps.current.length; i++) iv.push(taps.current[i] - taps.current[i - 1]);
      const avg = iv.reduce((a, b) => a + b, 0) / iv.length;
      onBpm(Math.round(60000 / avg));
    }
    return taps.current.length;
  };
}

export default function TempoControls({ disabled }) {
  const { state, dispatch } = useProject();
  const metro = useSyncExternalStore(engine.metronome.subscribe, engine.metronome.getState);
  const [draft, setDraft] = useState(String(state.bpm));
  const [tapCount, setTapCount] = useState(0);
  const tapTimer = useRef(null);
  const tap = useTapTempo((bpm) => dispatch(setBpm(bpm)));

  useEffect(() => setDraft(String(state.bpm)), [state.bpm]);

  const commit = () => {
    const v = Number(draft.replace(',', '.'));
    if (v >= MIN_BPM && v <= MAX_BPM) dispatch(setBpm(v));
    else setDraft(String(state.bpm));
  };

  return (
    <div className="tempo">
      <div className="tempo-bpm" title="Tempo de la base (BPM). Afro y dancehall suelen ir entre 95 y 115">
        <input
          className="tempo-input"
          inputMode="decimal"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              dispatch(setBpm(state.bpm + (e.key === 'ArrowUp' ? 1 : -1)));
            }
          }}
        />
        <span>BPM</span>
      </div>
      <button
        className={`btn sm ${tapCount ? 'tapping' : ''}`}
        disabled={disabled}
        title="Pulsa al ritmo del bombo (4 veces o más) para calcular el BPM"
        onClick={() => {
          setTapCount(tap());
          clearTimeout(tapTimer.current);
          tapTimer.current = setTimeout(() => setTapCount(0), 2500);
        }}
      >
        Tap{tapCount ? ` ${tapCount}` : ''}
      </button>

      <label className="tempo-grid" title="Imán: los clips se pegan a la rejilla al moverlos (Alt para soltar libre)">
        <Icon name="magnet" size={16} />
        <select
          className="select sm"
          value={state.grid}
          onChange={(e) => dispatch(setGrid(e.target.value))}
        >
          {GRID_OPTIONS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>

      <button
        className={`icon-btn ${metro.enabled ? 'active' : ''}`}
        title={metro.enabled ? 'Metrónomo activado (K)' : 'Metrónomo (K)'}
        onClick={() => engine.metronome.setEnabled(!metro.enabled)}
      >
        <Icon name="metronome" />
      </button>
      <button
        className={`chip ${metro.countIn ? 'on' : ''}`}
        title="Antes de grabar suena un compás de claqueta para que entres a tiempo"
        onClick={() => engine.metronome.set({ countIn: !metro.countIn })}
      >
        Cuenta 1 compás
      </button>
    </div>
  );
}
