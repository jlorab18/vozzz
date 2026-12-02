// Sonoridad en LUFS (ITU-R BS.1770-4 / EBU R128), la medida que usan Spotify,
// YouTube o Apple Music para igualar el volumen de las canciones.
//
//  - Filtro K (dos biquads: realce de agudos + paso alto) por canal
//  - Bloques de 400 ms con un 75 % de solape (cada 100 ms)
//  - Integrada: media de los bloques por encima de -70 LUFS y de (media - 10 LU)
//  - Corto plazo (short-term): últimos 3 s; momentánea: últimos 400 ms
//
// El medidor en directo (public/worklets/master-processor.js) hace lo mismo
// con los coeficientes que calcula kWeighting() aquí.

export const LUFS_FLOOR = -70;

// Coeficientes del filtro K para una frecuencia de muestreo (como libebur128)
export function kWeighting(sr) {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const pre = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const rlb = {
    b: [1, -2, 1],
    a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  return { pre, rlb };
}

export const energyToLufs = (e) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);

// Integrada con las dos puertas a partir de las energías de los bloques de 400 ms
export function gatedLoudness(blocks) {
  const absGate = Math.pow(10, (LUFS_FLOOR + 0.691) / 10);
  let sum = 0;
  let n = 0;
  for (const e of blocks) {
    if (e > absGate) {
      sum += e;
      n++;
    }
  }
  if (!n) return -Infinity;
  const relGate = (sum / n) * 0.1; // -10 LU
  sum = 0;
  n = 0;
  for (const e of blocks) {
    if (e > absGate && e > relGate) {
      sum += e;
      n++;
    }
  }
  return n ? energyToLufs(sum / n) : -Infinity;
}

// Energía K-ponderada (suma de los canales) de cada tramo de 100 ms
function subBlockEnergies(channels, sr) {
  const { pre, rlb } = kWeighting(sr);
  const hop = Math.round(sr * 0.1);
  const len = channels[0].length;
  const count = Math.floor(len / hop);
  const energy = new Float64Array(count);
  for (const x of channels) {
    let z1 = 0, z2 = 0, w1 = 0, w2 = 0;
    const [pb0, pb1, pb2] = pre.b;
    const [pa1, pa2] = pre.a;
    const [ra1, ra2] = rlb.a;
    for (let k = 0; k < count; k++) {
      let s = 0;
      const end = (k + 1) * hop;
      for (let i = k * hop; i < end; i++) {
        const xi = x[i];
        const y = pb0 * xi + z1;
        z1 = pb1 * xi - pa1 * y + z2;
        z2 = pb2 * xi - pa2 * y;
        const v = y + w1;
        w1 = -2 * y - ra1 * v + w2;
        w2 = y - ra2 * v;
        s += v * v;
      }
      energy[k] += s / hop;
    }
  }
  return energy;
}

/**
 * Mide un audio entero.
 * Devuelve { integrated, shortTermMax, peakDb } (LUFS y dBFS; -Infinity si no suena).
 */
export function measureLoudness(channels, sr) {
  const sub = subBlockEnergies(channels, sr);
  const blocks = [];
  for (let k = 3; k < sub.length; k++) blocks.push((sub[k] + sub[k - 1] + sub[k - 2] + sub[k - 3]) / 4);
  let shortTermMax = -Infinity;
  let acc = 0;
  for (let k = 0; k < sub.length; k++) {
    acc += sub[k];
    if (k >= 30) acc -= sub[k - 30];
    if (k >= 29) shortTermMax = Math.max(shortTermMax, energyToLufs(acc / 30));
  }
  // Canciones de menos de 3 s: el corto plazo es el de todo el audio
  if (sub.length && sub.length < 30) shortTermMax = energyToLufs(acc / sub.length);
  let peak = 0;
  for (const x of channels) {
    for (let i = 0; i < x.length; i++) {
      const a = x[i] < 0 ? -x[i] : x[i];
      if (a > peak) peak = a;
    }
  }
  return {
    integrated: gatedLoudness(blocks.length ? blocks : sub.length ? [sub.reduce((a, b) => a + b, 0) / sub.length] : []),
    shortTermMax,
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
  };
}
