// Colores de las pistas, sacados de la paleta del tema (naranja, rosa, coral…)
export const BASE_COLOR = '#b3a5a8';
export const VOICE_COLORS = ['#ff8243', '#f2609a', '#ffb347', '#c46be8', '#ff6f61'];

export function voiceColor(index) {
  return VOICE_COLORS[index % VOICE_COLORS.length];
}

// Paletas anteriores -> actual (para proyectos guardados con otros colores)
const LEGACY = {
  '#abef29': VOICE_COLORS[0],
  '#b66cf1': VOICE_COLORS[1],
  '#418cff': VOICE_COLORS[2],
  '#e5c84b': VOICE_COLORS[3],
  '#ee7cab': VOICE_COLORS[4],
  '#b6f23a': VOICE_COLORS[0],
  '#7fd4c1': VOICE_COLORS[1],
  '#b9a8f5': VOICE_COLORS[2],
  '#f0a5c8': VOICE_COLORS[3],
  '#8fc1f2': VOICE_COLORS[4],
  '#a4a8b8': BASE_COLOR,
  '#d8d2c2': BASE_COLOR,
};
export const migrateColor = (color) => LEGACY[String(color).toLowerCase()] ?? color;
