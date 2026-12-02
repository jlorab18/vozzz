// Paneles completos de los efectos creativos: Chorus, Distorsión y Radio.

import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtDb, fmtDbPlain, fmtHz, fmtPct } from '../format.js';

const params = (track, block) => ({ ...DEFAULT_PARAMS[block], ...track.effects[block]?.params });
const fmtRate = (v) => `${v.toFixed(2)} Hz`;

export function ChorusPanel({ track }) {
  const p = params(track, 'chorus');
  const D = DEFAULT_PARAMS.chorus;
  const set = useParam(track, 'chorus');
  return (
    <BlockPanel
      track={track}
      block="chorus"
      title="Chorus"
      hint="Dos copias de tu voz que se mecen a cada lado: más ancha y brillante, con un vaivén suave. Muy R&B en estribillos y coros."
    >
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Velocidad" value={p.rate} min={0.1} max={5} step={0.05} log defaultValue={D.rate} format={fmtRate} onChange={set('rate')} />
      <Slider label="Profundidad" value={p.depth} min={0} max={1} step={0.01} defaultValue={D.depth} format={fmtPct} onChange={set('depth')} />
      <Slider label="Anchura" value={p.width} min={0} max={1} step={0.01} defaultValue={D.width} format={fmtPct} onChange={set('width')} />
    </BlockPanel>
  );
}

export function DistortionPanel({ track }) {
  const p = params(track, 'distortion');
  const D = DEFAULT_PARAMS.distortion;
  const set = useParam(track, 'distortion');
  return (
    <BlockPanel
      track={track}
      block="distortion"
      title="Distorsión"
      hint="Voz rota y agresiva, de altavoz reventado. Con poca mezcla da garra a los ad-libs; con mucha, un efecto extremo."
    >
      <Slider label="Drive" value={p.drive} min={0} max={40} step={0.5} defaultValue={D.drive} format={fmtDbPlain} onChange={set('drive')} />
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Tono" value={p.tone} min={1000} max={16000} step={100} log defaultValue={D.tone} format={fmtHz} onChange={set('tone')} />
      <Slider label="Salida" value={p.output} min={-12} max={6} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set('output')} />
    </BlockPanel>
  );
}

export function RadioPanel({ track }) {
  const p = params(track, 'radio');
  const D = DEFAULT_PARAMS.radio;
  const set = useParam(track, 'radio');
  return (
    <BlockPanel
      track={track}
      block="radio"
      title="Radio / teléfono"
      hint="La voz «de walkie-talkie»: solo deja pasar los medios. Perfecta para intros, puentes y ad-libs; actívala en una capa aparte."
    >
      <Slider label="Centro" value={p.center} min={500} max={4000} step={10} log defaultValue={D.center} format={fmtHz} onChange={set('center')} />
      <Slider label="Apertura" value={p.width} min={0} max={1} step={0.01} defaultValue={D.width} format={fmtPct} onChange={set('width')} />
      <Slider label="Suciedad" value={p.drive} min={0} max={1} step={0.01} defaultValue={D.drive} format={fmtPct} onChange={set('drive')} />
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
    </BlockPanel>
  );
}
