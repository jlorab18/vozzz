// Presets de voz. Cada uno ajusta de golpe Compresor, EQ, FX y Reverberación
// (activo/bypass + parámetros). No tocan el volumen ni el panorama de la pista,
// que son decisiones de mezcla, ni la tonalidad del autotune (es de la canción).
// Los presets que no nombran el autotune lo dejan como estaba; el resto de
// bloques que no nombran se apagan (ver presetEffects).
//
// Unidades: compresor threshold/knee/makeup en dB, attack/release en ms;
// EQ en Hz y dB; delay time en ms; reverb decay en s y preDelay en ms; tone en Hz.

export const DEFAULT_PARAMS = {
  // key: 0 = Do … 9 = La; speed en ms (0 = efecto robótico); amount 0..1
  autotune: { key: 9, scale: 'minor', speed: 40, amount: 1 },
  compressor: { threshold: -20, ratio: 3, attack: 10, release: 200, knee: 10, makeup: 3 },
  // b1…b3: bandas de corrección (campanas) para la EQ inteligente: a 0 dB no hacen nada
  eq: {
    lowCut: 80, low: 0, mid: 0, midFreq: 1500, high: 0,
    b1Freq: 300, b1Gain: 0, b1Q: 1.4, b2Freq: 1000, b2Gain: 0, b2Q: 1.4, b3Freq: 3500, b3Gain: 0, b3Q: 1.4,
  },
  // pingpong: repeticiones de lado a lado; lowCut/highCut filtran cada repetición;
  // duck 0..1: cuánto se apartan las repeticiones mientras cantas
  fx: { time: 250, feedback: 0.25, mix: 0.15, bpm: 100, pingpong: false, lowCut: 150, highCut: 5000, duck: 0 },
  reverb: { decay: 1.6, mix: 0.15, preDelay: 20, tone: 8000 },
  volume: { pan: 0 },
  // Cadena vocal pro (fase 10)
  gate: { threshold: -50, range: -30, attack: 2, hold: 80, release: 160 },
  deesser: { freq: 6500, threshold: -28, amount: 8 },
  saturation: { drive: 8, mix: 0.35, tone: 10000, output: 0 },
  doubler: { mix: 0.4, width: 0.9, delay: 18, detune: 0.5 },
  harmony: { voice1: '3up', voice2: 'off', level: 0.45, spread: 0.6 },
  // Creativos
  distortion: { drive: 18, tone: 6000, mix: 0.5, output: 0 },
  chorus: { rate: 0.8, depth: 0.5, mix: 0.35, width: 0.8 },
  radio: { center: 1500, width: 0.4, drive: 0.3, mix: 1 },
};

const on = (params) => ({ bypass: false, params });
const off = (params = {}) => ({ bypass: true, params });

