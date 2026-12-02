// Grabación: micrófono -> AudioWorklet (PCM en bruto), monitor (oírte mientras
// cantas), tomas alineadas con la línea de tiempo y medida de latencia con clics.
//
//   micro ─┬─> worklet de grabación ─> (ganancia 0) ─> salida   (solo para que procese)
//          └─> ganancia de monitor ──────────────────> salida
//
// Estado observable con subscribe()/getState() para React.

import { analyzeClicks, estimateLatency } from './latency.js';
import { appendLivePeaks, createLivePeaks } from './peaks.js';

const WORKLET_URL = `${import.meta.env.BASE_URL}worklets/recorder-processor.js`;
const STORAGE_KEY = 'vozzz.recording.v1';
const PERSISTED = [
  'deviceId',
  'monitor',
  'monitorVolume',
  'measuredLatencyMs',
  'manualLatencyMs',
  'monitorAsked',
  'monitorMode',
];

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

function saveSettings(state) {
  try {
    const out = {};
    for (const k of PERSISTED) out[k] = state[k];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

function micErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permiso de micrófono denegado. Actívalo en el icono de la izquierda de la barra de direcciones.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No se encuentra ningún micrófono.';
    case 'NotReadableError':
      return 'El micrófono está ocupado por otra aplicación.';
    default:
      return `No se pudo abrir el micrófono${err?.message ? `: ${err.message}` : ''}.`;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function concat(chunks, length) {
  const out = new Float32Array(length);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export class Recorder {
  constructor(engine) {
    this.engine = engine;
    this.stream = null;
    this.trackSettings = null;
    this.source = null;
    this.node = null;
    this.monitorGain = null;
    this.workletLoaded = false;
    this.capture = null;
    this.session = null;
    this.listeners = new Set();
    this.levelValue = 0;
    this.levelTime = 0;
    this.clipUntil = 0;

    const saved = loadSettings();
    this.state = {
      micStatus: 'off', // 'off' | 'opening' | 'on' | 'error'
      error: null,
      devices: [],
      deviceId: saved.deviceId ?? '',
      // Solo se recuerda encendido si ya aceptaste el aviso de auriculares
      monitor: !!(saved.monitor && saved.monitorAsked),
      monitorVolume: saved.monitorVolume ?? 0.9,
      monitorAsked: saved.monitorAsked ?? false,
      // 'direct': te oyes sin retraso añadido: con tus efectos menos autotune y armonías
      // 'fx': te oyes con los efectos de la voz (autotune y armonías añaden ~35 ms cada uno)
      monitorMode: saved.monitorMode === 'fx' ? 'fx' : 'direct',
      recording: false,
      measuring: false,
      autoLatencyMs: null,
      measuredLatencyMs: saved.measuredLatencyMs ?? null,
      manualLatencyMs: saved.manualLatencyMs ?? 0,
    };

    navigator.mediaDevices?.addEventListener?.('devicechange', () => {
      if (this.state.micStatus === 'on') this.refreshDevices();
    });
  }

  // ---------- Estado observable ----------
  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  set(patch) {
    this.state = { ...this.state, ...patch };
    saveSettings(this.state);
    this.listeners.forEach((fn) => fn());
  }

  // Latencia total a compensar (segundos)
  latencySeconds() {
    const s = this.state;
    const base = s.measuredLatencyMs ?? s.autoLatencyMs ?? 0;
    return (base + s.manualLatencyMs) / 1000;
  }

  setManualLatency(ms) {
    this.set({ manualLatencyMs: Math.round(ms) });
  }

  clearMeasuredLatency() {
    this.set({ measuredLatencyMs: null });
  }

  // ---------- Micrófono ----------
  async refreshDevices() {
    const all = await navigator.mediaDevices.enumerateDevices();
    const devices = all
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Micrófono ${i + 1}` }));
    this.set({ devices });
  }

  async getStream(deviceId) {
    const ctx = this.engine.ctx;
    return navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 1 },
        // Misma frecuencia que el motor (sin remuestreo, que añade retraso) y
        // el búfer de entrada más corto que admita el micro
        ...(ctx ? { sampleRate: { ideal: ctx.sampleRate } } : {}),
        latency: { ideal: 0 },
      },
    });
  }

  async openMic(deviceId = this.state.deviceId) {
    if (this.state.recording) return;
    const ctx = this.engine.ensureContext();
    this.set({ micStatus: 'opening', error: null });
    try {
      if (ctx.state !== 'running') await ctx.resume();
      if (!this.workletLoaded) {
        await ctx.audioWorklet.addModule(WORKLET_URL);
        this.workletLoaded = true;
      }

      let stream;
      try {
        stream = await this.getStream(deviceId);
      } catch (err) {
        // El micro guardado ya no existe: probar con el predeterminado
        if (deviceId && ['OverconstrainedError', 'NotFoundError'].includes(err.name)) {
          stream = await this.getStream('');
        } else {
          throw err;
        }
      }

      this.closeStream();
      if (!this.node) this.createNodes(ctx);
      this.stream = stream;
      this.source = ctx.createMediaStreamSource(stream);
      this.source.connect(this.node);
      this.source.connect(this.monitorGain);

      const track = stream.getAudioTracks()[0];
      this.trackSettings = track.getSettings();
      track.addEventListener('ended', () => {
        this.set({ micStatus: 'error', error: 'Se ha desconectado el micrófono.' });
      });

      await this.refreshDevices();
      this.set({
        micStatus: 'on',
        deviceId: this.trackSettings.deviceId ?? deviceId,
        autoLatencyMs: estimateLatency(ctx, this.trackSettings) * 1000,
      });
      this.applyMonitor();
    } catch (err) {
      console.error(err);
      this.set({ micStatus: 'error', error: micErrorMessage(err) });
      throw err;
    }
  }

  createNodes(ctx) {
    this.node = new AudioWorkletNode(ctx, 'recorder-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit', // mezcla a mono
    });
    this.node.port.onmessage = (e) => this.onMessage(e.data);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.node.connect(sink);
    sink.connect(ctx.destination);

    this.monitorGain = ctx.createGain();
    this.monitorGain.gain.value = 0;
    this.monitorNode = null;
    this.routeMonitor();
  }

  // Conecta el monitor a la cadena de monitor del modo elegido
  // ('fx' = con autotune, 'direct' = sin nada que retrase)
  chainMode() {
    return this.state.monitorMode === 'fx' ? 'tune' : 'direct';
  }

  routeMonitor() {
    if (!this.monitorGain) return;
    const dest = this.engine.getMonitorInput(this.chainMode());
    if (dest === this.monitorNode) return;
    this.monitorGain.disconnect();
    this.monitorGain.connect(dest);
    this.monitorNode = dest;
  }

  closeStream() {
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  onMessage(msg) {
    if (msg.type === 'level') {
      const now = performance.now();
      const current = this.getLevel().level;
      this.levelValue = Math.max(current, msg.peak);
      this.levelTime = now;
      if (msg.peak >= 0.99) this.clipUntil = now + 1500;
    } else if (msg.type === 'chunk') {
      const cap = this.capture;
      if (!cap) return;
      if (cap.firstFrame == null) cap.firstFrame = msg.frame;
      cap.chunks.push(msg.data);
      cap.length += msg.data.length;
      cap.onChunk?.(msg.data);
    } else if (msg.type === 'stopped') {
      const cap = this.capture;
      this.capture = null;
      cap?.resolve?.(cap);
    }
  }

  // Nivel de entrada con caída suave (para el vúmetro)
  getLevel() {
    const dt = (performance.now() - this.levelTime) / 1000;
    return {
      level: this.levelValue * Math.pow(0.05, dt),
      clip: performance.now() < this.clipUntil,
    };
  }

  startCapture(onChunk) {
    this.capture = { chunks: [], length: 0, firstFrame: null, onChunk, resolve: null };
    this.node.port.postMessage({ type: 'start' });
  }

  stopCapture() {
    return new Promise((resolve) => {
      if (!this.capture) return resolve(null);
      this.capture.resolve = resolve;
      this.node.port.postMessage({ type: 'stop' });
    });
  }

  // ---------- Monitor ----------
  setMonitor(on) {
    this.set({ monitor: on });
    this.applyMonitor();
  }

  setMonitorVolume(v) {
    this.set({ monitorVolume: v });
    this.applyMonitor();
  }

  setMonitorMode(mode) {
    this.set({ monitorMode: mode === 'fx' ? 'fx' : 'direct' });
    this.routeMonitor();
    this.applyMonitor();
  }

  // Retraso aproximado (ms) entre que cantas y te oyes por los auriculares
  monitorDelayMs() {
    const device = this.state.autoLatencyMs ?? 0;
    if (this.state.monitorMode !== 'fx') return device;
    return device + this.engine.getMonitorChainLatency() * 1000;
  }

  markMonitorAsked() {
    this.set({ monitorAsked: true });
  }

  applyMonitor() {
    if (!this.monitorGain) return;
    const { monitor, measuring, monitorVolume } = this.state;
    const g = monitor && !measuring ? monitorVolume : 0;
    this.monitorGain.gain.setTargetAtTime(g, this.engine.ctx.currentTime, 0.02);
    this.engine.setMonitorChainActive(monitor && !measuring ? this.chainMode() : null);
  }

  // ---------- Grabación ----------
  // id: id del audio nuevo (clip.src). startPos puede ser negativo o anterior
  // al cursor si hay cuenta atrás (countInUntil = segundo donde acaba).
  async startRecording({ id, startPos, countInUntil = null }) {
    if (this.state.micStatus !== 'on') await this.openMic();
    const ctx = this.engine.ctx;
    if (ctx.state !== 'running') await ctx.resume();

    // outputLatency se conoce mejor una vez que el contexto lleva un rato sonando
    this.set({ autoLatencyMs: estimateLatency(ctx, this.trackSettings) * 1000 });

    const peaks = createLivePeaks(ctx.sampleRate);
    this.engine.peaks.set(id, peaks);
    // Cantas sobre lo que oyes, que sale outputDelay más tarde (limitador del máster);
    // la medida con clics no lo incluye porque los clics van directos a la salida
    this.session = { id, startPos, startTime: 0, latency: this.latencySeconds() + this.engine.outputDelay };
    this.startCapture((chunk) => appendLivePeaks(peaks, chunk));
    this.engine.transport.play(startPos, { countInUntil });
    this.session.startTime = this.engine.transport.startTime;
    this.set({ recording: true });
  }

  // Devuelve { id, buffer, offset } (buffer null si la toma está vacía)
  async stopRecording() {
    const s = this.session;
    if (!s) return null;
    this.session = null;
    this.engine.stop();
    const cap = await this.stopCapture();
    this.set({ recording: false });

    const ctx = this.engine.ctx;
    const sr = ctx.sampleRate;
    if (!cap || !cap.length) return { id: s.id, buffer: null };

    const data = concat(cap.chunks, cap.length);
    // Momento de la línea de tiempo al que corresponde la primera muestra,
    // descontando la latencia de ida y vuelta
    let offset = s.startPos + (cap.firstFrame / sr - s.startTime) - s.latency;
    let skip = 0;
    if (offset < 0) {
      skip = Math.round(-offset * sr);
      offset = 0;
    }
    const length = data.length - skip;
    if (length < sr * 0.1) return { id: s.id, buffer: null };

    const buffer = ctx.createBuffer(1, length, sr);
    buffer.copyToChannel(data.subarray(skip), 0);
    return { id: s.id, buffer, offset };
  }

  // ---------- Medida de latencia con clics ----------
  async measureLatency() {
    if (this.state.recording) throw new Error('No se puede medir mientras grabas.');
    if (this.state.micStatus !== 'on') await this.openMic();
    this.engine.stop();
    const ctx = this.engine.ctx;
    if (ctx.state !== 'running') await ctx.resume();

    const CLICKS = 6;
    const GAP = 0.45;
    const LEAD = 0.4;

    this.set({ measuring: true });
    this.applyMonitor(); // el monitor se silencia durante la medida
    try {
      this.startCapture(null);
      const t0 = ctx.currentTime + LEAD;
      const times = [];
      for (let i = 0; i < CLICKS; i++) {
        const t = t0 + i * GAP;
        this.scheduleClick(ctx, t);
        times.push(t);
      }
      await wait((LEAD + CLICKS * GAP + 0.3) * 1000);
      const cap = await this.stopCapture();
      if (!cap || !cap.length) throw new Error('No llegó audio del micrófono.');

      const result = analyzeClicks(
        { data: concat(cap.chunks, cap.length), firstFrame: cap.firstFrame },
        times,
        ctx.sampleRate,
        GAP,
      );
      if (result == null) {
        throw new Error(
          'No se detectaron los clics. Quita los auriculares, sube los altavoces y acerca el micro.',
        );
      }
      const ms = result * 1000;
      this.set({ measuredLatencyMs: Math.round(ms * 10) / 10 });
      return ms;
    } finally {
      this.set({ measuring: false });
      this.applyMonitor();
    }
  }

  scheduleClick(ctx, when) {
    const sr = ctx.sampleRate;
    const len = Math.round(sr * 0.005);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = Math.sin((2 * Math.PI * 2500 * i) / sr) * (1 - i / len) * 0.9;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(when);
  }
}
