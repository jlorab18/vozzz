// Pestaña «Mezcla auto»: Auto Vocal Mix (cadena completa adaptada a tu voz y
// a la base) y EQ inteligente (diagnóstico del tono y corrección).

import { useState } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { updateTrack } from '../../state/actions.js';
import { STYLES } from '../../audio/analysis/autoMix.js';
import { runAutoMix } from '../../audio/analysis/runAutoMix.js';
import { voiceTone } from '../../audio/analysis/measure.js';
import { ISSUE_LABELS } from '../../audio/analysis/spectrum.js';
import Icon from '../controls/Icon.jsx';

const pause = () => new Promise((r) => setTimeout(r, 30));
const fmtHz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f % 1000 ? 1 : 0)} kHz` : `${Math.round(f)} Hz`);

// Barras: diferencia de cada tercio de octava con una voz profesional
export function ToneChart({ diag }) {
  const bands = diag.bands.filter((b) => b.freq >= 50 && b.freq <= 12500);
  const W = 280;
  const H = 86;
  const bw = W / bands.length;
  const y = (d) => H / 2 - Math.max(-12, Math.min(12, d)) * (H / 26);
  const res = diag.resonances ?? [];
  const xOf = (f) => (Math.log2(f / bands[0].freq) / Math.log2(bands.at(-1).freq / bands[0].freq)) * (W - bw) + bw / 2;
  return (
    <svg className="tone-chart" viewBox={`0 0 ${W} ${H + 12}`} role="img" aria-label="Tono de tu voz frente a una voz profesional">
      <path d={`M0 ${H / 2}H${W}`} className="tone-zero" />
      {bands.map((b, i) => {
        const v = b.diffDb;
        const cls = v > 3 ? 'over' : v < -3 ? 'under' : 'ok';
        return (
          <rect key={b.freq} className={`tone-bar ${cls}`} x={i * bw + 1} width={bw - 2} y={Math.min(y(v), H / 2)} height={Math.max(1, Math.abs(y(v) - H / 2))} rx="1.5">
            <title>{`${fmtHz(b.freq)}: ${v > 0 ? '+' : ''}${v} dB`}</title>
          </rect>
        );
      })}
      {res.map((r) => (
        <g key={r.freq}>
          <path d={`M${xOf(r.freq)} 2V${H}`} className="tone-res" />
          <text x={xOf(r.freq) + 2} y="9" className="tone-res-label">{fmtHz(r.freq)}</text>
        </g>
      ))}
      {[100, 1000, 10000].map((f) => (
        <text key={f} x={xOf(f)} y={H + 10} className="tone-axis" textAnchor="middle">{fmtHz(f)}</text>
      ))}
    </svg>
  );
}

export default function AutoMixPanel({ track, notify, busy }) {
  const { state, dispatch } = useProject();
  const [style, setStyle] = useState('rnb');
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null);
  const [tone, setTone] = useState(null);
  const ready = track?.kind === 'voice' && track.clips?.length > 0;
  const working = !!status;

  const run = async () => {
    if (!ready || busy || working) return;
    try {
      const r = await runAutoMix(state, track.id, style, setStatus);
      dispatch(updateTrack(track.id, { effects: r.effects, volumeDb: r.volumeDb }));
      if (r.baseId && r.duckDb != null) dispatch(updateTrack(r.baseId, { duckDb: r.duckDb }, { history: 'merge' }));
      setResult(r);
      if (r.tone) setTone(r.tone);
      notify('Mezcla automática aplicada. Si no te convence, Ctrl+Z la deshace entera.', 'ok');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setStatus(null);
    }
  };

  const analyze = async () => {
    if (!ready || working) return;
    setStatus('Analizando el tono de tu voz…');
    await pause();
    try {
      const t = voiceTone(track);
      if (!t) throw new Error('No hay voz suficiente para analizar.');
      setTone(t);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setStatus(null);
    }
  };

  const applyEq = () => {
    if (!tone || !track) return;
    const fx = track.effects;
    dispatch(updateTrack(track.id, { effects: { ...fx, presetDirty: true, chainBypass: false, eq: { bypass: false, params: { ...fx.eq?.params, ...tone.eq.params } } } }));
    notify('EQ correctora aplicada (Ctrl+Z para deshacer).', 'ok');
  };

  if (!ready) {
    return (
      <div className="rack-no-track">
        <Icon name="sparkles" size={30} />
        <b>Mezcla automática y EQ inteligente</b>
        <p>Selecciona una pista de voz con algo grabado: Vozzz la mide, la compara con la base y le monta una cadena completa.</p>
      </div>
    );
  }

  return (
    <div className="lab-panel automix-panel">
      <section className="lab-card">
        <header>
          <Icon name="sparkles" size={16} />
          <h3>Auto Vocal Mix</h3>
          <span>{track.name}</span>
        </header>
        <div className="automix-styles" role="radiogroup" aria-label="Estilo de la mezcla">
          {STYLES.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={style === s.id} className={style === s.id ? 'on' : ''} title={s.description} onClick={() => setStyle(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <p className="lab-hint">{STYLES.find((s) => s.id === style).description}.</p>
        <button className="btn primary lab-go" disabled={busy || working} onClick={run}>
          <Icon name="sparkles" size={15} /> {status ?? 'Mezclar mi voz automáticamente'}
        </button>
        {result && (
          <ul className="lab-notes">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        {!result && <p className="lab-hint">Mide nivel, ruido, «s», afinación y tono de tu voz, y la tonalidad y el volumen de la base. Todo en un solo paso de deshacer.</p>}
      </section>

      <section className="lab-card">
        <header>
          <Icon name="eq" size={16} />
          <h3>EQ inteligente</h3>
          <button className="btn sm" disabled={working} onClick={analyze}>{tone ? 'Volver a analizar' : 'Analizar tono'}</button>
        </header>
        {tone ? (
          <>
            <ToneChart diag={tone.diag} />
            <p className="lab-legend"><i className="over" /> sobra <i className="under" /> falta · frente a una voz profesional · línea: resonancia</p>
            {tone.diag.issues.length || tone.diag.resonances.length ? (
              <ul className="lab-issues">
                {tone.diag.issues.map((i) => (
                  <li key={i.id}><b>{ISSUE_LABELS[i.id].split(':')[0].split('(')[0].trim()}</b> · {fmtHz(i.freq)} · {i.amountDb} dB</li>
                ))}
                {tone.diag.resonances.map((r) => (
                  <li key={r.freq}><b>Resonancia</b> · {fmtHz(r.freq)} · +{r.prominenceDb} dB</li>
                ))}
              </ul>
            ) : (
              <p className="lab-hint">Tu voz está equilibrada: no hay problemas de tono claros.</p>
            )}
            <div className="lab-row">
              <button className="btn sm primary" onClick={applyEq} disabled={!tone.eq.changes.length}>Aplicar EQ correctora</button>
              <span className="lab-hint">{tone.eq.changes.length ? tone.eq.changes.join(' · ') : 'Nada que corregir.'}</span>
            </div>
          </>
        ) : (
          <p className="lab-hint">Detecta barro, caja, nasalidad, dureza, falta de presencia o de aire, exceso de graves y resonancias. «Tu productor» (Gemini) también usa estas medidas cuando le pides arreglar el sonido.</p>
        )}
      </section>
    </div>
  );
}
