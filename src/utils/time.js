// Formatea segundos como m:ss(.cc)
export function formatTime(sec, decimals = 2) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const whole = Math.floor(s);
  let frac = '';
  if (decimals > 0) {
    const f = Math.floor((s - whole) * 10 ** decimals);
    frac = '.' + String(f).padStart(decimals, '0');
  }
  return `${m}:${String(whole).padStart(2, '0')}${frac}`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
