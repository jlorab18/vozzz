import { useProject } from '../../../state/projectStore.jsx';
import { applyPreset, setChainBypass } from '../../../state/actions.js';
import { PRESETS } from '../../../audio/effects/presets.js';

export default function PresetPanel({ track }) {
  const { dispatch } = useProject();
  const fx = track.effects;

  return (
    <div className="block-panel">
      <div className="block-head">
        <div>
          <div className="block-title">Preestablecido</div>
          <div className="block-hint">
            Ajusta todos los bloques de golpe. Después puedes retocar cada uno.
            {fx.preset && fx.presetDirty && ' (preset modificado)'}
          </div>
        </div>
        <button
          className={`bypass-btn ${fx.chainBypass ? '' : 'on'}`}
          onClick={() => dispatch(setChainBypass(track.id, !fx.chainBypass))}
          title="Escuchar con o sin toda la cadena de efectos"
        >
          <span className="bypass-dot" />
          {fx.chainBypass ? 'Cadena en bypass' : 'Cadena activa'}
        </button>
      </div>

      <div className="preset-grid">
        {PRESETS.map((p) => {
          const active = fx.preset === p.id;
          return (
            <button
              key={p.id}
              className={`preset-card ${active ? 'active' : ''}`}
              onClick={() => dispatch(applyPreset(track.id, p.id))}
            >
              <span className="preset-name">
                {p.name}
                {active && fx.presetDirty && <em> · modificado</em>}
              </span>
              <span className="preset-desc">{p.description}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
