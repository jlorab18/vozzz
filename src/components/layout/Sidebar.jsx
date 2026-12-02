import Icon from '../controls/Icon.jsx';
import { useProject } from '../../state/projectStore.jsx';
import { selectTrack } from '../../state/actions.js';

export default function Sidebar({ onImport, onAddLayer, onExport, canExport, busy, activeView, onView, onHelp, onSettings }) {
  const { state, dispatch } = useProject();
  const navigate = (view) => {
    onView(view);
    document.getElementById(view === 'studio' ? 'studio' : 'effects')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  return (
    <aside className="studio-sidebar" aria-label="Navegación del estudio">
      <button className="btn primary sidebar-add" onClick={onAddLayer} disabled={busy} aria-label="Añadir pista de voz"><Icon name="plus" size={19} /><span>Añadir pista</span></button>
      <div className="sidebar-caption">ESPACIO DE TRABAJO</div>
      <nav className="sidebar-nav" aria-label="Herramientas">
        <button aria-label="Estudio" className={activeView === 'studio' ? 'selected' : ''} onClick={() => navigate('studio')}><Icon name="wave" /><span>Estudio</span><span className="nav-shortcut">01</span></button>
        <button aria-label="Importar audio" onClick={onImport} disabled={busy}><Icon name="folder" /><span>Importar audio</span></button>
        <button aria-label="Efectos" className={activeView === 'effects' ? 'selected' : ''} onClick={() => navigate('effects')}><Icon name="eq" /><span>Efectos</span></button>
        <button aria-label="Presets de voz" className={activeView === 'presets' ? 'selected' : ''} onClick={() => navigate('presets')}><Icon name="preset" /><span>Presets de voz</span></button>
        <button aria-label="Máster" className={activeView === 'master' ? 'selected' : ''} onClick={() => navigate('master')}><Icon name="master" /><span>Máster</span></button>
        <button aria-label="Ajustes de grabación" onClick={onSettings}><Icon name="mic" /><span>Grabación</span></button>
        <button aria-label="Exportar mezcla" onClick={onExport} disabled={!canExport || busy}><Icon name="download" /><span>Exportar mezcla</span></button>
      </nav>
      <div className="sidebar-session">
        <div className="sidebar-section-title">EN ESTA SESIÓN <span>{String(state.tracks.length).padStart(2, '0')}</span></div>
        {state.tracks.length ? (
          <div className="sidebar-track-list">{state.tracks.map((track) => (
            <button className={`session-track ${state.selectedTrackId === track.id ? 'selected' : ''}`} key={track.id} onClick={() => dispatch(selectTrack(track.id))}>
              <span className="session-track-art" style={{ '--track-color': track.color }}><Icon name={track.kind === 'base' ? 'wave' : 'mic'} size={19} /></span>
              <span><b>{track.name}</b><small>{track.recording ? 'Grabando…' : track.kind === 'base' ? 'Base instrumental' : 'Pista de voz'}</small></span>
            </button>
          ))}</div>
        ) : <div className="sidebar-session-empty"><span className="session-empty-art"><Icon name="folder" size={21} /></span><p>Tu sonido empieza aquí.<small>Las pistas de tu sesión aparecerán en este espacio.</small></p></div>}
      </div>
      <div className="sidebar-bottom">
        <div className="local-session"><span className="status-dot" /><span>Tu estudio, tu sonido<small>Audio procesado en tu dispositivo</small></span></div>
        <button onClick={onHelp}><Icon name="help" size={16} /><span>Atajos de teclado</span><kbd>?</kbd></button>
        <span className="sidebar-version">VOZZZ STUDIO <span>v0.1</span></span>
      </div>
    </aside>
  );
}
