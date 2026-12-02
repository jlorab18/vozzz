import { useEffect, useRef } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { formatTime } from '../../utils/time.js';
import Icon from '../controls/Icon.jsx';
import Meter from '../controls/Meter.jsx';

// Reloj que se actualiza con requestAnimationFrame (sin re-render de React)
function TimeDisplay({ cursor, duration, recording }) {
  const ref = useRef(null);
  const live = useRef({ cursor, duration });
  live.current = { cursor, duration };

  useEffect(() => {
    let raf;
    const tick = () => {
      const { cursor: c, duration: d } = live.current;
      const pos = engine.isPlaying() ? engine.getPosition() : c;
      if (ref.current) ref.current.textContent = `${formatTime(pos)} / ${formatTime(Math.max(d, pos))}`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <div ref={ref} className={`time-display ${recording ? 'recording' : ''}`} />;
}

export default function BottomBar({
  transport,
  recording,
  cursor,
  duration,
  hasTracks,
  panelOpen,
  onTogglePanel,
  onToggleMonitor,
  onToggleRecord,
  onExport,
  canExport,
  loop,
  punch,
  onToggleLoop,
  onTogglePunch,
}) {
  const { playing } = transport;
  const { rec } = recording;
  const isRec = rec.recording;
  const micOn = rec.micStatus === 'on';

  return (
    <footer className="bottombar">
      <div className="bb-left">
        <button
          className={`icon-btn ${panelOpen ? 'active' : ''} ${rec.micStatus === 'error' ? 'error' : ''}`}
          data-rec-panel-toggle
          title="Micrófono y latencia"
          onClick={onTogglePanel}
        >
          <Icon name="mic" />
        </button>
        <button
          className={`pill-btn ${rec.monitor ? 'on' : ''}`}
          title={rec.monitor ? 'Te estás oyendo. Pulsa para dejar de oírte' : 'Oírme mientras canto (con auriculares)'}
          onClick={onToggleMonitor}
        >
          <Icon name="headphones" size={18} />
          Oírme: {rec.monitor ? 'Sí' : 'No'}
        </button>
        {micOn && (
          <Meter
            read={() => engine.recorder.getLevel()}
            title="Nivel del micrófono"
          />
        )}
      </div>

      <div className="transport">
        <div className="loop-tools">
          <button
            className={`icon-btn ${loop.on ? 'active' : ''}`}
            title={
              loop.on
                ? 'Bucle activado (L). Al grabar, cada vuelta es una toma'
                : 'Bucle (L): repite la zona marcada en la regla'
            }
            onClick={onToggleLoop}
            disabled={isRec}
          >
            <Icon name="loop" />
          </button>
          <button
            className={`chip ${punch ? 'on' : ''}`}
            title="Punch-in (P): al grabar, solo se regraba la zona del bucle en la pista seleccionada"
            onClick={onTogglePunch}
            disabled={isRec}
          >
            Punch
          </button>
        </div>
        <button
          className="icon-btn lg"
          title="Volver al inicio (Inicio)"
          onClick={transport.toStart}
          disabled={isRec}
        >
          <Icon name="toStart" size={22} />
        </button>
        <button
          className="round-btn"
          title={playing ? 'Pausa' : 'Reproducir desde el cursor (Espacio)'}
          onClick={playing ? transport.pause : () => transport.play()}
          disabled={!hasTracks || isRec}
        >
          <Icon name={playing ? 'pause' : 'play'} size={22} />
        </button>
        <button
          className={`rec-btn ${isRec ? 'recording' : ''}`}
          title={isRec ? 'Parar la grabación (R)' : 'Grabar desde el cursor (R)'}
          onClick={onToggleRecord}
          disabled={rec.measuring || rec.micStatus === 'opening'}
        >
          <Icon name={isRec ? 'stop' : 'record'} size={isRec ? 22 : 26} />
        </button>
        <button
          className="round-btn"
          title="Parar y volver al cursor (Espacio)"
          onClick={transport.stop}
          disabled={!playing}
        >
          <Icon name="stop" size={20} />
        </button>
      </div>

      <div className="bb-right">
        <TimeDisplay cursor={cursor} duration={duration} recording={isRec} />
        <div className="master-meter" title="Nivel de la mezcla (izquierda / derecha)">
          <span className="master-label">Mezcla</span>
          <div className="master-bars">
            <Meter read={() => engine.getMasterLevel(0)} />
            <Meter read={() => engine.getMasterLevel(1)} />
          </div>
        </div>
        <button
          className="btn"
          onClick={onExport}
          disabled={!canExport || isRec}
          title={canExport ? 'Exportar la mezcla o una pista a WAV (Ctrl+E)' : 'Importa o graba algo primero'}
        >
          <Icon name="download" size={18} /> Exportar
        </button>
      </div>
    </footer>
  );
}
