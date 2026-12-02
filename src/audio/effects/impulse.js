// Respuesta al impulso generada por código para la reverberación:
// ruido estéreo (independiente en cada canal) con caída exponencial hasta
// -60 dB en `decay` segundos, y una cola que se va oscureciendo con el tiempo.
// Usa un generador pseudoaleatorio con semilla para que el resultado sea
// idéntico en la reproducción y en la exportación.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeImpulse(ctx, decay) {
  const sr = ctx.sampleRate;
  // Hasta 0,8 × decay (≈ -48 dB): lo que queda después no se oye en la mezcla
  // y alargar la respuesta encarece mucho la convolución (CPU)
  const seconds = Math.min(decay * 0.8, 8);
  const length = Math.max(1, Math.floor(seconds * sr));
  const buffer = ctx.createBuffer(2, length, sr);
  const k = Math.log(1000) / decay; // -60 dB en `decay` segundos
  const fadeIn = Math.floor(0.003 * sr);
  const fadeOut = Math.floor(length * 0.12); // final suave, sin corte

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    const rand = mulberry32(ch === 0 ? 0x1234567 : 0x7654321);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      // Amortiguación: el filtro se cierra a medida que avanza la cola
      const a = 0.1 + 0.8 * Math.min(1, t / decay);
      lp = lp * a + (rand() * 2 - 1) * (1 - a);
      let env = Math.exp(-k * t);
      if (i < fadeIn) env *= i / fadeIn;
      if (i > length - fadeOut) env *= (length - i) / fadeOut;
      data[i] = lp * env;
    }
  }
  return buffer;
}
