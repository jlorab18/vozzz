// Pestaña «Afinación»: abre el editor gráfico de afinación sobre un clip de la voz.

import { useState } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { selectClip, updateTrack } from '../../state/actions.js';
import Icon from '../controls/Icon.jsx';
import PitchEditor from './PitchEditor.jsx';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export default function PitchPanel({ track, notify, busy }) {
  const { state, dispatch } = useProject();
  const [editing, setEditing] = useState(null); // id del clip
  if (track?.kind !== 'voice' || !track.clips?.length) {
    return (
      <div className="rack-no-track">
        <Icon name="autotune" size={30} />
        <b>Editor de afinación</b>
        <p>Selecciona una pista de voz con algo grabado para ver tus notas y corregirlas una a una.</p>
      </div>
    );
  }
  const clips = [...track.clips].sort((a, b) => a.start - b.start);
  const clip = track.clips.find((c) => c.id === editing);
  const apply = (change) => {
    setEditing(null);
    if (!change) return;
    const clips2 = track.clips.map((c) => {
      if (c.id !== clip.id) return c;
      const { tune: _t, ...rest } = c;
      return change.tune ? { ...rest, src: change.src, tune: change.tune } : { ...rest, src: change.src };
    });
    dispatch(updateTrack(track.id, { clips: clips2 }));
    notify(change.tune ? 'Afinación aplicada (Ctrl+Z para deshacer).' : 'Correcciones quitadas: el clip vuelve a sonar como lo grabaste.', 'ok');
  };
  return (
    <div className="lab-panel pitch-panel">
      <section className="lab-card">
        <header>
          <Icon name="autotune" size={16} />
          <h3>Editor de afinación</h3>
          <span>{track.name}</span>
        </header>
        <p className="lab-hint">
          Ves cada nota que cantas sobre un teclado, con tu curva de tono real, y la corriges una a una: arrastrar, doble clic para llevarla a la escala o «Afinar todas». A diferencia del AutoTune, solo cambia lo que tocas y conserva tu vibrato.
        </p>
        <div className="pitch-clips">
          {clips.map((c, i) => (
            <button
              key={c.id}
              className={`pitch-clip ${state.selectedClipId === c.id ? 'on' : ''}`}
              disabled={busy}
              onClick={() => {
                dispatch(selectClip(c.id, track.id));
                setEditing(c.id);
              }}
            >
              <b>Clip {i + 1}</b>
              <span>{fmt(c.start)} – {fmt(c.start + c.len)}</span>
              {c.tune && <em>{c.tune.shifts.length} notas corregidas</em>}
              <Icon name="arrowRight" size={13} />
            </button>
          ))}
        </div>
      </section>
      {clip && <PitchEditor track={track} clip={clip} notify={notify} onApply={apply} onClose={() => setEditing(null)} />}
    </div>
  );
}
