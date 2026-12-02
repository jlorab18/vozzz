// Paneles completos de la cadena vocal pro: Puerta, De-esser, Saturación,
// Armonías y Doblador. Mismo marco que los demás bloques (BlockPanel).

import { useEffect, useRef } from 'react';
import { engine } from '../../../audio/AudioEngine.js';
import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import { INTERVALS } from '../../../audio/effects/harmony.js';
import { keyLabel } from '../../../audio/effects/autotune.js';
import { useProject } from '../../../state/projectStore.jsx';
import { setEffectParam } from '../../../state/actions.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtDb, fmtDbPlain, fmtHz, fmtMs, fmtPct } from '../format.js';

const params = (track, block) => ({ ...DEFAULT_PARAMS[block], ...track.effects[block]?.params });

// Medidor de reducción en directo (puerta, de-esser)
export function ReductionBar({ trackId, block, label, hint, range = 40 }) {
  const fillRef = useRef(null);
  const textRef = useRef(null);
  useEffect(() => {
    let raf;
    let shown = 0;
    const tick = () => {
      const gr = Math.min(0, engine.getBlockReduction(trackId, block));
      shown = gr < shown ? gr : shown + (gr - shown) * 0.2;
      if (fillRef.current) fillRef.current.style.width = `${Math.min(1, -shown / range) * 100}%`;
      if (textRef.current) textRef.current.textContent = `${shown.toFixed(1)} dB`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trackId, block, range]);
  return (
    <div className="gr-meter">
      <div className="gr-label">{label}</div>
      <div className="gr-track">
        <div ref={fillRef} className="gr-fill" />
      </div>
      <div ref={textRef} className="gr-text">0.0 dB</div>
      {hint && <div className="gr-hint">{hint}</div>}
    </div>
  );
}

export function GatePanel({ track }) {
  const p = params(track, 'gate');
  const D = DEFAULT_PARAMS.gate;
  const set = useParam(track, 'gate');
  return (
    <BlockPanel
      track={track}
      block="gate"
      title="Puerta de ruido"
      hint="Baja el volumen cuando no cantas: quita el ruido de la habitación y el sangrado de los auriculares entre frases."
      aside={<ReductionBar trackId={track.id} block="gate" label="Cierre" hint="Cuando no cantas debería bajar; mientras cantas, quedarse en 0 dB." />}
    >
      <Slider label="Umbral" value={p.threshold} min={-80} max={-10} step={0.5} defaultValue={D.threshold} format={fmtDb} onChange={set('threshold')} />
      <Slider label="Atenuación" value={p.range} min={-80} max={0} step={1} defaultValue={D.range} format={fmtDbPlain} onChange={set('range')} />
      <Slider label="Ataque" value={p.attack} min={0.1} max={50} step={0.1} log defaultValue={D.attack} format={fmtMs} onChange={set('attack')} />
      <Slider label="Mantener" value={p.hold} min={0} max={500} step={5} defaultValue={D.hold} format={fmtMs} onChange={set('hold')} />
      <Slider label="Cierre" value={p.release} min={20} max={1000} step={5} log defaultValue={D.release} format={fmtMs} onChange={set('release')} />
    </BlockPanel>
  );
}

export function DeesserPanel({ track }) {
  const p = params(track, 'deesser');
  const D = DEFAULT_PARAMS.deesser;
  const set = useParam(track, 'deesser');
  return (
    <BlockPanel
      track={track}
      block="deesser"
      title="De-esser"
      hint="Suaviza las «s», «z» y «ch» que pitan, sin apagar el brillo del resto de la voz."
      aside={<ReductionBar trackId={track.id} block="deesser" label="Reducción en las «s»" range={20} hint="Lo normal: entre -3 y -8 dB solo en las eses." />}
    >
      <Slider label="Frecuencia" value={p.freq} min={3000} max={11000} step={50} log defaultValue={D.freq} format={fmtHz} onChange={set('freq')} />
      <Slider label="Umbral" value={p.threshold} min={-60} max={0} step={0.5} defaultValue={D.threshold} format={fmtDb} onChange={set('threshold')} />
      <Slider label="Máximo" value={p.amount} min={0} max={20} step={0.5} defaultValue={D.amount} format={fmtDbPlain} onChange={set('amount')} />
    </BlockPanel>
  );
}

export function SaturationPanel({ track }) {
  const p = params(track, 'saturation');
  const D = DEFAULT_PARAMS.saturation;
  const set = useParam(track, 'saturation');
  return (
    <BlockPanel
      track={track}
      block="saturation"
      title="Saturación"
      hint="Calidez y presencia de previo a válvulas o cinta. Poca mezcla da cuerpo; mucha, un color sucio de calle."
    >
      <Slider label="Drive" value={p.drive} min={0} max={30} step={0.5} defaultValue={D.drive} format={fmtDbPlain} onChange={set('drive')} />
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Tono" value={p.tone} min={2000} max={18000} step={100} log defaultValue={D.tone} format={fmtHz} onChange={set('tone')} />
      <Slider label="Salida" value={p.output} min={-12} max={6} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set('output')} />
    </BlockPanel>
  );
}

