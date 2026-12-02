// Auto Vocal Mix: de las medidas de la voz y de la base, una cadena completa
// de efectos adaptada (puerta, autotune, compresor, EQ, de-esser, saturación,
// eco, reverb) y el hueco de la base. Sin IA y sin navegador: mismas medidas,
// mismo resultado. El volumen final de la voz lo ajusta después
// autoMixVolume() midiendo la voz ya procesada.
//
// voice: { activeRmsDb, peakDb, noiseFloorDb, p10Db, p90Db,
//          sibilance: { meanDb, peakDb }, pitch: { withinTwentyCentsPct } | null,
//          eq: { params, changes } }            (EQ inteligente, spectrum.js)
// base:  { key: { key, scale, confidence } | null } | null
// opts:  { bpm, style, songKey }

import { DEFAULT_PARAMS } from '../effects/presets.js';

export const STYLES = [
  { id: 'rnb', label: 'Afro-R&B', description: 'Suave y ancha: compresión media, eco con puntillo y reverb envolvente' },
  { id: 'dancehall', label: 'Dancehall', description: 'Al frente y con garra: mucha compresión, eco ping-pong y sala corta' },
  { id: 'autotune', label: 'Autotune marcado', description: 'Afinación instantánea (efecto robótico) con eco a negras' },
  { id: 'natural', label: 'Natural', description: 'Lo justo: corrige problemas sin que se note el procesado' },
];

