// Latencia de ida y vuelta (lo que tarda la base en salir por los altavoces +
// lo que tarda tu voz en entrar por el micro). Es lo que hay que restar a la
// posición de la toma para que quede alineada con la base.

export function estimateLatency(ctx, trackSettings) {
  const output = (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
  // Chrome expone la latencia de entrada en getSettings().latency; si no, ~10 ms
  const input = typeof trackSettings?.latency === 'number' ? trackSettings.latency : 0.01;
  return output + input;
}

// Busca el inicio de cada clic en la grabación y devuelve la mediana del
// retraso (segundos) entre que se programó y que llegó al micro.
export function analyzeClicks({ data, firstFrame }, clickTimes, sampleRate, gap) {
  const firstTime = firstFrame / sampleRate;

  // Ruido de fondo: antes del primer clic
  const noiseEnd = Math.max(0, Math.floor((clickTimes[0] - firstTime - 0.02) * sampleRate));
  let noise = 0;
  for (let i = 0; i < noiseEnd && i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > noise) noise = a;
  }
  const threshold = Math.max(noise * 4, 0.02);

  const delays = [];
  for (const t of clickTimes) {
    const i0 = Math.max(0, Math.round((t - firstTime) * sampleRate));
    const i1 = Math.min(data.length, i0 + Math.round(gap * 0.9 * sampleRate));
    for (let i = i0; i < i1; i++) {
      if (Math.abs(data[i]) > threshold) {
        delays.push(i / sampleRate + firstTime - t);
        break;
      }
    }
  }

  if (delays.length < Math.ceil(clickTimes.length / 2)) return null;
  const sorted = delays.sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (median < 0.002 || median > 0.5) return null;
  return median;
}
