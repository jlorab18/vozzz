// Ajustes del máster (bus final de la mezcla). Solo datos: lo usan la
// interfaz, el motor, la exportación y el servidor del asistente.
//
//   pistas ─┬──────────────────────────────┐
//           └─ envío «Sala» ─> reverb ─────┴─> pegamento ─> limitador ─> salida
//
// Unidades: dB, ms; decay de la reverb en s; tone en Hz.

export const DEFAULT_MASTER = {
  outputDb: 0, // volumen final, después del limitador
  // Compresor suave de mezcla: «pega» las pistas entre sí
  glue: { bypass: true, params: { threshold: -18, ratio: 2, attack: 30, release: 200, knee: 6, makeup: 0 } },
  // gain = empuje antes del limitador (más volumen); ceiling = techo en dBFS
  limiter: { bypass: false, params: { gain: 0, ceiling: -1, release: 120 } },
  // Reverb compartida: cada pista manda con su control «Sala» (track.reverbSend)
  reverb: { params: { decay: 2.2, preDelay: 30, tone: 7000, returnDb: 0 } },
};

// Volumen final de referencia de las plataformas (LUFS integrados)
export const LOUDNESS_TARGETS = [
  { value: -14, label: 'Streaming', hint: 'Spotify, YouTube, Apple Music (-14 LUFS)' },
  { value: -11, label: 'Alto', hint: 'Más presencia, aún con dinámica (-11 LUFS)' },
  { value: -9, label: 'Club', hint: 'Fuerte, como el dancehall comercial (-9 LUFS)' },
];

// Rellena lo que falte (proyectos guardados antes de la fase 12)
export function normalizeMaster(m) {
  const block = (name) => ({
    ...DEFAULT_MASTER[name],
    ...m?.[name],
    params: { ...DEFAULT_MASTER[name].params, ...m?.[name]?.params },
  });
  return {
    outputDb: Number.isFinite(m?.outputDb) ? m.outputDb : DEFAULT_MASTER.outputDb,
    glue: block('glue'),
    limiter: block('limiter'),
    reverb: block('reverb'),
  };
}

// Segundos de cola de la reverb compartida (si alguna pista le manda señal)
export function masterTail(master, tracks) {
  if (!tracks.some((t) => (t.reverbSend ?? 0) > 0)) return 0;
  const r = normalizeMaster(master).reverb.params;
  return Math.min(r.decay * 1.15, 8) + r.preDelay / 1000;
}
