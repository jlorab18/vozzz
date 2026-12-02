// Contrato entre Vozzz y el productor IA (lo usan el navegador y el servidor).
//
// Herramientas (todas declaradas desde el primer mensaje de la conversación;
// cambiarlas a mitad invalidaría el razonamiento guardado de Claude):
//   analyze_voice  mide el audio en el navegador (nivel, ruido, eses, afinación…)
//   adjust_mix     cambia efectos, volumen, panorama, presets y tonalidad
//   edit_clips     fundidos, recortar silencios y mover la voz unos ms
//   play_preview   reproduce un fragmento para escuchar el cambio
//
// Este archivo no importa nada del navegador (Web Audio): el servidor también lo carga.

import { DEFAULT_PARAMS, PRESETS, defaultEffects, presetEffects } from '../audio/effects/presets.js';
import { normalizeMaster } from '../audio/master/masterDefaults.js';

export const TOOLS = {
  analyze: 'analyze_voice',
  mix: 'adjust_mix',
  clips: 'edit_clips',
  preview: 'play_preview',
};
export const MIX_TOOL = TOOLS.mix; // compatibilidad

const SCALES = ['minor', 'major', 'harmonic', 'pentaMinor', 'pentaMajor', 'chromatic'];
const INTERVALS = ['off', '3up', '5up', '3down', '4down', 'octUp', 'octDown'];
const number = (minimum, maximum, integer = false) => ({ type: integer ? 'integer' : 'number', minimum, maximum });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

// Parámetros que Claude puede tocar en cada bloque (mismas unidades que la interfaz)
export const EFFECT_PARAMETERS = {
  gate: { threshold: number(-80, -10), range: number(-80, 0), attack: number(0.1, 50), hold: number(0, 500), release: number(20, 1000) },
  autotune: { key: number(0, 11, true), scale: { type: 'string', enum: SCALES }, speed: number(0, 200), amount: number(0, 1) },
  compressor: { threshold: number(-60, 0), ratio: number(1, 20), attack: number(0.5, 100), release: number(20, 1000), knee: number(0, 40), makeup: number(0, 24) },
  eq: {
    lowCut: number(20, 400), low: number(-12, 12), mid: number(-12, 12), midFreq: number(200, 5000), high: number(-12, 12),
    // Campanas de corrección (barro, caja, nasal, dureza, resonancias): frecuencia, ganancia y Q
    ...Object.fromEntries(['b1', 'b2', 'b3'].flatMap((b) => [[`${b}Freq`, number(60, 12000)], [`${b}Gain`, number(-12, 12)], [`${b}Q`, number(0.3, 10)]])),
  },
  deesser: { freq: number(3000, 11000), threshold: number(-60, 0), amount: number(0, 20) },
  saturation: { drive: number(0, 30), mix: number(0, 1), tone: number(2000, 18000), output: number(-12, 6) },
  harmony: { voice1: { type: 'string', enum: INTERVALS }, voice2: { type: 'string', enum: INTERVALS }, level: number(0, 1), spread: number(0, 1) },
  doubler: { mix: number(0, 1), width: number(0, 1), delay: number(5, 40), detune: number(0, 1) },
  fx: {
    time: number(30, 1200),
    feedback: number(0, 0.9),
    mix: number(0, 1),
    pingpong: { type: 'boolean' },
    lowCut: number(40, 2000),
    highCut: number(1000, 16000),
    duck: number(0, 1),
  },
  distortion: { drive: number(0, 40), tone: number(1000, 16000), mix: number(0, 1), output: number(-12, 6) },
  chorus: { rate: number(0.1, 5), depth: number(0, 1), mix: number(0, 1), width: number(0, 1) },
  radio: { center: number(500, 4000), width: number(0, 1), drive: number(0, 1), mix: number(0, 1) },
  reverb: { decay: number(0.3, 6), mix: number(0, 1), preDelay: number(0, 150), tone: number(1500, 16000) },
  volume: { pan: number(-1, 1) },
};

