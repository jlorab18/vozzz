// Metrónomo y cuenta atrás.
// Los clics se programan en el reloj del AudioContext con un pequeño margen de
// anticipación (patrón «lookahead»), así quedan clavados con la base aunque el
// hilo principal vaya cargado. Suenan directos a la salida: no pasan por el
// master, no se ven en los medidores ni se exportan.

const STORAGE_KEY = 'vozzz.metronome.v1';
const LOOKAHEAD = 0.12; // segundos que se programan por adelantado
const TICK_MS = 25;

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

export class Metronome {
  constructor(engine) {
    this.engine = engine;
    const saved = load();
    this.state = {
      enabled: saved.enabled ?? false, // suena al reproducir y grabar
      countIn: saved.countIn ?? true, // un compás de cuenta antes de grabar
      volume: saved.volume ?? 0.6,
    };
    this.listeners = new Set();
    this.bpm = 100;
    this.beatsPerBar = 4;
    this.timer = null;
    this.out = null;
    this.runs = []; // tandas de clics programándose (una por vuelta de bucle)
  }

  // true si hay clics programándose
  get run() {
    return this.runs[0] ?? null;
  }

  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  set(patch) {
    this.state = { ...this.state, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      /* sin almacenamiento */
    }
    if (this.out) this.out.gain.value = this.state.volume;
    this.listeners.forEach((fn) => fn());
  }

  setEnabled(on) {
    this.set({ enabled: on });
    // Con la canción sonando, el transporte vuelve a programarlo todo
    // (al apagarlo durante una toma, los clics ya programados se callan solos)
    if (this.engine.transport?.playing) this.engine.reschedule();
    else if (!on) this.stop();
  }

  // when/from: igual que en Transport.play. countInUntil: hasta qué segundo de
  // la línea de tiempo marca aunque el metrónomo esté apagado (cuenta atrás).
  // until: no marcar desde ese segundo (final de la zona de bucle).
  start(when, from, opts = {}) {
    this.stop();
    this.add(when, from, opts);
  }

  // Añade una tanda sin cortar las anteriores (siguiente vuelta del bucle)
  add(when, from, { countInUntil = null, until = Infinity } = {}) {
    if (!this.state.enabled && countInUntil == null) return;
    const ctx = this.engine.ctx;
    if (!this.out) {
      this.out = ctx.createGain();
      this.out.gain.value = this.state.volume;
      this.out.connect(ctx.destination);
    }
    const spb = 60 / this.bpm;
    this.runs.push({ when, from, spb, countInUntil, until, next: Math.ceil(from / spb - 1e-6) });
    this.schedule();
    if (!this.timer) this.timer = setInterval(() => this.schedule(), TICK_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.runs = [];
  }

  schedule() {
    const ctx = this.engine.ctx;
    const horizon = ctx.currentTime + LOOKAHEAD;
    for (const r of this.runs) {
      for (;;) {
        const t = r.next * r.spb; // segundo de la línea de tiempo
        if (t >= r.until - 1e-6) {
          r.done = true;
          break;
        }
        // Los clics van directos a la salida: se retrasan lo mismo que el máster
        const at = r.when + (t - r.from) + this.engine.outputDelay;
        if (at > horizon) break;
        const inCountIn = r.countInUntil != null && t < r.countInUntil - 1e-6;
        if ((this.state.enabled || inCountIn) && at >= ctx.currentTime - 0.005) {
          const beat = ((r.next % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
          this.click(at, beat === 0);
        }
        r.next++;
      }
      // Cuenta atrás terminada y metrónomo apagado: esta tanda ya no marca más
      if (!this.state.enabled && r.countInUntil != null && r.next * r.spb >= r.countInUntil) r.done = true;
    }
    this.runs = this.runs.filter((r) => !r.done);
    if (!this.runs.length) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  click(at, accent) {
    const ctx = this.engine.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1175;
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(accent ? 0.9 : 0.55, at + 0.001);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    osc.connect(env);
    env.connect(this.out);
    osc.start(at);
    osc.stop(at + 0.06);
    osc.onended = () => env.disconnect();
  }
}
