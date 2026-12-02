// Medidor de nivel (pico con caída suave) basado en AnalyserNode.
// Se lee desde requestAnimationFrame: read(canal) -> { level (0..1), clip }

const DECAY_PER_SECOND = 0.05; // cae a un 5 % en un segundo (~ -26 dB/s)

export class LevelMeter {
  constructor(ctx, channels = 1) {
    this.input = ctx.createGain();
    this.analysers = [];
    this.bufs = [];

    const makeAnalyser = () => {
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      an.smoothingTimeConstant = 0;
      this.analysers.push(an);
      this.bufs.push(new Float32Array(an.fftSize));
      return an;
    };

    if (channels === 1) {
      this.input.connect(makeAnalyser());
    } else {
      const splitter = ctx.createChannelSplitter(channels);
      this.input.connect(splitter);
      for (let c = 0; c < channels; c++) splitter.connect(makeAnalyser(), c);
    }

    this.values = new Array(channels).fill(0);
    this.times = new Array(channels).fill(0);
    this.clipUntil = new Array(channels).fill(0);
  }

  read(ch = 0) {
    const an = this.analysers[ch];
    const buf = this.bufs[ch];
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const a = buf[i] < 0 ? -buf[i] : buf[i];
      if (a > peak) peak = a;
    }
    const now = performance.now();
    const dt = (now - this.times[ch]) / 1000;
    const level = Math.max(peak, this.values[ch] * Math.pow(DECAY_PER_SECOND, dt));
    this.values[ch] = level;
    this.times[ch] = now;
    if (peak >= 0.99) this.clipUntil[ch] = now + 1500;
    return { level, clip: now < this.clipUntil[ch] };
  }

  disconnect() {
    this.input.disconnect();
  }
}

export const SILENT = { level: 0, clip: false };

export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
