import { useEffect, useRef, useState } from 'react';
import Icon from '../controls/Icon.jsx';
import { useProject } from '../../state/projectStore.jsx';
import { selectedTrack } from '../../state/selectors.js';

export function SignalMark({ className = '' }) {
  return <div className={`signal-mark ${className}`} aria-hidden="true">{[8, 15, 9, 24, 38, 19, 52, 33, 65, 42, 26, 48, 30, 18, 35, 14, 22, 10, 6].map((height, i) => <i key={i} style={{ '--bar-height': `${height}px` }} />)}</div>;
}

// Resumen visible de lo que midió analyze_voice (Claude recibe los números completos)
function AnalysisCard({ tracks }) {
  const fmt = (v, unit = ' dB') => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}${unit}`);
  return (
    <div className="claude-analysis">
      <span><Icon name="wave" size={13} />Medición de tu audio</span>
      {tracks.filter((t) => !t.error).map((t) => (
        <div key={t.trackId}>
          <b>{t.name}</b>
          <ul>
            <li>Nivel {fmt(t.activeRmsDbfs, ' dBFS')}{t.levelVsBaseDb !== undefined ? ` (${fmt(t.levelVsBaseDb)} vs base)` : ''}</li>
            {t.noiseFloorDbfs !== null && t.noiseFloorDbfs !== undefined && <li>Ruido de fondo {fmt(t.noiseFloorDbfs, ' dBFS')}</li>}
            {t.sibilance && <li>Eses {fmt(t.sibilance.peakDb)} (pico)</li>}
            {t.pitch && <li>Afinación {t.pitch.withinTwentyCentsPct} % en su sitio · {t.pitch.range}</li>}
            {t.clippedSamples > 0 && <li>Saturación: {t.clippedSamples} muestras</li>}
          </ul>
        </div>
      ))}
    </div>
  );
}

export default function MixAssistant({ assistant, onClose, busy }) {
  const { state } = useProject();
  const track = selectedTrack(state);
  const [draft, setDraft] = useState('');
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const { messages, loading, error, connection, send, cancel, reset, retry, refresh } = assistant;
  const ready = ['ready', 'connected'].includes(connection.status);
  const ai = connection.provider ?? 'IA';
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [messages, loading, error]);
  const submit = (event) => {
    event?.preventDefault();
    if (send(draft)) setDraft('');
  };
  return (
    <aside className="mix-assistant claude-assistant" aria-label="Tu productor (IA)">
      <div className="assistant-heading"><span className="assistant-icon"><Icon name="sparkles" size={19} /></span><div className="claude-title"><b>Tu productor</b><small><i className={ready ? 'ready' : ''} />{connection.status === 'checking' ? 'Comprobando conexión…' : ready ? `${ai} · ${connection.status === 'connected' ? 'conectado' : 'listo'}` : 'IA · sin conectar'}</small></div><button className="icon-btn sm" onClick={reset} disabled={!messages.length && !error} aria-label="Nuevo chat" title="Nuevo chat"><Icon name="plus" size={15} /></button><button className="icon-btn sm" onClick={onClose} aria-label="Cerrar asistente"><Icon name="close" size={16} /></button></div>
      <div className="claude-context"><Icon name={track?.kind === 'base' ? 'wave' : 'mic'} size={14} /><span>{track ? track.name : 'Toda la sesión'}</span><small>{state.tracks.length} {state.tracks.length === 1 ? 'pista' : 'pistas'}</small></div>
      <div className="claude-transcript" role="log" aria-live="polite" aria-relevant="additions text">
        {!ready && connection.status !== 'checking' && <div className="claude-setup"><span className="claude-setup-icon"><Icon name="sparkles" size={24} /></span><h3>Conecta tu estudio<br />con una IA.</h3><p>{connection.status === 'error' ? connection.error : 'Gratis con Gemini de Google, en tu ordenador con Ollama, o con Claude (de pago).'}</p><details open><summary>Gratis con Gemini</summary><ol><li>Crea una clave gratuita en Google AI Studio.</li><li>En <code>.env.local</code> (carpeta de Vozzz) escribe <code>GEMINI_API_KEY=</code> y tu clave.</li><li>Reinicia Vozzz y pulsa comprobar.</li></ol><a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Abrir Google AI Studio <Icon name="arrowRight" size={12} /></a></details><details><summary>Otras opciones</summary><ol><li><b>Ollama</b> (sin internet): instálalo, ejecuta <code>ollama pull qwen3:8b</code> y pon <code>OLLAMA_MODEL=qwen3:8b</code>.</li><li><b>Claude</b>: pon <code>ANTHROPIC_API_KEY</code>.</li></ol></details><button className="btn" onClick={refresh}>Comprobar conexión</button></div>}
        {ready && !messages.length && <div className="claude-welcome"><SignalMark /><span className="eyebrow">TU PRODUCTOR</span><h2>Tu voz.<br />Vamos a pulirla.</h2><p>Mido tu toma, te digo qué veo<br />y lo ajusto a tu gusto.</p><div className="claude-prompts">{['Analiza mi voz y mejórala', 'Déjala lista para un dancehall', 'Quita los silencios y el ruido', 'Quiero un estribillo con coros'].map((prompt) => <button key={prompt} disabled={busy} onClick={() => send(prompt)}><span>{prompt}</span><Icon name="arrowRight" size={13} /></button>)}</div></div>}
        {messages.map((message) => message.role === 'note' ? <div className="claude-note" key={message.id}>{message.text}</div> : message.role === 'analysis' ? <AnalysisCard key={message.id} tracks={message.tracks} /> : message.role === 'action' ?<div className="claude-applied" key={message.id}><span><Icon name="check" size={13} />Ajustes aplicados</span>{message.changes.map((change, index) => <div key={index}><b>{change.track}</b><ul>{change.changes.map((item, i) => <li key={i}>{item}</li>)}</ul></div>)}<small>¿No te convence? Ctrl+Z</small></div> : <div className={`claude-message ${message.role}`} key={message.id}><span>{message.role === 'user' ? 'TÚ' : 'PRODUCTOR'}</span><p>{message.text}</p></div>)}
        {loading && <div className="claude-thinking" role="status"><span /><span /><span /><small>Tu productor está trabajando…</small></div>}
        {error && <div className="claude-error" role="alert"><p>{error}</p><button onClick={retry} disabled={loading || busy}>Volver a intentar</button><button onClick={reset}>Nuevo chat</button></div>}
        <div ref={endRef} />
      </div>
      <form className="claude-composer" onSubmit={submit}>
        {busy && <span className="claude-busy">Termina la grabación para pedir ajustes.</span>}
        <div><textarea ref={inputRef} aria-label="Mensaje para Claude" placeholder={ready ? 'Dime cómo quieres que suene tu voz…' : 'Conecta una IA para empezar'} value={draft} maxLength={8000} rows={2} disabled={!ready || busy} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />{loading ? <button type="button" onClick={cancel} className="claude-send cancel" aria-label="Detener respuesta" title="Detener"><Icon name="stop" size={12} /></button> : <button type="submit" className="claude-send" disabled={!ready || !draft.trim() || busy} aria-label="Enviar mensaje" title="Enviar"><Icon name="arrowRight" size={17} /></button>}</div>
        <small>{connection.providerId === 'ollama' ? 'Todo se queda en tu ordenador: la IA funciona en local.' : 'Se envían tus mensajes, el estado de la sesión y medidas numéricas. El audio nunca sale de tu ordenador.'}</small>
      </form>
    </aside>
  );
}
