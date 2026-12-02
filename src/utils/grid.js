// Rejilla musical (4/4): compases, pulsos y subdivisiones según el BPM.

export const BEATS_PER_BAR = 4;
export const DEFAULT_BPM = 100;
export const MIN_BPM = 40;
export const MAX_BPM = 240;

export const GRID_OPTIONS = [
  { id: 'off', label: 'Sin rejilla', beats: 0 },
  { id: 'bar', label: 'Compás', beats: 4 },
  { id: 'beat', label: 'Pulso (1/4)', beats: 1 },
  { id: '1/8', label: 'Corchea (1/8)', beats: 0.5 },
  { id: '1/16', label: 'Semicorchea (1/16)', beats: 0.25 },
];

export const beatSeconds = (bpm) => 60 / bpm;
export const barSeconds = (bpm) => (60 / bpm) * BEATS_PER_BAR;

// Duración de un paso de rejilla en segundos (0 = sin rejilla)
export function gridStep(bpm, grid) {
  const opt = GRID_OPTIONS.find((g) => g.id === grid);
  return opt && opt.beats ? opt.beats * beatSeconds(bpm) : 0;
}

// Ajusta un tiempo al paso de rejilla más cercano
export function snapTime(t, bpm, grid) {
  const step = gridStep(bpm, grid);
  return step ? Math.round(t / step) * step : t;
}
