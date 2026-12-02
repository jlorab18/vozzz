// Picos (mín/máx) de un AudioBuffer para dibujar la onda rápidamente.
// Se calculan una sola vez por buffer a una resolución fija.

export const PEAKS_PER_SECOND = 400;

export function computePeaks(buffer, perSecond = PEAKS_PER_SECOND) {
  const len = buffer.length;
  const samplesPerPeak = buffer.sampleRate / perSecond;
  const count = Math.ceil(len / samplesPerPeak);
  const min = new Float32Array(count);
  const max = new Float32Array(count);

  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  for (let i = 0; i < count; i++) {
    const s0 = Math.floor(i * samplesPerPeak);
    const s1 = Math.min(len, Math.floor((i + 1) * samplesPerPeak));
    let lo = 0;
    let hi = 0;
    for (const data of channels) {
      for (let s = s0; s < s1; s++) {
        const v = data[s];
        if (v < lo) lo = v;
        else if (v > hi) hi = v;
      }
    }
    min[i] = lo;
    max[i] = hi;
  }

  return { min, max, perSecond, count, duration: buffer.duration };
}

// ---------- Picos en vivo (mientras se graba) ----------

export function createLivePeaks(sampleRate, perSecond = PEAKS_PER_SECOND) {
  const spp = Math.max(1, Math.round(sampleRate / perSecond));
  const cap = perSecond * 60;
  return {
    min: new Float32Array(cap),
    max: new Float32Array(cap),
    perSecond: sampleRate / spp,
    count: 0,
    duration: 0,
    spp,
    acc: 0,
    lo: 0,
    hi: 0,
  };
}

export function appendLivePeaks(p, data) {
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < p.lo) p.lo = v;
    else if (v > p.hi) p.hi = v;
    if (++p.acc === p.spp) {
      if (p.count === p.min.length) {
        const min = new Float32Array(p.min.length * 2);
        const max = new Float32Array(p.max.length * 2);
        min.set(p.min);
        max.set(p.max);
        p.min = min;
        p.max = max;
      }
      p.min[p.count] = p.lo;
      p.max[p.count] = p.hi;
      p.count++;
      p.acc = 0;
      p.lo = 0;
      p.hi = 0;
    }
  }
  p.duration = p.count / p.perSecond;
}
