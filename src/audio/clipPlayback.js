// Programa la reproducción de un clip (con sus fundidos) en un contexto de
// audio. Se usa igual en vivo (Transport) y en la exportación offline.
//
//   from: segundo de la línea de tiempo que suena en el instante `when`
//   when: tiempo del contexto (ctx.currentTime) en el que suena `from`

// Microfundido en los bordes que son cortes: evita el «clic» al cortar en
// mitad de una onda. El inicio y el final reales del audio se dejan intactos
// (para no suavizar el primer golpe de la base).
const MIN_FADE = 0.004;
const EPS = 0.0005;

// Puntos (tiempo de la línea, ganancia) de la envolvente del clip
function envelopePoints(clip, bufferDuration = Infinity) {
  const s = clip.start;
  const e = clip.start + clip.len;
  const cutIn = clip.in > EPS;
  const cutOut = clip.in + clip.len < bufferDuration - EPS;
  const fi = Math.min(Math.max(clip.fadeIn, cutIn ? MIN_FADE : 0), clip.len / 2);
  const fo = Math.min(Math.max(clip.fadeOut, cutOut ? MIN_FADE : 0), clip.len - fi);
  if (fi === 0 && fo === 0) return [[s, 1], [e, 1]];
  if (fi === 0) return [[s, 1], [e - fo, 1], [e, 0]];
  if (fo === 0) return [[s, 0], [s + fi, 1], [e, 1]];
  return [
    [s, 0],
    [s + fi, 1],
    [e - fo, 1],
    [e, 0],
  ];
}

function gainAt(points, t) {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, g1] = points[i];
    const [t0, g0] = points[i - 1];
    if (t <= t1) return t1 > t0 ? g0 + ((g1 - g0) * (t - t0)) / (t1 - t0) : g1;
  }
  return points[points.length - 1][1];
}

// Devuelve { src, gain } o null si el clip ya ha pasado.
// until (opcional): segundo de la línea de tiempo donde se corta (fin de bucle).
export function scheduleClip(ctx, buffer, clip, destination, from, when, until = Infinity) {
  if (clip.start + clip.len > until) {
    // Recortar el clip al final de la zona (el corte lleva su microfundido)
    if (clip.start >= until) return null;
    clip = { ...clip, len: until - clip.start, fadeOut: Math.min(clip.fadeOut, until - clip.start) };
  }
  const end = clip.start + clip.len;
  if (end <= from || clip.len <= 0) return null;

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  src.connect(gain);
  gain.connect(destination);

  // Arranque del audio
  const into = Math.max(0, from - clip.start); // segundos ya pasados del clip
  const startAt = when + Math.max(0, clip.start - from);
  const remaining = clip.len - into;
  src.start(startAt, clip.in + into, remaining);

  // Envolvente de fundidos
  const points = envelopePoints(clip, buffer.duration);
  const t0 = Math.max(from, clip.start);
  const g = gain.gain;
  if (into > 0) {
    // Arranca a mitad del clip (play desde el cursor, vuelta del bucle):
    // entrada de 3 ms para no dar un clic
    const t1 = Math.min(end, t0 + 0.003);
    g.setValueAtTime(0, when);
    g.linearRampToValueAtTime(gainAt(points, t1), when + (t1 - from));
    for (const [t, v] of points) {
      if (t > t1) g.linearRampToValueAtTime(v, when + (t - from));
    }
  } else {
    g.setValueAtTime(gainAt(points, t0), when + (t0 - from));
    for (const [t, v] of points) {
      if (t > t0) g.linearRampToValueAtTime(v, when + (t - from));
    }
  }
  return { src, gain };
}

// Forma de la envolvente para dibujarla (mismos números que el audio)
export function clipGainAt(clip, t) {
  return gainAt(envelopePoints(clip), t);
}
