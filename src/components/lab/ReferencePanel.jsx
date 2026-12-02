// Pestaña «Referencia» (Reference Studio): importa una canción de referencia,
// escúchala en A/B con tu mezcla (al mismo volumen) y compara sonoridad,
// dinámica, anchura estéreo y balance tonal, con consejos concretos.

import { useEffect, useRef, useState } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { setMaster, setReference } from '../../state/actions.js';
import { engine } from '../../audio/AudioEngine.js';
import { bufferChannels } from '../../audio/analysis/measure.js';
import { compareProfiles, mixProfile } from '../../audio/analysis/profile.js';
import { finishMaster, renderRaw } from '../../audio/export/renderOffline.js';
import { matchLoudness } from '../../audio/master/autoLoudness.js';
import { trackHasAudio } from '../../state/clips.js';
import { newId } from '../../utils/id.js';
import Icon from '../controls/Icon.jsx';

const pause = () => new Promise((r) => setTimeout(r, 30));
const sign = (v) => `${v > 0 ? '+' : ''}${v}`;

// (la referencia va en «theirs»: «ref» es una prop reservada de React)
function Curves({ mine, theirs }) {
  const W = 300;
  const H = 80;
  const bands = theirs.bands.filter((b) => b.freq >= 31.5 && b.freq <= 16000);
  const x = (i) => (i / (bands.length - 1)) * W;
  const y = (d) => H / 2 - Math.max(-18, Math.min(18, d)) * (H / 40);
  const line = (list) => bands.map((b, i) => `${x(i)},${y(list.find((m) => m.freq === b.freq)?.db ?? 0)}`).join(' ');
  return (
    <svg className="ref-curves" viewBox={`0 0 ${W} ${H + 12}`} role="img" aria-label="Balance tonal: tu mezcla frente a la referencia">
      <path d={`M0 ${H / 2}H${W}`} className="tone-zero" />
      <polyline points={line(theirs.bands)} className="ref-line-ref" />
      <polyline points={line(mine.bands)} className="ref-line-mine" />
      {[100, 1000, 10000].map((f) => {
        const i = bands.findIndex((b) => b.freq >= f);
        return <text key={f} x={x(i)} y={H + 10} className="tone-axis" textAnchor="middle">{f >= 1000 ? `${f / 1000}k` : f}</text>;
      })}
    </svg>
  );
}

