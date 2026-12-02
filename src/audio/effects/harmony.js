// Armonías: hasta dos voces extra que cantan contigo una tercera, quinta u
// octava, siempre dentro de la escala de la canción (la del autotune).
// Cada voz es un autotune-processor en modo armonía (detecta tu nota y la
// desplaza con PSOLA, conservando el timbre).
//
//   input ─┬─> retardo = latencia ──────────────────────────────┬─> wet
//          ├─> armonía 1 -> nivel -> pan izquierda ───────────────┤
//          └─> armonía 2 -> nivel -> pan derecha ─────────────────┘
//
// Las voces llevan la misma latencia que el autotune; la señal original se
// retrasa lo mismo para que todo vaya junto, y el motor lo compensa (latency).
// Como el autotune, el bypass se hace aquí dentro (silenciando las voces) para
// que la latencia no cambie al activar/desactivar.
//
// Parámetros: voice1, voice2 (id de INTERVALS), level (0..1), spread (0..1)
// + key/scale que añade la cadena desde el autotune.

import { EffectBlock } from './EffectBlock.js';
import { autotuneLatencySamples, loadAutotune, scaleMask } from './autotune.js';

// deg: grados de la escala; semis: semitonos fijos; chromatic: semitonos si la
// escala es cromática (ahí «tercera» no tiene sentido por grados);
// trim: compensación de nivel medida (las subidas grandes pierden algo de nivel)
export const INTERVALS = [
  { id: 'off', label: 'Apagada' },
  { id: '3up', label: 'Tercera arriba', deg: 2, chromatic: 4, trim: 0.5 },
  { id: '5up', label: 'Quinta arriba', deg: 4, chromatic: 7, trim: 3 },
  { id: '3down', label: 'Tercera abajo', deg: -2, chromatic: -4, trim: 0 },
  { id: '4down', label: 'Cuarta abajo', deg: -3, chromatic: -5, trim: 0 },
  { id: 'octUp', label: 'Octava arriba', deg: 0, semis: 12, chromatic: 12, trim: 6 },
  { id: 'octDown', label: 'Octava abajo', deg: 0, semis: -12, chromatic: -12, trim: -2.5 },
];
const byId = (id) => INTERVALS.find((i) => i.id === id) ?? INTERVALS[0];

function harmonyFor(intervalId, scale) {
  const iv = byId(intervalId);
  if (iv.id === 'off') return null;
  if (scale === 'chromatic') return { deg: 0, semis: iv.chromatic };
  return { deg: iv.deg, semis: iv.semis ?? 0 };
}

export class HarmonyBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.sum = ctx.createGain();
    this.dryDelay = ctx.createDelay(0.2);
    this.input.connect(this.sum); // hasta que existan las voces: sin retardo
    this.sum.connect(this.wet);
    this.voices = null; // se crean al activar el bloque por primera vez
    this.onLatencyChange = null;
    this.waiting = false;
    this.wantBypass = true;
  }

  get latency() {
    return this.voices ? autotuneLatencySamples(this.ctx.sampleRate) / this.ctx.sampleRate : 0;
  }

  update(params, bypass) {
    this.wantBypass = bypass;
    if (!this.voices) {
      if (!bypass) this.ensureVoices(params);
      // Sin voces todavía: bypass normal (sin latencia)
      super.update(params, bypass || !this.voices);
      if (!this.voices) return;
    } else {
      // Con voces: siempre «wet» (lleva el retardo) y el bypass apaga las voces
      super.update(params, false);
    }
    this.applyVoices(params, bypass);
  }

  ensureVoices(params) {
    if (loadAutotune(this.ctx).done) {
      this.createVoices(params);
    } else if (!this.waiting) {
      this.waiting = true;
      loadAutotune(this.ctx).then(() => {
        this.waiting = false;
        if (!this.voices && !this.wantBypass) {
          this.createVoices(this.params ?? params);
          super.update(this.params ?? params, false);
          this.applyVoices(this.params ?? params, false);
        }
      });
    }
  }

  createVoices(params) {
    const ctx = this.ctx;
    const lat = autotuneLatencySamples(ctx.sampleRate) / ctx.sampleRate;
    this.dryDelay.delayTime.value = lat;
    this.input.disconnect(this.sum);
    this.input.connect(this.dryDelay);
    this.dryDelay.connect(this.sum);
    const mask = scaleMask(params.key ?? 0, params.scale);
    this.voices = ['voice1', 'voice2'].map((key, i) => {
      const harmony = harmonyFor(params[key], params.scale);
      const node = new AudioWorkletNode(ctx, 'autotune-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { mask, speed: 12, amount: 1, bypass: !harmony, harmony },
      });
      const level = ctx.createGain();
      level.gain.value = 0;
      const pan = ctx.createStereoPanner();
      this.input.connect(node);
      node.connect(level);
      level.connect(pan);
      pan.connect(this.sum);
      return { node, level, pan, side: i === 0 ? -1 : 1 };
    });
    this.onLatencyChange?.();
  }

  applyVoices(p, bypass) {
    const mask = scaleMask(p.key ?? 0, p.scale);
    ['voice1', 'voice2'].forEach((key, i) => {
      const v = this.voices[i];
      const iv = byId(p[key]);
      const harmony = harmonyFor(p[key], p.scale);
      const on = !bypass && !!harmony;
      v.node.port.postMessage({ mask, harmony, bypass: !on });
      // Con una sola voz va al centro; con dos, cada una a un lado
      const both = p.voice1 !== 'off' && p.voice2 !== 'off';
      this.ramp(v.pan.pan, both ? v.side * p.spread : 0);
      this.ramp(v.level.gain, on ? p.level * Math.pow(10, (iv.trim ?? 0) / 20) : 0);
    });
  }

  dispose() {
    for (const v of this.voices ?? []) v.node.disconnect();
    super.dispose();
  }
}
