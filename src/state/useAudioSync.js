// Mantiene el motor de audio alineado con el estado de React.
// Nunca reconstruye nodos que ya existen: solo actualiza parámetros.

import { useEffect } from 'react';
import { engine } from '../audio/AudioEngine.js';
import { defaultEffects } from '../audio/effects/presets.js';

export function useAudioSync(tracks, selectedTrackId, bpm, loop, master) {
  useEffect(() => {
    engine.setBpm(bpm);
  }, [bpm]);

  useEffect(() => {
    engine.setMaster(master);
  }, [master]);

  const loopOn = loop.on && loop.end - loop.start > 0.25;
  useEffect(() => {
    engine.setLoop(loopOn ? { start: loop.start, end: loop.end } : null);
  }, [loopOn, loop.start, loop.end]);

  useEffect(() => {
    if (!engine.ctx && tracks.length === 0) return;
    const anySolo = tracks.some((t) => t.solo);
    let clipsChanged = false;
    for (const t of tracks) {
      const changed = engine.syncTrack(t.id, {
        clips: t.clips ?? [],
        audible: !t.muted && (!anySolo || t.solo),
        volumeDb: t.volumeDb ?? 0,
        effects: t.effects ?? defaultEffects(t.kind),
        reverbSend: t.reverbSend ?? 0,
        kind: t.kind === 'voice' ? 'voice' : 'base',
        duckDb: t.duckDb ?? 0,
      });
      clipsChanged ||= changed;
    }
    engine.pruneTracks(new Set(tracks.map((t) => t.id)));
    if (clipsChanged) engine.reschedule();

    // El monitor suena con los efectos de la voz seleccionada
    const selected = tracks.find((t) => t.id === selectedTrackId);
    engine.setMonitorTarget(selected?.kind === 'voice' ? selected.id : null);
    // y el monitor «sin retraso» usa sus efectos (menos autotune y armonías)
    engine.setMonitorEffects(selected?.kind === 'voice' ? selected.effects : null, selected?.volumeDb ?? 0);
  }, [tracks, selectedTrackId]);
}