// Máster (fase 12): mismos rangos que la pestaña «Máster»
export const MASTER_PARAMETERS = {
  glue: { threshold: number(-40, 0), ratio: number(1, 6), attack: number(1, 100), release: number(50, 1000), knee: number(0, 20), makeup: number(0, 12) },
  limiter: { gain: number(-12, 24), ceiling: number(-3, 0), release: number(10, 1000) },
  reverb: { decay: number(0.3, 6), preDelay: number(0, 150), tone: number(1500, 16000), returnDb: number(-24, 6) },
};
const MASTER_TOGGLES = ['glue', 'limiter']; // la sala no tiene bypass: se usa con los envíos

const trackId = { type: 'string', minLength: 1, maxLength: 128 };

export const TOOL_DEFINITIONS = [
  {
    name: TOOLS.analyze,
    description:
      'Mide el audio de las pistas en el dispositivo del usuario (tú no puedes oírlo). Devuelve por pista: duración, pico y nivel RMS cuando suena (dBFS), diferencia de nivel con la base, ruido de fondo entre frases, índice de sibilancia (energía de «s» por encima de 5 kHz respecto al total), muestras saturadas y, en voces, la afinación respecto a la escala de la canción (porcentaje de tiempo dentro de ±20 cents, desviación media y notas fuera de escala). En la base estima la tonalidad. Úsala antes de diagnosticar o de proponer ajustes, y después de cambios grandes si hace falta comprobar. Sin trackIds analiza todas las pistas con audio.',
    input_schema: object({
      trackIds: { type: 'array', items: trackId, maxItems: 16 },
      from: number(0, 3600),
      to: number(0, 3600),
    }),
  },
  {
    name: TOOLS.mix,
    description:
      'Aplica ajustes de mezcla a pistas existentes: preset, volumen (dB), silencio/solo, reverbSend (0–1, cuánto manda la pista a la sala compartida del máster), duckDb (solo en la base, 0–12 dB: la baja mientras suenan las voces) y parámetros de cualquier bloque de efectos (puerta, autotune, compresor, EQ, de-esser, saturación, distorsión, armonías, doblador, chorus, radio/teléfono, fx/eco con pingpong, filtros lowCut/highCut y duck, reverb, volumen/panorama). Con "master" ajusta el bus final: glue (compresor de mezcla), limiter (gain = empuje en dB para ganar volumen, ceiling = techo en dBFS), reverb (la sala compartida: decay, preDelay, tone, returnDb) y outputDb (volumen final). Usa los trackId exactos del estado de la sesión. Solo cambia lo que indiques; el resto se conserva. Para que un efecto suene, pon bypass:false. songKey fija la tonalidad de la canción en el autotune de todas las voces. Cada llamada es un solo paso de deshacer (Ctrl+Z). Unidades: dB, Hz, ms (decay de reverb en s), mix/amount/level 0–1, pan -1..1, key 0=Do…11=Si.',
    input_schema: object({
      changes: {
        type: 'array',
        maxItems: 16,
        items: object(
          {
            trackId,
            presetId: { type: 'string', enum: PRESETS.map((p) => p.id) },
            volumeDb: number(-40, 6),
            muted: { type: 'boolean' },
            solo: { type: 'boolean' },
            reverbSend: number(0, 1),
            duckDb: number(0, 12),
            effects: object(
              Object.fromEntries(
                Object.entries(EFFECT_PARAMETERS).map(([block, params]) => [block, object({ bypass: { type: 'boolean' }, params: object(params) })]),
              ),
            ),
          },
          ['trackId'],
        ),
      },
      songKey: object({ key: number(0, 11, true), scale: { type: 'string', enum: SCALES } }, ['key', 'scale']),
      master: object({
        outputDb: number(-24, 0),
        ...Object.fromEntries(
          Object.entries(MASTER_PARAMETERS).map(([block, params]) => [
            block,
            object(MASTER_TOGGLES.includes(block) ? { bypass: { type: 'boolean' }, params: object(params) } : { params: object(params) }),
          ]),
        ),
      }),
    }),
  },
  {
    name: TOOLS.clips,
    description:
      'Edita los clips (trozos de audio) de una pista de voz sin destruir nada: "fade" pone fundidos de entrada/salida en segundos; "trim_silence" recorta el silencio del principio y del final de cada clip (umbral en dBFS, margen en ms); "shift" mueve los clips en milisegundos (negativo = antes) para ajustar el tiempo con la base. Sin clipIds se aplica a todos los clips de la pista. Un solo paso de deshacer.',
    input_schema: object(
      {
        trackId,
        clipIds: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 128 }, maxItems: 64 },
        operations: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: object(
            {
              op: { type: 'string', enum: ['fade', 'trim_silence', 'shift'] },
              fadeIn: number(0, 5),
              fadeOut: number(0, 5),
              thresholdDb: number(-80, -20),
              padMs: number(0, 500),
              ms: number(-1000, 1000),
            },
            ['op'],
          ),
        },
      },
      ['trackId', 'operations'],
    ),
  },
  {
    name: TOOLS.preview,
    description:
      'Reproduce la canción desde "from" (segundos) para que el usuario escuche el resultado; con "to" se para sola allí. action "stop" la para. No se puede usar mientras se graba.',
    input_schema: object({
      action: { type: 'string', enum: ['play', 'stop'] },
      from: number(0, 3600),
      to: number(0, 3600),
    }, ['action']),
  },
];
// Compatibilidad con código anterior
export const MIX_TOOL_DEFINITION = TOOL_DEFINITIONS[1];

