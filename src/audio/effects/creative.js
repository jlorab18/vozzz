// Efectos creativos de la voz (pestaña «Creativos»): chorus, distorsión y radio.

import { EffectBlock, dbToGain, qDb } from './EffectBlock.js';

// ---------- Chorus ----------
// Dos copias con un retardo corto que oscila (LFO), una a cada lado y en
// contrafase: la voz brilla y se ensancha con un vaivén suave, muy R&B.
//
//   input ─┬───────────────────────────────────────────────┬─> wet
//          ├─> retardo (LFO) -> pan izquierda -> mezcla ───┤
//          └─> retardo (LFO invertido) -> pan derecha -> ──┘
//
// Parámetros: rate (Hz), depth (0..1), mix (0..1), width (0..1)
const CHORUS_BASE = 0.012; // s
const CHORUS_DEPTH = 0.006; // s de oscilación con depth = 1

export class ChorusBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.sum = ctx.createGain();
    this.feed.connect(this.sum);
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.voices = [1, -1].map((sign) => {
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = CHORUS_BASE;
      const depth = ctx.createGain();
      this.lfo.connect(depth);
      depth.connect(delay.delayTime);
      const panner = ctx.createStereoPanner();
      const level = ctx.createGain();
      this.feed.connect(delay);
      delay.connect(panner);
      panner.connect(level);
      level.connect(this.sum);
      return { sign, delay, depth, panner, level };
    });
    this.lfo.start();
    this.sum.connect(this.wet);
  }

  apply(p) {
    this.ramp(this.lfo.frequency, p.rate);
    for (const v of this.voices) {
      this.ramp(v.depth.gain, v.sign * p.depth * CHORUS_DEPTH * 0.5);
      this.ramp(v.panner.pan, -v.sign * p.width);
      this.ramp(v.level.gain, p.mix * 0.7);
    }
  }

  dispose() {
    this.lfo.stop();
    super.dispose();
  }
}

// ---------- Distorsión ----------
// Mucho más fuerte que la saturación: voz rota, agresiva, de altavoz reventado.
// Recorte duro con codo suave y algo de asimetría, en paralelo con la limpia.
//
//   input ─┬─> limpia (1 - mezcla) ──────────────────────────────────┬─> salida -> wet
//          └─> drive -> WaveShaper (x4) -> corte DC -> tono -> mezcla ┘
//
// Parámetros: drive (dB), tone (Hz), mix (0..1), output (dB)
function hardCurve(n = 4096) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 6;
    const y = x >= 0 ? Math.tanh(x * 1.4) : Math.tanh(x * 1.1) * 0.9;
    c[i] = Math.max(-0.95, Math.min(0.95, y));
  }
  return c;
}
let sharedHard = null;

export class DistortionBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.clean = ctx.createGain();
    this.drive = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = sharedHard ??= hardCurve();
    this.shaper.oversample = '4x';
    this.dc = ctx.createBiquadFilter();
    this.dc.type = 'highpass';
    this.dc.frequency.value = 40;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = qDb(0.6);
    this.level = ctx.createGain();
    this.out = ctx.createGain();
    this.feed.connect(this.clean);
    this.clean.connect(this.out);
    this.feed.connect(this.drive);
    this.drive.connect(this.shaper);
    this.shaper.connect(this.dc);
    this.dc.connect(this.tone);
    this.tone.connect(this.level);
    this.level.connect(this.out);
    this.out.connect(this.wet);
  }

  apply(p) {
    const drive = dbToGain(p.drive);
    this.ramp(this.drive.gain, drive / 6);
    // La señal distorsionada sale casi a tope: se baja para igualar volumen
    this.ramp(this.level.gain, p.mix * 0.35);
    this.ramp(this.clean.gain, 1 - p.mix);
    this.ramp(this.tone.frequency, p.tone);
    this.ramp(this.out.gain, dbToGain(p.output));
  }
}

// ---------- Radio / teléfono ----------
// Solo deja pasar una banda de medios, con un poco de resonancia y suciedad:
// la voz «de walkie-talkie» de intros, puentes y ad-libs.
//
//   input ─┬─> limpia (1 - mezcla) ────────────────────────────────────────┬─> wet
//          └─> paso alto -> paso bajo -> pico -> crunch -> nivel -> mezcla ┘
//
// Parámetros: center (Hz, centro de la banda), width (0..1), drive (0..1), mix (0..1)
function crunchCurve(n = 2048) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * 3) / Math.tanh(3);
  }
  return c;
}
let sharedCrunch = null;

export class RadioBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.clean = ctx.createGain();
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.peak = ctx.createBiquadFilter();
    this.peak.type = 'peaking';
    this.peak.gain.value = 6;
    this.peak.Q.value = 1.2;
    this.pre = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = sharedCrunch ??= crunchCurve();
    this.shaper.oversample = '2x';
    this.level = ctx.createGain();
    this.out = ctx.createGain();
    this.feed.connect(this.clean);
    this.clean.connect(this.out);
    this.feed.connect(this.hp);
    this.hp.connect(this.lp);
    this.lp.connect(this.peak);
    this.peak.connect(this.pre);
    this.pre.connect(this.shaper);
    this.shaper.connect(this.level);
    this.level.connect(this.out);
    this.out.connect(this.wet);
  }

  apply(p) {
    // width 0 = banda estrechísima (teléfono viejo), 1 = radio más abierta
    const span = 0.6 + p.width * 1.6; // octavas a cada lado del centro
    const lo = Math.max(150, p.center / Math.pow(2, span));
    const hi = Math.min(9000, p.center * Math.pow(2, span));
    this.ramp(this.hp.frequency, lo);
    this.ramp(this.lp.frequency, hi);
    this.ramp(this.hp.Q, 0.9 + (1 - p.width) * 1.5);
    this.ramp(this.lp.Q, 0.9 + (1 - p.width) * 1.5);
    this.ramp(this.peak.frequency, p.center);
    // drive 0: limpio; 1: muy sucio. El nivel deja el centro de la banda a
    // 0 dB: compensa el empuje (pre × pendiente de la curva ≈ 3) y el pico de +6 dB
    const pre = 0.3 + p.drive * 3;
    this.ramp(this.pre.gain, pre);
    // (×0,8: con ×0,4 la voz bajaba 12 dB al activar la radio)
    this.ramp(this.level.gain, (p.mix * 0.8) / Math.pow(pre * 3, 0.85));
    this.ramp(this.clean.gain, 1 - p.mix);
  }
}
