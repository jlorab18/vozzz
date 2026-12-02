// Reverberación por convolución con respuesta al impulso generada por código.
//
//   input ─┬─────────────────────────────────────────────────────┬─> suma -> wet
//          └─> pre-delay ─┬─> convolver A ─> fundido A ─┬─> brillo ─> mezcla ┘
//                         └─> convolver B ─> fundido B ─┘
//
// Al cambiar el tamaño se genera una respuesta nueva en el convolver inactivo
// y se hace un fundido cruzado: sin cortes aunque esté sonando.
// Parámetros: decay (s), mix (0..1), preDelay (ms), tone (Hz)

import { BUTTERWORTH_Q, EffectBlock } from './EffectBlock.js';
import { makeImpulse } from './impulse.js';

const REGEN_DEBOUNCE_MS = 200;

export class ReverbBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.sum = ctx.createGain();
    this.pre = ctx.createDelay(1);
    this.convs = [ctx.createConvolver(), ctx.createConvolver()];
    this.fades = [ctx.createGain(), ctx.createGain()];
    this.fades[1].gain.value = 0;
    this.active = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = BUTTERWORTH_Q;
    this.send = ctx.createGain();
    this.timer = null;

    this.feed.connect(this.sum);
    this.feed.connect(this.pre);
    for (let i = 0; i < 2; i++) {
      this.pre.connect(this.convs[i]);
      this.convs[i].connect(this.fades[i]);
      this.fades[i].connect(this.tone);
    }
    this.tone.connect(this.send);
    this.send.connect(this.sum);
    this.sum.connect(this.wet);
  }

  apply(p, prev, first) {
    this.ramp(this.pre.delayTime, p.preDelay / 1000);
    this.ramp(this.tone.frequency, p.tone);
    this.ramp(this.send.gain, p.mix);
    if (first || p.decay !== prev.decay) this.setDecay(p.decay, first);
  }

  setDecay(decay, immediate) {
    if (immediate || !this.live) {
      this.convs[this.active].buffer = makeImpulse(this.ctx, decay);
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const next = 1 - this.active;
      this.convs[next].buffer = makeImpulse(this.ctx, decay);
      const t = this.ctx.currentTime;
      this.fades[next].gain.setTargetAtTime(1, t, 0.05);
      this.fades[this.active].gain.setTargetAtTime(0, t, 0.05);
      this.active = next;
    }, REGEN_DEBOUNCE_MS);
  }

  dispose() {
    clearTimeout(this.timer);
    super.dispose();
  }
}
