// Bus máster: todo lo que suena pasa por aquí.
//
//   pistas ──────────────────────────────┐
//   envíos «Sala» ─> reverb ─> retorno ──┴─> suma ─> pegamento ─> preLimit
//
//   En vivo:      preLimit ─> limitador (worklet) ─> salida ─┬─> altavoces
//                                                            ├─> medidor de picos
//                                                            └─> medidor LUFS
//   Exportación:  preLimit es la salida; el limitador y el volumen final se
//                 aplican después en JS (limiter.js), con el mismo algoritmo.
//
// El limitador retrasa la salida 5 ms (lookahead). El motor lo compensa en el
// cursor, el metrónomo y la grabación (engine.outputDelay).

import { ReverbBlock } from '../effects/reverb.js';
import { CompressorBlock } from '../effects/compressor.js';
import { dbToGain } from '../effects/EffectBlock.js';
import { LevelMeter } from '../meter.js';
import { kWeighting } from './loudness.js';
import { limiterLatencySamples } from './limiter.js';
import { normalizeMaster } from './masterDefaults.js';

const MODULE_URL = `${import.meta.env.BASE_URL}worklets/master-processor.js`;
const RAMP = 0.02;

// Reverb solo húmeda (sin la señal directa): para un envío
class BusReverb extends ReverbBlock {
  constructor(ctx) {
    super(ctx);
    this.feed.disconnect(this.sum);
    this.input.disconnect(this.dry);
  }
}

export class MasterGraph {
  constructor(ctx, { live = true } = {}) {
    this.ctx = ctx;
    this.live = live;
    this.settings = null;
    this.info = { gr: 0 };
    this.loudness = null; // último mensaje del medidor LUFS

    this.input = ctx.createGain();
    this.send = ctx.createGain(); // entrada del bus de reverb
    this.reverb = new BusReverb(ctx);
    this.ret = ctx.createGain();
    this.sum = ctx.createGain();
    this.glue = new CompressorBlock(ctx);
    this.preLimit = ctx.createGain();

    this.send.connect(this.reverb.input);
    this.reverb.output.connect(this.ret);
    this.ret.connect(this.sum);
    this.input.connect(this.sum);
    this.sum.connect(this.glue.input);
    this.glue.output.connect(this.preLimit);

    if (!live) {
      this.output = this.preLimit;
      return;
    }
    this.out = ctx.createGain();
    this.preLimit.connect(this.out);
    // A/B con la referencia: silencia la mezcla en los altavoces sin tocar los medidores
    this.ab = ctx.createGain();
    this.out.connect(this.ab);
    this.ab.connect(ctx.destination);
    this.meter = new LevelMeter(ctx, 2);
    this.out.connect(this.meter.input);
    this.limiter = null;
    this.loudnessNode = null;
    ctx.audioWorklet
      .addModule(MODULE_URL)
      .then(() => this.attachWorklets())
      .catch((err) => console.error('No se pudo cargar el limitador del máster', err));
  }

  attachWorklets() {
    const ctx = this.ctx;
    const stereo = { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' };
    this.limiter = new AudioWorkletNode(ctx, 'limiter-processor', { ...stereo, processorOptions: this.limiterParams() });
    this.limiter.port.onmessage = (e) => {
      if (e.data.type === 'info') this.info = e.data;
    };
    this.preLimit.disconnect(this.out);
    this.preLimit.connect(this.limiter);
    this.limiter.connect(this.out);

    this.loudnessNode = new AudioWorkletNode(ctx, 'loudness-processor', {
      ...stereo,
      outputChannelCount: [1],
      processorOptions: kWeighting(ctx.sampleRate),
    });
    this.loudnessNode.port.onmessage = (e) => {
      if (e.data.type === 'loudness') this.loudness = e.data;
    };
    // Sin salida a los altavoces no procesaría: va a un sumidero mudo
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.out.connect(this.loudnessNode);
    this.loudnessNode.connect(sink);
    sink.connect(ctx.destination);
    this.onLatencyChange?.();
  }

  limiterParams() {
    const l = (this.settings ?? normalizeMaster(null)).limiter;
    return { ...l.params, bypass: l.bypass };
  }

  // Retardo de la salida (s): el del limitador en cuanto está cargado
  get latency() {
    if (!this.live) return 0;
    return this.limiter ? limiterLatencySamples(this.ctx.sampleRate) / this.ctx.sampleRate : 0;
  }

  update(master) {
    const m = normalizeMaster(master);
    const first = !this.settings;
    this.settings = m;
    this.glue.update(m.glue.params, m.glue.bypass);
    this.reverb.update({ ...m.reverb.params, mix: 1 }, false);
    this.setGain(this.ret.gain, dbToGain(m.reverb.params.returnDb), first);
    if (this.live) {
      this.setGain(this.out.gain, dbToGain(m.outputDb), first);
      this.limiter?.port.postMessage(this.limiterParams());
    }
  }

  setGain(param, value, immediate) {
    if (immediate || !this.live) param.value = value;
    else param.setTargetAtTime(value, this.ctx.currentTime, RAMP);
  }

  // Empezar de cero la medida integrada (al pulsar play)
  resetLoudness() {
    this.loudness = null;
    this.loudnessNode?.port.postMessage({ type: 'reset' });
  }

  get glueReduction() {
    return this.glue.reduction;
  }
}
