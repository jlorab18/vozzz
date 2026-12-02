// Lienzo de una pista: rejilla de compases + clips (onda, fundidos y asas).
// Solo se dibuja la parte visible, en un canvas del ancho de la vista.

import { useEffect, useRef } from 'react';
import { setupCanvas } from '../../utils/canvas.js';
import { clipGainAt } from '../../audio/clipPlayback.js';
import { BEATS_PER_BAR, beatSeconds, gridStep } from '../../utils/grid.js';
import { FADE_HANDLE } from './constants.js';

// Columnas de onda entre x0 y x1 (px físicos). srcAt(x) = segundo del audio,
// scaleAt(x) = ganancia del fundido en esa columna.
function drawWave(g, peaks, x0, x1, pxPerSec, srcAt, scaleAt, mid, amp) {
  const { min, max, perSecond, count } = peaks;
  for (let x = Math.floor(x0); x < x1; x++) {
    const t0 = srcAt(x);
    let i0 = Math.floor(t0 * perSecond);
    let i1 = Math.floor((t0 + 1 / pxPerSec) * perSecond);
    if (i1 <= i0) i1 = i0 + 1;
    if (i0 >= count) break;
    if (i1 <= 0) continue;
    if (i0 < 0) i0 = 0;
    if (i1 > count) i1 = count;
    let lo = 0;
    let hi = 0;
    for (let i = i0; i < i1; i++) {
      if (min[i] < lo) lo = min[i];
      if (max[i] > hi) hi = max[i];
    }
    const k = scaleAt(x) * amp;
    const y1 = mid - hi * k;
    const y2 = mid - lo * k;
    g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }
}

function drawGrid(g, w, h, viewStart, pxPerSec, bpm, grid, dpr) {
  const beat = beatSeconds(bpm);
  const bar = beat * BEATS_PER_BAR;
  const step = gridStep(bpm, grid) || beat;
  const t1 = viewStart + w / pxPerSec;
  // Líneas finas: el paso de rejilla (o el pulso) si no quedan demasiado juntas
  if (step * pxPerSec >= 7 * dpr && grid !== 'off') {
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let i = Math.ceil(viewStart / step); i * step <= t1; i++) {
      if (Math.abs((i * step) / bar - Math.round((i * step) / bar)) < 1e-6) continue;
      g.fillRect(Math.round((i * step - viewStart) * pxPerSec), 0, Math.max(1, dpr * 0.5), h);
    }
  }
  // Compases
  if (bar * pxPerSec >= 5 * dpr) {
    g.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = Math.ceil(viewStart / bar); i * bar <= t1; i++) {
      g.fillRect(Math.round((i * bar - viewStart) * pxPerSec), 0, Math.max(1, dpr), h);
    }
  }
}

export default function Waveform({
  clips, // [{ clip, peaks }]
  live, // { peaks, start } mientras se graba
  width,
  height,
  viewStart,
  zoom,
  color,
  label,
  selectedClipId,
  bpm,
  grid,
  version,
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    const { g, dpr, w, h } = setupCanvas(canvas, width, height);
    const pxPerSec = zoom * dpr;
    const xOf = (t) => (t - viewStart) * pxPerSec;
    const pad = 3 * dpr;
    const mid = label ? h * 0.61 : h / 2 + pad / 2;
    const amp = label ? h * 0.28 : (h / 2 - pad * 2) * 0.95;

    drawGrid(g, w, h, viewStart, pxPerSec, bpm, grid, dpr);

    // ghost: onda apagada sin caja (toma completa en su carril de tomas)
    // plain: sin asas de fundido (trozos usados, vistos desde las tomas)
    for (const { clip, peaks, ghost, plain } of clips) {
      const sel = clip.id === selectedClipId;
      const x0 = xOf(clip.start);
      const x1 = xOf(clip.start + clip.len);
      if (x1 < 0 || x0 > w) continue;
      const bx0 = Math.max(-2, x0);
      const bx1 = Math.min(w + 2, x1);

      // Caja del clip
      g.fillStyle = color;
      g.globalAlpha = ghost ? 0.04 : sel ? 0.2 : 0.1;
      g.fillRect(bx0, pad, bx1 - bx0, h - pad * 2);
      if (!ghost) {
        g.globalAlpha = sel ? 1 : 0.4;
        g.lineWidth = sel ? 1.5 * dpr : dpr;
        g.strokeStyle = color;
        g.strokeRect(x0 + g.lineWidth / 2, pad, x1 - x0 - g.lineWidth, h - pad * 2);
      }
      g.globalAlpha = 0.35;
      g.fillRect(bx0, mid, bx1 - bx0, Math.max(1, dpr * 0.5));

      // Onda, escalada por los fundidos
      g.globalAlpha = ghost ? 0.3 : 1;
      if (peaks) {
        const tl = (x) => viewStart + x / pxPerSec; // segundo de la línea de tiempo
        drawWave(
          g,
          peaks,
          Math.max(0, x0),
          Math.min(w, x1),
          pxPerSec,
          (x) => clip.in + (tl(x) - clip.start),
          (x) => clipGainAt(clip, tl(x)),
          mid,
          amp,
        );
      }

      g.globalAlpha = 1;
      if (ghost || plain) continue;

      // Curvas de fundido y asas (arriba, en los extremos de cada fundido)
      const xi = xOf(clip.start + clip.fadeIn);
      const xo = xOf(clip.start + clip.len - clip.fadeOut);
      g.strokeStyle = color;
      g.lineWidth = dpr;
      g.globalAlpha = 0.7;
      g.beginPath();
      if (clip.fadeIn > 0) {
        g.moveTo(x0, h - pad);
        g.lineTo(xi, pad);
      }
      if (clip.fadeOut > 0) {
        g.moveTo(xo, pad);
        g.lineTo(x1, h - pad);
      }
      g.stroke();
      const hs = FADE_HANDLE * dpr;
      g.globalAlpha = sel ? 1 : 0.45;
      g.fillStyle = color;
      g.fillRect(Math.max(x0, xi - hs / 2), pad, hs, hs);
      g.fillRect(Math.min(x1 - hs, xo - hs / 2), pad, hs, hs);
      g.globalAlpha = 1;
      if (label && bx1 - bx0 > 42 * dpr) {
        g.save();
        g.beginPath();
        g.rect(bx0 + 5 * dpr, pad, Math.max(0, bx1 - bx0 - 10 * dpr), 17 * dpr);
        g.clip();
        g.font = `${10 * dpr}px "Segoe UI", sans-serif`;
        g.fillStyle = color;
        g.globalAlpha = 0.85;
        g.fillText(label, Math.max(0, x0) + 8 * dpr, pad + 13 * dpr);
        g.restore();
      }
    }

    // Toma en curso
    if (live?.peaks) {
      const x0 = xOf(live.start);
      const x1 = xOf(live.start + live.peaks.duration);
      g.fillStyle = color;
      g.globalAlpha = 0.12;
      g.fillRect(Math.max(0, x0), pad, Math.min(w, x1) - Math.max(0, x0), h - pad * 2);
      g.globalAlpha = 1;
      drawWave(
        g,
        live.peaks,
        Math.max(0, x0),
        Math.min(w, x1),
        pxPerSec,
        (x) => viewStart + x / pxPerSec - live.start,
        () => 1,
        mid,
        amp,
      );
    }
    // `version` cambia mientras se graba para redibujar los picos que van llegando
  }, [clips, live, width, height, viewStart, zoom, color, label, selectedClipId, bpm, grid, version]);

  return <canvas ref={canvasRef} className="waveform" />;
}
