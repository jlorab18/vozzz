// Editor gráfico de afinación de un clip: muestra las notas que cantas (y la
// curva de tono real) sobre un piano roll y deja corregirlas una a una.
//
// Arrastrar una nota: la mueve por semitonos (con Alt, libre en cents).
// Doble clic: la lleva a la nota de la escala más cercana. ↑/↓: un semitono.
// Supr: deja la nota como la cantaste. «Aplicar» crea un audio nuevo para el
// clip (el original se guarda: se puede volver a editar o quitar).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { segmentNotes, trackPitch, nearestInScale } from '../../audio/analysis/pitch.js';
import { renderPitchEdit } from '../../audio/analysis/pitchRender.js';
import { NOTE_NAMES, scaleMask } from '../../audio/effects/autotune.js';
import { newId } from '../../utils/id.js';
import Modal from '../controls/Modal.jsx';

const ROW = 18; // px por semitono
const LABEL_W = 46;
const noteName = (m) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

function regionOf(clip) {
  const src = clip.tune?.origSrc ?? clip.src;
  const buffer = engine.getBuffer(src);
  return { src, buffer, from: clip.in, to: clip.in + clip.len };
}

// Analiza el tramo del clip: curva de tono + notas (tiempos en segundos del buffer)
function analyze(buffer, from, to, savedShifts) {
  const sr = buffer.sampleRate;
  const a = Math.floor(from * sr);
  const b = Math.min(buffer.length, Math.ceil(to * sr));
  const x = new Float32Array(b - a);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < x.length; i++) x[i] += d[a + i] / buffer.numberOfChannels;
  }
  const track = trackPitch(x, sr);
  const notes = segmentNotes(track).map((n) => {
    const start = n.start + from;
    const end = n.end + from;
    const mid = (start + end) / 2;
    const saved = savedShifts?.find((s) => mid >= s.start && mid <= s.end);
    return { ...n, start, end, shift: saved?.shift ?? 0 };
  });
  return { track, notes, from };
}