const STYLE = {
  rnb: { gr: 5, ratio: 3.5, attack: 10, release: 160, knee: 10, tune: { speed: 50, amount: 0.9 }, sat: { drive: 6, mix: 0.25 }, echo: { beats: 0.75, fb: 0.28, mix: 0.1, duck: 0.55, pp: true, lo: 250, hi: 5000 }, verb: { mix: 0.16, tone: 7500 }, duck: 2, level: -2 },
  dancehall: { gr: 7, ratio: 5, attack: 4, release: 90, knee: 6, tune: { speed: 20, amount: 1 }, sat: { drive: 9, mix: 0.3 }, echo: { beats: 0.5, fb: 0.32, mix: 0.13, duck: 0.6, pp: true, lo: 300, hi: 4000 }, verb: { decay: 1.0, mix: 0.1, tone: 8000 }, duck: 3, level: -1 },
  autotune: { gr: 6, ratio: 4, attack: 6, release: 120, knee: 8, tune: { speed: 0, amount: 1 }, sat: { drive: 5, mix: 0.2 }, echo: { beats: 1, fb: 0.25, mix: 0.1, duck: 0.5, pp: false, lo: 250, hi: 4500 }, verb: { decay: 1.6, mix: 0.13, tone: 8000 }, duck: 2.5, level: -1.5 },
  natural: { gr: 3.5, ratio: 2.5, attack: 15, release: 180, knee: 12, tune: null, sat: null, echo: null, verb: { decay: 1.1, mix: 0.1, tone: 8500 }, duck: 1.5, level: -2 },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r1 = (v) => Math.round(v * 10) / 10;
const on = (block, params) => ({ bypass: false, params: { ...DEFAULT_PARAMS[block], ...params } });
const off = (block, params) => ({ bypass: true, params: { ...DEFAULT_PARAMS[block], ...params } });

// Envolvente de picos ≈ RMS de la ventana + factor de cresta típico de la voz
const VOICE_CREST = 9;

export function autoVocalChain(voice, base, { bpm = 100, style = 'rnb', songKey = null, current = {} } = {}) {
  const s = STYLE[style] ?? STYLE.rnb;
  const notes = [];
  const fx = {};
  const beat = 60000 / (bpm > 0 ? bpm : 100);

  // Puerta: cierra el ruido sin morder las sílabas flojas
  const noise = voice.noiseFloorDb;
  if (noise != null && noise > -75) {
    const lo = noise + 12; // el detector va por picos: el ruido «pica» ~10 dB sobre su RMS
    const hi = (voice.p10Db ?? voice.activeRmsDb - 12) + 4;
    if (lo < hi && noise > -62) {
      const threshold = r1(lo + (hi - lo) * 0.3);
      fx.gate = on('gate', { threshold, range: style === 'natural' ? -18 : -28, attack: 2, hold: 90, release: 160 });
      notes.push(`Puerta a ${threshold} dB: el ruido de fondo (${r1(noise)} dBFS) se apaga entre frases.`);
    } else {
      fx.gate = off('gate', current.gate?.params);
      if (noise > -62) notes.push('El ruido de fondo está muy cerca de tu voz: la puerta cortaría sílabas, así que queda apagada.');
    }
  } else fx.gate = off('gate', current.gate?.params);

  // Autotune en la tonalidad de la canción (o la que suena en la base)
  const key = songKey ?? (base?.key && base.key.confidence >= 0.45 ? { key: base.key.key, scale: base.key.scale } : null);
  const tuneKey = key ?? { key: current.autotune?.params?.key ?? 0, scale: 'chromatic' };
  const accuracy = voice.pitch?.withinTwentyCentsPct ?? null;
  let tune = s.tune;
  if (!tune && accuracy != null && accuracy < 70) tune = { speed: 90, amount: 0.7 };
  if (tune && voice.pitch) {
    fx.autotune = on('autotune', { ...tuneKey, ...tune });
    notes.push(
      `Autotune ${tune.speed === 0 ? 'robótico' : tune.speed < 30 ? 'rápido' : 'suave'} en ${key ? 'la tonalidad de la canción' : 'modo cromático (no hay tonalidad clara)'}${accuracy != null ? `; ahora cantas un ${accuracy} % dentro de ±20 cents` : ''}.`,
    );
  } else {
    fx.autotune = off('autotune', { ...current.autotune?.params, ...tuneKey });
    if (accuracy != null) notes.push(`Afinación buena (${accuracy} % dentro de ±20 cents): sin autotune.`);
  }

  // Compresor: reduce s.gr dB en las partes fuertes
  const loud = (voice.p90Db ?? voice.activeRmsDb + 4) + VOICE_CREST;
  const over = s.gr / (1 - 1 / s.ratio);
  const threshold = r1(clamp(loud - over, -55, -6));
  const makeup = r1(clamp(s.gr * 0.7, 0, 12));
  fx.compressor = on('compressor', { threshold, ratio: s.ratio, attack: s.attack, release: s.release, knee: s.knee, makeup });
  notes.push(`Compresor ${s.ratio}:1 desde ${threshold} dB: baja unos ${s.gr} dB las partes fuertes para que cada palabra se oiga igual.`);

  // EQ inteligente (diagnóstico espectral de tu voz)
  fx.eq = on('eq', voice.eq?.params ?? {});
  if (voice.eq?.changes?.length) notes.push(`EQ: ${voice.eq.changes.join('; ')}.`);
  else notes.push('EQ: tu voz ya está equilibrada; solo un corte de graves suave.');

  // De-esser solo si hay «s» que sobresalen (o si la EQ sube presencia y
  // podrían empezar a pitar). El umbral queda por encima de los agudos normales
  // de la voz: actúa en las «s», no recorta el brillo todo el rato.
  const sib = voice.sibilance;
  const boostsPresence = (voice.eq?.params?.mid ?? 0) > 0 || (voice.eq?.params?.high ?? 0) > 0;
  const needed = sib && (sib.peakDb > -9 || (sib.peakDb > -14 && (boostsPresence || style !== 'natural')));
  if (needed) {
    const hfMean = voice.activeRmsDb + sib.meanDb + VOICE_CREST;
    const hfPeak = voice.activeRmsDb + sib.peakDb + VOICE_CREST;
    const thr = r1(clamp(hfMean + Math.max(4, (hfPeak - hfMean) * 0.4), -50, -10));
    fx.deesser = on('deesser', { freq: 6500, threshold: thr, amount: sib.peakDb > -5 ? 10 : 7 });
    notes.push(`De-esser a ${thr} dB: suaviza las «s»${sib.peakDb > -9 ? ' (las tuyas destacan)' : ''} sin apagar el brillo.`);
  } else {
    fx.deesser = off('deesser', current.deesser?.params);
    if (sib) notes.push('Tus «s» no destacan: de-esser apagado.');
  }

  fx.saturation = s.sat ? on('saturation', { ...s.sat, tone: 10000, output: 0 }) : off('saturation', current.saturation?.params);
  if (s.sat) notes.push('Saturación suave: calidez y presencia.');

  if (s.echo) {
    const time = Math.round(clamp(beat * s.echo.beats, 30, 1200));
    fx.fx = on('fx', { time, bpm, feedback: s.echo.fb, mix: s.echo.mix, pingpong: s.echo.pp, lowCut: s.echo.lo, highCut: s.echo.hi, duck: s.echo.duck });
    const name = { 0.5: 'corchea', 0.75: 'corchea con puntillo', 1: 'negra' }[s.echo.beats] ?? `${s.echo.beats} pulsos`;
    notes.push(`Eco${s.echo.pp ? ' ping-pong' : ''} a ${name} (${time} ms a ${bpm} BPM) que se aparta mientras cantas.`);
  } else fx.fx = off('fx', { ...current.fx?.params, bpm });

  const decay = r1(s.verb.decay ?? clamp(2.6 - (bpm - 90) / 50, 1.6, 2.8));
  const preDelay = Math.round(clamp(beat / 16, 10, 60));
  fx.reverb = on('reverb', { decay, mix: s.verb.mix, preDelay, tone: s.verb.tone });
  notes.push(`Reverb de ${decay} s con ${preDelay} ms de pre-delay (al tempo): espacio sin tapar la letra.`);

  for (const b of ['harmony', 'doubler', 'distortion', 'chorus', 'radio']) fx[b] = off(b, current[b]?.params);

  return { effects: fx, duckDb: s.duck, levelVsBaseLu: s.level, notes };
}

/**
 * Volumen de la pista para que la voz procesada quede `targetLu` por encima
 * (o por debajo) de la base. voiceLufs/baseLufs: sonoridad medida.
 */
export function autoMixVolume(voiceLufs, baseLufs, targetLu, currentDb = 0) {
  if (!Number.isFinite(voiceLufs) || !Number.isFinite(baseLufs)) return currentDb;
  return r1(clamp(currentDb + (baseLufs + targetLu - voiceLufs), -24, 6));
}
