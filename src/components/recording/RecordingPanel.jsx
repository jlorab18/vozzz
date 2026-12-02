// Panel flotante de grabación (se abre desde el botón del micro, abajo a la izquierda).

import { useEffect, useRef, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import MicSelector from './MicSelector.jsx';
import LatencyPanel from './LatencyPanel.jsx';

const BLUETOOTH = /bluetooth|hands-?free|manos libres|airpods|buds|headset|auricular.*inal|\bbt\b/i;

// Retraso con el que te oyes y avisos (se recalcula cada medio segundo:
// la cadena de la voz puede cambiar mientras el panel está abierto)
function MonitorDelay({ rec }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, []);
  const ms = Math.round(engine.recorder.monitorDelayMs());
  const extra = rec.monitorMode === 'fx' ? Math.round(engine.getMonitorChainLatency() * 1000) : 0;
  const device = rec.devices.find((d) => d.id === rec.deviceId)?.label ?? '';
  return (
    <>
      <p className={`rec-hint ${ms > 40 ? 'rec-warn' : ''}`}>
        Te oyes con unos <b>{rec.autoLatencyMs != null ? `${ms} ms` : '—'}</b> de retraso
        {extra > 5 ? ` (${extra} ms son del autotune)` : ''}.
        Por debajo de ~25 ms apenas se nota.
        {ms > 40 && rec.monitorMode === 'fx' ? ' Si te molesta, cambia a «Sin retraso»: la toma se graba igual de afinada.' : ''}
      </p>
      {BLUETOOTH.test(device) && (
        <p className="rec-error">
          Parece un micro o auriculares Bluetooth: añaden 150–300 ms de retraso que el navegador no puede quitar y
          bajan la calidad del micro. Para grabar, usa auriculares con cable.
        </p>
      )}
    </>
  );
}

export default function RecordingPanel({ rec, notify, onClose }) {
  const ref = useRef(null);
  const recorder = engine.recorder;

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current?.contains(e.target)) return;
      if (e.target.closest?.('[data-rec-panel-toggle]')) return;
      onClose();
    };
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div className="rec-panel" ref={ref}>
      <h3 className="rec-title">Grabación</h3>

      <MicSelector rec={rec} notify={notify} />

      <div className="rec-section">
        <div className="rec-label">Monitor (oírte mientras grabas)</div>
        <div className="rec-meter-row">
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={rec.monitorVolume}
            onChange={(e) => recorder.setMonitorVolume(Number(e.target.value))}
          />
          <span className="rec-small">{Math.round(rec.monitorVolume * 100)}%</span>
        </div>
        <div className="seg monitor-mode" role="radiogroup" aria-label="Cómo te oyes">
          {[
            ['direct', 'Sin retraso', 'Te oyes con tus efectos menos el autotune y las armonías, que son los que retrasan. Lo mejor para cantar a tiempo'],
            ['fx', 'Con autotune', 'Te oyes con tus efectos y el autotune (añade unos 35 ms). Las armonías no suenan en el monitor para no retrasar más'],
          ].map(([mode, label, title]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={rec.monitorMode === mode}
              className={rec.monitorMode === mode ? 'on' : ''}
              title={title}
              onClick={() => recorder.setMonitorMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <MonitorDelay rec={rec} />
      </div>

      <LatencyPanel rec={rec} notify={notify} />
    </div>
  );
}
