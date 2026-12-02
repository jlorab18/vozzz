import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import { NOTE_VALUES, noteMs } from '../../../audio/effects/fx.js';
import Slider from '../../controls/Slider.jsx';
import { useProject } from '../../../state/projectStore.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtHz, fmtMs, fmtPct } from '../format.js';

const D = DEFAULT_PARAMS.fx;

// Centro / ping-pong
export function EchoMode({ track, compact = false }) {
  const p = { ...D, ...track.effects.fx?.params };
  const set = useParam(track, 'fx');
  return (
    <div className={`echo-mode ${compact ? 'compact' : ''}`} role="radiogroup" aria-label="Tipo de eco">
      {[
        [false, 'Centro', 'Las repeticiones suenan en el centro'],
        [true, 'Ping-pong', 'Las repeticiones saltan de izquierda a derecha'],
      ].map(([value, label, title]) => (
        <button key={label} type="button" role="radio" aria-checked={!!p.pingpong === value} className={`chip ${!!p.pingpong === value ? 'on' : ''}`} title={title} onClick={() => set('pingpong')(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default function FxPanel({ track }) {
  const p = { ...D, ...track.effects.fx.params };
  const set = useParam(track, 'fx');
  // El eco se sincroniza con el tempo del proyecto (barra de arriba)
  const { state } = useProject();
  const bpm = state.bpm;

  const side = (
    <div className="fx-side">
      <div className="fx-tempo">
        <span className="rec-small" title="Cámbialo en la barra de arriba">
          Sincronizar con {bpm} BPM
        </span>
        <div className="fx-notes">
          {NOTE_VALUES.map((n) => {
            const ms = noteMs(bpm, n.beats);
            return (
              <button
                key={n.id}
                className={`chip ${Math.abs(p.time - ms) < 1 ? 'on' : ''}`}
                title={`${n.label}: ${ms} ms`}
                onClick={() => set('time')(Math.min(1200, ms))}
              >
                {n.id}
              </button>
            );
          })}
        </div>
      </div>
      <div className="fx-tempo">
        <span className="rec-small">Tipo de eco</span>
        <EchoMode track={track} />
      </div>
    </div>
  );

  return (
    <BlockPanel
      track={track}
      block="fx"
      title="FX · Eco"
      hint="Repeticiones de la voz, sincronizadas con la base. «Apartar» las baja mientras cantas para que salgan en los huecos y no tapen la letra."
      aside={side}
    >
      <Slider label="Tiempo" value={p.time} min={30} max={1200} step={1} log defaultValue={D.time} format={fmtMs} onChange={set('time')} />
      <Slider label="Repeticiones" value={p.feedback} min={0} max={0.9} step={0.01} defaultValue={D.feedback} format={fmtPct} onChange={set('feedback')} />
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Apartar" value={p.duck} min={0} max={1} step={0.01} defaultValue={D.duck} format={fmtPct} onChange={set('duck')} />
      <Slider label="Corte graves" value={p.lowCut} min={40} max={2000} step={10} log defaultValue={D.lowCut} format={fmtHz} onChange={set('lowCut')} />
      <Slider label="Corte agudos" value={p.highCut} min={1000} max={16000} step={100} log defaultValue={D.highCut} format={fmtHz} onChange={set('highCut')} />
    </BlockPanel>
  );
}