export default function ReferencePanel({ notify, busy }) {
  const { state, dispatch } = useProject();
  const ref = state.reference;
  const fileRef = useRef(null);
  const [status, setStatus] = useState(null);
  const [cmp, setCmp] = useState(null); // { mine, ref, result, raw }
  const [ab, setAb] = useState(false);
  const refBuffer = ref ? engine.getBuffer(ref.src) : null;
  const canCompare = state.tracks.some(trackHasAudio);

  // Al salir de la pestaña vuelve a sonar tu mezcla
  useEffect(() => () => engine.setReferenceMonitor({ on: false }), []);
  useEffect(() => {
    if (!ref) return;
    const refLufs = cmp?.ref.lufs ?? ref.lufs;
    const mineLufs = cmp?.mine.lufs ?? -14;
    engine.setReferenceMonitor({ src: ref.src, on: ab, gainDb: Number.isFinite(refLufs) ? Math.min(6, mineLufs - refLufs) : 0 });
  }, [ab, ref, cmp]);
  useEffect(() => setCmp(null), [ref?.src]);

  const importFile = async (file) => {
    if (!file) return;
    setStatus('Cargando la referencia…');
    try {
      const id = newId();
      const buffer = await engine.importFile(file, id);
      const p = mixProfile(bufferChannels(buffer), buffer.sampleRate);
      dispatch(setReference({ src: id, name: file.name.replace(/\.[^.]+$/, ''), lufs: p.lufs }));
      notify('Referencia cargada. Pulsa «Comparar» para medir tu mezcla contra ella.', 'ok');
    } catch {
      notify('No se ha podido abrir ese archivo de audio.', 'error');
    } finally {
      setStatus(null);
    }
  };

  const compare = async () => {
    if (!refBuffer || !canCompare) return;
    try {
      setStatus('Renderizando tu mezcla…');
      await pause();
      const getBuffer = (id) => engine.getBuffer(id);
      const raw = await renderRaw(state.tracks, { getBuffer, master: state.master, onProgress: (p) => setStatus(`Renderizando tu mezcla… ${Math.round(p * 100)} %`) });
      // Como se exporta: limitador y volumen final aplicados sobre el mismo render
      const channels = raw.master ? finishMaster(raw.channels, raw.sampleRate, state.master).channels : raw.channels;
      setStatus('Comparando…');
      await pause();
      const mine = mixProfile(channels, raw.sampleRate);
      const theirs = mixProfile(bufferChannels(refBuffer), refBuffer.sampleRate);
      setCmp({ mine, ref: theirs, result: compareProfiles(mine, theirs), raw });
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setStatus(null);
    }
  };

  const matchLoud = async () => {
    if (!cmp) return;
    setStatus('Igualando la sonoridad…');
    try {
      const r = await matchLoudness(cmp.raw, state.master, cmp.ref.lufs);
      dispatch(setMaster(r.patch));
      notify(r.reached ? `Máster ajustado: tu mezcla queda a ${cmp.ref.lufs} LUFS, como la referencia. Vuelve a comparar para ver el resto.` : 'No se puede llegar a ese volumen ni empujando el limitador al máximo.', r.reached ? 'ok' : 'error');
      setCmp(null);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setStatus(null);
    }
  };

  const picker = (
    <input
      ref={fileRef}
      type="file"
      accept="audio/*,.wav,.mp3"
      hidden
      onChange={(e) => {
        importFile(e.target.files[0]);
        e.target.value = '';
      }}
    />
  );

  if (!ref) {
    return (
      <div className="rack-no-track">
        <Icon name="loudness" size={30} />
        <b>Reference Studio</b>
        <p>Importa una canción que te guste cómo suena y compárala con tu mezcla: volumen, pegada, anchura y tono, con consejos concretos.</p>
        <button className="btn primary" disabled={!!status} onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={15} /> {status ?? 'Importar canción de referencia'}
        </button>
        {picker}
      </div>
    );
  }

  return (
    <div className="lab-panel reference-panel">
      {picker}
      <section className="lab-card">
        <header>
          <Icon name="loudness" size={16} />
          <h3>Referencia</h3>
          <span title={ref.name}>{ref.name}</span>
        </header>
        {!refBuffer && <p className="lab-hint">No se encuentra el audio de la referencia. Vuelve a importarla.</p>}
        <div className="seg ref-ab" role="radiogroup" aria-label="Qué se oye">
          <button type="button" role="radio" aria-checked={!ab} className={!ab ? 'on' : ''} onClick={() => setAb(false)}>Mi mezcla</button>
          <button type="button" role="radio" aria-checked={ab} className={ab ? 'on' : ''} disabled={!refBuffer} onClick={() => setAb(true)}>Referencia</button>
        </div>
        <p className="lab-hint">A/B con la canción sonando: la referencia sigue al cursor y suena al mismo volumen que tu mezcla, para comparar sonido y no volumen.</p>
        <div className="lab-row">
          <button className="btn sm primary" disabled={!!status || busy || !canCompare || !refBuffer} onClick={compare}>{status ?? 'Comparar con mi mezcla'}</button>
          <button className="btn sm" disabled={!!status} onClick={() => fileRef.current?.click()}>Cambiar</button>
          <button className="btn sm" disabled={!!status} onClick={() => { setAb(false); dispatch(setReference(null)); }}>Quitar</button>
        </div>
      </section>
      {cmp ? (
        <>
          <section className="lab-card">
            <header><h3>Medidas</h3><span>tú · referencia</span></header>
            <table className="ref-table">
              <tbody>
                {cmp.result.metrics.map((m) => (
                  <tr key={m.id}>
                    <th>{m.label}</th>
                    <td>{m.mine} {m.unit}</td>
                    <td>{m.ref} {m.unit}</td>
                    <td className={Math.abs(m.diff) >= (m.id === 'lufs' ? 1 : 3) ? 'off' : ''}>{sign(m.diff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {Math.abs(cmp.result.metrics[0].diff) >= 1 && (
              <button className="btn sm" disabled={!!status} onClick={matchLoud}>Igualar sonoridad a la referencia</button>
            )}
          </section>
          <section className="lab-card">
            <header><h3>Balance tonal</h3><span><i className="ref-key-mine" /> tú <i className="ref-key-ref" /> referencia</span></header>
            <Curves mine={cmp.mine} theirs={cmp.ref} />
            <div className="ref-zones">
              {cmp.result.tone.map((z) => (
                <span key={z.id} className={Math.abs(z.diffDb) >= 2.5 ? 'off' : ''} title={`${z.label}: ${sign(z.diffDb)} dB frente a la referencia`}>
                  {z.label} <b>{sign(z.diffDb)}</b>
                </span>
              ))}
            </div>
          </section>
          <section className="lab-card">
            <header><h3>Consejos</h3></header>
            <ul className="lab-notes">
              {cmp.result.advice.map((a) => (
                <li key={a.id}>{a.text}</li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <section className="lab-card lab-empty">
          <p className="lab-hint">{canCompare ? 'Pulsa «Comparar con mi mezcla»: se renderiza tu mezcla tal como se exporta (con máster) y se mide contra la referencia.' : 'Graba o importa algo para poder comparar tu mezcla.'}</p>
        </section>
      )}
    </div>
  );
}
