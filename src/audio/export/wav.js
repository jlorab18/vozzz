// Codificador WAV (RIFF) sin librerías.
// Formatos: 16 bits (con dither TPDF), 24 bits enteros o 32 bits coma flotante.

const writeStr = (view, offset, s) => {
  for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
};

// channels: Float32Array[] (todas de la misma longitud). gain: ganancia final.
export function encodeWav(channels, sampleRate, { bitDepth = 24, gain = 1 } = {}) {
  const numCh = channels.length;
  const frames = channels[0].length;
  const float = bitDepth === 32;
  const bytes = bitDepth / 8;
  const blockAlign = numCh * bytes;
  const dataSize = frames * blockAlign;
  // PCM: cabecera de 44 bytes. Float: fmt de 18 bytes + bloque «fact» (lo pide la norma)
  const header = float ? 58 : 44;
  const buf = new ArrayBuffer(header + dataSize);
  const v = new DataView(buf);

  writeStr(v, 0, 'RIFF');
  v.setUint32(4, header - 8 + dataSize, true);
  writeStr(v, 8, 'WAVE');
  writeStr(v, 12, 'fmt ');
  v.setUint32(16, float ? 18 : 16, true);
  v.setUint16(20, float ? 3 : 1, true); // 1 = PCM, 3 = IEEE float
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bitDepth, true);
  let p = 36;
  if (float) {
    v.setUint16(p, 0, true); // cbSize
    writeStr(v, p + 2, 'fact');
    v.setUint32(p + 6, 4, true);
    v.setUint32(p + 10, frames, true);
    p += 14;
  }
  writeStr(v, p, 'data');
  v.setUint32(p + 4, dataSize, true);
  p += 8;

  if (float) {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++, p += 4) v.setFloat32(p, channels[c][i] * gain, true);
    }
  } else if (bitDepth === 16) {
    // Dither triangular (TPDF) de ±1 LSB: evita la distorsión de cuantización
    // en colas de reverb y fundidos al bajar a 16 bits.
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++, p += 2) {
        const d = Math.random() - Math.random();
        let s = Math.round(channels[c][i] * gain * 32767 + d);
        if (s > 32767) s = 32767;
        else if (s < -32768) s = -32768;
        v.setInt16(p, s, true);
      }
    }
  } else {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++, p += 3) {
        let s = Math.round(channels[c][i] * gain * 8388607);
        if (s > 8388607) s = 8388607;
        else if (s < -8388608) s = -8388608;
        v.setUint8(p, s & 0xff);
        v.setUint8(p + 1, (s >> 8) & 0xff);
        v.setUint8(p + 2, (s >> 16) & 0xff);
      }
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function wavSize(frames, numCh, bitDepth) {
  return (bitDepth === 32 ? 58 : 44) + frames * numCh * (bitDepth / 8);
}
