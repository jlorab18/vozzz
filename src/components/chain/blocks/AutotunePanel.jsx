// Panel del Autotune: tonalidad y escala, detección automática desde la base,
// velocidad de corrección, intensidad y un afinador en directo.

import { useEffect, useRef, useState } from 'react';
import { engine } from '../../../audio/AudioEngine.js';
import { DEFAULT_PARAMS } from '../../../audio/effects/presets.js';
import { NOTE_NAMES, SCALES, keyLabel } from '../../../audio/effects/autotune.js';
import { detectKey } from '../../../audio/keyDetect.js';
import { useProject } from '../../../state/projectStore.jsx';
import { setEffectParam, setSongKey } from '../../../state/actions.js';
import Slider from '../../controls/Slider.jsx';
import BlockPanel, { useParam } from './BlockPanel.jsx';
import { fmtPct } from '../format.js';

const D = DEFAULT_PARAMS.autotune;

const fmtSpeed = (v) => (v < 1 ? '0 ms · robot' : `${Math.round(v)} ms`);
const noteName = (midi) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

// Afinador: nota que cantas, a cuál se corrige y cuánto (cents)
function Tuner({ trackId, active }) {
  const noteRef = useRef(null);
  const targetRef = useRef(null);
  const needleRef = useRef(null);
  const centsRef = useRef(null);

  useEffect(() => {
    let raf;
    const tick = () => {
      const info = active ? engine.getAutotuneInfo(trackId) : null;
      const on = info?.voiced && info.target != null;
      if (noteRef.current) noteRef.current.textContent = on ? noteName(Math.round(info.midi)) : '–';
      if (targetRef.current) targetRef.current.textContent = on ? noteName(info.target) : '–';
      const cents = on ? Math.max(-50, Math.min(50, (info.midi - info.target) * 100)) : 0;
      if (needleRef.current) {
        needleRef.current.style.left = `${50 + cents}%`;
        needleRef.current.style.opacity = on ? 1 : 0.25;
      }
      if (centsRef.current) centsRef.current.textContent = on ? `${cents > 0 ? '+' : ''}${Math.round(cents)} cents` : 'Canta o reproduce';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trackId, active]);

  return (
    <div className="tuner" title="Lo que cantas (izquierda) y la nota a la que se corrige (derecha)">
      <div className="tuner-notes">
        <span ref={noteRef} className="tuner-note">–</span>
        <span className="tuner-arrow">→</span>
        <span ref={targetRef} className="tuner-note target">–</span>
      </div>
      <div className="tuner-scale">
        <span className="tuner-center" />
        <span ref={needleRef} className="tuner-needle" />
      </div>
      <div ref={centsRef} className="tuner-cents">Canta o reproduce</div>
    </div>
  );
}

// Busca el audio de la base más larga del proyecto
function baseBuffer(tracks) {
  let best = null;
  for (const t of tracks) {
    if (t.kind !== 'base') continue;
    for (const c of t.clips ?? []) {
      const b = engine.getBuffer(c.src);
      if (b && (!best || b.duration > best.duration)) best = b;
    }
  }
  return best;
}

export default function AutotunePanel({ track, notify }) {
  const { state, dispatch } = useProject();
  const at = track.effects.autotune;
  const p = { ...D, ...at.params };
  const set = useParam(track, 'autotune');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(null);
  const active = !at.bypass && !track.effects.chainBypass;

  const detect = () => {
    const buffer = baseBuffer(state.tracks);
    if (!buffer) {
      notify?.('Importa primero una base para detectar su tonalidad.', 'error');
      return;
    }
    setBusy(true);
    // Dejar que la interfaz pinte «Analizando…» antes del cálculo
    setTimeout(() => {
      try {
        const r = detectKey(buffer);
        if (!r) throw new Error('sin notas');
        setFound(r);
        dispatch(setSongKey(r.key, r.scale));
        notify?.(`Tonalidad de la base: ${keyLabel(r.key, r.scale)}. Aplicada a todas las voces.`, 'ok');
      } catch {
        notify?.('No he podido sacar la tonalidad de esta base. Elígela a mano.', 'error');
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  const keySide = (
    <div className="at-side">
      <div className="at-key">
        <label className="rec-small" htmlFor="at-key">
          Tonalidad
        </label>
        <div className="at-key-row">
          <select
            id="at-key"
            className="select sm"
            value={p.key}
            onChange={(e) => dispatch(setEffectParam(track.id, 'autotune', 'key', Number(e.target.value)))}
          >
            {NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
          <select
            className="select sm"
            value={p.scale}
            onChange={(e) => dispatch(setEffectParam(track.id, 'autotune', 'scale', e.target.value))}
          >
            {SCALES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button className="btn sm" onClick={detect} disabled={busy} title="Analiza la base y pone su tonalidad en todas las voces">
            {busy ? 'Analizando…' : 'Detectar'}
          </button>
        </div>
        <div className="rec-hint">
          {found ? (
            <>
              Base: <b>{keyLabel(found.key, found.scale)}</b> = mismas notas que{' '}
              {keyLabel(found.relative.key, found.relative.scale)}
              {found.confidence < 0.35 ? '. Poco segura: compruébalo de oído' : ''}.
            </>
          ) : (
            '«Detectar» analiza la base y pone su tonalidad en todas las voces.'
          )}
        </div>
      </div>
      <Tuner trackId={track.id} active={active} />
    </div>
  );

  return (
    <BlockPanel
      track={track}
      block="autotune"
      title="Autotune"
      hint="Lleva cada nota a la más cercana de la escala. Velocidad 0 = efecto robótico; 60–120 ms = natural."
      aside={keySide}
    >
      <Slider label="Velocidad" value={p.speed} min={0} max={200} step={1} defaultValue={D.speed} format={fmtSpeed} onChange={set('speed')} />
      <Slider label="Intensidad" value={p.amount} min={0} max={1} step={0.01} defaultValue={D.amount} format={fmtPct} onChange={set('amount')} />
    </BlockPanel>
  );
}