export default function PitchEditor({ track, clip, onApply, onClose, notify }) {
  const region = useMemo(() => regionOf(clip), [clip]);
  const [data, setData] = useState(null);
  const [notes, setNotes] = useState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('Analizando las notas…');
  const [preview, setPreview] = useState(null);
  const canvasRef = useRef(null);
  const drag = useRef(null);
  const tuning = track.effects?.autotune?.params ?? { key: 9, scale: 'minor' };
  const mask = useMemo(() => scaleMask(tuning.key ?? 0, tuning.scale), [tuning.key, tuning.scale]);

  useEffect(() => {
    if (!region.buffer) return undefined;
    const t = setTimeout(() => {
      const d = analyze(region.buffer, region.from, region.to, clip.tune?.shifts);
      setData(d);
      setNotes(d.notes);
      setStatus(d.notes.length ? null : 'No se han encontrado notas cantadas en este clip.');
    }, 30);
    return () => clearTimeout(t);
  }, [region, clip.tune]);

  useEffect(() => () => preview?.stop(), [preview]);

  // Escala vertical: las notas cantadas ± 4 semitonos (al menos una octava)
  const range = useMemo(() => {
    if (!notes.length) return { lo: 48, hi: 72 };
    const ms = notes.flatMap((n) => [n.midi, n.midi + n.shift]);
    let lo = Math.floor(Math.min(...ms)) - 4;
    let hi = Math.ceil(Math.max(...ms)) + 4;
    if (hi - lo < 14) {
      const pad = Math.ceil((14 - (hi - lo)) / 2);
      lo -= pad;
      hi += pad;
    }
    return { lo, hi };
  }, [notes]);
  // Ancho: todo el disponible; si el clip es largo, al menos 60 px por segundo (con scroll)
  const scrollRef = useRef(null);
  const [boxW, setBoxW] = useState(900);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setBoxW(Math.max(300, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const len = region.to - region.from;
  const pxPerS = Math.max(boxW / Math.max(len, 0.5), 60);
  const width = Math.ceil(len * pxPerS);
  const height = (range.hi - range.lo + 1) * ROW;
  const xOf = (t) => (t - region.from) * pxPerS;
  const yOf = (m) => (range.hi - m + 0.5) * ROW;

  // Dibujo
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !data) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = height * dpr;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, width, height);
    for (let m = range.lo; m <= range.hi; m++) {
      const inScale = mask[((m % 12) + 12) % 12];
      g.fillStyle = inScale ? (m % 12 === (tuning.key ?? 0) ? '#3a2a25' : '#2a2223') : '#1b1617';
      g.fillRect(0, yOf(m) - ROW / 2, width, ROW);
      g.fillStyle = '#ffffff08';
      g.fillRect(0, yOf(m) + ROW / 2 - 1, width, 1);
    }
    // Segundos
    g.fillStyle = '#ffffff10';
    for (let s = Math.ceil(region.from); s < region.to; s++) g.fillRect(xOf(s), 0, 1, height);
    // Curva de tono cantada (gris) y corregida (naranja)
    const { midi, hop, offset } = data.track;
    const shiftAt = (t) => notes.find((n) => t >= n.start && t <= n.end)?.shift ?? 0;
    for (const [color, withShift] of [['#a0918f88', false], ['#ff8243', true]]) {
      g.strokeStyle = color;
      g.lineWidth = withShift ? 2 : 1.2;
      g.beginPath();
      let pen = false;
      for (let i = 0; i < midi.length; i++) {
        const t = region.from + offset + i * hop;
        if (!Number.isFinite(midi[i])) {
          pen = false;
          continue;
        }
        const s = withShift ? shiftAt(t) : 0;
        if (withShift && !s) {
          pen = false;
          continue;
        }
        const px = xOf(t);
        const py = yOf(midi[i] + s);
        if (pen) g.lineTo(px, py);
        else g.moveTo(px, py);
        pen = true;
      }
      g.stroke();
    }
    // Notas
    for (const n of notes) {
      const x = xOf(n.start);
      const w = Math.max(3, xOf(n.end) - x);
      const sel = n.id === selected;
      if (n.shift) {
        g.strokeStyle = '#ffffff40';
        g.setLineDash([3, 3]);
        g.strokeRect(x + 0.5, yOf(n.midi) - ROW * 0.38, w - 1, ROW * 0.76);
        g.setLineDash([]);
      }
      const y = yOf(n.midi + n.shift);
      const off = Math.abs(n.midi + n.shift - Math.round(n.midi + n.shift)) * 100;
      g.fillStyle = sel ? '#ff9a48' : n.shift ? '#e8508fcc' : off > 25 ? '#c7743fcc' : '#8d7377cc';
      g.beginPath();
      g.roundRect(x, y - ROW * 0.38, w, ROW * 0.76, 4);
      g.fill();
      if (w > 34) {
        g.fillStyle = '#18060d';
        g.font = '600 10px system-ui, sans-serif';
        const label = `${noteName(Math.round(n.midi + n.shift))}${n.shift ? '' : ` ${off >= 1 ? `${n.midi + n.shift - Math.round(n.midi + n.shift) > 0 ? '+' : '−'}${Math.round(off)}c` : ''}`}`;
        g.fillText(label, x + 5, y + 3.5);
      }
    }
  }, [data, notes, selected, range, width, height, mask, tuning.key, region.from, region.to]);

  const hit = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    return notes.find((n) => px >= xOf(n.start) && px <= xOf(n.end) && Math.abs(py - yOf(n.midi + n.shift)) <= ROW * 0.5);
  };
  const setShift = useCallback((id, shift) => setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, shift: Math.round(shift * 100) / 100 } : n))), []);

  const onPointerDown = (e) => {
    const n = hit(e);
    setSelected(n?.id ?? null);
    if (!n) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: n.id, y0: e.clientY, center: n.midi + n.shift, midi: n.midi };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const target = d.center - (e.clientY - d.y0) / ROW;
    setShift(d.id, (e.altKey ? target : Math.round(target)) - d.midi);
  };
  const onPointerUp = () => (drag.current = null);
  const onDoubleClick = (e) => {
    const n = hit(e);
    if (n) setShift(n.id, nearestInScale(n.midi, mask) - n.midi);
  };
  const onKeyDown = (e) => {
    const n = notes.find((x) => x.id === selected);
    if (!n) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      setShift(n.id, Math.round(n.midi + n.shift + (e.key === 'ArrowUp' ? 1 : -1)) - n.midi);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      setShift(n.id, 0);
    }
  };

  const tuneAll = () => setNotes((ns) => ns.map((n) => ({ ...n, shift: Math.round((nearestInScale(n.midi, mask) - n.midi) * 100) / 100 })));
  const resetAll = () => setNotes((ns) => ns.map((n) => ({ ...n, shift: 0 })));
  const edited = notes.filter((n) => n.shift);

  const render = async () => renderPitchEdit(region.buffer, notes, { from: region.from, to: region.to });

  const listen = async () => {
    if (preview) {
      preview.stop();
      setPreview(null);
      return;
    }
    setStatus('Preparando la escucha…');
    try {
      const buf = edited.length ? await render() : region.buffer;
      const ctx = engine.ensureContext();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(ctx.currentTime + 0.02, region.from, len);
      const p = { stop: () => { try { src.stop(); } catch { /* ya parada */ } src.disconnect(); } };
      src.onended = () => setPreview((cur) => (cur === p ? null : cur));
      setPreview(p);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setStatus(null);
    }
  };

  const apply = async () => {
    setStatus('Aplicando la afinación…');
    try {
      preview?.stop();
      if (!edited.length) {
        onApply(clip.tune ? { src: region.src, tune: null } : null);
        return;
      }
      const buf = await render();
      const id = newId();
      engine.setBuffer(id, buf);
      onApply({ src: id, tune: { origSrc: region.src, shifts: edited.map(({ start, end, shift }) => ({ start, end, shift })) } });
    } catch (err) {
      notify(err.message, 'error');
      setStatus(null);
    }
  };

  const sel = notes.find((n) => n.id === selected);
  return (
    <Modal title={`Afinación · ${track.name}`} onClose={onClose}>
      <div className="pitch-editor">
        <div className="pitch-toolbar">
          <span className="lab-hint">
            Escala: <b>{NOTE_NAMES[tuning.key ?? 0]} {tuning.scale === 'major' ? 'mayor' : tuning.scale === 'chromatic' ? 'cromática' : 'menor'}</b> (la del AutoTune) · {notes.length} notas · {edited.length} corregidas
          </span>
          <button className="btn sm" onClick={tuneAll} disabled={!notes.length}>Afinar todas a la escala</button>
          <button className="btn sm" onClick={resetAll} disabled={!edited.length}>Restablecer</button>
          <button className="btn sm" onClick={listen} disabled={!notes.length || (!!status && !preview)}>{preview ? 'Parar' : 'Escuchar'}</button>
        </div>
        <div className="pitch-stage">
          <div className="pitch-keys" style={{ height }}>
            {Array.from({ length: range.hi - range.lo + 1 }, (_, i) => range.hi - i).map((m) => (
              <div key={m} className={mask[((m % 12) + 12) % 12] ? 'in' : ''} style={{ height: ROW, width: LABEL_W }}>{noteName(m)}</div>
            ))}
          </div>
          <div className="pitch-scroll" ref={scrollRef}>
            {data ? (
              <canvas
                ref={canvasRef}
                tabIndex={0}
                style={{ width, height }}
                aria-label="Notas cantadas: arrastra para corregir, doble clic para afinar a la escala"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onDoubleClick={onDoubleClick}
                onKeyDown={onKeyDown}
              />
            ) : (
              <div className="pitch-wait">{region.buffer ? 'Analizando…' : 'No se encuentra el audio de este clip.'}</div>
            )}
          </div>
        </div>
        <p className="lab-hint pitch-help">
          {sel
            ? `Nota ${noteName(Math.round(sel.midi))} cantada ${Math.round((sel.midi - Math.round(sel.midi)) * 100)} cents${sel.shift ? ` → ${noteName(Math.round(sel.midi + sel.shift))} (${sel.shift > 0 ? '+' : ''}${sel.shift} semitonos)` : ''}. ↑/↓ un semitono, Supr la deja como estaba.`
            : 'Arrastra una nota para moverla por semitonos (Alt: libre). Doble clic: a la nota de la escala más cercana. Gris: lo que cantas; naranja: el resultado. Se conservan tu vibrato y tus adornos.'}
        </p>
        <div className="modal-actions">
          {status && <span className="lab-hint">{status}</span>}
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" onClick={apply} disabled={!data || (!!status && !preview)}>{edited.length ? `Aplicar ${edited.length} correcciones` : clip.tune ? 'Quitar correcciones' : 'Cerrar'}</button>
        </div>
      </div>
    </Modal>
  );
}
