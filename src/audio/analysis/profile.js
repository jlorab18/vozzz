// Perfil sonoro de una mezcla y comparación con una canción de referencia
// (Reference Studio). Sin dependencias del navegador.
//
//   mixProfile([L, R], sr)       sonoridad, dinámica, anchura estéreo, balance tonal
//   compareProfiles(mia, ref)    diferencias + consejos concretos

import { measureLoudness, kWeighting, energyToLufs } from '../master/loudness.js';
import { bandLevels, longTermSpectrum } from './spectrum.js';

// Zonas del balance tonal
export const TONE_ZONES = [
  { id: 'sub', label: 'Subgraves', lo: 20, hi: 60 },
  { id: 'bass', label: 'Graves', lo: 60, hi: 250 },
  { id: 'lowmid', label: 'Medios graves', lo: 250, hi: 800 },
  { id: 'mid', label: 'Medios', lo: 800, hi: 2500 },
  { id: 'presence', label: 'Presencia', lo: 2500, hi: 6000 },
  { id: 'air', label: 'Brillo y aire', lo: 6000, hi: 16000 },
];

const r1 = (v) => Math.round(v * 10) / 10;
const db = (e) => (e > 1e-20 ? 10 * Math.log10(e) : -200);

// Sonoridad a corto plazo (ventanas de 3 s cada segundo) para la dinámica (LRA)
function shortTermSeries(channels, sr) {
  const { pre, rlb } = kWeighting(sr);
  const hop = Math.round(sr * 0.1);
  const count = Math.floor(channels[0].length / hop);
  const sub = new Float64Array(count);
  for (const x of channels) {
    let z1 = 0, z2 = 0, w1 = 0, w2 = 0;
    for (let k = 0; k < count; k++) {
      let s = 0;
      for (let i = k * hop; i < (k + 1) * hop; i++) {
        const xi = x[i];
        const y = pre.b[0] * xi + z1;
        z1 = pre.b[1] * xi - pre.a[0] * y + z2;
        z2 = pre.b[2] * xi - pre.a[1] * y;
        const v = y + w1;
        w1 = -2 * y - rlb.a[0] * v + w2;
        w2 = y - rlb.a[1] * v;
        s += v * v;
      }
      sub[k] += s / hop;
    }
  }
  const st = [];
  for (let k = 29; k < count; k += 10) {
    let e = 0;
    for (let j = k - 29; j <= k; j++) e += sub[j];
    st.push(energyToLufs(e / 30));
  }
  return st;
}

/**
 * channels: [L, R] (o [mono]). Devuelve
 * { lufs, peakDb, plr, lra, width, correlation, bands, tone: { [zona]: dB } }
 */
export function mixProfile(channels, sr) {
  const [L, R = L] = channels;
  const loud = measureLoudness([L, R], sr);
  // LRA aproximado (EBU 3342): percentiles 10–95 del corto plazo con puerta relativa -20 LU
  const st = shortTermSeries([L, R], sr).filter((v) => v > -70);
  let lra = 0;
  if (st.length >= 3) {
    const mean = energyToLufs(st.reduce((s, v) => s + Math.pow(10, (v + 0.691) / 10), 0) / st.length);
    const gated = st.filter((v) => v > mean - 20).sort((a, b) => a - b);
    const n = gated.length;
    if (n >= 2) lra = gated[Math.round(0.95 * (n - 1))] - gated[Math.round(0.1 * (n - 1))];
  }
  // Estéreo: energía del lado (L-R) frente al centro (L+R)
  let em = 0, es = 0, lr = 0, ll = 0, rr = 0;
  for (let i = 0; i < L.length; i += 2) {
    const m = L[i] + R[i];
    const s = L[i] - R[i];
    em += m * m;
    es += s * s;
    lr += L[i] * R[i];
    ll += L[i] * L[i];
    rr += R[i] * R[i];
  }
  const mid = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) mid[i] = 0.5 * (L[i] + R[i]);
  const spec = longTermSpectrum(mid, sr, { n: 8192, maxFrames: 400 });
  const levels = spec ? bandLevels(spec) : {};
  const freqs = Object.keys(levels).map(Number);
  // Balance tonal: energía de cada zona relativa a la total (dB)
  const total = freqs.reduce((s, f) => s + Math.pow(10, levels[f] / 10), 0);
  const tone = {};
  for (const z of TONE_ZONES) {
    const e = freqs.filter((f) => f >= z.lo && f < z.hi).reduce((s, f) => s + Math.pow(10, levels[f] / 10), 0);
    tone[z.id] = r1(db(e / total));
  }
  // Curva para dibujar: tercios de octava relativos a su media en 100 Hz–10 kHz
  const ref = freqs.filter((f) => f >= 100 && f <= 10000);
  const avg = ref.reduce((s, f) => s + levels[f], 0) / Math.max(1, ref.length);
  return {
    lufs: r1(loud.integrated),
    peakDb: r1(loud.peakDb),
    plr: r1(loud.peakDb - loud.integrated),
    lra: r1(lra),
    width: r1(db(es) - db(em)),
    correlation: Math.round((lr / Math.sqrt(ll * rr || 1)) * 100) / 100,
    bands: freqs.map((f) => ({ freq: f, db: r1(levels[f] - avg) })),
    tone,
    duration: r1(L.length / sr),
  };
}

