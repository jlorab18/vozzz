// Motor de audio: un único AudioContext, el bus master y un grafo por pista.
// No sabe nada de React. La interfaz le habla a través de métodos sencillos y
// se entera de los cambios del transporte con subscribe().

import { Transport } from './Transport.js';
import { Recorder } from './Recorder.js';
import { Metronome } from './Metronome.js';
import { loadAutotune } from './effects/autotune.js';
import { loadVocalWorklets } from './effects/workletBlock.js';
import { TrackGraph } from './TrackGraph.js';
import { decodeFile } from './decode.js';
import { computePeaks } from './peaks.js';
import { SILENT } from './meter.js';
import { MasterGraph } from './master/MasterGraph.js';
import { EffectChainGraph } from './effects/EffectChainGraph.js';
import { defaultEffects } from './effects/presets.js';

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGraph = null; // bus máster (master/MasterGraph.js)
    this.masterSettings = null; // último state.master recibido
    this.transport = null;
    this.graphs = new Map(); // id de pista -> TrackGraph
    // Los buffers y picos se guardan aparte de los grafos, indexados por el id
    // de audio (clip.src): si se borra una pista o un clip y luego se deshace,
    // el audio sigue disponible.
    this.buffers = new Map();
    this.sources = new Map(); // id -> { blob, name }: archivo original de las bases importadas
    this.peaks = new Map();
    this.listeners = new Set();
    this.monitorTarget = null;
    this.loop = null; // { start, end } si el bucle está activo
    this.recorder = new Recorder(this);
    this.metronome = new Metronome(this);
  }

  setBpm(bpm) {
    if (bpm === this.metronome.bpm) return;
    this.metronome.bpm = bpm;
    // Si está sonando, recolocar los clics al nuevo tempo
    this.reschedule();
  }

  // Zona de bucle activa: { start, end } o null
  setLoop(loop) {
    const prev = this.loop;
    const same = prev === loop || (prev && loop && prev.start === loop.start && prev.end === loop.end);
    this.loop = loop;
    if (!same) this.reschedule();
  }

  ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.masterGraph = new MasterGraph(this.ctx);
      this.masterGraph.update(this.masterSettings);
      // Cuando el limitador termina de cargar cambia el retardo de salida
      this.masterGraph.onLatencyChange = () => this.reschedule();
      // Suma de las voces: la llave que hace bajar la base (hueco / sidechain)
      this.keyBus = this.ctx.createGain();
      this.transport = new Transport(this);
      // Precargar el autotune para que activarlo sea instantáneo
      loadAutotune(this.ctx).catch((err) => console.error('No se pudo cargar el autotune', err));
      loadVocalWorklets(this.ctx).catch((err) => console.error('No se pudo cargar la puerta / de-esser', err));
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  // ---------- Suscripción (para useSyncExternalStore) ----------
  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  emit() {
    this.listeners.forEach((fn) => fn());
  }

  // ---------- Audio de las pistas ----------
  async importFile(file, id) {
    const ctx = this.ensureContext();
    const buffer = await decodeFile(ctx, file);
    this.setBuffer(id, buffer);
    // Se guarda el archivo original: al guardar el proyecto ocupa mucho menos
    // que el audio descomprimido (un MP3 de 3 min: ~5 MB frente a ~70 MB)
    this.setSource(id, { blob: file, name: file.name });
    return buffer;
  }

  setSource(id, source) {
    this.sources.set(id, source);
  }

  getSource(id) {
    return this.sources.get(id) ?? null;
  }

  // Al abrir otro proyecto: parar y soltar todo el audio del anterior
  resetAudio() {
    this.stop();
    this.buffers.clear();
    this.peaks.clear();
    this.sources.clear();
  }

  setBuffer(id, buffer) {
    this.buffers.set(id, buffer);
    this.peaks.set(id, computePeaks(buffer));
  }

  getPeaks(id) {
    return this.peaks.get(id) ?? null;
  }

  getBuffer(id) {
    return this.buffers.get(id) ?? null;
  }

  // Ajustes del máster (state.master)
  setMaster(master) {
    this.masterSettings = master;
    this.masterGraph?.update(master);
  }

  // Segundos que tarda en salir por los altavoces lo que entra al máster
  // (lookahead del limitador). El cursor, el metrónomo y la grabación lo descuentan.
  get outputDelay() {
    return this.masterGraph?.latency ?? 0;
  }

  // { gr (limitador), glue (pegamento), loudness: { momentary, shortTerm, integrated, peak } | null }
  getMasterInfo() {
    const m = this.masterGraph;
    if (!m) return { gr: 0, glue: 0, loudness: null };
    return { gr: m.info.gr ?? 0, glue: m.glueReduction, loudness: m.loudness };
  }

  // Aplica el estado de una pista (viene del store de React).
  // Devuelve true si han cambiado sus clips.
  syncTrack(id, { clips, audible, volumeDb, effects, reverbSend = 0, kind = 'voice', duckDb = 0 }) {
    this.ensureContext();
    let graph = this.graphs.get(id);
    if (!graph) {
      graph = new TrackGraph(this.ctx, this.masterGraph.input, () => this.reschedule(), {
        sendDestination: this.masterGraph.send,
        keyBus: this.keyBus,
        kind,
      });
      this.graphs.set(id, graph);
    }
    graph.setSend(reverbSend);
    graph.setDuck(duckDb);
    let changed = false;
    if (graph.clipsKey !== clips) {
      changed = graph.clipsKey !== null || clips.length > 0;
      graph.clipsKey = clips;
      graph.clips = clips
        .map((c) => ({ ...c, buffer: this.buffers.get(c.src) }))
        .filter((c) => c.buffer);
    }
    graph.setAudible(audible);
    graph.setEffects(effects, volumeDb);
    return changed;
  }

  // Tras editar clips con la canción sonando, volver a programarlos
  // desde la posición actual (no se nota: el cambio entra en ~30 ms).
  reschedule() {
    if (this.transport?.playing && !this.isRecording()) {
      this.transport.play(this.transport.getPosition());
    }
  }

  // El monitor (tu voz en directo) pasa por la cadena de la pista indicada,
  // para que cantes oyendo sus efectos. null = monitor sin efectos.
  setMonitorTarget(id) {
    this.monitorTarget = id;
    this.recorder.routeMonitor();
  }

  // El monitor usa cadenas propias con los efectos de la voz seleccionada, que
  // van directas a la salida (sin el limitador del máster, que retrasa 5 ms):
  //   'direct' -> sin autotune ni armonías (los únicos que retrasan): 0 ms extra
  //   'tune'   -> con autotune (~35 ms), sin armonías (otros ~35 ms)
  // Son dos cadenas distintas porque un autotune ya creado retrasa aunque se
  // apague: así «Sin retraso» nunca arrastra su latencia.
  getMonitorInput(mode = 'direct') {
    const ctx = this.ensureContext();
    this.monitorChains ??= {};
    if (!this.monitorChains[mode]) {
      this.monitorChains[mode] = new EffectChainGraph(ctx);
      this.applyMonitorEffects();
    }
    return this.monitorChains[mode].input;
  }

  // Solo la cadena en uso se conecta a la salida (las demás no gastan CPU).
  // mode null = monitor apagado.
  setMonitorChainActive(mode) {
    if (mode === this.monitorActive) return;
    const prev = this.monitorChains?.[this.monitorActive];
    if (prev) prev.output.disconnect();
    this.monitorActive = mode;
    const next = mode && this.monitorChains?.[mode];
    if (next) next.output.connect(this.ctx.destination);
  }

  // effects/volumeDb de la voz seleccionada (null: sin voz, se oye limpio)
  setMonitorEffects(effects, volumeDb = 0) {
    if (effects === this.monitorFx?.effects && volumeDb === this.monitorFx?.volumeDb) return;
    this.monitorFx = { effects, volumeDb };
    this.applyMonitorEffects();
  }

  applyMonitorEffects() {
    if (!this.monitorChains) return;
    const { effects, volumeDb = 0 } = this.monitorFx ?? {};
    const base = effects ?? { ...defaultEffects('voice'), chainBypass: true };
    const off = (b) => ({ ...base[b], params: { ...base[b]?.params }, bypass: true });
    const { direct, tune } = this.monitorChains;
    direct?.update({ ...base, autotune: off('autotune'), harmony: off('harmony') }, volumeDb);
    tune?.update({ ...base, harmony: off('harmony') }, volumeDb);
  }

  // Retraso que añade oírse «con autotune» (0 si la voz no lo tiene activado)
  getMonitorChainLatency() {
    return this.monitorChains?.tune?.latency ?? 0;
  }

  // ---------- Reference Studio: A/B con la canción de referencia ----------
  // on: se oye la referencia (la mezcla se silencia en los altavoces, sus
  // medidores siguen); gainDb iguala su volumen al de tu mezcla para comparar
  // sonido y no volumen. La referencia sigue al cursor de la canción.
  setReferenceMonitor({ src = null, on = false, gainDb = 0 } = {}) {
    this.ensureContext();
    this.refMonitor = { src, on: on && !!src, gainDb };
    this.masterGraph?.ab?.gain.setTargetAtTime(this.refMonitor.on ? 0 : 1, this.ctx.currentTime, 0.01);
    if (this.transport?.playing) this.playReference(this.ctx.currentTime + 0.02, this.getPosition());
    else this.stopReference();
    this.emit();
  }

  playReference(when, from) {
    this.stopReference();
    const m = this.refMonitor;
    const buffer = m?.on ? this.getBuffer(m.src) : null;
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.pow(10, (m.gainDb ?? 0) / 20);
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(when, Math.max(0, from) % buffer.duration);
    this.refVoice = { src, gain };
  }

  stopReference() {
    if (!this.refVoice) return;
    try {
      this.refVoice.src.stop();
    } catch {
      /* ya parada */
    }
    this.refVoice.src.disconnect();
    this.refVoice.gain.disconnect();
    this.refVoice = null;
  }

  // ---------- Medidores ----------
  getTrackLevel(id) {
    return this.graphs.get(id)?.meter.read(0) ?? SILENT;
  }

  // Reducción de ganancia del compresor de una pista (dB, negativa)
  getCompressorReduction(id) {
    return this.graphs.get(id)?.chain.blocks.compressor.reduction ?? 0;
  }

  // Nota que detecta el autotune de una pista: { voiced, midi, target, shift } o null
  getAutotuneInfo(id) {
    return this.graphs.get(id)?.chain.blocks.autotune.info ?? null;
  }

  // Reducción (dB, negativa) de la puerta o el de-esser de una pista
  getBlockReduction(id, block) {
    return this.graphs.get(id)?.chain.blocks[block]?.info?.gr ?? 0;
  }

  getMasterLevel(channel) {
    return this.masterGraph ? this.masterGraph.meter.read(channel) : SILENT;
  }

  // Elimina del grafo las pistas que ya no existen en el estado.
  pruneTracks(liveIds) {
    for (const [id, graph] of this.graphs) {
      if (!liveIds.has(id)) {
        graph.dispose();
        this.graphs.delete(id);
      }
    }
  }
  // ---------- Transporte ----------
  play(from, opts) {
    const ctx = this.ensureContext();
    // Al empezar a sonar (no al saltar con la canción en marcha) se mide de cero
    if (!this.transport.playing) this.masterGraph.resetLoudness();
    if (ctx.state !== 'running') {
      ctx.resume().then(() => this.transport.play(from, opts));
    } else {
      this.transport.play(from, opts);
    }
  }

  stop() {
    this.transport?.stop();
  }

  isPlaying = () => !!this.transport?.playing;

  isRecording = () => this.recorder.getState().recording;

  getPosition() {
    return this.transport ? this.transport.getPosition() : 0;
  }
}

export const engine = new AudioEngine();
if (import.meta.env.DEV) window.__vozzzEngine = engine;

// En desarrollo: si cambia el código del motor, recargar la página entera.
// Si no, quedaría un motor nuevo (sin audio ni micro) con la interfaz antigua.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
