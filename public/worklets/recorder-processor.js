// AudioWorklet de grabación: captura PCM en bruto (Float32, mono) del micrófono.
// Cada bloque se envía al hilo principal con el número de frame del reloj del
// AudioContext en el que se capturó su primera muestra, para alinear la toma
// con la línea de tiempo al sample.
//
// Mensajes de entrada:  { type: 'start' } | { type: 'stop' }
// Mensajes de salida:   { type: 'chunk', frame, data }  (data: Float32Array transferido)
//                       { type: 'stopped' }
//                       { type: 'level', peak }          (~cada 20 ms, siempre)

const CHUNK_SIZE = 4096;
const LEVEL_EVERY = 8; // bloques de 128 frames entre mensajes de nivel

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.buf = new Float32Array(CHUNK_SIZE);
    this.fill = 0;
    this.chunkFrame = 0;
    this.peak = 0;
    this.levelCounter = 0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'start') {
        this.fill = 0;
        this.recording = true;
      } else if (msg.type === 'stop') {
        this.flush();
        this.recording = false;
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  flush() {
    if (this.fill === 0) return;
    const data = this.buf.slice(0, this.fill);
    this.port.postMessage({ type: 'chunk', frame: this.chunkFrame, data }, [data.buffer]);
    this.fill = 0;
  }

  write(sample, frame) {
    if (this.fill === 0) this.chunkFrame = frame;
    this.buf[this.fill++] = sample;
    if (this.fill === CHUNK_SIZE) this.flush();
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    const frames = ch ? ch.length : 128;

    if (ch) {
      for (let i = 0; i < frames; i++) {
        const a = ch[i] < 0 ? -ch[i] : ch[i];
        if (a > this.peak) this.peak = a;
      }
    }

    if (this.recording) {
      // Sin entrada conectada se escribe silencio para no perder la alineación
      for (let i = 0; i < frames; i++) this.write(ch ? ch[i] : 0, currentFrame + i);
    }

    if (++this.levelCounter >= LEVEL_EVERY) {
      this.port.postMessage({ type: 'level', peak: this.peak });
      this.peak = 0;
      this.levelCounter = 0;
    }
    return true;
  }
}

registerProcessor('recorder-processor', RecorderProcessor);
