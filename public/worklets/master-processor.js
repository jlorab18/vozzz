// Procesadores del máster (AudioWorklet):
//
//  limiter-processor   Limitador con anticipación de 5 ms, estéreo enlazado.
//                      COPIA EXACTA de LimiterCore (src/audio/master/limiter.js):
//                      los worklets no pueden importar de src. Si cambias uno,
//                      cambia el otro (tests/master.test.js lo comprueba).
//                      Manda { type: 'info', gr } (reducción en dB).
//  loudness-processor  Medidor de sonoridad (LUFS momentáneo, corto plazo e
//                      integrado) y pico. Los coeficientes del filtro K llegan
//                      en processorOptions (kWeighting() de loudness.js).
//                      Manda { type: 'loudness', momentary, shortTerm, integrated, peak }.

const INFO_EVERY = 0.05;

class LimiterCore {
  constructor(sampleRate, channels = 2) {
    this.sr = sampleRate;
    this.L = Math.max(1, Math.round(0.005 * sampleRate));
    this.W = this.L + 1;
    this.channels = channels;
    this.delay = Array.from({ length: channels }, () => new Float64Array(this.L));
    this.dpos = 0;
    this.qv = new Float64Array(this.W + 1);
    this.qi = new Float64Array(this.W + 1);
    this.qh = 0;
    this.qn = 0;
    this.box = new Float64Array(this.W).fill(1);
    this.bpos = 0;
    this.bsum = this.W;
    this.n = 0;
    this.r = 1;
    this.gain = 1;
    this.minGain = 1;
    this.drive = 1;
    this.driveTarget = 1;
    this.setParams({ gain: 0, ceiling: -1, release: 120, bypass: false });
  }

  setParams({ gain = 0, ceiling = -1, release = 120, bypass = false }) {
    this.driveTarget = bypass ? 1 : Math.pow(10, gain / 20);
    this.ceiling = bypass ? 1e9 : Math.pow(10, ceiling / 20);
    this.relA = 1 - Math.exp(-1 / ((Math.max(1, release) / 1000) * this.sr));
    this.driveA = 1 - Math.exp(-1 / (0.02 * this.sr));
  }

  settle() {
    this.drive = this.driveTarget;
  }

  process(inputs, outputs, frames) {
    const { L, W, delay, qv, qi, box, channels } = this;
    const cap = W + 1;
    for (let i = 0; i < frames; i++) {
      this.drive += (this.driveTarget - this.drive) * this.driveA;
      const drive = this.drive;
      let peak = 0;
      const dp = this.dpos;
      for (let c = 0; c < channels; c++) {
        const src = inputs[c] ?? inputs[0];
        const x = src ? src[i] * drive : 0;
        const a = x < 0 ? -x : x;
        if (a > peak) peak = a;
        outputs[c][i] = delay[c][dp];
        delay[c][dp] = x;
      }
      this.dpos = dp + 1 === L ? 0 : dp + 1;

      const need = peak > this.ceiling ? this.ceiling / peak : 1;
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

      const rel = this.r + (1 - this.r) * this.relA;
      this.r = m < rel ? m : rel;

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
        if (y > ceil) y = ceil;
        else if (y < -ceil) y = -ceil;
        outputs[c][i] = y;
      }
    }
  }
}

class LimiterProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.core = new LimiterCore(sampleRate, 2);
    this.core.setParams(options?.processorOptions ?? {});
    this.core.settle();
    this.port.onmessage = (e) => this.core.setParams(e.data);
    this.infoLeft = 0;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out?.length) return true;
    const input = inputs[0] ?? [];
    const frames = out[0].length;
    // Sin entrada conectada: se procesa silencio (vacía el retardo)
    if (!input.length) {
      if (!this.zero || this.zero.length !== frames) this.zero = new Float32Array(frames);
      this.core.process([this.zero, this.zero], [out[0], out[1] ?? out[0]], frames);
    } else {
      this.core.process([input[0], input[1] ?? input[0]], [out[0], out[1] ?? out[0]], frames);
    }
    this.infoLeft -= frames / sampleRate;
    if (this.infoLeft <= 0) {
      this.infoLeft = INFO_EVERY;
      this.port.postMessage({ type: 'info', gr: 20 * Math.log10(Math.max(1e-6, this.core.minGain)) });
      this.core.minGain = 1;
    }
    return true;
  }
}