// ---------- Validación ----------
// Los mensajes de error los lee la IA para corregir su llamada: dicen qué campo
// falla y qué valores valen. Lo que no es ambiguo se acepta (números escritos
// como texto, "true"/"false", alias en español, valores fuera de rango, que se
// llevan al límite y se avisa en el resumen); lo demás se rechaza.
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function keysOnly(value, allowed, label) {
  assert(isObject(value), `${label}: se esperaba un objeto.`);
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  assert(!unknown.length, `${label}: campo no permitido «${unknown.join('», «')}». Campos válidos: ${allowed.join(', ')}.`);
}
const plain = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
// Busca en una tabla de alias sin caer en lo heredado (constructor, toString…)
const lookup = (table, key) => (table && Object.hasOwn(table, key) ? table[key] : undefined);

// Devuelve el valor ya convertido; notes recoge los ajustes hechos
function coerce(value, schema, label, notes = []) {
  if (schema.enum) {
    if (schema.enum.includes(value)) return value;
    const match = typeof value === 'string' && (lookup(schema.aliases, plain(value)) ?? schema.enum.find((option) => plain(option) === plain(value)));
    assert(match, `${label}: opción no válida «${value}». Opciones: ${schema.enum.join(', ')}.`);
    return match;
  }
  if (schema.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === 'false') return value === 'true';
    throw new Error(`${label}: debe ser true o false.`);
  }
  let v = value;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(',', '.')))) v = Number(v.replace(',', '.'));
  if (schema.type === 'integer' && schema.notes && typeof value === 'string') {
    const note = lookup(schema.notes, plain(value));
    if (note !== undefined) v = note;
  }
  assert(typeof v === 'number' && Number.isFinite(v), `${label}: debe ser un número de ${schema.minimum} a ${schema.maximum}.`);
  assert(schema.type !== 'integer' || Number.isInteger(v), `${label}: debe ser un número entero de ${schema.minimum} a ${schema.maximum}.`);
  if (v < schema.minimum || v > schema.maximum) {
    const clamped = Math.min(schema.maximum, Math.max(schema.minimum, v));
    notes.push(`${label} ${v} fuera de rango: ajustado a ${clamped}`);
    v = clamped;
  }
  return v;
}
// Comprobación estricta (edición de clips, reproducción, análisis)
function validateValue(value, schema, label) {
  if (schema.enum) assert(schema.enum.includes(value), `${label}: opción no válida «${value}». Opciones: ${schema.enum.join(', ')}.`);
  else if (schema.type === 'boolean') assert(typeof value === 'boolean', `${label}: debe ser true o false.`);
  else
    assert(
      typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= schema.minimum &&
        value <= schema.maximum &&
        (schema.type !== 'integer' || Number.isInteger(value)),
      `${label}: valor fuera de rango (${schema.minimum} a ${schema.maximum}).`,
    );
}
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

