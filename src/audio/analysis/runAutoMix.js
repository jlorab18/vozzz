// Auto Vocal Mix en el navegador: mide la voz y la base, decide la cadena
// (autoMix.js) y ajusta el volumen renderizando la voz ya procesada y la base.

import { engine } from '../AudioEngine.js';
import { analyzeTracks } from '../../assistant/analysis.js';
import { renderRaw } from '../export/renderOffline.js';
import { measureLoudness } from '../master/loudness.js';
import { ensureEffects, defaultEffects } from '../effects/presets.js';
import { autoMixVolume, autoVocalChain } from './autoMix.js';
import { voiceTone } from './measure.js';

const pause = () => new Promise((r) => setTimeout(r, 0));

/**
 * Devuelve { effects, volumeDb, baseId, duckDb, notes, tone, levels }
 * (no cambia nada: el que llama lo aplica en un solo paso de deshacer).
 */
export async function runAutoMix(state, trackId, style, onStep = () => {}) {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track || track.kind !== 'voice' || !track.clips?.length) throw new Error('Selecciona una pista de voz con algo grabado.');
  onStep('Midiendo tu voz…');
  await pause();
  const analysis = await analyzeTracks(state, { trackIds: [trackId], tone: false });
  const m = analysis.tracks?.[0];
  if (!m || m.error || analysis.error) throw new Error(m?.error ?? analysis.error ?? 'No se ha podido medir la voz.');
  onStep('Analizando el tono (EQ inteligente)…');
  await pause();
  const tone = voiceTone(track);
  const base = state.tracks.find((t) => t.kind === 'base' && t.clips?.length) ?? null;
  const measures = {
    activeRmsDb: m.activeRmsDbfs,
    peakDb: m.peakDbfs,
    noiseFloorDb: m.noiseFloorDbfs,
    p10Db: m.activeP10Dbfs,
    p90Db: m.activeP90Dbfs,
    sibilance: m.sibilance,
    pitch: m.pitch ? { withinTwentyCentsPct: m.pitch.withinTwentyCentsPct } : null,
    eq: tone?.eq ?? null,
  };
  const baseInfo = analysis.baseKey ? { key: { key: analysis.baseKey.key, scale: analysis.baseKey.scale, confidence: analysis.baseKey.confidence } } : null;
  const current = ensureEffects(track.effects ?? defaultEffects('voice'));
  const chain = autoVocalChain(measures, baseInfo, { bpm: state.bpm, style, songKey: state.songKey, current });
  const effects = { ...current, ...chain.effects, volume: current.volume, preset: null, presetDirty: true, chainBypass: false };

  let volumeDb = track.volumeDb ?? 0;
  let levels = null;
  if (base) {
    onStep('Ajustando el volumen de la voz con la base…');
    await pause();
    const getBuffer = (id) => engine.getBuffer(id);
    const v = await renderRaw([{ ...track, effects, volumeDb: 0 }], { getBuffer, trackId, fromZero: false });
    const b = await renderRaw([base], { getBuffer, trackId: base.id, fromZero: false });
    const voiceLufs = measureLoudness(v.channels, v.sampleRate).integrated;
    const baseLufs = measureLoudness(b.channels, b.sampleRate).integrated;
    volumeDb = autoMixVolume(voiceLufs, baseLufs, chain.levelVsBaseLu, 0);
    levels = { voiceLufs: Math.round(voiceLufs * 10) / 10, baseLufs: Math.round(baseLufs * 10) / 10, target: chain.levelVsBaseLu };
    chain.notes.push(
      `Volumen ${volumeDb > 0 ? '+' : ''}${volumeDb} dB: la voz queda ${Math.abs(chain.levelVsBaseLu)} LU por debajo de la base, al frente pero integrada.`,
    );
    if (chain.duckDb > (base.duckDb ?? 0)) chain.notes.push(`La base baja ${chain.duckDb} dB mientras cantas (hueco para la voz).`);
  }
  return {
    effects,
    volumeDb,
    baseId: base?.id ?? null,
    duckDb: base ? Math.max(base.duckDb ?? 0, chain.duckDb) : null,
    notes: chain.notes,
    tone,
    levels,
  };
}
