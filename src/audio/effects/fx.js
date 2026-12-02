// FX · Eco: delay sincronizable con el tempo, en el centro o ping-pong.
//
//   input ─┬───────────────────────────────────────────────────────────┬─> suma -> wet
//          │  centro:    delay ─> filtros ─┬─> (repeticiones) ─┐       │
//          │               ^───feedback────┘                   │       │
//          │  ping-pong: delay I ─> filtros ─> izquierda ──────┤       │
//          │               ^          └─> delay D ─> filtros ─> derecha│
//          │               └────────feedback──────────┘        │       │
//          └─> llave del ducking               repeticiones ─> ducking ─> mezcla ┘
//
// Filtros: paso alto (lowCut) y paso bajo (highCut) en cada repetición: el
// eco se va oscureciendo o afinando sin tapar la voz.
// Ducking: las repeticiones bajan mientras cantas y salen en los huecos.
//
// Parámetros: time (ms), feedback (0..0.9), mix (0..1), bpm (solo interfaz),
// pingpong (bool), lowCut (Hz), highCut (Hz), duck (0..1)

import { EffectBlock, qDb } from './EffectBlock.js';
import { Ducker } from './ducker.js';

const MAX_DELAY = 2.0;

function filterPair(ctx) {
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.Q.value = qDb(0.5); // pendiente suave, sin resonancia
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = qDb(0.5);
  hp.connect(lp);
  return { input: hp, output: lp, hp, lp };
}

export class FxBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.sum = ctx.createGain();
    this.feed.connect(this.sum);
    // Las repeticiones salen de una mezcla en mono de la entrada
    this.mono = ctx.createGain();
    this.mono.channelCount = 1;
    this.mono.channelCountMode = 'explicit';
    this.feed.connect(this.mono);

    // Centro
    this.delayC = ctx.createDelay(MAX_DELAY);
    this.filtC = filterPair(ctx);
    this.fbC = ctx.createGain();
    this.outC = ctx.createGain();
    this.mono.connect(this.delayC);
    this.delayC.connect(this.filtC.input);
    this.filtC.output.connect(this.fbC);
    this.fbC.connect(this.delayC);
    this.filtC.output.connect(this.outC);

    // Ping-pong
    this.delayL = ctx.createDelay(MAX_DELAY);
    this.delayR = ctx.createDelay(MAX_DELAY);
    this.filtL = filterPair(ctx);
    this.filtR = filterPair(ctx);
    this.fbPP = ctx.createGain();
    this.inPP = ctx.createGain();
    this.merger = ctx.createChannelMerger(2);
    this.outPP = ctx.createGain();
    this.mono.connect(this.inPP);
    this.inPP.connect(this.delayL);
    this.delayL.connect(this.filtL.input);
    this.filtL.output.connect(this.merger, 0, 0);
    this.filtL.output.connect(this.delayR);
    this.delayR.connect(this.filtR.input);
    this.filtR.output.connect(this.merger, 0, 1);
    this.filtR.output.connect(this.fbPP);
    this.fbPP.connect(this.delayL);
    this.merger.connect(this.outPP);

    // Ducking (llave: la voz que entra) y nivel del eco
    this.ducker = new Ducker(ctx, { ms: 25 });
    this.feed.connect(this.ducker.key);
    this.outC.connect(this.ducker.input);
    this.outPP.connect(this.ducker.input);
    this.echo = ctx.createGain();
    this.ducker.output.connect(this.echo);
    this.echo.connect(this.sum);
    this.sum.connect(this.wet);
  }

  apply(p) {
    const time = Math.min(MAX_DELAY, p.time / 1000);
    const fb = Math.min(0.9, p.feedback);
    const pp = !!p.pingpong;
    // Una constante algo más lenta en el tiempo evita saltos (suena como cinta)
    for (const d of [this.delayC, this.delayL, this.delayR]) this.ramp(d.delayTime, time, 0.06);
    for (const f of [this.filtC, this.filtL, this.filtR]) {
      this.ramp(f.hp.frequency, p.lowCut ?? 150);
      this.ramp(f.lp.frequency, p.highCut ?? 5000);
    }
    // Solo suena un modo; el otro se queda sin entrada para no gastar repeticiones
    this.ramp(this.fbC.gain, pp ? 0 : fb);
    this.ramp(this.outC.gain, pp ? 0 : 1);
    this.ramp(this.inPP.gain, pp ? 1 : 0);
    this.ramp(this.fbPP.gain, pp ? fb : 0);
    this.ramp(this.outPP.gain, pp ? 1 : 0);
    if (!pp) this.ramp(this.mono.gain, 1);
    this.ducker.set({ reduction: Math.min(1, Math.max(0, p.duck ?? 0)), threshold: -36 });
    this.ramp(this.echo.gain, p.mix);
  }

  dispose() {
    this.ducker.dispose();
    super.dispose();
  }
}

// Duraciones de nota para sincronizar el eco con el tempo
export const NOTE_VALUES = [
  { id: '1/4', label: '1/4', beats: 1 },
  { id: '1/8.', label: '1/8 con puntillo', beats: 0.75 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/16', label: '1/16', beats: 0.25 },
];

export const noteMs = (bpm, beats) => Math.round((60000 / bpm) * beats);
