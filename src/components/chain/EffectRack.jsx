import { useId, useMemo } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { setEffectBypass, setEffectParam } from '../../state/actions.js';
import { DEFAULT_PARAMS } from '../../audio/effects/presets.js';
import { eqResponse } from '../../audio/effects/eq.js';
import { NOTE_NAMES, SCALES } from '../../audio/effects/autotune.js';
import Icon from '../controls/Icon.jsx';
import Slider from '../controls/Slider.jsx';
import { fmtDb, fmtHz, fmtMs, fmtPct, fmtRatio, fmtSec } from './format.js';
import { HarmonyVoices, ReductionBar } from './blocks/VocalProPanels.jsx';
import { EchoMode } from './blocks/FxPanel.jsx';

const FREQUENCIES = new Float32Array(Array.from({ length: 120 }, (_, i) => 20 * Math.pow(1000, i / 119)));

function ResponseGraph({ block, params }) {
  const gradientId = useId().replace(/:/g, '');
  const points = useMemo(() => {
    if (block !== 'eq') return '';
    return eqResponse(params, FREQUENCIES).map((db, i) => `${(i / 119) * 280},${42 - Math.max(-18, Math.min(18, db)) * 1.9}`).join(' ');
  }, [block, params]);
  if (block === 'reverb') return <div className="reverb-room" aria-hidden="true"><div className="room-frame room-frame-one" /><div className="room-frame room-frame-two" /><div className="room-frame room-frame-three" /><div className="room-horizon" /><span>STUDIO SPACE</span></div>;
  return <svg className={`rack-graph ${block}`} viewBox="0 0 280 84" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".22" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
    {[35, 70, 105, 140, 175, 210, 245].map((x) => <path key={x} d={`M${x} 0v84`} className="graph-grid" />)}
    {[21, 42, 63].map((y) => <path key={y} d={`M0 ${y}h280`} className="graph-grid" />)}
    {block === 'eq' ? <><polygon points={`0,84 ${points} 280,84`} fill={`url(#${gradientId})`} /><polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></> : <><path d="M0 76 132 4" className="graph-reference" /><path d={`M0 76 L${140 + params.threshold * 1.6} ${40 - params.threshold * .6} L280 ${Math.max(8, 40 - 40 / params.ratio)}`} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /><text x="12" y="15" fill="currentColor" fontSize="8" opacity=".65">INPUT / OUTPUT</text></>}
  </svg>;
}

const CARD_CONFIG = [
  { id: 'eq', label: 'EQ', subtitle: 'Claridad y carácter', knobs: [['low', 'Graves', -12, 12, .5, fmtDb], ['mid', 'Medios', -12, 12, .5, fmtDb], ['high', 'Agudos', -12, 12, .5, fmtDb]] },
  { id: 'compressor', label: 'Compresor', subtitle: 'Cada palabra, en su sitio', knobs: [['threshold', 'Umbral', -60, 0, .5, fmtDb], ['ratio', 'Ratio', 1, 20, .1, fmtRatio], ['attack', 'Ataque', .5, 100, .5, fmtMs], ['release', 'Release', 20, 1000, 5, fmtMs]] },
  { id: 'reverb', label: 'Reverb', subtitle: 'Un espacio para tu voz', knobs: [['mix', 'Mezcla', 0, 1, .01, fmtPct], ['decay', 'Duración', .3, 6, .1, fmtSec], ['preDelay', 'Pre-delay', 0, 150, 1, fmtMs]] },
  { id: 'autotune', label: 'AutoTune', subtitle: 'Encuentra tu nota', knobs: [] },
];

// Pestaña «Voz pro». visual: 'meter' (reducción en directo), 'harmony'
// (elegir las voces) o 'none'; sin `visual` se dibuja la gráfica de siempre.
export const VOCAL_CARDS = [
  { id: 'gate', label: 'Puerta', subtitle: 'Silencio entre frases', visual: 'meter', meterLabel: 'Cierre', knobs: [['threshold', 'Umbral', -80, -10, .5, fmtDb], ['range', 'Atenúa', -80, 0, 1, fmtDb], ['release', 'Cierre', 20, 1000, 5, fmtMs]] },
  { id: 'deesser', label: 'De-esser', subtitle: 'Eses sin pitido', visual: 'meter', meterLabel: 'Reducción', meterRange: 20, knobs: [['freq', 'Frec.', 3000, 11000, 50, fmtHz], ['threshold', 'Umbral', -60, 0, .5, fmtDb], ['amount', 'Máximo', 0, 20, .5, fmtDb]] },
  { id: 'saturation', label: 'Saturación', subtitle: 'Calidez de previo', visual: 'none', knobs: [['drive', 'Drive', 0, 30, .5, fmtDb], ['mix', 'Mezcla', 0, 1, .01, fmtPct], ['tone', 'Tono', 2000, 18000, 100, fmtHz]] },
  { id: 'harmony', label: 'Armonías', subtitle: 'Coros en tu escala', visual: 'harmony', knobs: [['level', 'Nivel', 0, 1, .01, fmtPct], ['spread', 'Apertura', 0, 1, .01, fmtPct]] },
  { id: 'doubler', label: 'Doblador', subtitle: 'Voz más ancha', visual: 'none', knobs: [['mix', 'Mezcla', 0, 1, .01, fmtPct], ['width', 'Anchura', 0, 1, .01, fmtPct], ['detune', 'Desafina', 0, 1, .01, fmtPct]] },
];