// Notas en español e inglés -> 0 (Do) … 11 (Si)
const NOTES = {
  do: 0, c: 0, 'do#': 1, 'c#': 1, reb: 1, db: 1, re: 2, d: 2, 're#': 3, 'd#': 3, mib: 3, eb: 3, mi: 4, e: 4,
  fa: 5, f: 5, 'fa#': 6, 'f#': 6, solb: 6, gb: 6, sol: 7, g: 7, 'sol#': 8, 'g#': 8, lab: 8, ab: 8,
  la: 9, a: 9, 'la#': 10, 'a#': 10, sib: 10, bb: 10, si: 11, b: 11,
};
const KEY = { ...number(0, 11, true), notes: NOTES };
const SCALE = {
  type: 'string',
  enum: SCALES,
  aliases: {
    menor: 'minor', mayor: 'major', menorarmonica: 'harmonic', armonica: 'harmonic', pentatonicamenor: 'pentaMinor',
    pentatonicamayor: 'pentaMajor', cromatica: 'chromatic', todas: 'chromatic', m: 'minor',
  },
};
// Nombres alternativos de los bloques (la IA a veces usa el de la interfaz)
const BLOCK_ALIASES = {
  delay: 'fx', echo: 'fx', eco: 'fx', pingpong: 'fx', reverberacion: 'reverb', compresor: 'compressor', puerta: 'gate',
  noisegate: 'gate', armonias: 'harmony', harmonies: 'harmony', doblador: 'doubler', double: 'doubler', saturacion: 'saturation',
  distorsion: 'distortion', telefono: 'radio', phone: 'radio', ecualizador: 'eq', equalizer: 'eq', deess: 'deesser',
  volumen: 'volume', pan: 'volume', tune: 'autotune', afinador: 'autotune', coro: 'chorus',
};
const paramSchema = (block, key) => (block === 'autotune' && key === 'key' ? KEY : block === 'autotune' && key === 'scale' ? SCALE : EFFECT_PARAMETERS[block][key]);

// { bypass, params } aunque llegue «plano» ({ mix: 0.2 }), como booleano
// (true = activar) o con enabled/on en lugar de bypass
function normalizeBlockUpdate(update, paramNames, label) {
  if (typeof update === 'boolean') return { bypass: !update };
  assert(isObject(update), `${label}: se esperaba { bypass, params }.`);
  const out = {};
  const loose = {};
  for (const [key, value] of Object.entries(update)) {
    if (key === 'bypass' || key === 'params') out[key] = value;
    else if (key === 'enabled' || key === 'on' || key === 'active') out.bypass = !(value === true || value === 'true');
    else if (paramNames.includes(key)) loose[key] = value;
    else throw new Error(`${label}: campo no permitido «${key}». Usa bypass y params { ${paramNames.join(', ')} }.`);
  }
  if (Object.keys(loose).length) out.params = { ...(isObject(out.params) ? out.params : {}), ...loose };
  return out;
}

// La pista por id exacto o, si la IA usa el nombre, por nombre
function findTrack(state, id) {
  const exact = state.tracks.find((t) => t.id === id);
  if (exact || typeof id !== 'string') return exact;
  const byName = state.tracks.filter((t) => plain(t.name ?? '') === plain(id));
  return byName.length === 1 ? byName[0] : undefined;
}
const trackList = (state) => state.tracks.map((t) => `${t.id} («${t.name}»)`).join(', ');

