import { useState } from 'react';
import Icon from '../controls/Icon.jsx';

// Nombre del proyecto: clic para renombrar
function ProjectName({ name, onRename }) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button className="session-name-btn" title="Clic para cambiar el nombre" onClick={() => setEditing(true)}>
        {name}
      </button>
    );
  }
  const commit = (value) => {
    if (value.trim() && value.trim() !== name) onRename(value);
    setEditing(false);
  };
  return (
    <input
      className="session-name-input"
      autoFocus
      defaultValue={name}
      aria-label="Nombre del proyecto"
      onFocus={(e) => e.target.select()}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setEditing(false);
      }}
    />
  );
}

export default function StudioHeader({ trackCount, recording, onImport, onExport, canExport, onAddLayer, onUndo, onRedo, canUndo, canRedo, onHelp, onSettings, onToggleAssistant, assistantOpen, projectName = 'Sesión sin título', onRename, saveLabel = 'Sesión local', saveError = false, onNewProject, onOpenProjects, onSaveNow }) {
  const closeMenu = (event) => event.currentTarget.closest('details')?.removeAttribute('open');
  const menu = (label, items) => (
    <details className="studio-menu">
      <summary>{label}</summary>
      <div className="studio-menu-popover">
        {items.map(([text, action, disabled]) => (
          <button key={text} disabled={disabled} onClick={(event) => { action(); closeMenu(event); }}>{text}</button>
        ))}
      </div>
    </details>
  );
  return (
    <header className="studio-header">
      <a className="studio-brand" href="#studio" aria-label="Vozzz, studio">
        <svg width="25" height="28" viewBox="0 0 25 28" fill="none" aria-hidden="true"><path d="M2 4h9l3 7h8l-5 13h-6l3-9H7z" fill="currentColor" /><path d="m2 4 5 11h7l-3-7z" fill="#f2609a" /></svg>
        <span>Vozzz<span className="brand-period">.</span></span>
      </a>
      <nav className="studio-menus" aria-label="Menú del proyecto">
        {menu('Archivo', [
          ...(onNewProject ? [['Nuevo proyecto', onNewProject, recording], ['Abrir proyecto… (Ctrl+O)', onOpenProjects, recording], ['Guardar ahora (Ctrl+S)', onSaveNow, recording]] : []),
          ['Importar audio', onImport, recording],
          ['Exportar WAV', onExport, !canExport || recording],
        ])}
        {menu('Editar', [['Deshacer', onUndo, !canUndo || recording], ['Rehacer', onRedo, !canRedo || recording]])}
        {menu('Proyecto', [['Añadir pista de voz', onAddLayer, recording], ['Ajustes de grabación', onSettings]])}
        {menu('Ayuda', [['Atajos de teclado', onHelp]])}
      </nav>
      <div className="session-title"><span>{onRename ? <ProjectName name={projectName} onRename={onRename} /> : projectName}</span><small className={`save-state ${saveError ? 'error' : ''}`}><span className={`status-dot ${recording ? 'is-recording' : ''}`} />{recording ? 'Grabación en curso' : `${saveLabel} · ${trackCount} ${trackCount === 1 ? 'pista' : 'pistas'}`}</small></div>
      <div className="studio-header-tools">
        <button className={`icon-btn ${assistantOpen ? 'active' : ''}`} onClick={onToggleAssistant} title="Mostrar u ocultar el asistente de Claude" aria-label="Asistente IA" aria-pressed={assistantOpen}><Icon name="sparkles" /></button>
        <button className="icon-btn" onClick={onHelp} title="Atajos de teclado" aria-label="Atajos de teclado"><Icon name="help" /></button>
        <button className="icon-btn" onClick={onSettings} title="Ajustes de grabación" aria-label="Ajustes de grabación"><Icon name="settings" /></button>
        <span className="studio-avatar" title="Sesión local">V</span>
      </div>
    </header>
  );
}