const toLufs = (e) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);
const ABS_GATE = Math.pow(10, (-70 + 0.691) / 10);

class LoudnessProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { pre, rlb } = options.processorOptions;
    this.pre = pre;
    this.rlb = rlb;
    this.hop = Math.round(sampleRate * 0.1);
    this.state = [new Float64Array(4), new Float64Array(4)];
    this.acc = 0;
    this.count = 0;
    this.sub = new Float64Array(30); // energías de los últimos 30 tramos de 100 ms (3 s)
    this.subPos = 0;
    this.subFilled = 0;
    this.port.onmessage = (e) => {
      if (e.data.type === 'reset') this.reset();
    };
    this.reset();
  }

  reset() {
    this.blocksSum = 0; // suma de bloques por encima de la puerta absoluta
    this.blocksN = 0;
    // Histograma de bloques (0,1 LU) para la puerta relativa sin guardar todo
    this.hist = new Float64Array(1000); // de -70 a +30 LUFS
    this.histE = new Float64Array(1000);
    this.peak = 0;
    this.sub.fill(0);
    this.subFilled = 0;
    this.acc = 0;
    this.count = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input?.length) return true;
    const frames = input[0].length;
    const { pre, rlb } = this;
    for (let i = 0; i < frames; i++) {
      let e = 0;
      for (let c = 0; c < 2; c++) {
        const x = (input[c] ?? input[0])[i];
        const ax = x < 0 ? -x : x;
        if (ax > this.peak) this.peak = ax;
        const s = this.state[c];
        const y = pre.b[0] * x + s[0];
        s[0] = pre.b[1] * x - pre.a[0] * y + s[1];
        s[1] = pre.b[2] * x - pre.a[1] * y;
        const v = y + s[2];
        s[2] = -2 * y - rlb.a[0] * v + s[3];
        s[3] = y - rlb.a[1] * v;
        e += v * v;
      }
      this.acc += e;
      if (++this.count === this.hop) this.endSubBlock();
    }
    return true;
  }

  endSubBlock() {
    this.sub[this.subPos] = this.acc / this.hop;
    this.subPos = (this.subPos + 1) % 30;
    this.subFilled = Math.min(30, this.subFilled + 1);
    this.acc = 0;
    this.count = 0;
    const last = (k) => this.sub[(this.subPos - 1 - k + 60) % 30];
    const momentaryE = this.subFilled >= 4 ? (last(0) + last(1) + last(2) + last(3)) / 4 : 0;
    let stE = 0;
    for (let k = 0; k < this.subFilled; k++) stE += last(k);
    stE = this.subFilled ? stE / this.subFilled : 0;

    if (momentaryE > ABS_GATE) {
      const l = toLufs(momentaryE);
      const bin = Math.max(0, Math.min(999, Math.floor((l + 70) * 10)));
      this.hist[bin]++;
      this.histE[bin] += momentaryE;
      this.blocksSum += momentaryE;
      this.blocksN++;
    }
    let integrated = -Infinity;
    if (this.blocksN) {
      const relGate = (this.blocksSum / this.blocksN) * 0.1;
      const relBin = Math.floor((toLufs(relGate) + 70) * 10);
      let sum = 0;
      let n = 0;
      for (let b = Math.max(0, relBin); b < 1000; b++) {
        sum += this.histE[b];
        n += this.hist[b];
      }
      if (n) integrated = toLufs(sum / n);
    }
    this.port.postMessage({
      type: 'loudness',
      momentary: toLufs(momentaryE),
      shortTerm: toLufs(stE),
      integrated,
      peak: this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity,
    });
  }
}

registerProcessor('limiter-processor', LimiterProcessor);
registerProcessor('loudness-processor', LoudnessProcessor);
