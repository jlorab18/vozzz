import { useEffect, useRef } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { formatTime } from '../../utils/time.js';
import Icon from '../controls/Icon.jsx';
import TempoControls from './TempoControls.jsx';

function TransportClock({ cursor }) {
  const ref = useRef(null);
  const liveCursor = useRef(cursor);
  liveCursor.current = cursor;
  useEffect(() => {
    let raf;
    const tick = () => {
      if (ref.current) ref.current.textContent = formatTime(engine.isPlaying() ? engine.getPosition() : liveCursor.current, 3);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div className="transport-clock" ref={ref} aria-label="Posición de reproducción">{formatTime(cursor, 3)}</div>;
}

export default function TopBar({ onImportClick, onAddLayer, onUndo, onRedo, canUndo, canRedo, busy, edit, transport, rec, cursor, onToggleRecord, hasTracks }) {
  return (
    <div className="topbar" role="toolbar" aria-label="Controles del estudio">
      <div className="toolbar-edit">
        <button className="icon-btn" onClick={onUndo} disabled={!canUndo || busy} title="Deshacer (Ctrl+Z)" aria-label="Deshacer"><Icon name="undo" size={17} /></button>
        <button className="icon-btn" onClick={onRedo} disabled={!canRedo || busy} title="Rehacer (Ctrl+Y)" aria-label="Rehacer"><Icon name="redo" size={17} /></button>
        <span className="sep" />
        <button className="icon-btn" onClick={edit.split} disabled={busy} title="Cortar en el cursor (S)" aria-label="Cortar clip"><Icon name="scissors" size={18} /></button>
        <button className="icon-btn" onClick={edit.duplicate} disabled={busy || !edit.hasClip} title="Duplicar clip (Ctrl+D)" aria-label="Duplicar clip"><Icon name="copy" size={17} /></button>
        <button className="icon-btn" onClick={edit.remove} disabled={busy || !edit.hasClip} title="Borrar clip (Supr)" aria-label="Borrar clip"><Icon name="trash" size={17} /></button>
      </div>
      <div className="toolbar-transport">
        <button className="icon-btn" onClick={transport.toStart} disabled={busy} title="Volver al inicio" aria-label="Volver al inicio"><Icon name="toStart" size={18} /></button>
        <button className={`toolbar-play ${transport.playing ? 'playing' : ''}`} onClick={transport.playing ? transport.pause : () => transport.play()} disabled={!hasTracks || busy} title="Reproducir / pausa" aria-label={transport.playing ? 'Pausar' : 'Reproducir'}><Icon name={transport.playing ? 'pause' : 'play'} size={18} /></button>
        <button className={`toolbar-record ${busy ? 'recording' : ''}`} onClick={onToggleRecord} disabled={rec.measuring || rec.micStatus === 'opening'} title="Grabar / finalizar toma (R)" aria-label={busy ? 'Finalizar grabación' : 'Grabar'}><Icon name={busy ? 'stop' : 'record'} size={19} /></button>
        <button className="icon-btn" onClick={transport.stop} disabled={!transport.playing} title="Parar" aria-label="Parar"><Icon name="stop" size={15} /></button>
      </div>
      <TransportClock cursor={cursor} />
      <TempoControls disabled={busy} />
      <div className="toolbar-add">
        <button className="btn" onClick={onImportClick} disabled={busy}><Icon name="upload" size={16} /><span>Importar base</span></button>
        <button className="icon-btn" onClick={onAddLayer} disabled={busy} title="Añadir pista de voz" aria-label="Añadir pista de voz"><Icon name="plus" size={19} /></button>
      </div>
    </div>
  );
}
