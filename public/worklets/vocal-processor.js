// Procesadores de dinámica para voz (AudioWorklet, sin latencia):
//
//  gate-processor     Puerta de ruido: baja el volumen cuando no cantas
//                     (ruido de habitación, respiraciones flojas, sangrado
//                     de los auriculares).
//  deesser-processor  De-esser: comprime solo la banda de las «s» y «ch»
//                     cuando pitan. La señal se parte en (x - agudos) + agudos
//                     y solo se atenúan los agudos, así que sin sibilancia la
//                     salida es idéntica a la entrada.
//
// Parámetros por processorOptions al crear y luego por port.postMessage.
// Ambos mandan { type: 'info', gr } (reducción en dB) para los medidores.

const INFO_EVERY = 0.05;
const dbToLin = (db) => Math.pow(10, db / 20);
const coef = (ms) => (ms <= 0 ? 0 : Math.exp(-1 / ((ms / 1000) * sampleRate)));

class GateProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // threshold (dB), range (dB, cuánto baja cerrada), attack/hold/release (ms), bypass
    this.p = { threshold: -50, range: -40, attack: 2, hold: 60, release: 150, bypass: false };
    Object.assign(this.p, options?.processorOptions ?? {});
    this.port.onmessage = (e) => {
      Object.assign(this.p, e.data);
      this.prepare();
    };
    this.env = 0;
    this.g = 1;
    this.gDb = 0;
    this.holdLeft = 0;
    this.open = false;
    this.detAtt = coef(0.5);
    this.detRel = coef(25);
    this.infoLeft = 0;
    this.prepare();
  }

  // La ganancia se mueve en dB a velocidad constante: attack y release son el
  // tiempo real de pasar de cerrada a abierta y al revés (con una curva
  // exponencial el release tardaba ~4,6 veces lo indicado en cerrar del todo).
  prepare() {
    const p = this.p;
    this.thr = dbToLin(p.threshold);
    this.thrClose = dbToLin(p.threshold - 4); // histéresis: no abre y cierra a cada rato
    this.floorDb = Math.min(0, p.range);
    const span = Math.max(1, -this.floorDb);
    this.attStep = span / Math.max(1, (p.attack / 1000) * sampleRate);
    this.relStep = span / Math.max(1, (p.release / 1000) * sampleRate);
    this.holdSamples = Math.round((p.hold / 1000) * sampleRate);
  }

  process(inputs, outputs) {
    const x = inputs[0]?.[0];
    const y = outputs[0]?.[0];
    if (!y) return true;
    const n = y.length;
    if (!x) {
      y.fill(0);
      return true;
    }
    if (this.p.bypass) {
      y.set(x);
      this.g = 1;
      this.gDb = 0;
    } else {
      for (let i = 0; i < n; i++) {
        const a = Math.abs(x[i]);
        this.env = a > this.env ? a + (this.env - a) * this.detAtt : a + (this.env - a) * this.detRel;
        if (this.env > this.thr) {
          this.open = true;
          this.holdLeft = this.holdSamples;
        } else if (this.env < this.thrClose) {
          if (this.holdLeft > 0) this.holdLeft--;
          else this.open = false;
        }
        const before = this.gDb;
        if (this.open) this.gDb = Math.min(0, this.gDb + this.attStep);
        else this.gDb = Math.max(this.floorDb, this.gDb - this.relStep);
        if (this.gDb !== before) this.g = this.gDb <= -80 ? 0 : Math.pow(10, this.gDb / 20);
        y[i] = x[i] * this.g;
      }
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(y);
    this.infoLeft -= n / sampleRate;
    if (this.infoLeft <= 0) {
      this.infoLeft = INFO_EVERY;
      this.port.postMessage({ type: 'info', gr: 20 * Math.log10(Math.max(1e-6, this.g)), open: this.open });
    }
    return true;
  }
}

class DeesserProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // freq (Hz, inicio de la banda de sibilancia), threshold (dB), amount (dB máx), bypass
    this.p = { freq: 6500, threshold: -28, amount: 8, bypass: false };
    Object.assign(this.p, options?.processorOptions ?? {});
    this.port.onmessage = (e) => {
      Object.assign(this.p, e.data);
      this.prepare();
    };
    this.z1 = 0;
    this.z2 = 0;
    this.s1 = 0;
    this.s2 = 0;
    this.env = 0;
    this.red = 0; // dB de reducción ahora mismo (suavizada)
    this.target = 0;
    this.detAtt = coef(0.3);
    this.detRel = coef(30);
    // Suavizado de la reducción, aplicado cada 16 muestras
    this.att16 = Math.pow(coef(0.5), 16);
    this.rel16 = Math.pow(coef(60), 16);
    this.infoLeft = 0;
    this.prepare();
  }

  // Detector: paso alto de 2.º orden (RBJ) en la banda de las «s».
  prepare() {
    const w0 = (2 * Math.PI * Math.min(this.p.freq, sampleRate * 0.45)) / sampleRate;
    this.cos = Math.cos(w0);
    this.sin = Math.sin(w0);
    const alpha = this.sin / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    this.b0 = (1 + this.cos) / 2 / a0;
    this.b1 = -(1 + this.cos) / a0;
    this.b2 = (1 + this.cos) / 2 / a0;
    this.a1 = (-2 * this.cos) / a0;
    this.a2 = (1 - alpha) / a0;
    this.shelf(this.red);
  }

  // Corrección: shelf de agudos (RBJ, pendiente 1) con ganancia -red dB. Antes
  // se restaba la banda de agudos a la señal, pero el desfase del filtro cerca
  // del corte hacía que apenas bajara (0,3 dB en vez de 8 a 8 kHz). Con 0 dB
  // el shelf es transparente: sin sibilancia, la voz sale idéntica.
  shelf(redDb) {
    const A = Math.pow(10, -redDb / 40);
    const { cos } = this;
    const alpha = this.sin * Math.SQRT1_2;
    const sq = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cos + sq;
    this.c0 = (A * (A + 1 + (A - 1) * cos + sq)) / a0;
    this.c1 = (-2 * A * (A - 1 + (A + 1) * cos)) / a0;
    this.c2 = (A * (A + 1 + (A - 1) * cos - sq)) / a0;
    this.d1 = (2 * (A - 1 - (A + 1) * cos)) / a0;
    this.d2 = (A + 1 - (A - 1) * cos - sq) / a0;
  }

  process(inputs, outputs) {
    const x = inputs[0]?.[0];
    const y = outputs[0]?.[0];
    if (!y) return true;
    const n = y.length;
    if (!x) {
      y.fill(0);
      return true;
    }
    const { threshold, amount, bypass } = this.p;
    const { b0, b1, b2, a1, a2 } = this;
    for (let i = 0; i < n; i++) {
      const xi = x[i];
      const hp = b0 * xi + this.z1;
      this.z1 = b1 * xi - a1 * hp + this.z2;
      this.z2 = b2 * xi - a2 * hp;
      const a = Math.abs(hp);
      this.env = a > this.env ? a + (this.env - a) * this.detAtt : a + (this.env - a) * this.detRel;
      // El objetivo y los coeficientes se recalculan cada 16 muestras (log y pow son caros)
      if ((i & 15) === 0) {
        const over = 20 * Math.log10(this.env + 1e-9) - threshold;
        this.target = bypass ? 0 : Math.min(amount, Math.max(0, over * 0.7));
        const prev = this.red;
        this.red = this.target + (this.red - this.target) * (this.target > this.red ? this.att16 : this.rel16);
        if (this.red < 0.005) this.red = 0;
        if (this.red !== prev) this.shelf(this.red);
      }
      const v = this.c0 * xi + this.s1;
      this.s1 = this.c1 * xi - this.d1 * v + this.s2;
      this.s2 = this.c2 * xi - this.d2 * v;
      y[i] = v;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(y);
    this.infoLeft -= n / sampleRate;
    if (this.infoLeft <= 0) {
      this.infoLeft = INFO_EVERY;
      this.port.postMessage({ type: 'info', gr: -this.red });
    }
    return true;
  }
}

// Compresor (sin latencia, estéreo enlazado). Sustituye al DynamicsCompressor
// del navegador, que gasta mucha CPU y retrasa 6 ms.
//   detector de picos (ataque/release) -> curva con codo suave -> ganancia suavizada
// Parámetros: threshold (dB), ratio, attack (ms), release (ms), knee (dB), makeup (dB), bypass
class CompressorProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.p = { threshold: -20, ratio: 3, attack: 10, release: 200, knee: 10, makeup: 0, bypass: false };
    Object.assign(this.p, options?.processorOptions ?? {});
    this.port.onmessage = (e) => {
      Object.assign(this.p, e.data);
      this.prepare();
    };
    this.env = 0;
    this.g = 1;
    this.target = 1;
    this.smooth = coef(1);
    this.minG = 1;
    this.infoLeft = 0;
    this.prepare();
  }

  prepare() {
    const p = this.p;
    this.att = coef(Math.max(0.1, p.attack));
    this.rel = coef(Math.max(1, p.release));
    this.slope = 1 / Math.max(1, p.ratio) - 1; // negativa
    this.makeup = dbToLin(p.makeup);
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const out = outputs[0];
    if (!out?.length) return true;
    const n = out[0].length;
    if (!input?.length) {
      for (const c of out) c.fill(0);
      return true;
    }
    const chans = out.length;
    const { threshold, knee, bypass } = this.p;
    const half = knee / 2;
    for (let i = 0; i < n; i++) {
      let a = 0;
      for (let c = 0; c < chans; c++) {
        const x = (input[c] ?? input[0])[i];
        const ax = x < 0 ? -x : x;
        if (ax > a) a = ax;
      }
      this.env = a > this.env ? a + (this.env - a) * this.att : a + (this.env - a) * this.rel;
      if ((i & 15) === 0) {
        let gr = 0;
        if (!bypass) {
          const over = 20 * Math.log10(this.env + 1e-9) - threshold;
          if (over > half) gr = this.slope * over;
          else if (knee > 0 && over > -half) gr = (this.slope * (over + half) * (over + half)) / (2 * knee);
        }
        this.target = Math.pow(10, gr / 20);
      }
      this.g = this.target + (this.g - this.target) * this.smooth;
      if (this.g < this.minG) this.minG = this.g;
      const k = bypass ? 1 : this.g * this.makeup;
      for (let c = 0; c < chans; c++) out[c][i] = (input[c] ?? input[0])[i] * k;
    }
    this.infoLeft -= n / sampleRate;
    if (this.infoLeft <= 0) {
      this.infoLeft = INFO_EVERY;
      this.port.postMessage({ type: 'info', gr: 20 * Math.log10(Math.max(1e-6, this.minG)) });
      this.minG = 1;
    }
    return true;
  }
}

registerProcessor('compressor-processor', CompressorProcessor);
registerProcessor('gate-processor', GateProcessor);
registerProcessor('deesser-processor', DeesserProcessor);