/**
 * Compara tu mezcla con la referencia. Devuelve
 * { metrics: [{ id, label, mine, ref, diff, unit }], tone: [{ id, label, diffDb }], advice: [texto] }
 */
export function compareProfiles(mine, ref) {
  const metrics = [
    { id: 'lufs', label: 'Sonoridad', unit: 'LUFS' },
    { id: 'plr', label: 'Pico sobre sonoridad (PLR)', unit: 'dB' },
    { id: 'lra', label: 'Rango dinámico (LRA)', unit: 'LU' },
    { id: 'width', label: 'Anchura estéreo (lado/centro)', unit: 'dB' },
    { id: 'peakDb', label: 'Pico', unit: 'dBFS' },
  ].map((m) => ({ ...m, mine: mine[m.id], ref: ref[m.id], diff: r1(mine[m.id] - ref[m.id]) }));
  const tone = Object.fromEntries(Object.keys(mine.tone).map((id) => [id, r1(mine.tone[id] - ref.tone[id])]));
  // El balance tonal se compara tras quitar la diferencia media (no es volumen)
  const zones = Object.keys(tone);
  const shift = zones.reduce((s, z) => s + tone[z], 0) / zones.length;
  const toneDiff = Object.fromEntries(zones.map((z) => [z, r1(tone[z] - shift)]));
  const advice = [];
  const d = Object.fromEntries(metrics.map((m) => [m.id, m.diff]));
  if (d.lufs <= -1) advice.push({ id: 'loud', text: `Tu mezcla suena ${Math.abs(d.lufs)} LU más baja que la referencia. Usa «Igualar a la referencia» (sube el empuje del limitador).` });
  else if (d.lufs >= 1) advice.push({ id: 'loud', text: `Tu mezcla suena ${d.lufs} LU más fuerte que la referencia: baja el empuje del limitador para conservar pegada y dinámica.` });
  if (d.plr >= 3) advice.push({ id: 'punch', text: `Tus picos sobresalen ${d.plr} dB más: la referencia está más compacta. Sube un poco el pegamento del máster o el empuje del limitador.` });
  else if (d.plr <= -3) advice.push({ id: 'punch', text: `Tu mezcla está ${Math.abs(d.plr)} dB más aplastada que la referencia: baja el empuje del limitador para recuperar pegada.` });
  if (d.lra >= 3) advice.push({ id: 'dyn', text: `Hay ${d.lra} LU más de diferencia entre partes flojas y fuertes que en la referencia: comprime más la voz o súbela en los versos.` });
  if (d.width <= -4) advice.push({ id: 'width', text: `Tu mezcla es más estrecha (${d.width} dB de lados). Prueba el doblador o el chorus en los estribillos, o el eco ping-pong.` });
  else if (d.width >= 4) advice.push({ id: 'width', text: `Tu mezcla es más abierta que la referencia (+${d.width} dB de lados): revisa el doblador y el chorus, en mono podría perder voz.` });
  const name = Object.fromEntries(TONE_ZONES.map((z) => [z.id, z.label.toLowerCase()]));
  const tips = {
    sub: ['La base pega menos abajo que la referencia.', 'Sobran subgraves: suben el volumen sin aportar y comen margen al limitador.'],
    bass: ['Faltan graves: la mezcla suena más delgada.', 'Sobran graves: la mezcla puede sonar embarrada en coches y altavoces grandes.'],
    lowmid: ['Faltan medios graves: falta cuerpo en la voz.', 'Sobran medios graves: barro. Quita 200–500 Hz en la voz (EQ inteligente).'],
    mid: ['Faltan medios: la voz puede quedar lejos.', 'Sobran medios: mezcla nasal o «de radio». Revisa la EQ de la voz.'],
    presence: ['Falta presencia: sube 3–5 kHz en la voz para que la letra se entienda.', 'Sobra presencia: puede cansar. Baja 3–5 kHz o usa el de-esser.'],
    air: ['Falta brillo: sube los agudos de la voz (aire) o la reverb más brillante.', 'Sobra brillo: puede sonar áspero. Baja los agudos o el de-esser con más reducción.'],
  };
  for (const z of zones) {
    const v = toneDiff[z];
    if (Math.abs(v) < 2.5) continue;
    advice.push({ id: `tone-${z}`, text: `${name[z][0].toUpperCase()}${name[z].slice(1)}: ${v > 0 ? '+' : ''}${v} dB frente a la referencia. ${tips[z][v > 0 ? 1 : 0]}` });
  }
  if (!advice.length) advice.push({ id: 'ok', text: 'Tu mezcla está muy cerca de la referencia en volumen, dinámica, anchura y balance. ¡Bien!' });
  return {
    metrics,
    tone: TONE_ZONES.map((z) => ({ id: z.id, label: z.label, mine: mine.tone[z.id], ref: ref.tone[z.id], diffDb: toneDiff[z.id] })),
    advice,
  };
}
