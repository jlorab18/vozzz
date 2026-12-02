// Orden fijo de la cadena de efectos de cada pista, el de un estudio:
//   limpiar (puerta) -> afinar -> controlar dinámica y tono -> quitar «s» ->
//   color (saturación) -> voces extra (armonías, doblador) -> espacio (delay, reverb)
// La puerta va antes del autotune para que no intente afinar el ruido; el
// autotune antes de las armonías para que estas salgan de la nota ya afinada.
// «Preestablecido» no procesa audio: ajusta los demás bloques de golpe.

export const CHAIN = [
  { id: 'preset', label: 'Preestablecido', icon: 'preset' },
  { id: 'gate', label: 'Puerta', icon: 'gate' },
  { id: 'autotune', label: 'Autotune', icon: 'autotune' },
  { id: 'compressor', label: 'Compresor', icon: 'compressor' },
  { id: 'eq', label: 'EQ', icon: 'eq' },
  { id: 'deesser', label: 'De-esser', icon: 'deesser' },
  { id: 'saturation', label: 'Saturación', icon: 'saturation' },
  { id: 'distortion', label: 'Distorsión', icon: 'distortion' },
  { id: 'harmony', label: 'Armonías', icon: 'harmony' },
  { id: 'doubler', label: 'Doblador', icon: 'doubler' },
  { id: 'chorus', label: 'Chorus', icon: 'chorus' },
  { id: 'radio', label: 'Radio', icon: 'radio' },
  { id: 'fx', label: 'FX', icon: 'fx' },
  { id: 'reverb', label: 'Reverberación', icon: 'reverb' },
  { id: 'volume', label: 'Volumen', icon: 'volume' },
];

// Bloques que procesan audio, en orden
export const AUDIO_BLOCKS = [
  'gate',
  'autotune',
  'compressor',
  'eq',
  'deesser',
  'saturation',
  'distortion', // voz rota, antes de las voces extra para que también suenen rotas
  'harmony',
  'doubler',
  'chorus',
  'radio', // después de armonías y chorus: toda la voz suena «por la radio»
  'fx', // el eco repite lo que ya suena por la radio
  'reverb',
  'volume',
];
