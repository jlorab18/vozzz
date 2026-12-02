// Decodifica un archivo (WAV, MP3…) a AudioBuffer.
// Ojo: decodeAudioData remuestrea a la frecuencia del AudioContext
// (normalmente 48 kHz en Windows).

export async function decodeFile(ctx, file) {
  const data = await file.arrayBuffer();
  return ctx.decodeAudioData(data);
}

export function isAudioFile(file) {
  return (
    file.type.startsWith('audio/') ||
    /\.(wav|mp3|m4a|aac|ogg|flac)$/i.test(file.name)
  );
}
