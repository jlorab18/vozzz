// Pestaña «Máster» (fase 12): la mezcla de todas las pistas y el bus final.
//
//   Mezcla           volumen y envío a la sala de cada pista
//   Sala compartida  una reverb para toda la canción (mismo espacio para todos)
//   Pegamento        compresor suave de la mezcla
//   Limitador        techo que nada supera y empuje para ganar volumen
//   Volumen final    LUFS en directo, salida e «Igualar volumen»

import { useEffect, useRef, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { DEFAULT_MASTER, LOUDNESS_TARGETS } from '../../audio/master/masterDefaults.js';
import { renderRaw } from '../../audio/export/renderOffline.js';
import { matchLoudness } from '../../audio/master/autoLoudness.js';
import { useProject } from '../../state/projectStore.jsx';
import { trackHasAudio } from '../../state/clips.js';
import {
  selectTrack,
  setMaster,
  setMasterBypass,
  setMasterOutput,
  setMasterParam,
  setDuck,
  setReverbSend,
  setTrackVolume,
  updateTrack,
} from '../../state/actions.js';
import Icon from '../controls/Icon.jsx';
import Slider from '../controls/Slider.jsx';
import { fmtDb, fmtDbPlain, fmtHz, fmtMs, fmtPct, fmtRatio, fmtSec } from './format.js';

const D = DEFAULT_MASTER;
const TARGET_KEY = 'vozzz.master.target';
const fmtLufs = (v) => (Number.isFinite(v) ? `${v.toFixed(1)}` : '—');
const fmtCeil = (v) => `${v.toFixed(1)} dB`;

function loadTarget() {
  try {
    const v = Number(localStorage.getItem(TARGET_KEY));
    return LOUDNESS_TARGETS.some((t) => t.value === v) ? v : -14;
  } catch {
    return -14;
  }
}

// Medidor de reducción del máster (rAF, sin re-render)
function MasterReduction({ read, label, range = 12 }) {
  const fillRef = useRef(null);
  const textRef = useRef(null);
  useEffect(() => {
    let raf;
    let shown = 0;
    const tick = () => {
      const gr = Math.min(0, read());
      shown = gr < shown ? gr : shown + (gr - shown) * 0.15;
      if (fillRef.current) fillRef.current.style.width = `${Math.min(1, -shown / range) * 100}%`;
      if (textRef.current) textRef.current.textContent = `${shown.toFixed(1)} dB`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [read, range]);
  return (
    <div className="gr-meter master-gr">
      <div className="gr-label">{label}</div>
      <div className="gr-track">
        <div ref={fillRef} className="gr-fill" />
      </div>
      <div ref={textRef} className="gr-text">0.0 dB</div>
    </div>
  );
}

const readLimiter = () => engine.getMasterInfo().gr;
const readGlue = () => engine.getMasterInfo().glue;

// LUFS en directo: corto plazo grande; integrado y pico debajo
function LoudnessReadout({ target }) {
  const refs = { st: useRef(null), int: useRef(null), peak: useRef(null), delta: useRef(null) };
  const targetRef = useRef(target);
  targetRef.current = target;
  useEffect(() => {
    let raf;
    const tick = () => {
      const l = engine.getMasterInfo().loudness;
      const playing = engine.isPlaying();
      const set = (ref, text) => {
        if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
      };
      set(refs.st, playing && l ? fmtLufs(l.shortTerm) : '—');
      set(refs.int, l ? fmtLufs(l.integrated) : '—');
      set(refs.peak, l && Number.isFinite(l.peak) ? `${l.peak.toFixed(1)} dB` : '—');
      let delta = 'Dale al play para medir';
      if (l && Number.isFinite(l.integrated)) {
        const d = l.integrated - targetRef.current;
        delta = Math.abs(d) < 0.5 ? 'En el objetivo' : `${Math.abs(d).toFixed(1)} LU ${d < 0 ? 'por debajo' : 'por encima'}`;
      }
      set(refs.delta, delta);
      const over = l && l.peak > -0.05;
      refs.peak.current?.classList.toggle('over', !!over);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="lufs-readout" title="LUFS: el volumen percibido que usan Spotify, YouTube y Apple Music para igualar las canciones">
      <div className="lufs-main">
        <b ref={refs.st}>—</b>
        <span>LUFS<small>ahora (3 s)</small></span>
      </div>
      <div className="lufs-row">
        <span>Canción <b ref={refs.int}>—</b></span>
        <span>Pico <b ref={refs.peak}>—</b></span>
      </div>
      <div className="lufs-delta" ref={refs.delta} />
    </div>
  );
}

function Card({ icon, title, subtitle, on, onToggle, className = '', children }) {
  return (
    <section className={`effect-card master-card ${on === false ? '' : 'effect-active'} ${className}`}>
      <div className="effect-card-heading">
        <span className="effect-card-icon"><Icon name={icon} /></span>
        <h3>{title}</h3>
        {onToggle && (
          <button className={`effect-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={`Activar ${title}`} onClick={onToggle}>
            <span />
          </button>
        )}
      </div>
      {children}
      <div className="effect-card-footer"><span>{subtitle}</span></div>
    </section>
  );
}

function MixCard({ tracks, selectedTrackId }) {
  const { dispatch } = useProject();
  return (
    <section className="effect-card master-card master-mix effect-active">
      <div className="effect-card-heading">
        <span className="effect-card-icon"><Icon name="master" /></span>
        <h3>Mezcla</h3>
        <span className="master-mix-legend">Volumen · Sala / Hueco</span>
      </div>
      <div className="mix-strips">
        {tracks.length === 0 && <p className="mix-empty">Las pistas aparecerán aquí.</p>}
        {tracks.map((t) => (
          <div key={t.id} className={`mix-strip ${t.id === selectedTrackId ? 'selected' : ''} ${t.muted ? 'muted' : ''}`}>
            <div className="mix-strip-top">
              <button className="mix-strip-name" title={`${t.name}: clic para seleccionarla`} onClick={() => dispatch(selectTrack(t.id))}>
                <i style={{ background: t.color }} />
                <span>{t.name}</span>
              </button>
              <button
                className={`tbtn ${t.muted ? 'on-mute' : ''}`}
                title="Silenciar"
                onClick={() => dispatch(updateTrack(t.id, { muted: !t.muted }))}
              >
                M
              </button>
            </div>
            <Slider label="Vol" value={t.volumeDb ?? 0} min={-40} max={6} step={0.5} defaultValue={0} format={fmtDb} onChange={(v) => dispatch(setTrackVolume(t.id, v))} />
            {t.kind === 'voice' ? (
              <Slider label="Sala" value={t.reverbSend ?? 0} min={0} max={1} step={0.01} defaultValue={0} format={fmtPct} onChange={(v) => dispatch(setReverbSend(t.id, v))} />
            ) : (
              <span className="mix-duck" title="Hueco para la voz: la base baja estos dB mientras cantas">
                <Slider label="Hueco" value={t.duckDb ?? 0} min={0} max={12} step={0.5} defaultValue={0} format={fmtDbPlain} onChange={(v) => dispatch(setDuck(t.id, v))} />
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="effect-card-footer"><span>«Sala»: reverb compartida · «Hueco»: la base baja cuando cantas</span></div>
    </section>
  );
}

export default function MasterPanel({ notify, busy }) {
  const { state, dispatch } = useProject();
  const m = state.master;
  const [target, setTarget] = useState(loadTarget);
  const [matching, setMatching] = useState(null); // null | 0..1
  const canMatch = !busy && matching === null && state.tracks.some(trackHasAudio);

  const param = (block, key) => (v) => dispatch(setMasterParam(block, key, v));
  const pickTarget = (v) => {
    setTarget(v);
    try {
      localStorage.setItem(TARGET_KEY, String(v));
    } catch {
      /* sin almacenamiento */
    }
  };

  const match = async () => {
    if (!canMatch) return;
    const name = LOUDNESS_TARGETS.find((t) => t.value === target)?.label ?? '';
    setMatching(0);
    try {
      const raw = await renderRaw(state.tracks, {
        getBuffer: (id) => engine.getBuffer(id),
        withEffects: true,
        master: m,
        fromZero: true,
        onProgress: (p) => setMatching(p * 0.6),
      });
      const r = await matchLoudness(raw, m, target, (s) => setMatching(0.6 + s * 0.4));
      dispatch(setMaster(r.patch));
      const gain = r.patch.limiter.params.gain;
      if (r.reached) {
        notify(`Volumen igualado a ${fmtLufs(r.integrated)} LUFS (${name}): el limitador empuja ${fmtDb(gain)}. Ctrl+Z para deshacer.`, 'ok');
      } else if (r.integrated < target) {
        notify(`Al máximo de empuje se queda en ${fmtLufs(r.integrated)} LUFS. Sube las pistas en la mezcla y vuelve a probar.`, 'error');
      } else {
        notify(`La mezcla ya suena a ${fmtLufs(r.integrated)} LUFS, por encima del objetivo: baja las pistas.`, 'error');
      }
    } catch (err) {
      console.error(err);
      notify(`No se pudo igualar el volumen: ${err.message || err}`, 'error');
    } finally {
      setMatching(null);
    }
  };

  return (
    <div className="master-rack">
      <MixCard tracks={state.tracks} selectedTrackId={state.selectedTrackId} />

      <Card icon="room" title="Sala compartida" subtitle="El mismo espacio para todas las voces">
        <div className="rack-knobs">
          <Slider label="Duración" value={m.reverb.params.decay} min={0.3} max={6} step={0.1} defaultValue={D.reverb.params.decay} format={fmtSec} onChange={param('reverb', 'decay')} />
          <Slider label="Pre-delay" value={m.reverb.params.preDelay} min={0} max={150} step={1} defaultValue={D.reverb.params.preDelay} format={fmtMs} onChange={param('reverb', 'preDelay')} />
          <Slider label="Tono" value={m.reverb.params.tone} min={1500} max={16000} step={100} log defaultValue={D.reverb.params.tone} format={fmtHz} onChange={param('reverb', 'tone')} />
          <Slider label="Retorno" value={m.reverb.params.returnDb} min={-24} max={6} step={0.5} defaultValue={0} format={fmtDb} onChange={param('reverb', 'returnDb')} />
        </div>
      </Card>

      <Card icon="glue" title="Pegamento" subtitle="Compresión suave: la mezcla suena junta" on={!m.glue.bypass} onToggle={() => dispatch(setMasterBypass('glue', !m.glue.bypass))}>
        <MasterReduction read={readGlue} label="Reducción" range={10} />
        <div className="rack-knobs">
          <Slider label="Umbral" value={m.glue.params.threshold} min={-40} max={0} step={0.5} defaultValue={D.glue.params.threshold} format={fmtDb} onChange={param('glue', 'threshold')} />
          <Slider label="Ratio" value={m.glue.params.ratio} min={1} max={6} step={0.1} defaultValue={D.glue.params.ratio} format={fmtRatio} onChange={param('glue', 'ratio')} />
          <Slider label="Release" value={m.glue.params.release} min={50} max={1000} step={5} log defaultValue={D.glue.params.release} format={fmtMs} onChange={param('glue', 'release')} />
          <Slider label="Ganancia" value={m.glue.params.makeup} min={0} max={12} step={0.5} defaultValue={0} format={fmtDbPlain} onChange={param('glue', 'makeup')} />
        </div>
      </Card>

      <Card icon="limiter" title="Limitador" subtitle="Nada pasa del techo: adiós saturación" on={!m.limiter.bypass} onToggle={() => dispatch(setMasterBypass('limiter', !m.limiter.bypass))}>
        <MasterReduction read={readLimiter} label="Reducción" range={12} />
        <div className="rack-knobs">
          <Slider label="Empuje" value={m.limiter.params.gain} min={-12} max={24} step={0.1} bipolar defaultValue={0} format={fmtDb} onChange={param('limiter', 'gain')} />
          <Slider label="Techo" value={m.limiter.params.ceiling} min={-3} max={0} step={0.1} defaultValue={D.limiter.params.ceiling} format={fmtCeil} onChange={param('limiter', 'ceiling')} />
          <Slider label="Release" value={m.limiter.params.release} min={10} max={1000} step={5} log defaultValue={D.limiter.params.release} format={fmtMs} onChange={param('limiter', 'release')} />
        </div>
      </Card>

      <Card icon="loudness" title="Volumen final" subtitle="Mide con la canción sonando" className="master-final">
        <LoudnessReadout target={target} />
        <div className="rack-knobs">
          <Slider label="Salida" value={m.outputDb} min={-24} max={0} step={0.5} defaultValue={0} format={fmtDb} onChange={(v) => dispatch(setMasterOutput(v))} />
        </div>
        <div className="lufs-match">
          <select className="select sm" aria-label="Objetivo de volumen" value={target} onChange={(e) => pickTarget(Number(e.target.value))} disabled={matching !== null}>
            {LOUDNESS_TARGETS.map((t) => (
              <option key={t.value} value={t.value} title={t.hint}>
                {t.label} {t.value}
              </option>
            ))}
          </select>
          <button className="btn sm primary" onClick={match} disabled={!canMatch} title="Mide la canción entera y ajusta el empuje del limitador para llegar al objetivo">
            {matching === null ? 'Igualar' : `${Math.round(matching * 100)} %`}
          </button>
        </div>
      </Card>
    </div>
  );
}
