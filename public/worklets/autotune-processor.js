// Autotune: detecta la nota que cantas y la lleva a la nota más cercana de la
// escala elegida. Corre en el hilo de audio (AudioWorklet), sin librerías.
//
// 1) Detección de tono: algoritmo YIN sobre la señal diezmada x2 (barato y
//    fiable para voz entre 80 y 1000 Hz), cada HOP muestras.
// 2) Corrección: TD-PSOLA. Se toman «granos» de dos periodos con ventana de
//    Hann, sincronizados con el periodo de la voz, y se vuelven a colocar más
//    juntos (sube el tono) o más separados (lo baja). Mantiene el timbre
//    (formantes) mucho mejor que cambiar la velocidad de reproducción.
//
// Tiene una latencia fija (this.latency muestras) que el motor compensa al
// reproducir y exportar. En bypass sale la señal original con la misma
// latencia, así que activar/desactivar no descuadra nada.
//
// Parámetros (processorOptions al crear y luego por port.postMessage):
//   mask: 12 booleanos (notas permitidas, 0 = Do), speed: ms, amount: 0..1,
//   bypass: boolean,
//   curve: Float32Array (opcional) -> modo curva (editor de afinación): en vez de
//     buscar la nota más cercana aplica curve[i] semitonos en la muestra
//     i·curveHop (por defecto 256). Se usa en un OfflineAudioContext.
//   harmony: null | { deg, semis } -> modo armonía: en lugar de afinar, lleva
//     la voz a la nota de la escala `deg` grados por encima (o debajo, si es
//     negativo) de la nota cantada, más `semis` semitonos (p. ej. ±12 = octava).

const MIN_F = 80;
const MAX_F = 1000;
const YIN_THRESHOLD = 0.15;
const GATE = Math.pow(10, -48 / 20); // por debajo: silencio, no se corrige
const HYSTERESIS = 0.62; // semitonos antes de saltar a otra nota
const INFO_EVERY = 0.04; // s entre mensajes a la interfaz
const HOLD_S = 0.12; // s que se mantiene la corrección cuando se pierde el tono
const ONSET_AHEAD = 0.012; // s que se adelanta el análisis en los arranques

class AutotuneProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const sr = sampleRate;
    this.Tmax = Math.ceil(sr / MIN_F);
    // Un grano de salida en s lee la entrada en [s - latencia ± 1,5 periodos]
    // y se coloca hasta un periodo por delante: hacen falta 2,5 periodos + margen.
    this.latency = Math.ceil(2.5 * this.Tmax) + 160;
    this.N = 1 << Math.ceil(Math.log2(this.latency * 4 + 8192));
    this.M = this.N - 1;
    this.inBuf = new Float32Array(this.N);
    this.outBuf = new Float32Array(this.N);
    this.w = 0; // muestras recibidas (también reloj de salida)

    // Detección (señal diezmada x2)
    this.dsr = sr / 2;
    this.W = Math.round(this.dsr * 0.02);
    this.dTmax = Math.ceil(this.dsr / MIN_F);
    this.dTmin = Math.floor(this.dsr / MAX_F);
    this.frame = new Float32Array(this.W + this.dTmax + 1);
    this.diff = new Float32Array(this.dTmax + 1);
    this.HOP = 256;
    this.nextDetect = this.HOP;

    // Historial de tono: { t (centro del análisis), T (periodo), shift, voiced }
    this.H = 128;
    this.hT = new Float64Array(this.H);
    this.hPer = new Float32Array(this.H);
    this.hShift = new Float32Array(this.H);
    this.hVoiced = new Uint8Array(this.H);
    this.hCount = 0;

    // Síntesis PSOLA
    this.Tdefault = sr / 200;
    this.sMark = this.latency; // próximo grano de salida (muestra absoluta)
    this.aMark = 0; // marca de análisis (muestra absoluta)

    // Estado de corrección
    this.shift = 0; // semitonos aplicados ahora mismo (suavizado)
    this.target = null; // nota MIDI objetivo
    this.lastMidi = 0;
    this.voiced = false;
    this.wet = 0; // fundido entre señal original (0) y corregida (1)
    this.wetStep = 1 / (0.012 * sr);
    this.infoCountdown = 0;
    this.unvoicedHops = 0;
    this.lastPeriod = 0;
    this.holdHops = Math.round((HOLD_S * sr) / this.HOP);

    this.params = { mask: new Array(12).fill(true), speed: 40, amount: 1, bypass: true };
    Object.assign(this.params, options?.processorOptions ?? {});
    this.wet = this.params.bypass ? 0 : 1;
    this.port.onmessage = (e) => Object.assign(this.params, e.data);
    this.port.postMessage({ type: 'latency', samples: this.latency });
  }

  // ---------- Detección ----------
  // El análisis usa las muestras más recientes (la ventana termina en this.w):
  // así el tono de cada instante se conoce antes de que suene, gracias a la
  // latencia, y los arranques de frase salen afinados desde el principio.
  detect() {
    const { inBuf, M, frame, diff, W, dTmax, dTmin } = this;
    const len = W + dTmax + 1;
    const start = this.w - 2 * len;
    // Diezmado x2 con un filtro [1 2 1]/4 (menos aliasing que la media simple)
    let prev = inBuf[(start - 1) & M];
    let energy = 0;
    for (let i = 0; i < len; i++) {
      const a = inBuf[(start + 2 * i) & M];
      const b = inBuf[(start + 2 * i + 1) & M];
      const v = 0.25 * prev + 0.5 * a + 0.25 * b;
      prev = b;
      frame[i] = v;
    }
    const base = len - W; // la ventana de análisis es frame[base .. len)
    for (let j = base; j < len; j++) energy += frame[j] * frame[j];
    // Centro aproximado de lo analizado (muestra original). Se usa un retardo
    // fijo para que los centros avancen siempre en orden.
    const center = this.w - W - (dTmax >> 1);
    const rms = Math.sqrt(energy / W);
    let period = 0;

    if (rms > GATE) {
      // Diferencia acumulada normalizada (YIN)
      diff[0] = 1;
      let running = 0;
      let found = -1;
      for (let tau = 1; tau <= dTmax; tau++) {
        let d = 0;
        for (let j = base; j < len; j++) {
          const x = frame[j] - frame[j - tau];
          d += x * x;
        }
        running += d;
        diff[tau] = running > 0 ? (d * tau) / running : 1;
        if (found < 0 && tau > dTmin && diff[tau - 1] < YIN_THRESHOLD && diff[tau - 1] <= diff[tau]) {
          found = tau - 1;
          break;
        }
      }
      if (found > dTmin) {
        // Interpolación parabólica para afinar el periodo
        const a = diff[found - 1];
        const b = diff[found];
        const c = diff[found + 1] ?? b;
        const den = a - 2 * b + c;
        const tauF = found + (den !== 0 ? (0.5 * (a - c)) / den : 0);
        period = 2 * tauF; // en muestras originales
      }
    }

    const p = this.params;
    const coef = p.speed <= 0 ? 1 : 1 - Math.exp(-this.HOP / ((p.speed / 1000) * sampleRate));
    if (period > 0 && !p.bypass) {
      const f = sampleRate / period;
      const midi = 69 + 12 * Math.log2(f / 440);
      this.lastMidi = midi;
      this.voiced = true;
      this.unvoicedHops = 0;
      this.lastPeriod = period;
      const allowed = (m) => p.mask[((m % 12) + 12) % 12];
      if (this.target === null || !allowed(this.target) || Math.abs(midi - this.target) > HYSTERESIS) {
        // Nota permitida más cercana
        const r = Math.round(midi);
        let best = null;
        for (let k = 0; k <= 6 && best === null; k++) {
          const cands = k === 0 ? [r] : [r - k, r + k].sort((x, y) => Math.abs(midi - x) - Math.abs(midi - y));
          for (const m of cands) if (allowed(m)) { best = m; break; }
        }
        this.target = best ?? r;
      }
      let desired = (this.target - midi) * p.amount;
      if (p.harmony) {
        // Armonía: la nota de la escala que está `deg` grados por encima/debajo
        // de la nota cantada (ya corregida), más `semis` semitonos (octavas)
        let h = this.target;
        const dir = Math.sign(p.harmony.deg ?? 0);
        for (let left = Math.abs(p.harmony.deg ?? 0), guard = 0; left > 0 && guard < 48; guard++) {
          h += dir;
          if (allowed(h)) left--;
        }
        h += p.harmony.semis ?? 0;
        desired = h - midi;
      }
      this.shift += (desired - this.shift) * coef;
    } else if (!p.bypass && this.lastPeriod > 0 && ++this.unvoicedHops <= this.holdHops) {
      // Hueco corto (consonante, final de frase, respiración): se mantienen la
      // corrección y el periodo de la última nota. Soltarlos de golpe dejaba
      // desafinada la cola de cada frase y hacía «temblar» la nota al volver.
      this.voiced = false;
      if (p.curve) this.shift = this.curveAt(center);
      this.pushHistory(center, 0, this.shift, this.lastPeriod);
      return;
    } else {
      this.lastPeriod = 0;
      this.voiced = false;
      this.target = null;
      this.shift += (0 - this.shift) * Math.max(coef, 0.35);
    }

    // Modo curva (editor de afinación): la corrección la dicta la curva
    if (p.curve) this.shift = this.curveAt(center);
    this.pushHistory(center, period, this.shift);
  }

  // Semitonos de la curva en la muestra t (interpolada; curveHop muestras por punto)
  curveAt(t) {
    const c = this.params.curve;
    const x = Math.max(0, t / (this.params.curveHop ?? 256));
    const i = Math.floor(x);
    if (i >= c.length - 1) return c[c.length - 1] ?? 0;
    return c[i] + (c[i + 1] - c[i]) * (x - i);
  }

  // grainPeriod: periodo para colocar los granos aunque no haya tono claro
  // (cola de una nota); por defecto, el detectado
  pushHistory(center, period, shift, grainPeriod = period) {
    const h = this.hCount % this.H;
    this.hT[h] = center;
    this.hPer[h] = grainPeriod;
    this.hShift[h] = shift;
    this.hVoiced[h] = period > 0 ? 1 : 0;
    this.hCount++;
  }

  // Tono y corrección vigentes en la muestra t (la entrada más reciente con centro <= t)
  // En un arranque (sin tono en t, con tono justo después) se usa ya el análisis
  // siguiente: la primera sílaba sale afinada en lugar de entrar desafinada.
  lookup(t) {
    const n = Math.min(this.hCount, this.H);
    for (let k = 1; k <= n; k++) {
      const h = (this.hCount - k) % this.H;
      if (this.hT[h] <= t) {
        if (!this.hVoiced[h] && k > 1) {
          const next = (h + 1) % this.H;
          if (this.hVoiced[next] && this.hT[next] - t <= ONSET_AHEAD * sampleRate) return next;
        }
        return h;
      }
    }
    return n ? (this.hCount - n) % this.H : -1;
  }

  // ---------- Síntesis ----------
  // from: primera muestra de salida que aún no ha sonado. Nada se escribe antes:
  // el búfer es circular y lo escrito en el pasado sonaría una vuelta después.
  placeGrains(from, until) {
    const { inBuf, outBuf, M } = this;
    for (;;) {
      const tau = this.sMark - this.latency; // instante de entrada que toca
      const h = this.lookup(tau);
      const voiced = h >= 0 && this.hVoiced[h] === 1;
      const T = h >= 0 && this.hPer[h] > 0 ? this.hPer[h] : this.Tdefault;
      if (this.sMark - T >= until) break; // este grano aún no suena en este bloque
      const shift = h >= 0 ? this.hShift[h] : 0;
      const ratio = Math.pow(2, shift / 12);

      // Marcas de análisis: avanzan de periodo en periodo hasta la más cercana
      while (this.aMark + T * 0.5 < tau) this.aMark += T;
      if (this.aMark - tau > T) this.aMark = tau; // tras un salto grande
      const a = Math.round(this.aMark);
      const s = Math.round(this.sMark);
      const Ti = Math.max(2, Math.round(T));
      const Tout = T / ratio;
      // La suma de ventanas separadas Tout vale T/Tout. En modo armonía, las
      // partes sin tono (consonantes, aire) se bajan: si no, se duplicarían.
      const gain = (Tout / T) * (this.params.harmony && !voiced ? 0.15 : 1);
      const k = Math.PI / Ti;
      for (let i = Math.max(-Ti, from - s); i < Ti; i++) {
        const win = 0.5 + 0.5 * Math.cos(k * i); // Hann centrada en 0
        outBuf[(s + i) & M] += inBuf[(a + i) & M] * win * gain;
      }
      this.sMark += Tout;
    }
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    const n = output.length;
    const { inBuf, outBuf, M } = this;
    const w0 = this.w;

    for (let i = 0; i < n; i++) inBuf[(w0 + i) & M] = input ? input[i] : 0;
    this.w += n;

    // Detectar solo si hace falta (en bypass no gasta CPU)
    while (this.w >= this.nextDetect) {
      if (!this.params.bypass) this.detect();
      else {
        this.shift = 0;
        this.target = null;
        this.voiced = false;
        this.pushHistory(this.w - this.HOP, 0, 0);
      }
      this.nextDetect += this.HOP;
    }

    const goal = this.params.bypass ? 0 : 1;
    if (goal === 0 && this.wet === 0) {
      // Bypass ya fundido: sale la original con la misma latencia y no se
      // calculan granos (no gasta CPU). Las marcas siguen al reloj para poder
      // volver a corregir en cuanto se active.
      for (let i = 0; i < n; i++) {
        const t = w0 + i;
        output[i] = inBuf[(t - this.latency) & M];
        outBuf[t & M] = 0;
      }
      this.sMark = Math.max(this.sMark, w0 + n);
      this.aMark = this.sMark - this.latency;
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(output);
      return true;
    }

    this.placeGrains(w0, w0 + n);

    for (let i = 0; i < n; i++) {
      const t = w0 + i;
      if (this.wet !== goal) {
        this.wet = goal > this.wet ? Math.min(goal, this.wet + this.wetStep) : Math.max(goal, this.wet - this.wetStep);
      }
      const dry = inBuf[(t - this.latency) & M];
      const wet = outBuf[t & M];
      outBuf[t & M] = 0;
      output[i] = this.wet === 0 ? dry : this.wet === 1 ? wet : dry + (wet - dry) * this.wet;
    }
    // Copiar a los demás canales de salida si los hubiera
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(output);

    // Información para la interfaz (nota detectada y destino)
    this.infoCountdown -= n / sampleRate;
    if (this.infoCountdown <= 0) {
      this.infoCountdown = INFO_EVERY;
      this.port.postMessage({
        type: 'info',
        voiced: this.voiced,
        midi: this.lastMidi,
        target: this.target,
        shift: this.shift,
      });
    }
    return true;
  }
}

registerProcessor('autotune-processor', AutotuneProcessor);
