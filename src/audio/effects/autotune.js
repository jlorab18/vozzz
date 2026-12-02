// Bloque Autotune: envuelve el AudioWorklet public/worklets/autotune-processor.js.
//
// El procesado añade una latencia fija (≈35 ms a 48 kHz). Por eso:
//  - el bypass lo hace el propio worklet (sale la señal original con la misma
//    latencia), no el fundido dry/wet del resto de bloques, que mezclaría una
//    señal retrasada con otra sin retrasar;
//  - el worklet solo se crea la primera vez que activas el bloque (las pistas
//    que nunca lo usan no gastan CPU ni tienen latencia);
//  - el motor adelanta la reproducción de la pista esa latencia (TrackGraph.latency).
//
// Parámetros: key (0 = Do … 11 = Si), scale (id de SCALES), speed (ms), amount (0..1)

import { EffectBlock } from './EffectBlock.js';

const MODULE_URL = `${import.meta.env.BASE_URL}worklets/autotune-processor.js`;
const loaded = new WeakMap(); // ctx -> Promise

export function loadAutotune(ctx) {
  if (!loaded.has(ctx)) {
    const p = ctx.audioWorklet.addModule(MODULE_URL).then(() => {
      p.done = true;
    });
    loaded.set(ctx, p);
  }
  return loaded.get(ctx);
}
const isLoaded = (ctx) => !!loaded.get(ctx)?.done;

// Debe coincidir con el cálculo de autotune-processor.js
export const autotuneLatencySamples = (sr) => Math.ceil(2.5 * Math.ceil(sr / 80)) + 160;

export const NOTE_NAMES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
export const NOTE_LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES = [
  { id: 'minor', label: 'Menor', steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'major', label: 'Mayor', steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'harmonic', label: 'Menor armónica', steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'pentaMinor', label: 'Pentatónica menor', steps: [0, 3, 5, 7, 10] },
  { id: 'pentaMajor', label: 'Pentatónica mayor', steps: [0, 2, 4, 7, 9] },
  { id: 'chromatic', label: 'Cromática (todas)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export function scaleMask(key, scaleId) {
  const scale = SCALES.find((s) => s.id === scaleId) ?? SCALES[0];
  const mask = new Array(12).fill(false);
  for (const s of scale.steps) mask[(key + s) % 12] = true;
  return mask;
}

export const keyLabel = (key, scaleId) => {
  const scale = SCALES.find((s) => s.id === scaleId);
  const minorish = ['minor', 'harmonic', 'pentaMinor'].includes(scaleId);
  return `${NOTE_NAMES[key]} ${scale?.label.toLowerCase() ?? ''} (${NOTE_LETTERS[key]}${minorish ? 'm' : ''})`;
};

const toMessage = (p, bypass) => ({
  mask: scaleMask(p.key ?? 0, p.scale),
  speed: p.speed,
  amount: p.amount,
  bypass,
});

export class AutotuneBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    // Mientras no exista el worklet: paso directo sin latencia
    this.dry.gain.value = 1;
    this.wet.gain.value = 0;
    this.node = null;
    this.info = null; // último estado que manda el worklet (nota detectada…)
    this.onLatencyChange = null;
    this.waiting = false;
  }

  // Segundos de retardo que introduce el bloque
  get latency() {
    return this.node ? autotuneLatencySamples(this.ctx.sampleRate) / this.ctx.sampleRate : 0;
  }

  update(params, bypass) {
    this.params = { ...params };
    this.bypassed = bypass;
    if (this.node) {
      this.node.port.postMessage(toMessage(params, bypass));
      return;
    }
    if (bypass) return;
    if (isLoaded(this.ctx)) {
      this.createNode();
    } else if (!this.waiting) {
      this.waiting = true;
      loadAutotune(this.ctx).then(() => {
        this.waiting = false;
        if (!this.node && !this.bypassed) this.createNode();
      });
    }
  }

  createNode() {
    const ctx = this.ctx;
    this.node = new AudioWorkletNode(ctx, 'autotune-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions: toMessage(this.params, this.bypassed),
    });
    this.node.port.onmessage = (e) => {
      if (e.data.type === 'info') this.info = e.data;
    };
    this.input.connect(this.node);
    this.node.connect(this.wet);
    // A partir de aquí la señal siempre pasa por el worklet
    this.dry.gain.value = 0;
    this.wet.gain.value = 1;
    this.onLatencyChange?.();
  }

  dispose() {
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
    }
    super.dispose();
  }
}