export const PRESETS = [
  {
    id: 'limpio',
    name: 'Limpio',
    description: 'Voz natural: un poco de control y aire, reverb muy discreta.',
    blocks: {
      compressor: on({ threshold: -20, ratio: 2.5, attack: 10, release: 150, knee: 10, makeup: 2 }),
      eq: on({ lowCut: 90, low: 0, mid: 0, midFreq: 1500, high: 2 }),
      fx: off(),
      reverb: on({ decay: 0.9, mix: 0.08, preDelay: 10, tone: 9000 }),
    },
  },
  {
    id: 'rnb-calido',
    name: 'R&B cálido',
    description: 'Cuerpo y suavidad, menos “caja”, eco a negras y reverb envolvente.',
    blocks: {
      compressor: on({ threshold: -24, ratio: 3, attack: 15, release: 250, knee: 12, makeup: 4 }),
      eq: on({ lowCut: 100, low: 2, mid: -2, midFreq: 400, high: 3 }),
      fx: on({ time: 380, feedback: 0.25, mix: 0.12 }),
      reverb: on({ decay: 2.8, mix: 0.22, preDelay: 30, tone: 7000 }),
    },
  },
  {
    id: 'come-alive-voz-suave',
    name: 'Come Alive · voz suave',
    description: 'Punto de partida para tu muestra de nivel bajo: +15 dB de compensación, medios suaves y espacio discreto. Define la tonalidad antes de activar AutoTune.',
    delayBeats: 0.5, // corchea al tempo del proyecto cuando se aplica el preset
    blocks: {
      gate: on({ threshold: -65, range: -20, attack: 2, hold: 80, release: 160 }),
      autotune: off({ speed: 80, amount: 0.65 }),
      compressor: on({ threshold: -42, ratio: 3, attack: 12, release: 150, knee: 6, makeup: 15 }),
      eq: on({ lowCut: 75, low: 0, mid: -1.5, midFreq: 400, high: 2 }),
      fx: on({ time: 300, feedback: 0.2, mix: 0.08 }),
      reverb: on({ decay: 1.4, mix: 0.12, preDelay: 25, tone: 8000 }),
    },
  },
  {
    id: 'dancehall',
    name: 'Dancehall',
    description: 'Compresión fuerte y presencia al frente, slapback corto, reverb seca.',
    blocks: {
      compressor: on({ threshold: -26, ratio: 6, attack: 3, release: 80, knee: 4, makeup: 6 }),
      eq: on({ lowCut: 140, low: -1, mid: 3, midFreq: 2500, high: 4 }),
      fx: on({ time: 120, feedback: 0.15, mix: 0.15 }),
      reverb: on({ decay: 1.0, mix: 0.1, preDelay: 10, tone: 9000 }),
    },
  },
  {
    id: 'intima',
    name: 'Voz íntima',
    description: 'Cerca del oído: compresión suave, tono oscuro y sala pequeña.',
    blocks: {
      compressor: on({ threshold: -22, ratio: 2, attack: 20, release: 300, knee: 15, makeup: 3 }),
      eq: on({ lowCut: 80, low: 1, mid: -1, midFreq: 800, high: 1.5 }),
      fx: off(),
      reverb: on({ decay: 1.2, mix: 0.12, preDelay: 15, tone: 5000 }),
    },
  },
  {
    id: 'afro-espacial',
    name: 'Afro espacial',
    description: 'Voz brillante con eco largo con puntillo y reverb grande para estribillos.',
    blocks: {
      compressor: on({ threshold: -22, ratio: 3.5, attack: 8, release: 180, knee: 10, makeup: 4 }),
      eq: on({ lowCut: 120, low: 0, mid: 2, midFreq: 3000, high: 3 }),
      fx: on({ time: 450, feedback: 0.35, mix: 0.18 }),
      reverb: on({ decay: 3.5, mix: 0.25, preDelay: 40, tone: 8000 }),
    },
  },
  {
    id: 'autotune-duro',
    name: 'Autotune duro',
    description: 'Afinación instantánea (efecto robótico), compresión fuerte y eco corto.',
    blocks: {
      autotune: on({ speed: 0, amount: 1 }),
      compressor: on({ threshold: -26, ratio: 5, attack: 3, release: 90, knee: 6, makeup: 6 }),
      eq: on({ lowCut: 130, low: -1, mid: 2, midFreq: 2800, high: 4 }),
      fx: on({ time: 150, feedback: 0.2, mix: 0.14 }),
      reverb: on({ decay: 1.4, mix: 0.14, preDelay: 15, tone: 8500 }),
    },
  },
  {
    id: 'afinado-natural',
    name: 'Afinado natural',
    description: 'Autotune suave que corrige sin notarse, sobre la base de «Limpio».',
    blocks: {
      autotune: on({ speed: 90, amount: 0.8 }),
      compressor: on({ threshold: -20, ratio: 2.5, attack: 10, release: 150, knee: 10, makeup: 2 }),
      eq: on({ lowCut: 90, low: 0, mid: 0, midFreq: 1500, high: 2 }),
      fx: off(),
      reverb: on({ decay: 0.9, mix: 0.08, preDelay: 10, tone: 9000 }),
    },
  },
  {
    id: 'voz-pro',
    name: 'Voz pro',
    description: 'Limpia, sin «s» que pitan, con calidez y doblada en los lados. Lista para la mezcla.',
    blocks: {
      gate: on({ threshold: -48, range: -25, attack: 2, hold: 80, release: 180 }),
      compressor: on({ threshold: -24, ratio: 4, attack: 6, release: 120, knee: 8, makeup: 5 }),
      eq: on({ lowCut: 110, low: -1, mid: 1.5, midFreq: 2800, high: 3 }),
      deesser: on({ freq: 6500, threshold: -30, amount: 8 }),
      saturation: on({ drive: 8, mix: 0.3, tone: 11000, output: 0 }),
      doubler: on({ mix: 0.3, width: 0.85, delay: 16, detune: 0.45 }),
      fx: on({ time: 300, feedback: 0.2, mix: 0.1 }),
      reverb: on({ decay: 1.6, mix: 0.14, preDelay: 25, tone: 8500 }),
    },
  },
  {
    id: 'coros-armonia',
    name: 'Estribillo con armonías',
    description: 'Afinado, una tercera arriba y doblador: un coro instantáneo para el estribillo.',
    blocks: {
      autotune: on({ speed: 25, amount: 1 }),
      harmony: on({ voice1: '3up', voice2: 'octDown', level: 0.4, spread: 0.7 }),
      doubler: on({ mix: 0.35, width: 1, delay: 20, detune: 0.5 }),
      deesser: on({ freq: 6500, threshold: -30, amount: 8 }),
      reverb: on({ decay: 2.4, mix: 0.2, preDelay: 30, tone: 8000 }),
    },
  },
  {
    id: 'dancehall-adlib',
    name: 'Dancehall ad-lib',
    description: 'Ad-libs con garra: algo de distorsión, eco ping-pong a corcheas que sale en los huecos y sala corta.',
    delayBeats: 0.5,
    blocks: {
      compressor: on({ threshold: -26, ratio: 6, attack: 3, release: 80, knee: 4, makeup: 6 }),
      eq: on({ lowCut: 160, low: -2, mid: 3, midFreq: 2500, high: 3 }),
      distortion: on({ drive: 14, tone: 5500, mix: 0.35, output: 0 }),
      fx: on({ feedback: 0.35, mix: 0.25, pingpong: true, lowCut: 300, highCut: 4000, duck: 0.6 }),
      reverb: on({ decay: 1.0, mix: 0.1, preDelay: 10, tone: 8000 }),
    },
  },
  {
    id: 'intro-radio',
    name: 'Intro radio',
    description: 'Voz de walkie-talkie para intros y puentes, con un eco a negras que se aparta cuando hablas.',
    delayBeats: 1,
    blocks: {
      compressor: on({ threshold: -24, ratio: 4, attack: 5, release: 100, knee: 6, makeup: 5 }),
      radio: on({ center: 1600, width: 0.3, drive: 0.4, mix: 1 }),
      fx: on({ feedback: 0.3, mix: 0.15, pingpong: false, lowCut: 400, highCut: 3500, duck: 0.5 }),
      reverb: on({ decay: 0.8, mix: 0.08, preDelay: 10, tone: 6000 }),
    },
  },
  {
    id: 'rnb-sedoso',
    name: 'R&B sedoso',
    description: 'Voz ancha y brillante con chorus suave, eco ping-pong con puntillo y reverb larga.',
    delayBeats: 0.75,
    blocks: {
      compressor: on({ threshold: -22, ratio: 3, attack: 12, release: 200, knee: 12, makeup: 4 }),
      eq: on({ lowCut: 100, low: 1, mid: -2, midFreq: 400, high: 4 }),
      deesser: on({ freq: 6500, threshold: -30, amount: 8 }),
      chorus: on({ rate: 0.6, depth: 0.4, mix: 0.3, width: 0.9 }),
      fx: on({ feedback: 0.3, mix: 0.12, pingpong: true, lowCut: 250, highCut: 6000, duck: 0.5 }),
      reverb: on({ decay: 2.6, mix: 0.2, preDelay: 35, tone: 7500 }),
    },
  },
  {
    id: 'sin-efectos',
    name: 'Sin efectos',
    description: 'Todo en bypass: la voz tal cual entró por el micro.',
    blocks: {
      gate: off(),
      deesser: off(),
      saturation: off(),
      harmony: off(),
      doubler: off(),
      autotune: off(),
      compressor: off(),
      eq: off(),
      fx: off(),
      reverb: off(),
    },
  },
];