// ---------- Estado de la sesión que ve Claude ----------
// Solo metadatos: nunca audio, nombres de archivo ni contenido de las tomas.
export function projectContext(state, recording = false) {
  const end = (track) => (track.clips ?? []).reduce((m, c) => Math.max(m, c.start + c.len), 0);
  return {
    bpm: Number.isFinite(state.bpm) ? state.bpm : 100,
    songKey: state.songKey ?? null,
    cursor: Number.isFinite(state.cursor) ? round(state.cursor, 2) : 0,
    loop: state.loop && state.loop.end > state.loop.start ? { start: round(state.loop.start, 2), end: round(state.loop.end, 2), on: !!state.loop.on } : null,
    selectedTrackId: typeof state.selectedTrackId === 'string' ? state.selectedTrackId.slice(0, 128) : null,
    recording: !!recording,
    master: (() => {
      const m = normalizeMaster(state.master);
      return {
        outputDb: m.outputDb,
        glue: { bypass: m.glue.bypass, params: m.glue.params },
        limiter: { bypass: m.limiter.bypass, params: m.limiter.params },
        reverb: { params: m.reverb.params },
      };
    })(),
    tracks: (state.tracks ?? []).slice(0, 64).map((track) => ({
      id: String(track.id).slice(0, 128),
      name: String(track.name ?? 'Pista').slice(0, 120),
      kind: track.kind === 'base' ? 'base' : 'voice',
      muted: !!track.muted,
      solo: !!track.solo,
      volumeDb: Number.isFinite(track.volumeDb) ? track.volumeDb : 0,
      reverbSend: Number.isFinite(track.reverbSend) ? track.reverbSend : 0,
      ...(track.kind === 'base' ? { duckDb: Number.isFinite(track.duckDb) ? track.duckDb : 0 } : {}),
      end: round(end(track), 2),
      takes: track.takes?.length ?? 0,
      clips: (track.clips ?? []).slice(0, 24).map((c) => ({
        id: String(c.id).slice(0, 128),
        start: round(c.start, 2),
        len: round(c.len, 2),
        fadeIn: round(c.fadeIn ?? 0, 2),
        fadeOut: round(c.fadeOut ?? 0, 2),
      })),
      chainBypass: !!track.effects?.chainBypass,
      preset: PRESETS.some((p) => p.id === track.effects?.preset) ? track.effects.preset : null,
      effects: Object.fromEntries(
        Object.entries(EFFECT_PARAMETERS).map(([block, params]) => {
          const effect = track.effects?.[block];
          return [
            block,
            {
              bypass: effect?.bypass ?? true,
              params: Object.fromEntries(Object.keys(params).map((key) => [key, effect?.params?.[key] ?? DEFAULT_PARAMS[block][key]])),
            },
          ];
        }),
      ),
    })),
  };
}

// Texto que acompaña a cada mensaje del usuario y a cada ronda de herramientas
export function contextBlock(state, recording = false) {
  return { type: 'text', text: `<estado_sesion>${JSON.stringify(projectContext(state, recording))}</estado_sesion>` };
}

// ---------- adjust_mix ----------
// Se valida todo el lote antes de aplicar nada.
// Valida el cambio del máster. Devuelve { patch, summary } o null.
function prepareMasterChange(input) {
  if (input === undefined) return null;
  keysOnly(input, ['outputDb', ...Object.keys(MASTER_PARAMETERS)], 'Máster');
  const patch = {};
  const summary = [];
  const notes = [];
  if (input.outputDb !== undefined) {
    patch.outputDb = coerce(input.outputDb, number(-24, 0), 'Volumen final', notes);
    summary.push(`Volumen final ${patch.outputDb} dB`);
  }
  for (const [block, params] of Object.entries(MASTER_PARAMETERS)) {
    if (input[block] === undefined) continue;
    const toggles = MASTER_TOGGLES.includes(block);
    const update = normalizeBlockUpdate(input[block], Object.keys(params), `master.${block}`);
    if (!toggles) assert(update.bypass === undefined, `master.${block}: la sala no se apaga; usa reverbSend de cada pista o returnDb.`);
    const next = {};
    if (update.bypass !== undefined) next.bypass = coerce(update.bypass, { type: 'boolean' }, `master.${block}.bypass`);
    if (update.params !== undefined) {
      keysOnly(update.params, Object.keys(params), `master.${block}.params`);
      next.params = {};
      for (const [key, value] of Object.entries(update.params)) next.params[key] = coerce(value, params[key], `master.${block}.${key}`, notes);
    }
    assert(Object.keys(next).length > 0, `master.${block}: no hay ajustes.`);
    patch[block] = next;
    const name = { glue: 'Pegamento', limiter: 'Limitador', reverb: 'Sala' }[block];
    summary.push(
      `${name}: ${next.bypass === true ? 'desactivado' : Object.entries(next.params ?? {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'activado'}`,
    );
  }
  assert(summary.length > 0, 'Máster: no se han indicado cambios.');
  return { patch, summary: [...summary, ...notes] };
}

