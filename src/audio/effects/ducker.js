// Ducking: baja una señal mientras suena otra (la «llave»).
//   - En el eco: las repeticiones se apartan mientras cantas y salen en los huecos.
//   - En la base: se abre un hueco para la voz (sidechain).
//
// Hecho solo con nodos nativos (sin worklets) para que funcione igual en
// directo y al exportar:
//
//   llave -> |x| (WaveShaper) -> filtro de 1.er orden (envolvente) -> curva ─┐
//                                                                              v
//   input ──────────────────────────────────────────────────────────> vca.gain (1 + reducción) -> output
//
// La curva vale 0 en silencio (el vca queda a 1) y llega a -reducción cuando
// la llave pasa del umbral. Un WaveShaper sin entrada saca silencio, así que
// sin llave no se baja nada.

const ABS_CURVE = (() => {
  const n = 4097;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.abs((i / (n - 1)) * 2 - 1);
  return c;
})();

export class Ducker {
  // ms: constante de tiempo de la envolvente (más corta = suelta antes, más bombeo)
  constructor(ctx, { ms = 40 } = {}) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.vca = ctx.createGain();
    this.key = ctx.createGain();
    this.rect = ctx.createWaveShaper();
    this.rect.curve = ABS_CURVE;
    // Paso bajo de 1.er orden: y = (1 - a)·x + a·y[n-1]. Cae de forma
    // exponencial (sin el «colchón» lento de un biquad) y suelta a tiempo.
    const a = Math.exp(-1 / ((ms / 1000) * ctx.sampleRate));
    this.env = ctx.createIIRFilter([1 - a], [1, -a]);
    this.shape = ctx.createWaveShaper();
    this.amount = -1;
    this.threshold = null;

    this.input.connect(this.vca);
    this.vca.connect(this.output);
    this.key.connect(this.rect);
    this.rect.connect(this.env);
    this.env.connect(this.shape);
    this.shape.connect(this.vca.gain);
    this.set({ reduction: 0 });
  }

  // reduction: 0..1 (0 = no baja, 0,75 = baja a una cuarta parte, ≈ -12 dB)
  // threshold: nivel medio de la llave (dBFS) a partir del cual baja del todo;
  // empieza a bajar 12 dB por debajo
  set({ reduction, threshold = -32 }) {
    if (reduction === this.amount && threshold === this.threshold) return;
    this.amount = reduction;
    this.threshold = threshold;
    const n = 4097;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = Math.abs((i / (n - 1)) * 2 - 1);
      const level = x > 0 ? 20 * Math.log10(x) : -200;
      const t = Math.min(1, Math.max(0, (level - (threshold - 12)) / 12));
      c[i] = -reduction * t * t * (3 - 2 * t); // transición suave
    }
    this.shape.curve = c;
  }

  dispose() {
    this.input.disconnect();
    this.output.disconnect();
    this.key.disconnect();
    this.shape.disconnect();
  }
}

// Reducción (0..1) que corresponde a bajar `db` decibelios
export const dbToReduction = (db) => (db <= 0 ? 0 : 1 - Math.pow(10, -db / 20));
