import { engine } from '../../audio/AudioEngine.js';
import Icon from '../controls/Icon.jsx';
import Meter from '../controls/Meter.jsx';

export default function MicSelector({ rec, notify }) {
  const recorder = engine.recorder;

  const open = async (deviceId) => {
    try {
      await recorder.openMic(deviceId);
    } catch {
      notify(recorder.getState().error, 'error');
    }
  };

  return (
    <div className="rec-section">
      <div className="rec-label">Micrófono</div>

      {rec.micStatus === 'on' ? (
        <>
          <select
            className="select"
            value={rec.deviceId}
            disabled={rec.recording || rec.measuring}
            onChange={(e) => open(e.target.value)}
          >
            {rec.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <div className="rec-meter-row">
            <span className="rec-small">Entrada</span>
            <Meter read={recorder.getLevel.bind(recorder)} title="Nivel de entrada: que los picos queden por debajo de la marca (-12 dB)" />
          </div>
        </>
      ) : (
        <button
          className="btn primary"
          onClick={() => open()}
          disabled={rec.micStatus === 'opening'}
        >
          <Icon name="mic" size={18} />
          {rec.micStatus === 'opening' ? 'Abriendo…' : 'Activar micrófono'}
        </button>
      )}

      {rec.error && <p className="rec-error">{rec.error}</p>}
      <p className="rec-hint">
        Sin cancelación de eco, supresión de ruido ni ganancia automática: la voz entra tal cual.
        Ajusta la ganancia en tu interfaz o en Windows para que los picos no pasen de la marca.
      </p>
    </div>
  );
}
