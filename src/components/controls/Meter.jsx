// Vúmetro horizontal. `read()` devuelve { level (0..1 lineal), clip }.
// Se actualiza con requestAnimationFrame, sin re-render de React.

import { useEffect, useRef } from 'react';

const FLOOR_DB = -60;

export default function Meter({ read, title }) {
  const fillRef = useRef(null);
  const clipRef = useRef(null);
  const readRef = useRef(read);
  readRef.current = read;

  useEffect(() => {
    let raf;
    const tick = () => {
      const { level, clip } = readRef.current();
      const db = level > 0 ? 20 * Math.log10(level) : -Infinity;
      const pct = Math.max(0, Math.min(1, (db - FLOOR_DB) / -FLOOR_DB)) * 100;
      const fill = fillRef.current;
      if (fill) {
        fill.style.width = `${pct}%`;
        fill.style.background = db > -3 ? 'var(--rec)' : db > -12 ? 'var(--warn)' : 'var(--ok)';
      }
      if (clipRef.current) clipRef.current.classList.toggle('on', !!clip);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="meter" title={title}>
      <div className="meter-track">
        <div ref={fillRef} className="meter-fill" />
        <span className="meter-mark" style={{ left: '80%' }} />
      </div>
      <span ref={clipRef} className="meter-clip" title="Saturación: baja la ganancia del micro" />
    </div>
  );
}
