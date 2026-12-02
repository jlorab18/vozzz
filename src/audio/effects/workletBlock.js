// Base para bloques que procesan en un AudioWorklet sin latencia (puerta,
// de-esser, compresor). El nodo se crea la primera vez que el bloque se activa; mientras
// no exista (o el módulo aún cargue) la señal pasa limpia por «dry».

import { EffectBlock } from './EffectBlock.js';

const MODULE_URL = `${import.meta.env.BASE_URL}worklets/vocal-processor.js`;
const loaded = new WeakMap(); // ctx -> Promise

export function loadVocalWorklets(ctx) {
  if (!loaded.has(ctx)) {
    const p = ctx.audioWorklet.addModule(MODULE_URL).then(() => {
      p.done = true;
    });
    loaded.set(ctx, p);
  }
  return loaded.get(ctx);
}
const isLoaded = (ctx) => !!loaded.get(ctx)?.done;

export class WorkletBlock extends EffectBlock {
  // channels: 1 = mono (voz), 2 = estéreo enlazado (compresor: también bases y máster)
  constructor(ctx, processorName, channels = 1) {
    super(ctx);
    this.processorName = processorName;
    this.channels = channels;
    this.node = null;
    this.info = null; // último { gr } que manda el worklet (medidor)
    this.waiting = false;
    this.wantBypass = true;
  }

  update(params, bypass) {
    this.wantBypass = bypass;
    if (!bypass && !this.node) this.ensureNode(params);
    // Sin nodo todavía: se queda en dry aunque el bloque esté activo
    super.update(params, bypass || !this.node);
    if (this.node) this.node.port.postMessage({ ...params, bypass });
  }

  ensureNode(params) {
    if (isLoaded(this.ctx)) {
      this.createNode(params);
    } else if (!this.waiting) {
      this.waiting = true;
      loadVocalWorklets(this.ctx).then(() => {
        this.waiting = false;
        if (!this.node && !this.wantBypass) {
          this.createNode(this.params ?? params);
          super.update(this.params ?? params, false);
        }
      });
    }
  }

  createNode(params) {
    this.node = new AudioWorkletNode(this.ctx, this.processorName, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [this.channels],
      channelCount: this.channels,
      channelCountMode: 'explicit',
      processorOptions: { ...params, bypass: false },
    });
    this.node.port.onmessage = (e) => {
      if (e.data.type === 'info') this.info = e.data;
    };
    // Desde feed: apagado, el worklet no recibe señal y apenas gasta CPU
    this.feed.connect(this.node);
    this.node.connect(this.wet);
  }

  dispose() {
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
    }
    super.dispose();
  }
}

// Puerta de ruido. Parámetros: threshold, range (dB), attack, hold, release (ms)
export class GateBlock extends WorkletBlock {
  constructor(ctx) {
    super(ctx, 'gate-processor');
  }
}

// De-esser. Parámetros: freq (Hz), threshold (dB), amount (dB de reducción máx.)
export class DeesserBlock extends WorkletBlock {
  constructor(ctx) {
    super(ctx, 'deesser-processor');
  }
}

// Compresor (worklet propio, estéreo, sin latencia).
// Parámetros: threshold (dB), ratio, attack (ms), release (ms), knee (dB), makeup (dB)
export class CompressorBlock extends WorkletBlock {
  constructor(ctx) {
    super(ctx, 'compressor-processor', 2);
  }

  // Reducción de ganancia actual en dB (negativa), para el medidor
  get reduction() {
    return this.bypassed || !this.node ? 0 : (this.info?.gr ?? 0);
  }
}