// Pestaña «Creativos»
export const CREATIVE_CARDS = [
  { id: 'fx', label: 'Eco', subtitle: 'Repeticiones que salen en los huecos', visual: 'echo', knobs: [['mix', 'Mezcla', 0, 1, .01, fmtPct], ['feedback', 'Repite', 0, .9, .01, fmtPct], ['duck', 'Apartar', 0, 1, .01, fmtPct]] },
  { id: 'chorus', label: 'Chorus', subtitle: 'Voz ancha y brillante', visual: 'none', knobs: [['mix', 'Mezcla', 0, 1, .01, fmtPct], ['rate', 'Velocidad', .1, 5, .05, (v) => `${v.toFixed(2)} Hz`], ['depth', 'Profund.', 0, 1, .01, fmtPct]] },
  { id: 'distortion', label: 'Distorsión', subtitle: 'Voz rota para ad-libs', visual: 'none', knobs: [['drive', 'Drive', 0, 40, .5, fmtDb], ['mix', 'Mezcla', 0, 1, .01, fmtPct], ['tone', 'Tono', 1000, 16000, 100, fmtHz]] },
  { id: 'radio', label: 'Radio', subtitle: 'Voz de walkie-talkie', visual: 'none', knobs: [['center', 'Centro', 500, 4000, 10, fmtHz], ['width', 'Apertura', 0, 1, .01, fmtPct], ['drive', 'Suciedad', 0, 1, .01, fmtPct]] },
];

function CardVisual({ config, track, params, id }) {
  if (config.visual === 'none') return null;
  if (config.visual === 'echo') return track ? <EchoMode track={track} compact /> : null;
  if (config.visual === 'meter') {
    return track ? <ReductionBar trackId={track.id} block={id} label={config.meterLabel} range={config.meterRange ?? 40} /> : null;
  }
  if (config.visual === 'harmony') return track ? <HarmonyVoices track={track} compact /> : null;
  return <ResponseGraph block={id} params={params} />;
}

function EffectCard({ config, track, onOpen }) {
  const { dispatch } = useProject();
  const { id, label, subtitle, knobs } = config;
  const effect = track?.effects[id];
  const params = { ...DEFAULT_PARAMS[id], ...effect?.params };
  const active = !!effect && !effect.bypass && !track.effects.chainBypass;
  const set = (key) => (value) => track && dispatch(setEffectParam(track.id, id, key, value));
  return <article className={`effect-card effect-card-${id} ${active ? 'effect-active' : ''} ${!track ? 'effect-unassigned' : ''}`}>
    <div className="effect-card-heading"><span className="effect-card-icon"><Icon name={id} /></span><h3>{label}</h3><button className={`effect-switch ${effect && !effect.bypass ? 'on' : ''}`} role="switch" aria-checked={!!effect && !effect.bypass} aria-label={`Activar ${label}`} disabled={!track} onClick={() => dispatch(setEffectBypass(track.id, id, !(effect?.bypass ?? true)))}><span /></button></div>
    {id === 'autotune' ? <>
      <div className="rack-key-controls"><select className="select sm" aria-label="Tonalidad de AutoTune" value={params.key} disabled={!track} onChange={(e) => set('key')(Number(e.target.value))}>{NOTE_NAMES.map((name, i) => <option key={name} value={i}>{name}</option>)}</select><select className="select sm" aria-label="Escala de AutoTune" value={params.scale} disabled={!track} onChange={(e) => set('scale')(e.target.value)}>{SCALES.map((scale) => <option key={scale.id} value={scale.id}>{scale.label}</option>)}</select></div>
      <div className="rack-tune-knob"><Slider label="Intensidad" value={params.amount} min={0} max={1} step={.01} defaultValue={DEFAULT_PARAMS.autotune.amount} format={fmtPct} onChange={set('amount')} disabled={!track} /><Slider label="Velocidad" value={params.speed} min={0} max={200} step={1} defaultValue={DEFAULT_PARAMS.autotune.speed} format={(v) => (v < 1 ? 'robot' : `${Math.round(v)} ms`)} onChange={set('speed')} disabled={!track} /></div>
    </> : <><CardVisual config={config} track={track} params={params} id={id} /><div className="rack-knobs">{knobs.map(([key, text, min, max, step, format]) => <Slider key={key} label={text} value={params[key]} min={min} max={max} step={step} bipolar={id === 'eq'} defaultValue={DEFAULT_PARAMS[id][key]} format={format} onChange={set(key)} disabled={!track} />)}</div></>}
    <div className="effect-card-footer"><span>{track ? subtitle : 'Selecciona una pista'}</span><button disabled={!track} onClick={() => onOpen(id)} title={`Todos los ajustes de ${label}`} aria-label={`Todos los ajustes de ${label}`}><Icon name="arrowRight" /></button></div>
  </article>;
}

export default function EffectRack({ track, onOpen, cards = CARD_CONFIG }) {
  return <div className={`rack-cards ${cards.length > 4 ? 'rack-cards-5' : ''}`}>{cards.map((config) => <EffectCard key={config.id} config={config} track={track} onOpen={onOpen} />)}</div>;
}
