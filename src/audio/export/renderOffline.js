// Exportación: reconstruye la mezcla en un OfflineAudioContext con las mismas
// cadenas de efectos que suenan en directo (EffectChainGraph) y la renderiza
// más rápido que en tiempo real.

import { EffectChainGraph } from '../effects/EffectChainGraph.js';
import { defaultEffects } from '../effects/presets.js';
import { scheduleClip } from '../clipPlayback.js';
import { autotuneLatencySamples, loadAutotune } from '../effects/autotune.js';
import { loadVocalWorklets } from '../effects/workletBlock.js';
import { encodeWav } from './wav.js';
import { MasterGraph } from '../master/MasterGraph.js';
import { masterTail, normalizeMaster } from '../master/masterDefaults.js';
import { limitChannels } from '../master/limiter.js';
import { measureLoudness } from '../master/loudness.js';
import { dbToGain } from '../effects/EffectBlock.js';
import { Ducker, dbToReduction } from '../effects/ducker.js';

const SILENCE = Math.pow(10, -84 / 20); // por debajo de esto la cola se recorta
const FADE_OUT = 0.01;

// Pistas que entran, cada una con sus clips que tienen audio:
// en la mezcla se respetan mute y solo; una pista suelta va siempre.
export function exportTracks(tracks, trackId, getBuffer) {
  const withAudio = tracks
    .map((t) => ({
      ...t,
      clips: (t.clips ?? [])
        .map((c) => ({ ...c, buffer: getBuffer(c.src) }))
        .filter((c) => c.buffer && c.len > 0),
    }))
    .filter((t) => t.clips.length > 0);
  if (trackId) return withAudio.filter((t) => t.id === trackId);
  const anySolo = withAudio.some((t) => t.solo);
  return withAudio.filter((t) => !t.muted && (!anySolo || t.solo));
}

const endOf = (t) => Math.max(...t.clips.map((c) => c.start + c.len));
const startOf = (t) => Math.min(...t.clips.map((c) => c.start));

// Segundos que suenan los efectos después de que acabe el audio
function effectTail(effects) {
  if (!effects || effects.chainBypass) return 0;
  let tail = 0;
  const r = effects.reverb;
  if (r && !r.bypass && r.params.mix > 0) {
    tail = Math.max(tail, Math.min(r.params.decay * 1.15, 8) + r.params.preDelay / 1000);
  }
  const f = effects.fx;
  if (f && !f.bypass && f.params.mix > 0) {
    const time = f.params.time / 1000;
    const fb = Math.min(0.9, f.params.feedback);
    const repeats = fb > 0.01 ? Math.log(0.001) / Math.log(fb) : 1; // hasta -60 dB
    tail = Math.max(tail, Math.min(time * (repeats + 1), 12));
  }
  return tail;
}

// El máster (sala compartida, pegamento, limitador) solo va en la mezcla completa
const usesMaster = (opts) => !opts.trackId && opts.withEffects !== false && opts.withMaster !== false;

// Calcula el tramo a exportar sin renderizar (para mostrar duración y tamaño)
export function planExport(tracks, opts) {
  const { getBuffer, trackId = null, withEffects = true, fromZero = true } = opts;
  const list = exportTracks(tracks, trackId, getBuffer);
  if (!list.length) return null;
  const start = trackId && !fromZero ? startOf(list[0]) : 0;
  const ends = list.map(endOf);
  const end = Math.max(...ends);
  // La cola cuenta desde el final de cada pista, no desde el final de la canción
  let endWithTail = withEffects
    ? Math.max(...list.map((t, i) => ends[i] + effectTail(t.effects)))
    : end;
  if (usesMaster(opts)) endWithTail = Math.max(endWithTail, end + masterTail(opts.master, list));
  return { list, start, end, body: end - start, tail: endWithTail - end };
}

// Remuestreo de alta calidad: se codifica a WAV float y se decodifica en un
// contexto con la frecuencia de destino (decodeAudioData usa un remuestreador
// sinc; el de AudioBufferSourceNode es lineal y apaga los agudos).
async function resample(channels, fromRate, toRate) {
  const data = await encodeWav(channels, fromRate, { bitDepth: 32 }).arrayBuffer();
  const ctx = new OfflineAudioContext(2, 1, toRate);
  const buf = await ctx.decodeAudioData(data);
  // El decodificador puede dejar una muestra de menos por redondeo
  const frames = Math.round((channels[0].length * toRate) / fromRate);
  return [0, Math.min(1, buf.numberOfChannels - 1)].map((c) => {
    const src = buf.getChannelData(c);
    if (src.length >= frames) return src.subarray(0, frames);
    const out = new Float32Array(frames);
    out.set(src);
    return out;
  });
}

/**
 * Renderiza la mezcla (o una pista) hasta la entrada del limitador, a la
 * frecuencia de los buffers. Con máster incluye la sala compartida y el
 * pegamento; el limitador y el volumen final van aparte (finishMaster).
 * opts: { getBuffer, trackId, withEffects, withMaster, master, fromZero, onProgress }
 * Devuelve { channels: Float32Array[2], sampleRate, master: bool }
 */
