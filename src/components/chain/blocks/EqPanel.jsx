import { useEffect, useRef } from 'react';
import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import { eqResponse } from '../../../audio/effects/eq.js';
import { setupCanvas } from '../../../utils/canvas.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtDb, fmtHz } from '../format.js';

const D = DEFAULT_PARAMS.eq;
const W = 260;
const H = 92;
const F_MIN = 20;
const F_MAX = 20000;
const DB_RANGE = 15;
const FREQS = new Float32Array(
  Array.from({ length: W }, (_, i) => F_MIN * Math.pow(F_MAX / F_MIN, i / (W - 1))),
);

function EqCurve({ params, bypassed }) {
  const ref = useRef(null);
  useEffect(() => {
    const { g, dpr } = setupCanvas(ref.current, W, H);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const grid = css.getPropertyValue('--border').trim();
    const text = css.getPropertyValue('--dim').trim();
    const accent = css.getPropertyValue('--accent-2').trim();

    const xOf = (f) => (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * W;
    const yOf = (db) => H / 2 - (db / DB_RANGE) * (H / 2 - 6);

    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = text;
    for (const f of [100, 1000, 10000]) {
      g.fillStyle = grid;
      g.fillRect(Math.round(xOf(f)), 0, 1, H);
      g.fillStyle = text;
      g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, xOf(f) + 3, H - 4);
    }
    g.fillStyle = grid;
    g.fillRect(0, Math.round(yOf(0)), W, 1);

    const db = eqResponse(params, FREQS);
    g.beginPath();
    db.forEach((v, i) => {
      const y = yOf(Math.max(-DB_RANGE, Math.min(DB_RANGE, v)));
      if (i === 0) g.moveTo(i, y);
      else g.lineTo(i, y);
    });
    g.strokeStyle = accent;
    g.globalAlpha = bypassed ? 0.35 : 1;
    g.lineWidth = 2;
    g.stroke();
    g.globalAlpha = 1;
  }, [params, bypassed]);

  return <canvas ref={ref} className="eq-curve" />;
}

export default function EqPanel({ track }) {
  const fx = track.effects;
  const p = fx.eq.params;
  const set = useParam(track, 'eq');

  return (
    <BlockPanel
      track={track}
      block="eq"
      title="EQ"
      hint="Corte de graves para quitar ruido y golpes de micro; luego da forma al tono."
      aside={<EqCurve params={p} bypassed={fx.eq.bypass || fx.chainBypass} />}
    >
      <Slider label="Corte graves" value={p.lowCut} min={20} max={400} step={1} log defaultValue={D.lowCut} format={fmtHz} onChange={set('lowCut')} />
      <Slider label="Graves" value={p.low} min={-12} max={12} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set('low')} />
      <Slider label="Medios" value={p.mid} min={-12} max={12} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set('mid')} />
      <Slider label="Frec. medios" value={p.midFreq} min={200} max={5000} step={10} log defaultValue={D.midFreq} format={fmtHz} onChange={set('midFreq')} />
      <Slider label="Agudos" value={p.high} min={-12} max={12} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set('high')} />
      {/* Campanas de corrección (las ajusta la EQ inteligente de «Mezcla auto») */}
      {['b1', 'b2', 'b3'].map((b, i) => (
        <div key={b} className="eq-band">
          <Slider label={`Corrección ${i + 1}`} value={p[`${b}Gain`] ?? 0} min={-12} max={12} step={0.5} bipolar defaultValue={0} format={fmtDb} onChange={set(`${b}Gain`)} />
          <Slider label={`Frec. ${i + 1}`} value={p[`${b}Freq`] ?? D[`${b}Freq`]} min={60} max={12000} step={5} log defaultValue={D[`${b}Freq`]} format={fmtHz} onChange={set(`${b}Freq`)} />
          <Slider label={`Q ${i + 1}`} value={p[`${b}Q`] ?? D[`${b}Q`]} min={0.3} max={10} step={0.1} log defaultValue={D[`${b}Q`]} format={(v) => v.toFixed(1)} onChange={set(`${b}Q`)} />
        </div>
      ))}
    </BlockPanel>
  );
}
