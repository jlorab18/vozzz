// Barra horizontal para los parámetros de los efectos:
//   Nombre   ███████░░░░░░░░   valor
// - Clic o arrastre en la barra: el valor va a donde está el ratón
// - Mayús mientras arrastras: ajuste fino (se mueve 4 veces más despacio)
// - Doble clic: vuelve al valor por defecto
// - Flechas del teclado con el foco (Mayús = fino), Inicio/Fin = mínimo/máximo
// `log` para frecuencias y tiempos; `bipolar` rellena desde el centro (±).
// (La rueda del ratón no cambia el valor: así el panel se puede desplazar sin
// mover parámetros sin querer.)

import { useRef } from 'react';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export default function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  log = false,
  bipolar = false,
  defaultValue,
  format = (v) => String(v),
  onChange,
  disabled = false,
}) {
  const trackRef = useRef(null);
  const drag = useRef(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };

  const toNorm = (v) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromNorm = (n) => {
    const c = clamp(n, 0, 1);
    let v = log ? min * Math.pow(max / min, c) : min + c * (max - min);
    v = Math.round(v / step) * step;
    return clamp(Number(v.toFixed(6)), min, max);
  };
  const set = (next) => {
    if (next !== live.current.value) live.current.onChange(next);
  };
  const normAtPointer = (clientX) => {
    const r = trackRef.current.getBoundingClientRect();
    return (clientX - r.left) / r.width;
  };

  const norm = clamp(toNorm(value), 0, 1);
  const center = bipolar ? clamp(toNorm(0), 0, 1) : 0;
  const fillLeft = Math.min(center, norm);
  const fillWidth = Math.abs(norm - center);
  const isDefault = defaultValue != null && Math.abs(value - defaultValue) < step / 2;

  return (
    <div className={`pslider ${disabled ? 'disabled' : ''}`}>
      <span className="pslider-label">{label}</span>
      <div
        ref={trackRef}
        className="pslider-track"
        tabIndex={disabled ? -1 : 0}
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        aria-disabled={disabled || undefined}
        title={defaultValue != null ? 'Arrastra (Mayús: fino) · doble clic: valor por defecto' : undefined}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          const startNorm = e.shiftKey ? norm : normAtPointer(e.clientX);
          drag.current = { x: e.clientX, norm: startNorm, fine: e.shiftKey };
          if (!e.shiftKey) set(fromNorm(startNorm));
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const width = trackRef.current.getBoundingClientRect().width || 1;
          // Relativo al punto de partida: con Mayús el recorrido es 4 veces más fino
          const next = d.norm + ((e.clientX - d.x) / width) * (e.shiftKey ? 0.25 : 1);
          set(fromNorm(next));
          if (e.shiftKey !== d.fine) {
            // Al pulsar o soltar Mayús a mitad de arrastre, continuar desde aquí
            d.norm = toNorm(live.current.value);
            d.x = e.clientX;
            d.fine = e.shiftKey;
          }
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onDoubleClick={() => {
          if (!disabled && defaultValue != null) onChange(defaultValue);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          const up = e.key === 'ArrowUp' || e.key === 'ArrowRight';
          const down = e.key === 'ArrowDown' || e.key === 'ArrowLeft';
          if (up || down) {
            e.preventDefault();
            e.stopPropagation();
            set(fromNorm(norm + (up ? 1 : -1) * (e.shiftKey ? 0.005 : 0.02)));
          } else if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            e.stopPropagation();
            set(e.key === 'Home' ? min : max);
          }
        }}
      >
        {bipolar && <span className="pslider-center" style={{ left: `${center * 100}%` }} />}
        <span className="pslider-fill" style={{ left: `${fillLeft * 100}%`, width: `${fillWidth * 100}%` }} />
        <span className="pslider-thumb" style={{ left: `${norm * 100}%` }} />
      </div>
      <span className={`pslider-value ${isDefault ? '' : 'changed'}`}>{format(value)}</span>
    </div>
  );
}