export async function renderRaw(tracks, opts) {
  const { withEffects = true, onProgress } = opts;
  const plan = planExport(tracks, opts);
  if (!plan) throw new Error('No hay audio que exportar.');
  const withMaster = usesMaster(opts);

  // Se renderiza a la frecuencia de los propios buffers (la del contexto en
  // vivo) para no remuestrear dentro del grafo; la conversión va al final.
  const sampleRate = plan.list[0].clips[0].buffer.sampleRate;

  // El autotune retrasa su pista unos ms. Se renderiza con un margen previo
  // (preroll) igual al mayor retardo, cada pista se adelanta lo suyo y
  // después se descarta el margen: todo queda cuadrado como al reproducir.
  // (autotune + armonías: como mucho dos veces la latencia del procesador)
  const maxLatency = withEffects ? (2 * autotuneLatencySamples(sampleRate)) / sampleRate : 0;
  const preroll = Math.ceil(maxLatency * sampleRate);

  const total = plan.body + plan.tail + (plan.tail > 0 ? 0.25 : 0);
  const length = Math.max(1, Math.ceil(total * sampleRate));
  const ctx = new OfflineAudioContext(2, length + preroll, sampleRate);
  if (withEffects) await Promise.all([loadAutotune(ctx), loadVocalWorklets(ctx)]);

  let bus = ctx.destination;
  let sendBus = null;
  if (withMaster) {
    const master = new MasterGraph(ctx, { live: false });
    master.update(opts.master);
    master.output.connect(ctx.destination);
    bus = master.input;
    sendBus = master.send;
  }

  // Suma de las voces: llave del hueco de la base (como en directo)
  const keyBus = withEffects ? ctx.createGain() : null;

  for (const t of plan.list) {
    let input = bus;
    let lat = 0;
    if (withEffects) {
      const chain = new EffectChainGraph(ctx);
      chain.update(t.effects ?? defaultEffects(t.kind), t.volumeDb ?? 0);
      let post = chain.output;
      if (t.kind === 'voice') {
        chain.output.connect(keyBus);
      } else if ((t.duckDb ?? 0) > 0) {
        const ducker = new Ducker(ctx, { ms: 60 });
        ducker.set({ reduction: dbToReduction(t.duckDb), threshold: -34 });
        chain.output.connect(ducker.input);
        keyBus.connect(ducker.key);
        post = ducker.output;
      }
      post.connect(bus);
      if (sendBus && (t.reverbSend ?? 0) > 0) {
        const send = ctx.createGain();
        send.gain.value = t.reverbSend;
        post.connect(send);
        send.connect(sendBus);
      }
      input = chain.input;
      lat = chain.latency;
    }
    // Sin efectos: la toma tal cual (con sus cortes y fundidos); mono se
    // reparte igual a los dos lados.
    // El segundo t de la canción entra en (t - start) + preroll - lat.
    const from = plan.start + lat - preroll / sampleRate;
    for (const clip of t.clips) scheduleClip(ctx, clip.buffer, clip, input, from, 0);
  }

  // Progreso: pausas programadas a lo largo del render
  const renderSeconds = (length + preroll) / sampleRate;
  if (onProgress && length > 128 * 40) {
    for (let i = 1; i < 20; i++) {
      const at = (renderSeconds * i) / 20;
      ctx.suspend(at).then(() => {
        onProgress(i / 20);
        ctx.resume();
      });
    }
  }

  const rendered = await ctx.startRendering();
  onProgress?.(1);

  const ch = [rendered.getChannelData(0).subarray(preroll), rendered.getChannelData(1).subarray(preroll)];

  // Recortar el silencio final de la cola, sin tocar nunca la parte musical
  const bodyFrames = Math.min(length, Math.ceil(plan.body * sampleRate));
  let last = bodyFrames;
  for (let i = length - 1; i >= bodyFrames; i--) {
    if (Math.abs(ch[0][i]) > SILENCE || Math.abs(ch[1][i]) > SILENCE) {
      last = i + 1;
      break;
    }
  }
  const frames = last > bodyFrames ? Math.min(length, last + Math.round(0.05 * sampleRate)) : bodyFrames;
  const channels = ch.map((c) => c.subarray(0, frames));

  // Fundido mínimo al final si se ha cortado una cola
  if (frames < length) {
    const n = Math.min(frames, Math.round(FADE_OUT * sampleRate));
    for (const c of channels) for (let i = 0; i < n; i++) c[frames - 1 - i] *= i / n;
  }
  return { channels, sampleRate, master: withMaster };
}

// Limitador + volumen final del máster sobre el audio de renderRaw
export function finishMaster(channels, sampleRate, master) {
  const m = normalizeMaster(master);
  const { channels: limited, minGain } = limitChannels(channels, sampleRate, { ...m.limiter.params, bypass: m.limiter.bypass });
  const out = dbToGain(m.outputDb);
  if (out !== 1) for (const c of limited) for (let i = 0; i < c.length; i++) c[i] *= out;
  return { channels: limited, limiterDb: 20 * Math.log10(Math.max(1e-6, minGain)) };
}

/**
 * Renderiza a un buffer estéreo listo para guardar.
 * opts: los de renderRaw + sampleRate (de salida)
 * Devuelve { channels, sampleRate, peak, duration, loudness: { integrated, shortTermMax, peakDb }, limiterDb }
 */
export async function renderExport(tracks, opts) {
  const raw = await renderRaw(tracks, opts);
  let { channels } = raw;
  let limiterDb = 0;
  if (raw.master) ({ channels, limiterDb } = finishMaster(channels, raw.sampleRate, opts.master));

  let outRate = raw.sampleRate;
  const targetRate = opts.sampleRate;
  if (targetRate && targetRate !== raw.sampleRate) {
    channels = await resample(channels, raw.sampleRate, targetRate);
    outRate = targetRate;
  }

  let peak = 0;
  for (const c of channels) {
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > peak) peak = a;
    }
  }

  const loudness = measureLoudness(channels, outRate);
  return { channels, sampleRate: outRate, peak, duration: channels[0].length / outRate, loudness, limiterDb };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function safeFilename(name) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Vozzz';
}
