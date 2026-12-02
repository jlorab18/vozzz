// Saturación: calidez y presencia, como pasar la voz por una cinta o un
// previo a válvulas. Se mezcla en paralelo con la señal limpia.
//
//   input ─┬─> limpia (1 - mezcla) ───────────────────────────────────┬─> salida -> wet
//          └─> drive -> WaveShaper (tanh, x4) -> corte DC -> tono -> mezcla ┘
//
// La curva es ligeramente asimétrica: añade armónicos pares, que suenan cálidos.
// Parámetros: drive (dB), mix (0..1), tone (Hz, filtro paso bajo), output (dB)

import { EffectBlock, dbToGain, qDb } from './EffectBlock.js';

const ASYM = 0.12;
const CURVE_SCALE = 4; // la curva cubre ±4 de entrada (el drive se reparte)

function makeCurve(n = 4096) {
  const curve = new Float32Array(n);
  const off = Math.tanh(ASYM);
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1;
    curve[i] = (Math.tanh(CURVE_SCALE * u + ASYM) - off) / Math.tanh(CURVE_SCALE);
  }
  return curve;
}
let sharedCurve = null;

export class SaturationBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.clean = ctx.createGain();
    this.drive = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = sharedCurve ??= makeCurve();
    this.shaper.oversample = '4x'; // evita el aliasing (agudos «sucios»)
    this.dc = ctx.createBiquadFilter();
    this.dc.type = 'highpass';
    this.dc.frequency.value = 25;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = qDb(0.5);
    this.satLevel = ctx.createGain();
    this.out = ctx.createGain();

    this.feed.connect(this.clean);
    this.clean.connect(this.out);
    this.feed.connect(this.drive);
    this.drive.connect(this.shaper);
    this.shaper.connect(this.dc);
    this.dc.connect(this.tone);
    this.tone.connect(this.satLevel);
    this.satLevel.connect(this.out);
    this.out.connect(this.wet);
  }

  apply(p) {
    const drive = dbToGain(p.drive);
    // Pequeñas señales: tanh(4u)/tanh(4) ≈ 4u -> repartir el drive entre la curva
    this.ramp(this.drive.gain, drive / CURVE_SCALE);
    // Compensación aproximada del volumen que añade el drive
    const makeup = 1 / Math.pow(drive, 0.75);
    this.ramp(this.satLevel.gain, p.mix * makeup);
    this.ramp(this.clean.gain, 1 - p.mix);
    this.ramp(this.tone.frequency, p.tone);
    this.ramp(this.out.gain, dbToGain(p.output));
  }
}
