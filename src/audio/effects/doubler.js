// Doblador: simula que has grabado la misma frase dos veces más, una a cada
// lado. Dos copias con un retardo corto distinto que oscila lentamente (eso
// las desafina unos cents y las desalinea un poco, como una toma real).
// Ensancha la voz sin el eco del delay; típico de estribillos y ad-libs.
//
//   input ─┬───────────────────────────────────────────────┬─> wet
//          ├─> retardo L (LFO) -> brillo -> pan izquierda ─┤
//          └─> retardo R (LFO) -> brillo -> pan derecha ───┘
//
// Parámetros: mix (0..1), width (0..1), delay (ms), detune (0..1)

import { BUTTERWORTH_Q, EffectBlock } from './EffectBlock.js';

const MAX_DELAY = 0.08;
// Profundidad de la oscilación del retardo para detune = 1: con 0,35 Hz da
// unos ±8 cents de desafinación, lo que suena a «otra toma»
const DEPTH_S = 0.0035;

export class DoublerBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.sum = ctx.createGain();
    this.feed.connect(this.sum);
    this.sides = [
      { rate: 0.33, offset: 0, pan: -1 },
      { rate: 0.41, offset: 0.0075, pan: 1 },
    ].map(({ rate, offset, pan }) => {
      const delay = ctx.createDelay(MAX_DELAY);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const depth = ctx.createGain();
      lfo.connect(depth);
      depth.connect(delay.delayTime);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 9000;
      tone.Q.value = BUTTERWORTH_Q;
      const panner = ctx.createStereoPanner();
      const level = ctx.createGain();
      this.feed.connect(delay);
      delay.connect(tone);
      tone.connect(panner);
      panner.connect(level);
      level.connect(this.sum);
      lfo.start();
      return { delay, lfo, depth, panner, level, offset, pan };
    });
    this.sum.connect(this.wet);
  }

  apply(p) {
    for (const s of this.sides) {
      this.ramp(s.delay.delayTime, Math.min(MAX_DELAY - DEPTH_S, p.delay / 1000 + s.offset));
      this.ramp(s.depth.gain, p.detune * DEPTH_S * 0.5);
      this.ramp(s.panner.pan, s.pan * p.width);
      this.ramp(s.level.gain, p.mix);
    }
  }

  dispose() {
    for (const s of this.sides) s.lfo.stop();
    super.dispose();
  }
}
