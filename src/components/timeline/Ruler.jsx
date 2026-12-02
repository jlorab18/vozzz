// Regla: compases (con rejilla) o tiempo (sin rejilla).
// Clic o arrastre para colocar el cursor.

import { useEffect, useRef } from 'react';
import { setupCanvas } from '../../utils/canvas.js';
import { BEATS_PER_BAR, beatSeconds, snapTime } from '../../utils/grid.js';
import { formatTime } from '../../utils/time.js';
import { RULER_H } from './constants.js';

const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
const MIN_LABEL_PX = 70;

function pickStep(zoom) {
  const step = STEPS.find((s) => s * zoom >= MIN_LABEL_PX) ?? 600;
  const divisions = step === 15 ? 3 : step >= 60 ? 4 : 5;
  return { step, minor: step / divisions, divisions };
}

const LOOP_BAND = 9; // alto de la franja del bucle (px)

export default function Ruler({ width, zoom, scrollLeft, cursor, bpm, grid, loop, onLoop, onSeek, onScrub }) {
  const canvasRef = useRef(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    const { g, dpr } = setupCanvas(canvas, width, RULER_H);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(document.documentElement);
    const text = styles.getPropertyValue('--muted').trim() || '#8a92a6';
    const tick = styles.getPropertyValue('--border-2').trim() || '#323848';
    const accent = styles.getPropertyValue('--accent').trim() || '#8b6cff';

    const t0 = scrollLeft / zoom;
    const t1 = t0 + width / zoom;

    g.font = '11px ui-monospace, Consolas, monospace';
    g.textBaseline = 'top';

    if (grid !== 'off') {
      // Compases y pulsos: «1», «2», «3»… (y «3.2», «3.3»… si hay sitio)
      const beat = beatSeconds(bpm);
      const bar = beat * BEATS_PER_BAR;
      let every = 1;
      while (every * bar * zoom < 34) every *= 2;
      const showBeats = beat * zoom >= 7;
      const beatLabels = beat * zoom >= 46;
      for (let i = Math.floor(t0 / beat); i * beat <= t1; i++) {
        const x = Math.round((i * beat - t0) * zoom) + 0.5;
        const isBar = i % BEATS_PER_BAR === 0;
        const barIdx = Math.floor(i / BEATS_PER_BAR);
        if (isBar) {
          const labelled = barIdx % every === 0;
          g.fillStyle = labelled ? text : tick;
          g.fillRect(x, labelled ? RULER_H - 14 : RULER_H - 8, 1, labelled ? 14 : 8);
          if (labelled) g.fillText(String(barIdx + 1), x + 4, 11);
        } else if (showBeats) {
          g.fillStyle = tick;
          g.fillRect(x, RULER_H - 5, 1, 5);
          if (beatLabels) {
            g.fillStyle = text;
            g.globalAlpha = 0.45;
            g.fillText(`${barIdx + 1}.${(i % BEATS_PER_BAR) + 1}`, x + 3, 11);
            g.globalAlpha = 1;
          }
        }
      }
    } else {
      const { step, minor, divisions } = pickStep(zoom);
      const decimals = step < 1 ? 2 : 0;
      for (let i = Math.floor(t0 / minor); i * minor <= t1; i++) {
        const t = i * minor;
        const x = Math.round((t - t0) * zoom) + 0.5;
        const major = i % divisions === 0;
        g.fillStyle = major ? text : tick;
        g.fillRect(x, major ? RULER_H - 12 : RULER_H - 5, 1, major ? 12 : 5);
        if (major) g.fillText(formatTime(t, decimals), x + 4, 11);
      }
    }

    // Zona de bucle: franja de arriba
    if (loop && loop.end - loop.start > 0) {
      const lx0 = (loop.start - t0) * zoom;
      const lx1 = (loop.end - t0) * zoom;
      g.fillStyle = accent;
      g.globalAlpha = loop.on ? 0.55 : 0.2;
      g.fillRect(lx0, 0, lx1 - lx0, LOOP_BAND);
      g.globalAlpha = loop.on ? 1 : 0.5;
      g.fillRect(lx0, 0, 2, LOOP_BAND + 4);
      g.fillRect(lx1 - 2, 0, 2, LOOP_BAND + 4);
      g.globalAlpha = 1;
    }

    // Marca del cursor
    const cx = (cursor - t0) * zoom;
    if (cx >= -6 && cx <= width + 6) {
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(cx - 6, RULER_H - 9);
      g.lineTo(cx + 6, RULER_H - 9);
      g.lineTo(cx, RULER_H);
      g.closePath();
      g.fill();
    }
  }, [width, zoom, scrollLeft, cursor, bpm, grid, loop]);

  const timeAt = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    return Math.max(0, (e.clientX - r.left + scrollLeft) / zoom);
  };
  const yAt = (e) => e.clientY - canvasRef.current.getBoundingClientRect().top;
  const snap = (t, e) => (e.altKey ? t : snapTime(t, bpm, grid));

  // ¿Qué se coge en la franja del bucle? (borde izquierdo, derecho o zona nueva)
  const loopHit = (e) => {
    if (!onLoop || (yAt(e) > LOOP_BAND + 2 && !e.shiftKey)) return null;
    const t = timeAt(e);
    if (loop && loop.end > loop.start) {
      if (Math.abs(t - loop.start) * zoom < 7) return 'start';
      if (Math.abs(t - loop.end) * zoom < 7) return 'end';
    }
    return 'create';
  };

  return (
    <canvas
      ref={canvasRef}
      className="ruler"
      title="Clic: colocar el cursor · Franja de arriba (o Mayús + arrastrar): marcar la zona de bucle"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const mode = loopHit(e);
        if (mode) {
          draggingRef.current = { x: e.clientX, moved: false, loop: mode, anchor: snap(timeAt(e), e) };
          return;
        }
        draggingRef.current = { x: e.clientX, moved: false };
        onSeek(timeAt(e));
      }}
      onPointerMove={(e) => {
        const drag = draggingRef.current;
        if (!drag) {
          const mode = loopHit(e);
          e.currentTarget.style.cursor = mode === 'start' || mode === 'end' ? 'ew-resize' : mode ? 'crosshair' : '';
          return;
        }
        if (Math.abs(e.clientX - drag.x) > 3) drag.moved = true;
        if (!drag.moved) return;
        const t = snap(timeAt(e), e);
        if (drag.loop === 'create') onLoop({ start: Math.min(drag.anchor, t), end: Math.max(drag.anchor, t), on: true });
        else if (drag.loop) onLoop({ [drag.loop]: t });
        else onScrub(timeAt(e));
      }}
      onPointerUp={(e) => {
        const drag = draggingRef.current;
        draggingRef.current = null;
        if (!drag) return;
        if (drag.loop) {
          // Clic sin arrastrar en la franja: activar/desactivar el bucle si se pulsa dentro
          if (!drag.moved && drag.loop === 'create' && loop && loop.end > loop.start) {
            const t = timeAt(e);
            if (t > loop.start && t < loop.end) onLoop({ on: !loop.on });
          }
          return;
        }
        if (drag.moved) onSeek(timeAt(e)); // al soltar tras arrastrar, saltar allí
      }}
    />
  );
}
