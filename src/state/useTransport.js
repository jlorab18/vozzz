// Controles de transporte para la interfaz.
// - play(): reproduce desde el cursor
// - pause(): para y deja el cursor donde estaba sonando
// - stop(): para y el cursor vuelve a donde empezó la reproducción
// - seek(t): mueve el cursor (y salta allí si está sonando)

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { engine } from '../audio/AudioEngine.js';
import { useProject } from './projectStore.jsx';
import { setCursor } from './actions.js';

export function useTransport() {
  const { state, dispatch } = useProject();
  const playing = useSyncExternalStore(engine.subscribe, engine.isPlaying);
  const cursorRef = useRef(state.cursor);
  cursorRef.current = state.cursor;

  const play = useCallback((from) => {
    engine.play(from ?? cursorRef.current);
  }, []);

  const stop = useCallback(() => engine.stop(), []);

  const pause = useCallback(() => {
    const pos = engine.getPosition();
    engine.stop();
    dispatch(setCursor(pos));
  }, [dispatch]);

  const toggle = useCallback(() => {
    if (engine.isPlaying()) engine.stop();
    else engine.play(cursorRef.current);
  }, []);

  const seek = useCallback(
    (time) => {
      if (engine.isRecording()) return; // no mover el cursor en plena toma
      const t = Math.max(0, time);
      dispatch(setCursor(t));
      if (engine.isPlaying()) engine.play(t);
    },
    [dispatch],
  );

  const toStart = useCallback(() => seek(0), [seek]);

  return { playing, play, stop, pause, toggle, seek, toStart };
}

// Para la reproducción al llegar al final del proyecto.
export function useAutoStop(playing, duration) {
  const durationRef = useRef(duration);
  durationRef.current = duration;

  useEffect(() => {
    if (!playing) return undefined;
    let raf;
    const tick = () => {
      if (engine.getPosition() >= durationRef.current + 0.05) {
        engine.stop();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}