const KEEP_ON_PRESET = ['autotune', 'volume'];

export const presetById =(id) => PRESETS.find((p) => p.id === id) ?? null;

// Devuelve los efectos de una pista tras aplicar un preset (conserva el bloque
// Volumen y el tempo del eco). projectBpm permite que los presets con
// delayBeats ajusten su eco al tempo actual al aplicarlos.
export function presetEffects(presetId, current, projectBpm) {
  const preset = presetById(presetId);
  const base = current ?? blankEffects();
  if (!preset) return base;
  const next = { ...base, preset: preset.id, presetDirty: false, chainBypass: false };
  // Lo que el preset no usa se apaga (conservando sus ajustes), salvo el
  // autotune (tonalidad y estilo son tuyos) y el volumen (mezcla)
  for (const block of Object.keys(DEFAULT_PARAMS)) {
    if (KEEP_ON_PRESET.includes(block) || preset.blocks[block]) continue;
    next[block] = { bypass: true, params: { ...DEFAULT_PARAMS[block], ...base[block]?.params } };
  }
  for (const [block, cfg] of Object.entries(preset.blocks)) {
    next[block] = {
      bypass: cfg.bypass,
      params: { ...DEFAULT_PARAMS[block], ...base[block]?.params, ...cfg.params },
    };
  }
  next.fx.params.bpm = base.fx?.params.bpm ?? DEFAULT_PARAMS.fx.bpm;
  if (preset.delayBeats !== undefined) {
    const bpm = Number.isFinite(projectBpm) && projectBpm > 0 ? projectBpm : next.fx.params.bpm;
    next.fx.params = {
      ...next.fx.params,
      bpm,
      time: Math.max(30, Math.min(1200, Math.round((60000 / bpm) * preset.delayBeats))),
    };
  }
  return next;
}

function blankEffects() {
  const effects = { preset: null, presetDirty: false, chainBypass: false };
  for (const [block, params] of Object.entries(DEFAULT_PARAMS)) {
    effects[block] = { bypass: block !== 'volume', params: { ...params } };
  }
  return effects;
}

// Completa los efectos de una pista con los bloques y parámetros que falten
// (proyectos guardados antes de añadir un efecto nuevo)
export function ensureEffects(effects) {
  if (!effects) return effects;
  let next = effects;
  for (const [block, params] of Object.entries(DEFAULT_PARAMS)) {
    const cur = effects[block];
    if (!cur) {
      next = next === effects ? { ...effects } : next;
      next[block] = { bypass: block !== 'volume', params: { ...params } };
    } else if (Object.keys(params).some((k) => !(k in (cur.params ?? {})))) {
      next = next === effects ? { ...effects } : next;
      next[block] = { ...cur, params: { ...params, ...cur.params } };
    }
  }
  return next;
}

// Efectos iniciales: la base sin procesar, las voces con «Limpio»
export function defaultEffects(kind) {
  return kind === 'voice' ? presetEffects('limpio', blankEffects()) : blankEffects();
}
