// EQ: corte de graves (high-pass) + graves (shelf) + medios (campana) + agudos
// (shelf) + tres campanas de corrección (b1…b3) para quitar barro, caja,
// nasalidad, dureza o una resonancia concreta (las usa la EQ inteligente).
// Parámetros: lowCut (Hz), low (dB), mid (dB), midFreq (Hz), high (dB),
//             bNFreq (Hz), bNGain (dB), bNQ  (N = 1, 2, 3)

import { BUTTERWORTH_Q, EffectBlock } from './EffectBlock.js';

export const LOW_SHELF_HZ = 180;
export const HIGH_SHELF_HZ = 7000;
const MID_Q = 1.0;
export const EQ_BANDS = ['b1', 'b2', 'b3'];

function createFilters(ctx) {
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.Q.value = BUTTERWORTH_Q; // corte limpio, sin «bulto» de graves
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = LOW_SHELF_HZ;
  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.Q.value = MID_Q;
  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = HIGH_SHELF_HZ;
  const bands = EQ_BANDS.map(() => {
    const f = ctx.createBiquadFilter();
    f.type = 'peaking';
    f.gain.value = 0;
    return f;
  });
  return { hp, low, mid, high, bands };
}

const all = (f) => [f.hp, f.low, f.mid, ...f.bands, f.high];

function setValues(f, p, set) {
  set(f.hp.frequency, p.lowCut);
  set(f.low.gain, p.low);
  set(f.mid.frequency, p.midFreq);
  set(f.mid.gain, p.mid);
  set(f.high.gain, p.high);
  EQ_BANDS.forEach((b, i) => {
    set(f.bands[i].frequency, p[`${b}Freq`] ?? 1000);
    set(f.bands[i].gain, p[`${b}Gain`] ?? 0);
    set(f.bands[i].Q, p[`${b}Q`] ?? 1.4);
  });
}

export class EqBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.f = createFilters(ctx);
    const chain = all(this.f);
    this.feed.connect(chain[0]);
    for (let i = 1; i < chain.length; i++) chain[i - 1].connect(chain[i]);
    chain.at(-1).connect(this.wet);
  }

  apply(p) {
    setValues(this.f, p, (param, v) => this.ramp(param, v));
  }
}

// Curva de respuesta (dB) para dibujarla en el panel. Usa filtros en un
// contexto offline mínimo para calcularla al instante con los valores dados.
let curveCtx = null;
let curveFilters = null;

export function eqResponse(p, freqs) {
  if (!curveCtx) {
    curveCtx = new OfflineAudioContext(1, 1, 48000);
    curveFilters = createFilters(curveCtx);
  }
  setValues(curveFilters, p, (param, v) => {
    if (Number.isFinite(v)) param.value = v;
  });
  const mag = new Float32Array(freqs.length);
  const phase = new Float32Array(freqs.length);
  const total = new Float32Array(freqs.length).fill(1);
  for (const f of all(curveFilters)) {
    f.getFrequencyResponse(freqs, mag, phase);
    for (let i = 0; i < freqs.length; i++) total[i] *= mag[i];
  }
  return Array.from(total, (m) => 20 * Math.log10(Math.max(m, 1e-6)));
}
