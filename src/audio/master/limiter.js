// Limitador del máster con anticipación (lookahead), enlazado en estéreo.
//
// Garantía: ninguna muestra supera el techo. Cómo:
//   1. Ganancia necesaria por muestra: g = min(1, techo / pico)
//   2. Mínimo de g en una ventana de W = L + 1 muestras (mantiene la bajada)
//   3. Recuperación (release) exponencial, nunca por encima del mínimo
//   4. Media móvil de W muestras: la bajada empieza L muestras antes del pico
//   5. El audio sale retrasado L muestras
// Cada muestra retrasada x[n-L] recibe la media de W valores que, todos, ya
// incluyen su propia ganancia necesaria, así que la media nunca la supera.
//
// ESTE MISMO ALGORITMO está copiado en public/worklets/master-processor.js
// (los worklets no pueden importar de src). tests/master.test.js comprueba que
// los dos dan exactamente lo mismo.

export const LOOKAHEAD_SECONDS = 0.005;

export const limiterLatencySamples = (sr) => Math.max(1, Math.round(LOOKAHEAD_SECONDS * sr));

export class LimiterCore {
  constructor(sampleRate, channels = 2) {
    this.sr = sampleRate;
    this.L = limiterLatencySamples(sampleRate);
    this.W = this.L + 1;
    this.channels = channels;
    this.delay = Array.from({ length: channels }, () => new Float64Array(this.L));
    this.dpos = 0;
    // Mínimo deslizante (cola monótona en anillo)
    this.qv = new Float64Array(this.W + 1);
    this.qi = new Float64Array(this.W + 1);
    this.qh = 0;
    this.qn = 0;
    // Media móvil
    this.box = new Float64Array(this.W).fill(1);
    this.bpos = 0;
    this.bsum = this.W;
    this.n = 0;
    this.r = 1;
    this.gain = 1; // ganancia aplicada a la última muestra
    this.minGain = 1; // la menor desde la última lectura (medidor); se pone a 1 al leerla
    this.drive = 1;
    this.driveTarget = 1;
    this.setParams({ gain: 0, ceiling: -1, release: 120, bypass: false });
  }

  // gain: dB de empuje antes del limitador; ceiling: dBFS; release: ms
  setParams({ gain = 0, ceiling = -1, release = 120, bypass = false }) {
    this.driveTarget = bypass ? 1 : Math.pow(10, gain / 20);
    this.ceiling = bypass ? 1e9 : Math.pow(10, ceiling / 20);
    this.relA = 1 - Math.exp(-1 / ((Math.max(1, release) / 1000) * this.sr));
    this.driveA = 1 - Math.exp(-1 / (0.02 * this.sr));
  }

  // Fija el empuje sin rampa (al empezar a renderizar)
  settle() {
    this.drive = this.driveTarget;
  }

  // inputs/outputs: arrays de canales (Float32Array) de la misma longitud
  process(inputs, outputs, frames) {
    const { L, W, delay, qv, qi, box, channels } = this;
    const cap = W + 1;
    for (let i = 0; i < frames; i++) {
      this.drive += (this.driveTarget - this.drive) * this.driveA;
      const drive = this.drive;
      // Pico enlazado de la muestra que entra (con el empuje ya aplicado)
      let peak = 0;
      const dp = this.dpos;
      for (let c = 0; c < channels; c++) {
        const src = inputs[c] ?? inputs[0];
        const x = src ? src[i] * drive : 0;
        const a = x < 0 ? -x : x;
        if (a > peak) peak = a;
        // Sale la muestra de hace L y entra la nueva
        outputs[c][i] = delay[c][dp];
        delay[c][dp] = x;
      }
      this.dpos = dp + 1 === L ? 0 : dp + 1;

      const need = peak > this.ceiling ? this.ceiling / peak : 1;
      // Mínimo de la ventana [n-W+1, n]
      const n = this.n++;
      while (this.qn > 0) {
        const back = (this.qh + this.qn - 1) % cap;
        if (qv[back] >= need) this.qn--;
        else break;
      }
      const tail = (this.qh + this.qn) % cap;
      qv[tail] = need;
      qi[tail] = n;
      this.qn++;
      if (qi[this.qh] <= n - W) {
        this.qh = (this.qh + 1) % cap;
        this.qn--;
      }
      const m = qv[this.qh];

      // Recuperación hacia 1, sin pasar del mínimo
      const rel = this.r + (1 - this.r) * this.relA;
      this.r = m < rel ? m : rel;

      // Media móvil de W valores
      this.bsum += this.r - box[this.bpos];
      box[this.bpos] = this.r;
      this.bpos = this.bpos + 1 === W ? 0 : this.bpos + 1;
      if ((n & 4095) === 0) {
        let s = 0;
        for (let k = 0; k < W; k++) s += box[k];
        this.bsum = s;
      }
      let g = this.bsum / W;
      if (g > 1) g = 1;
      this.gain = g;
      if (g < this.minGain) this.minGain = g;

      const ceil = this.ceiling;
      for (let c = 0; c < channels; c++) {
        let y = outputs[c][i] * g;
        // Red de seguridad para errores de redondeo
        if (y > ceil) y = ceil;
        else if (y < -ceil) y = -ceil;
        outputs[c][i] = y;
      }
    }
  }
}

/**
 * Limita un audio entero (exportación y «Igualar volumen»). Devuelve canales
 * nuevos ya alineados (sin el retraso del lookahead) y la máxima reducción.
 */
export function limitChannels(channels, sampleRate, params) {
  const core = new LimiterCore(sampleRate, channels.length);
  core.setParams(params);
  core.settle();
  const len = channels[0].length;
  const L = core.L;
  const out = channels.map(() => new Float32Array(len));
  const BLOCK = 4096;
  const tmpIn = channels.map(() => new Float32Array(BLOCK));
  const tmpOut = channels.map(() => new Float32Array(BLOCK));
  let minGain = 1;
  // Se procesan len + L muestras (las últimas L, ceros) y se descartan las L primeras
  for (let pos = 0; pos < len + L; pos += BLOCK) {
    const frames = Math.min(BLOCK, len + L - pos);
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c];
      const t = tmpIn[c];
      for (let i = 0; i < frames; i++) {
        const k = pos + i;
        t[i] = k < len ? src[k] : 0;
      }
    }
    core.process(tmpIn, tmpOut, frames);
    if (core.minGain < minGain) minGain = core.minGain;
    for (let c = 0; c < channels.length; c++) {
      const o = out[c];
      const t = tmpOut[c];
      for (let i = 0; i < frames; i++) {
        const k = pos + i - L;
        if (k >= 0 && k < len) o[k] = t[i];
      }
    }
  }
  return { channels: out, minGain };
}