export function DoublerPanel({ track }) {
  const p = params(track, 'doubler');
  const D = DEFAULT_PARAMS.doubler;
  const set = useParam(track, 'doubler');
  return (
    <BlockPanel
      track={track}
      block="doubler"
      title="Doblador"
      hint="Como si hubieras grabado la frase dos veces más, una a cada lado. Ensancha estribillos y ad-libs sin eco."
    >
      <Slider label="Mezcla" value={p.mix} min={0} max={1} step={0.01} defaultValue={D.mix} format={fmtPct} onChange={set('mix')} />
      <Slider label="Anchura" value={p.width} min={0} max={1} step={0.01} defaultValue={D.width} format={fmtPct} onChange={set('width')} />
      <Slider label="Separación" value={p.delay} min={5} max={40} step={0.5} defaultValue={D.delay} format={fmtMs} onChange={set('delay')} />
      <Slider label="Desafinado" value={p.detune} min={0} max={1} step={0.01} defaultValue={D.detune} format={fmtPct} onChange={set('detune')} />
    </BlockPanel>
  );
}

export function HarmonyVoices({ track, compact = false }) {
  const { dispatch } = useProject();
  const p = params(track, 'harmony');
  const pick = (key) => (e) => dispatch(setEffectParam(track.id, 'harmony', key, e.target.value));
  return (
    <div className={`harmony-voices ${compact ? 'compact' : ''}`}>
      {['voice1', 'voice2'].map((key, i) => (
        <label key={key}>
          {!compact && <span className="rec-small">Voz {i + 1}</span>}
          <select className="select sm" aria-label={`Armonía, voz ${i + 1}`} value={p[key]} onChange={pick(key)}>
            {INTERVALS.map((iv) => (
              <option key={iv.id} value={iv.id}>
                {iv.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function HarmonyPanel({ track }) {
  const p = params(track, 'harmony');
  const D = DEFAULT_PARAMS.harmony;
  const set = useParam(track, 'harmony');
  const tuning = { ...DEFAULT_PARAMS.autotune, ...track.effects.autotune?.params };
  return (
    <BlockPanel
      track={track}
      block="harmony"
      title="Armonías"
      hint="Una o dos voces que cantan contigo una tercera, quinta u octava, siempre dentro de la escala de la canción."
      aside={
        <div className="harmony-side">
          <HarmonyVoices track={track} />
          <div className="rec-hint">
            Escala: <b>{keyLabel(tuning.key, tuning.scale)}</b>, la del Autotune.
          </div>
        </div>
      }
    >
      <Slider label="Nivel" value={p.level} min={0} max={1} step={0.01} defaultValue={D.level} format={fmtPct} onChange={set('level')} />
      <Slider label="Apertura" value={p.spread} min={0} max={1} step={0.01} defaultValue={D.spread} format={fmtPct} onChange={set('spread')} />
    </BlockPanel>
  );
}
