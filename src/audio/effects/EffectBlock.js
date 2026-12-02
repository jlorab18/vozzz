// Clase base de todos los bloques de efecto.
//
//   input ─┬─> dry ─────────────────────────────┬─> output
//          └─> feed -> [procesado del bloque] ─> wet ┘
//
// Ahorro de CPU: con el bloque apagado, «feed» se desconecta de la entrada
// (después del fundido). Sin señal, los nodos del procesado (convolución,
// retardos, filtros) dejan de calcular: un bloque apagado no gasta nada.
// Los bloques conectan su procesado desde this.feed, nunca desde this.input.
//
// El bypass hace un fundido corto entre dry y wet (nada de desconectar nodos,
// que es lo que provoca clics). Los parámetros se mueven con setTargetAtTime
// para que se puedan tocar mientras suena.
//
// Funciona igual con AudioContext (en vivo) y con OfflineAudioContext
// (exportación): en ese caso los valores se fijan directamente.

const TIME_CONSTANT = 0.02;
const BYPASS_TIME_CONSTANT = 0.008;
const UNFEED_AFTER_MS = 200; // tras el fundido a «dry» (≈ 5 constantes de tiempo)

export class EffectBlock {
  constructor(ctx) {
    this.ctx = ctx;
    this.live = typeof AudioContext !== 'undefined' && ctx instanceof AudioContext;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.feed = ctx.createGain();
    this.fed = false;
    this.unfeedTimer = null;
    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.wet.connect(this.output);
    this.dry.gain.value = 0;
    this.bypassed = false;
    this.params = null; // null hasta el primer update()
  }

  // Mueve un AudioParam sin saltos (o lo fija si es el primer valor / exportación)
  ramp(param, value, timeConstant = TIME_CONSTANT) {
    if (!Number.isFinite(value)) return;
    if (!this.params || !this.live) {
      param.value = value;
    } else {
      param.setTargetAtTime(value, this.ctx.currentTime, timeConstant);
    }
  }

  update(params, bypass) {
    const first = !this.params;
    if (first || bypass !== this.bypassed) {
      this.bypassed = bypass;
      if (!bypass) this.setFed(true); // antes del fundido de entrada
      this.ramp(this.dry.gain, bypass ? 1 : 0, BYPASS_TIME_CONSTANT);
      this.ramp(this.wet.gain, bypass ? 0 : 1, BYPASS_TIME_CONSTANT);
      if (bypass) {
        // En directo, cuando el fundido ha terminado; al exportar, ya
        if (this.live && !first) this.unfeedTimer = setTimeout(() => this.setFed(false), UNFEED_AFTER_MS);
        else this.setFed(false);
      }
    }
    const prev = this.params ?? {};
    const changed = first || Object.keys(params).some((k) => params[k] !== prev[k]);
    if (changed) this.apply(params, prev, first);
    this.params = { ...params };
  }

  setFed(on) {
    clearTimeout(this.unfeedTimer);
    this.unfeedTimer = null;
    if (on === this.fed) return;
    this.fed = on;
    if (on) this.input.connect(this.feed);
    else this.input.disconnect(this.feed);
  }

  // Cada bloque aplica aquí sus parámetros
  apply() {}

  dispose() {
    clearTimeout(this.unfeedTimer);
    this.input.disconnect();
    this.output.disconnect();
  }
}

export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));

// En Web Audio, el Q de los filtros paso bajo y paso alto se da en dB (es la
// resonancia), no el Q «de toda la vida». Q.value = 0.707 no es Butterworth:
// deja un pico de +1,2 dB en el corte. qDb(0.707) sí da la curva plana.
export const qDb = (q) => 20 * Math.log10(q);
export const BUTTERWORTH_Q = qDb(Math.SQRT1_2); // ≈ -3,01
