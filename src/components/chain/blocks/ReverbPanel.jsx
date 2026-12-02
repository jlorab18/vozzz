import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtHz, fmtMs, fmtPct, fmtSec } from '../format.js';

const D = DEFAULT_PARAMS.reverb;

export default function ReverbPanel({ track }) {
  const p = track.effects.reverb.params;
  const set = useParam(track, 'reverb');

  return (
    <BlockPanel
      track={track}
      block="reverb"
      title="Reverberación"
      hint="El espacio alrededor de la voz. El pre-delay separa la voz de la cola y la mantiene clara."
    >
      <Slider label="Tamaño" value={p.decay} min={0.3} max={6} step={0.1} log defaultValue={D.decay} format={fmtSec} onChange={set('decay')} />
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Pre-delay" value={p.preDelay} min={0} max={150} step={1} defaultValue={D.preDelay} format={fmtMs} onChange={set('preDelay')} />
      <Slider label="Brillo" value={p.tone} min={1500} max={16000} step={50} log defaultValue={D.tone} format={fmtHz} onChange={set('tone')} />
    </BlockPanel>
  );
}
