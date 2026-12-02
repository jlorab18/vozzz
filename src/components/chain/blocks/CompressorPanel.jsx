import { useEffect, useRef } from 'react';
import { engine } from '../../../audio/AudioEngine.js';
import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtDb, fmtDbPlain, fmtMs, fmtRatio } from '../format.js';

const D = DEFAULT_PARAMS.compressor;

// Medidor de reducción de ganancia (cuánto está comprimiendo)
function ReductionMeter({ trackId }) {
  const fillRef = useRef(null);
  const textRef = useRef(null);
  useEffect(() => {
    let raf;
    let shown = 0;
    const tick = () => {
      const red = Math.min(0, engine.getCompressorReduction(trackId));
      shown = red < shown ? red : shown + (red - shown) * 0.15;
      if (fillRef.current) fillRef.current.style.width = `${Math.min(1, -shown / 20) * 100}%`;
      if (textRef.current) textRef.current.textContent = `${shown.toFixed(1)} dB`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trackId]);

  return (
    <div className="gr-meter" title="Reducción de ganancia: cuánto baja el compresor los picos">
      <div className="gr-label">Reducción</div>
      <div className="gr-track">
        <div ref={fillRef} className="gr-fill" />
      </div>
      <div ref={textRef} className="gr-text">0.0 dB</div>
      <div className="gr-hint">Para voz: entre -3 y -8 dB en las partes fuertes.</div>
    </div>
  );
}

export default function CompressorPanel({ track }) {
  const p = track.effects.compressor.params;
  const set = useParam(track, 'compressor');

  return (
    <BlockPanel
      track={track}
      block="compressor"
      title="Compresor"
      hint="Iguala el volumen de la voz: baja los picos y sube lo flojo."
      aside={<ReductionMeter trackId={track.id} />}
    >
      <Slider label="Umbral" value={p.threshold} min={-60} max={0} step={0.5} defaultValue={D.threshold} format={fmtDb} onChange={set('threshold')} />
      <Slider label="Ratio" value={p.ratio} min={1} max={20} step={0.1} log defaultValue={D.ratio} format={fmtRatio} onChange={set('ratio')} />
      <Slider label="Ataque" value={p.attack} min={0.5} max={100} step={0.5} log defaultValue={D.attack} format={fmtMs} onChange={set('attack')} />
      <Slider label="Release" value={p.release} min={20} max={1000} step={5} log defaultValue={D.release} format={fmtMs} onChange={set('release')} />
      <Slider label="Knee" value={p.knee} min={0} max={40} step={0.5} defaultValue={D.knee} format={fmtDbPlain} onChange={set('knee')} />
      <Slider label="Compensación" value={p.makeup} min={0} max={24} step={0.5} defaultValue={D.makeup} format={fmtDb} onChange={set('makeup')} />
    </BlockPanel>
  );
}
