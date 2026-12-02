// Grafo de una pista:
//   clips + monitor -> input -> cadena de efectos -> [hueco] -> mute -> master
//                                                                    ├──> medidor
//                                                                    ├──> envío «Sala» -> reverb del máster
//                                                                    └──> llave del hueco (solo voces)
// [hueco]: en la base, ducking que la baja mientras suenan las voces (sidechain).
// Todos los cambios usan rampas cortas para que no haya clics.

import { LevelMeter } from './meter.js';
import { EffectChainGraph } from './effects/EffectChainGraph.js';
import { Ducker, dbToReduction } from './effects/ducker.js';

const RAMP = 0.015;

export class TrackGraph {
  // onLatencyChange: avisa al motor para volver a programar la reproducción
  // opts.sendDestination: entrada de la reverb compartida
  // opts.keyBus: bus donde suman las voces (llave del hueco de la base)
  // opts.kind: 'voice' (alimenta la llave) o 'base' (la escucha)
  constructor(ctx, destination, onLatencyChange = null, { sendDestination = null, keyBus = null, kind = 'voice' } = {}) {
    this.ctx = ctx;
    this.kind = kind;
    this.clips = []; // clips del estado + su AudioBuffer: { ...clip, buffer }
    this.clipsKey = null; // lista de clips del estado de la que salen (para detectar cambios)
    this.audible = true;
    this.lastEffects = null;
    this.lastVolumeDb = null;

    this.input = ctx.createGain();
    this.chain = new EffectChainGraph(ctx, onLatencyChange);
    this.mute = ctx.createGain();
    this.meter = new LevelMeter(ctx, 1);

    this.input.connect(this.chain.input);
    if (kind === 'voice') {
      this.ducker = null;
      this.chain.output.connect(this.mute);
      // Lo que suena de la voz (después del mute) abre hueco en la base
      if (keyBus) this.mute.connect(keyBus);
    } else {
      this.ducker = new Ducker(ctx, { ms: 60 });
      this.chain.output.connect(this.ducker.input);
      this.ducker.output.connect(this.mute);
      this.keyBus = keyBus;
      keyBus?.connect(this.ducker.key);
    }
    this.mute.connect(destination);
    this.mute.connect(this.meter.input);
    // Envío después del mute: una pista silenciada no suena tampoco en la sala
    this.send = ctx.createGain();
    this.send.gain.value = 0;
    this.sendAmount = 0;
    this.mute.connect(this.send);
    if (sendDestination) this.send.connect(sendDestination);
  }

  // amount: 0..1, cuánto de la pista va a la reverb compartida
  setSend(amount) {
    if (amount === this.sendAmount) return;
    this.sendAmount = amount;
    this.send.gain.setTargetAtTime(amount, this.ctx.currentTime, RAMP);
  }

  // db: cuánto baja la base mientras suenan las voces (0 = nada)
  setDuck(db) {
    this.ducker?.set({ reduction: dbToReduction(db), threshold: -34 });
  }

  // Retardo de la cadena (autotune): la reproducción de la pista se adelanta
  // esto para que siga cuadrando con la base.
  get latency() {
    return this.chain.latency;
  }

  setAudible(on) {
    if (on === this.audible) return;
    this.audible = on;
    this.mute.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, RAMP);
  }

  setEffects(effects, volumeDb) {
    if (effects === this.lastEffects && volumeDb === this.lastVolumeDb) return;
    this.lastEffects = effects;
    this.lastVolumeDb = volumeDb;
    this.chain.update(effects, volumeDb);
  }

  dispose() {
    this.input.disconnect();
    this.chain.dispose();
    if (this.ducker) {
      this.keyBus?.disconnect(this.ducker.key);
      this.ducker.dispose();
    }
    this.mute.disconnect();
    this.send.disconnect();
    this.meter.disconnect();
  }
}