// Campos de una pista escritos fuera de «changes» (error típico de los modelos
// pequeños): si no hay lista, forman un cambio; si la hay, el trackId de fuera
// completa los cambios que no lo llevan.
const CHANGE_FIELDS = ['trackId', 'presetId', 'volumeDb', 'muted', 'solo', 'reverbSend', 'duckDb', 'effects'];
function liftTrackFields(input) {
  if (!isObject(input) || !CHANGE_FIELDS.some((k) => k in input)) return input;
  const { changes, songKey, master, ...rest } = input;
  const out = { ...(songKey !== undefined ? { songKey } : {}), ...(master !== undefined ? { master } : {}) };
  const list = changes === undefined ? [] : isObject(changes) ? [changes] : changes;
  if (!list.length) out.changes = [rest];
  else {
    const others = Object.keys(rest).filter((k) => k !== 'trackId');
    assert(!others.length, `Cambios: campo no permitido «${others.join('», «')}» fuera de changes. Ponlo dentro de cada cambio.`);
    out.changes = Array.isArray(list) ? list.map((c) => (isObject(c) && c.trackId === undefined ? { ...c, trackId: rest.trackId } : c)) : list;
  }
  return out;
}

export function prepareMixChanges(state, rawInput) {
  const input = liftTrackFields(rawInput);
  keysOnly(input, ['changes', 'songKey', 'master'], 'Cambios');
  // Un solo cambio sin la lista alrededor también vale
  const changes = input.changes === undefined ? [] : isObject(input.changes) ? [input.changes] : input.changes;
  assert(Array.isArray(changes) && changes.length <= 16, 'changes debe ser una lista de como mucho 16 pistas.');
  assert(changes.length > 0 || input.songKey || input.master, 'No se han indicado cambios.');
  const master = prepareMasterChange(input.master);
  let songKey = null;
  if (input.songKey !== undefined) {
    keysOnly(input.songKey, ['key', 'scale'], 'Tonalidad');
    songKey = { key: coerce(input.songKey.key, KEY, 'songKey.key'), scale: coerce(input.songKey.scale, SCALE, 'songKey.scale') };
  }
  const seen = new Set();
  const prepared = changes.map((change) => {
    keysOnly(change, ['trackId', 'presetId', 'volumeDb', 'muted', 'solo', 'reverbSend', 'duckDb', 'effects'], 'Pista');
    const track = findTrack(state, change.trackId);
    assert(track, `La pista «${change.trackId}» no existe. Pistas: ${trackList(state)}. Usa el id.`);
    assert(!seen.has(track.id), `La pista ${track.id} está repetida: junta sus cambios en uno.`);
    seen.add(track.id);
    assert(!track.recording, 'Espera a terminar la grabación para ajustar la mezcla.');
    const patch = {};
    const summary = [];
    const notes = [];
    let effects = structuredClone(track.effects ?? defaultEffects(track.kind));
    if (change.presetId !== undefined) {
      const presetId = coerce(change.presetId, { type: 'string', enum: PRESETS.map((p) => p.id) }, 'presetId');
      const preset = PRESETS.find((p) => p.id === presetId);
      effects = presetEffects(preset.id, effects, state.bpm);
      patch.effects = effects;
      summary.push(`Preset ${preset.name}`);
    }
    if (change.volumeDb !== undefined) {
      patch.volumeDb = coerce(change.volumeDb, number(-40, 6), 'volumeDb', notes);
      summary.push(`Volumen ${patch.volumeDb} dB`);
    }
    if (change.reverbSend !== undefined) {
      patch.reverbSend = coerce(change.reverbSend, number(0, 1), 'reverbSend', notes);
      summary.push(`Sala ${Math.round(patch.reverbSend * 100)} %`);
    }
    if (change.duckDb !== undefined) {
      assert(track.kind !== 'voice', 'El hueco (duckDb) es para la base: baja la base cuando suenan las voces.');
      patch.duckDb = coerce(change.duckDb, number(0, 12), 'duckDb', notes);
      summary.push(`Hueco para la voz ${patch.duckDb} dB`);
    }
    for (const flag of ['muted', 'solo']) {
      if (change[flag] === undefined) continue;
      patch[flag] = coerce(change[flag], { type: 'boolean' }, flag);
      summary.push(`${flag === 'muted' ? 'Silencio' : 'Solo'} ${patch[flag] ? 'sí' : 'no'}`);
    }
    if (change.effects !== undefined) {
      assert(isObject(change.effects), 'effects: se esperaba un objeto { bloque: { bypass, params } }.');
      const blocks = Object.keys(EFFECT_PARAMETERS);
      for (const [rawBlock, rawUpdate] of Object.entries(change.effects)) {
        const block = blocks.includes(rawBlock) ? rawBlock : lookup(BLOCK_ALIASES, plain(rawBlock));
        assert(block, `effects: bloque desconocido «${rawBlock}». Bloques: ${blocks.join(', ')}.`);
        const names = Object.keys(EFFECT_PARAMETERS[block]);
        const update = normalizeBlockUpdate(rawUpdate, names, block);
        assert(update.bypass !== undefined || update.params !== undefined, `${block}: no hay ajustes.`);
        const next = { ...effects[block], params: { ...DEFAULT_PARAMS[block], ...effects[block]?.params } };
        if (update.bypass !== undefined) next.bypass = coerce(update.bypass, { type: 'boolean' }, `${block}.bypass`);
        const applied = {};
        if (update.params !== undefined) {
          keysOnly(update.params, names, `${block}.params`);
          assert(Object.keys(update.params).length > 0, `${block}: faltan parámetros.`);
          for (const [key, value] of Object.entries(update.params)) {
            next.params[key] = applied[key] = coerce(value, paramSchema(block, key), `${block}.${key}`, notes);
          }
        }
        effects[block] = next;
        effects.presetDirty = true;
        // Activar un efecto explícitamente debe oírse aunque la cadena estuviera en bypass
        if (next.bypass === false && update.bypass !== undefined) effects.chainBypass = false;
        summary.push(
          `${block}: ${next.bypass === true && update.bypass !== undefined ? 'desactivado' : Object.entries(applied).map(([k, v]) => `${k}=${v}`).join(', ') || 'activado'}`,
        );
      }
      if (Object.keys(change.effects).length) patch.effects = effects;
    }
    assert(Object.keys(patch).length > 0, 'No se han indicado cambios.');
    return { id: track.id, name: track.name, patch, summary: [...summary, ...notes] };
  });
  return { changes: prepared, songKey, master };
}

