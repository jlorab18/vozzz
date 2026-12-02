// Une el grabador del motor con el estado del proyecto.
//
// Modos de grabación:
//  - Normal: desde el cursor. Si la pista seleccionada es una capa vacía se
//    graba en ella; si no, en una pista de voz nueva.
//  - Bucle (zona de bucle activa): suena la zona una y otra vez y cada vuelta
//    se guarda como una toma de la misma pista. Al parar, suena la última
//    vuelta completa; las demás quedan para elegir trozos (comping).
//  - Punch-in («Punch» activo): regraba solo la zona sobre la pista de voz
//    seleccionada. Empieza un compás antes para que entres a tiempo y lo de
//    fuera de la zona no se toca. Si además está el bucle, cada vuelta es una toma.
//
// Todo lo grabado se guarda como tomas (track.takes) y lo que suena es la
// composición (track.clips). Una grabación completa es un único paso de deshacer.
// Con cuenta atrás se graba también ese compás previo: el clip empieza donde
// toca, pero se puede estirar a la izquierda para recuperar lo cantado antes.

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { engine } from '../audio/AudioEngine.js';
import { useProject } from './projectStore.jsx';
import { addTrack, removeTrack, selectClip, selectTrack, updateTrack } from './actions.js';
import { isEmptyLayer, makeVoiceTrack } from './tracks.js';
import { MIN_CLIP_LEN, compRange, nextTakeNumber, trackHasAudio } from './clips.js';
import { barSeconds } from '../utils/grid.js';
import { newId } from '../utils/id.js';
import { formatTime } from '../utils/time.js';

const MERGE = { history: 'merge' };
const LIVE_OFF = { recording: false, recSrc: null };
const MIN_TAKE = 0.5; // s: vueltas más cortas no se guardan como toma

export function useRecorderState() {
  return useSyncExternalStore(engine.recorder.subscribe, engine.recorder.getState);
}

// Divide una grabación en tomas según el modo. u0 = segundo «desenrollado»
// de la primera muestra (ver Transport). Devuelve { takes, comp: [take, a, b] }.
export function takesFromRecording(session, u0, len) {
  const { mode, zone, looping, cursor, countIn } = session;
  const uEnd = u0 + len;
  const take = (start, inPos, l) => ({ start, in: inPos, len: l });

  if (looping) {
    const L = zone.end - zone.start;
    const takes = [];
    const s0 = Math.max(u0, zone.start);
    if (zone.end - s0 >= MIN_TAKE) takes.push(take(s0, s0 - u0, Math.min(zone.end, uEnd) - s0));
    for (let k = 1; ; k++) {
      const uS = zone.end + (k - 1) * L; // comienzo de la vuelta k
      if (uS >= uEnd - MIN_TAKE) break;
      takes.push(take(zone.start, uS - u0, Math.min(L, uEnd - uS)));
    }
    if (!takes.length) return null;
    const complete = takes.filter((t) => t.len >= L - 0.05);
    const best = complete.at(-1) ?? takes.at(-1);
    return { takes, comp: [best, zone.start, zone.end] };
  }

  if (mode === 'punch') {
    const t = take(u0, 0, len);
    const a = Math.max(zone.start, u0);
    const b = Math.min(zone.end, uEnd);
    if (b - a < MIN_CLIP_LEN * 2) return null;
    return { takes: [t], comp: [t, a, b] };
  }

  // Normal: con cuenta atrás el clip empieza en el cursor
  let t = take(u0, 0, len);
  if (countIn && u0 < cursor) {
    const cut = cursor - u0;
    if (len - cut < MIN_CLIP_LEN * 2) return null;
    t = take(cursor, cut, len - cut);
  }
  return { takes: [t], comp: [t, t.start, t.start + t.len] };
}

