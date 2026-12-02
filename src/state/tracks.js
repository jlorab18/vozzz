// Creación de pistas con todos sus valores por defecto.

import { newId } from '../utils/id.js';
import { BASE_COLOR, voiceColor } from '../utils/colors.js';
import { defaultEffects } from '../audio/effects/presets.js';

export function makeTrack(fields) {
  const kind = fields.kind ?? 'voice';
  return {
    id: newId(),
    name: 'Pista',
    kind,
    color: BASE_COLOR,
    clips: [], // lo que suena (composición), ver state/clips.js
    takes: [], // tomas grabadas en esta pista: { id, name, src, start, in, len }
    muted: false,
    solo: false,
    volumeDb: 0,
    recording: false,
    recSrc: null, // id del audio que se está grabando (para ver la onda en directo)
    recStart: 0, // dónde se dibuja esa onda en directo
    effects: defaultEffects(kind),
    ...fields,
  };
}

export function nextVoiceName(tracks) {
  const names = new Set(tracks.map((t) => t.name));
  let n = 1;
  while (names.has(`Voz ${n}`)) n++;
  return `Voz ${n}`;
}

export function makeVoiceTrack(tracks, fields) {
  const voices = tracks.filter((t) => t.kind === 'voice').length;
  return makeTrack({
    kind: 'voice',
    name: nextVoiceName(tracks),
    color: voiceColor(voices),
    ...fields,
  });
}

// Una capa vacía es una pista de voz sin audio todavía (lista para grabar)
export const isEmptyLayer = (t) => t?.kind === 'voice' && !t.clips?.length && !t.recording;
