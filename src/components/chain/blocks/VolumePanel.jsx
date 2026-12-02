import { useProject } from '../../../state/projectStore.jsx';
import { setDuck, setTrackVolume } from '../../../state/actions.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtDb, fmtDbPlain, fmtPan } from '../format.js';

export default function VolumePanel({ track }) {
  const { dispatch } = useProject();
  const p = track.effects.volume.params;
  const set = useParam(track, 'volume');
  const isBase = track.kind !== 'voice';

  return (
    <BlockPanel
      track={track}
      block="volume"
      title="Volumen"
      hint={
        isBase
          ? 'Nivel de la base en la mezcla y su posición. «Hueco» la baja unos dB solo mientras cantas, para que la voz se entienda sin subirla.'
          : 'Nivel de la pista en la mezcla (el mismo deslizador de su cabecera) y su posición izquierda-derecha.'
      }
    >
      <Slider
        label="Volumen"
        value={track.volumeDb ?? 0}
        min={-40}
        max={6}
        step={0.5}
        defaultValue={0}
        format={fmtDb}
        onChange={(v) => dispatch(setTrackVolume(track.id, v))}
      />
      <Slider label="Panorama" value={p.pan} min={-1} max={1} step={0.01} bipolar defaultValue={0} format={fmtPan} onChange={set('pan')} />
      {isBase && (
        <Slider label="Hueco" value={track.duckDb ?? 0} min={0} max={12} step={0.5} defaultValue={0} format={fmtDbPlain} onChange={(v) => dispatch(setDuck(track.id, v))} />
      )}
    </BlockPanel>
  );
}
