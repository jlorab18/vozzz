// Compensación de latencia: estimación automática, medida con clics y ajuste manual.

import { engine } from '../../audio/AudioEngine.js';

const fmt = (ms) => (ms == null ? '—' : `${Math.round(ms)} ms`);

export default function LatencyPanel({ rec, notify }) {
  const recorder = engine.recorder;
  const base = rec.measuredLatencyMs ?? rec.autoLatencyMs ?? 0;
  const total = base + rec.manualLatencyMs;
  const busy = rec.measuring || rec.recording || rec.micStatus === 'opening';

  const measure = async () => {
    try {
      const ms = await recorder.measureLatency();
      notify(`Latencia medida: ${Math.round(ms)} ms`, 'ok');
    } catch (err) {
      notify(err.message || recorder.getState().error, 'error');
    }
  };

  const setManual = (v) => {
    const n = Number(v);
    if (Number.isFinite(n)) recorder.setManualLatency(Math.max(-200, Math.min(300, n)));
  };

  return (
    <div className="rec-section">
      <div className="rec-label">Compensación de latencia</div>

      <div className="lat-grid">
        <span>Automática (estimada)</span>
        <b className={rec.measuredLatencyMs != null ? 'dim' : ''}>{fmt(rec.autoLatencyMs)}</b>

        <span>Medida con clics</span>
        <b>
          {fmt(rec.measuredLatencyMs)}
          {rec.measuredLatencyMs != null && (
            <button className="link-btn" onClick={() => recorder.clearMeasuredLatency()}>
              borrar
            </button>
          )}
        </b>

        <span>Ajuste manual</span>
        <div className="lat-manual">
          <input
            type="range"
            min={-100}
            max={200}
            step={1}
            value={rec.manualLatencyMs}
            onChange={(e) => setManual(e.target.value)}
          />
          <input
            className="num"
            type="number"
            value={rec.manualLatencyMs}
            onChange={(e) => setManual(e.target.value)}
          />
          <span className="rec-small">ms</span>
        </div>

        <span>Total aplicado</span>
        <b className="accent">{Math.round(total)} ms</b>
      </div>

      <button className="btn" onClick={measure} disabled={busy}>
        {rec.measuring ? 'Midiendo… (silencio)' : 'Medir con clics'}
      </button>

      <p className="rec-hint">
        Para medir: quítate los auriculares, sube un poco los altavoces y acerca el micro; sonarán
        6 clics. Si aun así la voz queda <b>por detrás</b> de la base, sube el ajuste manual; si
        queda <b>por delante</b>, bájalo. El valor se aplica a las tomas nuevas.
      </p>
    </div>
  );
}
