// Marco común de los paneles de bloque: título, descripción y botón de bypass.

import { useProject } from '../../../state/projectStore.jsx';
import { setEffectBypass, setEffectParam } from '../../../state/actions.js';

export default function BlockPanel({ track, block, title, hint, children, aside }) {
  const { dispatch } = useProject();
  const state = block ? track.effects[block] : null;
  const chainOff = track.effects.chainBypass && block !== 'volume';

  return (
    <div className={`block-panel ${state?.bypass || chainOff ? 'is-bypassed' : ''}`}>
      <div className="block-head">
        <div>
          <div className="block-title">{title}</div>
          {hint && <div className="block-hint">{hint}</div>}
        </div>
        {state && (
          <button
            className={`bypass-btn ${state.bypass ? '' : 'on'}`}
            onClick={() => dispatch(setEffectBypass(track.id, block, !state.bypass))}
            title="Activar o desactivar este bloque para comparar"
          >
            <span className="bypass-dot" />
            {state.bypass ? 'Bypass' : 'Activo'}
          </button>
        )}
      </div>
      {chainOff && (
        <div className="block-warning">
          Toda la cadena está en bypass (botón del bloque Preestablecido).
        </div>
      )}
      <div className="block-body">
        <div className="block-controls">{children}</div>
        {aside}
      </div>
    </div>
  );
}

// Ayudante para crear el onChange de un parámetro
export function useParam(track, block) {
  const { dispatch } = useProject();
  return (key) => (value) => dispatch(setEffectParam(track.id, block, key, value));
}