// Un lote síncrono de acciones = un solo paso de deshacer
export function applyMixTool(state, input, dispatch, recording = false) {
  assert(!recording, 'Espera a terminar la grabación para ajustar la mezcla.');
  const { changes, songKey, master } = prepareMixChanges(state, input);
  let first = true;
  const meta = () => {
    const m = first ? undefined : { history: 'merge' };
    first = false;
    return m;
  };
  if (songKey) dispatch({ type: 'SET_SONG_KEY', key: songKey.key, scale: songKey.scale, meta: meta() });
  changes.forEach((change) => dispatch({ type: 'UPDATE_TRACK', id: change.id, patch: change.patch, meta: meta() }));
  if (master) dispatch({ type: 'SET_MASTER', patch: master.patch, meta: meta() });
  const result = changes.map(({ name, summary }) => ({ track: name, changes: summary }));
  if (master) result.push({ track: 'Máster', changes: master.summary });
  if (songKey) result.unshift({ track: 'Canción', changes: [`Tonalidad ${songKey.key} ${songKey.scale}`] });
  return result;
}

// ---------- edit_clips ----------
// `findSilence(clip)` (lo da el navegador) devuelve { start, end } del audio útil
// dentro del clip, en segundos de la línea de tiempo, o null si no hay sonido.
export function prepareClipEdits(state, input, { findSilence } = {}) {
  keysOnly(input, ['trackId', 'clipIds', 'operations'], 'Edición');
  const track = findTrack(state, input.trackId);
  assert(track, `La pista «${input.trackId}» no existe. Pistas: ${trackList(state)}. Usa el id.`);
  assert(!track.recording, 'Espera a terminar la grabación.');
  assert(track.clips?.length, 'La pista no tiene audio.');
  if (input.clipIds !== undefined) assert(Array.isArray(input.clipIds) && input.clipIds.length > 0, 'clipIds vacío.');
  const targets = new Set(input.clipIds ?? track.clips.map((c) => c.id));
  for (const id of targets) assert(track.clips.some((c) => c.id === id), 'Clip no encontrado.');
  assert(Array.isArray(input.operations) && input.operations.length > 0 && input.operations.length <= 4, 'Operaciones no válidas.');
  const summary = [];
  let clips = track.clips.map((c) => ({ ...c }));
  for (const op of input.operations) {
    keysOnly(op, ['op', 'fadeIn', 'fadeOut', 'thresholdDb', 'padMs', 'ms'], 'Operación');
    if (op.op === 'fade') {
      assert(op.fadeIn !== undefined || op.fadeOut !== undefined, 'fade: indica fadeIn o fadeOut.');
      if (op.fadeIn !== undefined) validateValue(op.fadeIn, number(0, 5), 'fadeIn');
      if (op.fadeOut !== undefined) validateValue(op.fadeOut, number(0, 5), 'fadeOut');
      clips = clips.map((c) => {
        if (!targets.has(c.id)) return c;
        const fadeIn = Math.min(op.fadeIn ?? c.fadeIn, c.len);
        const fadeOut = Math.min(op.fadeOut ?? c.fadeOut, c.len - fadeIn);
        return { ...c, fadeIn, fadeOut };
      });
      summary.push(`Fundidos${op.fadeIn !== undefined ? ` entrada ${op.fadeIn} s` : ''}${op.fadeOut !== undefined ? ` salida ${op.fadeOut} s` : ''}`);
    } else if (op.op === 'trim_silence') {
      assert(typeof findSilence === 'function', 'Recortar silencios no está disponible aquí.');
      const thresholdDb = op.thresholdDb ?? -45;
      const pad = (op.padMs ?? 60) / 1000;
      validateValue(thresholdDb, number(-80, -20), 'thresholdDb');
      validateValue(pad * 1000, number(0, 500), 'padMs');
      let trimmed = 0;
      clips = clips.map((c) => {
        if (!targets.has(c.id)) return c;
        const sound = findSilence(c, thresholdDb);
        if (!sound) return c;
        const a = Math.max(c.start, sound.start - pad);
        const b = Math.min(c.start + c.len, sound.end + pad);
        if (b - a < 0.05 || (a - c.start < 0.01 && c.start + c.len - b < 0.01)) return c;
        trimmed += a - c.start + (c.start + c.len - b);
        const len = b - a;
        return { ...c, start: a, in: c.in + (a - c.start), len, fadeIn: Math.min(c.fadeIn, len), fadeOut: Math.min(c.fadeOut, len) };
      });
      summary.push(`Silencios recortados: ${round(trimmed, 2)} s`);
    } else if (op.op === 'shift') {
      validateValue(op.ms, number(-1000, 1000), 'ms');
      const d = op.ms / 1000;
      const minStart = Math.min(...clips.filter((c) => targets.has(c.id)).map((c) => c.start));
      assert(minStart + d >= 0, 'No se puede mover antes del inicio de la canción.');
      clips = clips.map((c) => (targets.has(c.id) ? { ...c, start: c.start + d } : c));
      summary.push(`Movida ${op.ms > 0 ? '+' : ''}${op.ms} ms`);
    } else {
      throw new Error('Operación desconocida.');
    }
  }
  return { id: track.id, name: track.name, clips, summary };
}

