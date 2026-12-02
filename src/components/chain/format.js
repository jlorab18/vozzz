// Formatos de los valores que muestran los mandos

export const fmtDb = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
export const fmtDbPlain = (v) => `${v.toFixed(1)} dB`;
export const fmtMs = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
export const fmtHz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`);
export const fmtRatio = (v) => `${v.toFixed(1)}:1`;
export const fmtPct = (v) => `${Math.round(v * 100)} %`;
export const fmtSec = (v) => `${v.toFixed(1)} s`;
export const fmtPan = (v) => {
  const n = Math.round(Math.abs(v) * 100);
  if (n === 0) return 'Centro';
  return v < 0 ? `I ${n}` : `D ${n}`;
};
