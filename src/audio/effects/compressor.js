// Compresor: ahora es un AudioWorklet propio (public/worklets/vocal-processor.js,
// «compressor-processor»). El DynamicsCompressorNode del navegador gastaba
// muchísima CPU (era lo que más pesaba de la cadena) y retrasaba 6 ms.
// Parámetros: threshold (dB), ratio, attack (ms), release (ms), knee (dB), makeup (dB)

export { CompressorBlock } from './workletBlock.js';