export function applyClipTool(state, input, dispatch, recording, helpers) {
  assert(!recording, 'Espera a terminar la grabación.');
  const edit = prepareClipEdits(state, input, helpers);
  dispatch({ type: 'UPDATE_TRACK', id: edit.id, patch: { clips: edit.clips } });
  return [{ track: edit.name, changes: edit.summary }];
}

// ---------- play_preview ----------
export function validatePreview(input) {
  keysOnly(input, ['action', 'from', 'to'], 'Reproducción');
  validateValue(input.action, { enum: ['play', 'stop'] }, 'action');
  if (input.from !== undefined) validateValue(input.from, number(0, 3600), 'from');
  if (input.to !== undefined) validateValue(input.to, number(0, 3600), 'to');
  if (input.to !== undefined) assert(input.to > (input.from ?? 0), '"to" debe ser mayor que "from".');
  return input;
}

export function validateAnalyze(state, input) {
  keysOnly(input ?? {}, ['trackIds', 'from', 'to'], 'Análisis');
  const ids = input?.trackIds;
  if (ids !== undefined) {
    assert(Array.isArray(ids) && ids.length <= 16, 'trackIds no válido.');
    for (const id of ids) assert(state.tracks.some((t) => t.id === id), `La pista «${id}» no existe. Pistas: ${trackList(state)}. Usa el id.`);
  }
  if (input?.from !== undefined) validateValue(input.from, number(0, 3600), 'from');
  if (input?.to !== undefined) validateValue(input.to, number(0, 3600), 'to');
  return input ?? {};
}