export function useRecording({ notify }) {
  const { state, dispatch } = useProject();
  const rec = useRecorderState();
  const playing = useSyncExternalStore(engine.subscribe, engine.isPlaying);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sessionRef = useRef(null);
  const punchTimer = useRef(null);

  const stop = useCallback(async () => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    clearInterval(punchTimer.current);
    const { id, src, reused } = session;
    const result = await engine.recorder.stopRecording();
    const discard = (msg) => {
      engine.peaks.delete(src);
      if (reused) dispatch(updateTrack(id, LIVE_OFF, MERGE));
      else dispatch(removeTrack(id, MERGE));
      notify(msg);
    };

    if (!result?.buffer) {
      discard('La toma estaba vacía y se ha descartado.');
      return;
    }
    const split = takesFromRecording(session, result.offset, result.buffer.duration);
    if (!split) {
      discard('Has parado antes de cantar en la zona: no hay toma.');
      return;
    }

    engine.setBuffer(src, result.buffer);
    const track = stateRef.current.tracks.find((t) => t.id === id);
    let n = nextTakeNumber(track);
    const takes = split.takes.map((t) => ({ id: newId(), name: `Toma ${n++}`, src, ...t }));
    const [best, a, b] = split.comp;
    const bestTake = takes[split.takes.indexOf(best)];
    const clips = compRange(track?.clips ?? [], bestTake, a, b);
    dispatch(updateTrack(id, { ...LIVE_OFF, clips, takes: [...(track?.takes ?? []), ...takes] }, MERGE));
    const newClip = clips.find((c) => c.src === src && Math.abs(c.start - Math.max(a, bestTake.start)) < 1e-6);
    if (newClip) dispatch(selectClip(newClip.id, id));

    if (takes.length > 1) {
      notify(`${takes.length} tomas guardadas. Suena «${bestTake.name}»; despliega «Tomas» para elegir trozos.`, 'ok');
    } else if (session.mode === 'punch') {
      notify(`Frase regrabada (${bestTake.name}). La anterior sigue en «Tomas».`, 'ok');
    } else {
      notify(`Toma guardada (${formatTime(bestTake.len, 1)})`, 'ok');
    }
  }, [dispatch, notify]);

  const start = useCallback(async () => {
    if (sessionRef.current || engine.recorder.getState().measuring) return;
    const s = stateRef.current;
    const zone = s.loop.end - s.loop.start > 0.25 ? { start: s.loop.start, end: s.loop.end } : null;
    const looping = !!zone && s.loop.on;
    const selected = s.tracks.find((t) => t.id === s.selectedTrackId);
    const bar = barSeconds(s.bpm);
    const countInOn = engine.metronome.getState().countIn;

    let mode = 'normal';
    let startPos;
    let countInUntil = null;
    if (s.punch) {
      if (!zone) {
        notify('Para el punch-in marca primero una zona en la regla (arrastra en su franja de arriba).', 'error');
        return;
      }
      if (selected?.kind !== 'voice' || !trackHasAudio(selected)) {
        notify('Selecciona la pista de voz donde quieres regrabar la frase.', 'error');
        return;
      }
      mode = 'punch';
      startPos = zone.start - bar; // siempre un compás antes para entrar a tiempo
      if (countInOn) countInUntil = zone.start;
    } else if (looping) {
      mode = 'loop';
      startPos = zone.start - (countInOn ? bar : 0);
      if (countInOn) countInUntil = zone.start;
    } else {
      startPos = s.cursor - (countInOn ? bar : 0);
      if (countInOn) countInUntil = s.cursor;
    }

    const recorder = engine.recorder;
    try {
      if (recorder.getState().micStatus !== 'on') await recorder.openMic();
    } catch {
      notify(recorder.getState().error, 'error');
      return;
    }
    engine.stop();

    const src = newId();
    const live = { recording: true, recSrc: src, recStart: startPos - recorder.latencySeconds() - engine.outputDelay };
    let id;
    const reused = mode === 'punch' || isEmptyLayer(selected);
    if (reused) {
      id = selected.id;
      dispatch(updateTrack(id, live));
    } else {
      const track = makeVoiceTrack(s.tracks, live);
      id = track.id;
      dispatch(addTrack(track));
      dispatch(selectTrack(id));
    }
    sessionRef.current = {
      id,
      src,
      reused,
      mode,
      zone,
      looping,
      cursor: s.cursor,
      countIn: countInUntil != null,
    };

    try {
      await recorder.startRecording({ id: src, startPos, countInUntil });
    } catch (err) {
      console.error(err);
      sessionRef.current = null;
      if (reused) dispatch(updateTrack(id, LIVE_OFF, MERGE));
      else dispatch(removeTrack(id, MERGE));
      notify('No se pudo empezar a grabar.', 'error');
      return;
    }

    // Punch sin bucle: parar solo al salir de la zona
    if (mode === 'punch' && !looping) {
      punchTimer.current = setInterval(() => {
        if (engine.getPosition() >= zone.end + 0.25) stop();
      }, 40);
    }
  }, [dispatch, notify, stop]);

  const toggle = useCallback(() => {
    if (sessionRef.current) stop();
    else start();
  }, [start, stop]);

  // Si el transporte se para mientras grabamos (Stop, Espacio…), cerrar la toma
  useEffect(() => {
    if (!playing && sessionRef.current && engine.recorder.getState().recording) stop();
  }, [playing, stop]);

  useEffect(() => () => clearInterval(punchTimer.current), []);

  return { rec, start, stop, toggle };
}

// «Añade capa»: crea una pista de voz vacía y la selecciona para grabar en ella
export function addEmptyLayer(state, dispatch) {
  const track = makeVoiceTrack(state.tracks, {});
  dispatch(addTrack(track));
  dispatch(selectTrack(track.id));
  return track;
}