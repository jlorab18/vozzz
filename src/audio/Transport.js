// Transporte: arranca todos los clips sincronizados en el mismo instante del
// reloj del AudioContext y calcula la posición que se está oyendo.
//
// Bucle: si hay zona activa y se empieza antes de su final, se programa el
// tramo hasta el final de la zona y, por adelantado, cada vuelta siguiente
// (inicio -> final) en el reloj de audio: sin huecos entre vueltas.
//
// Tiempo «desenrollado»: startPos + segundos transcurridos, sin dar la vuelta.
// La grabación lo usa para saber qué instante corresponde a cada muestra.

import { scheduleClip } from './clipPlayback.js';

const START_DELAY = 0.03; // margen para programar todas las fuentes a la vez
const LOOP_AHEAD = 0.35; // s de antelación con que se programa la vuelta siguiente
const LOOP_TICK_MS = 50;
const MIN_LOOP = 0.25;

export class Transport {
  constructor(engine) {
    this.engine = engine;
    this.playing = false;
    this.startTime = 0; // ctx.currentTime en el que empieza a sonar startPos
    this.startPos = 0; // segundos en la línea de tiempo (negativo = cuenta atrás)
    this.voices = [];
    this.loop = null; // { start, end, nextWhen } mientras suena en bucle
    this.loopTimer = null;
  }

  // Programa los clips del tramo [from, until) para que `from` suene en `when`
  scheduleSegment(from, when, until) {
    const ctx = this.engine.ctx;
    for (const graph of this.engine.graphs.values()) {
      // Compensar la latencia de la cadena (autotune): lo que debe sonar en
      // `when` se alimenta `lat` antes. Si ese momento ya pasó (play
      // inmediato), se salta en su lugar el primer trocito del audio.
      const lat = graph.latency;
      const early = when - lat >= ctx.currentTime + 0.005;
      const f = early ? from : from + lat;
      const w = early ? when - lat : when;
      for (const clip of graph.clips) {
        const v = scheduleClip(ctx, clip.buffer, clip, graph.input, f, w, until);
        if (v) {
          this.voices.push(v);
          v.src.onended = () => {
            v.gain.disconnect();
            this.voices = this.voices.filter((x) => x !== v);
          };
        }
      }
    }
  }

  // opts.countInUntil: el metrónomo marca hasta ese segundo aunque esté apagado
  play(from = 0, opts = {}) {
    this.stopSources();
    const ctx = this.engine.ctx;
    const when = ctx.currentTime + START_DELAY;
    const zone = this.engine.loop;
    const looping = zone && zone.end - zone.start >= MIN_LOOP && from < zone.end;

    if (looping) {
      this.scheduleSegment(from, when, zone.end);
      this.engine.metronome.start(when, from, { ...opts, until: zone.end });
      this.loop = { start: zone.start, end: zone.end, nextWhen: when + (zone.end - from) };
      this.loopTimer = setInterval(() => this.feedLoop(), LOOP_TICK_MS);
      this.feedLoop();
    } else {
      this.scheduleSegment(from, when, Infinity);
      this.engine.metronome.start(when, from, opts);
    }

    this.startTime = when;
    this.startPos = from;
    this.playing = true;
    // A/B con la referencia (Reference Studio): suena desde el mismo punto
    // (lo que entra al máster sale outputDelay después: la referencia también)
    this.engine.playReference?.(when + this.engine.outputDelay, from);
    this.engine.emit();
  }

  // Programa las vueltas que empiezan pronto
  feedLoop() {
    const l = this.loop;
    if (!l) return;
    const ctx = this.engine.ctx;
    while (l.nextWhen - ctx.currentTime < LOOP_AHEAD) {
      this.scheduleSegment(l.start, l.nextWhen, l.end);
      this.engine.metronome.add(l.nextWhen, l.start, { until: l.end });
      l.nextWhen += l.end - l.start;
    }
  }

  stop() {
    if (!this.playing) return;
    this.startPos = Math.max(0, this.getPosition());
    this.stopSources();
    this.engine.metronome.stop();
    this.playing = false;
    this.engine.emit();
  }

  stopSources() {
    this.engine.stopReference?.();
    clearInterval(this.loopTimer);
    this.loopTimer = null;
    this.loop = null;
    for (const { src, gain } of this.voices) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        /* ya parada */
      }
      src.disconnect();
      gain.disconnect();
    }
    this.voices = [];
  }

  // Segundos de reproducción desde startPos, según lo que sale por los
  // altavoces (descuenta la latencia de salida con getOutputTimestamp).
  elapsed() {
    const ctx = this.engine.ctx;
    let now = ctx.currentTime;
    if (ctx.getOutputTimestamp) {
      const ts = ctx.getOutputTimestamp();
      if (ts.contextTime > 0 && ts.performanceTime > 0) {
        now = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
      }
    }
    // Lo que entra al máster sale por los altavoces outputDelay después (limitador)
    return Math.max(0, now - this.startTime - this.engine.outputDelay);
  }

  // Posición en la línea de tiempo (dando la vuelta en el bucle)
  getPosition() {
    if (!this.playing) return this.startPos;
    const u = this.startPos + this.elapsed();
    const l = this.loop;
    if (l && u >= l.end) return l.start + ((u - l.end) % (l.end - l.start));
    return u;
  }
}
