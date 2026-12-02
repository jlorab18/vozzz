// Volumen: fader + panoramización.
// Parámetros: gainDb (dB), pan (-1 izquierda … 1 derecha)
//
//   feed -> fader -> estéreo (mono se copia a los dos lados) -> L·gL, R·gR -> wet
//
// Ley de potencia constante: en el centro cada lado sale tal cual (como antes)
// y al mover el panorama el volumen total no cambia. El StereoPannerNode del
// navegador, con señal estéreo, sumaba los dos lados al irse a un extremo:
// la voz sonaba 3 dB más fuerte a un lado que en el centro.

import { EffectBlock, dbToGain } from './EffectBlock.js';

export function panGains(pan) {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  const a = ((p + 1) * Math.PI) / 4; // 0 (izquierda) … π/2 (derecha)
  return { left: Math.SQRT2 * Math.cos(a), right: Math.SQRT2 * Math.sin(a) };
}

export class VolumeBlock extends EffectBlock {
  constructor(ctx) {
    super(ctx);
    this.gain = ctx.createGain();
    this.stereo = ctx.createGain();
    this.stereo.channelCount = 2;
    this.stereo.channelCountMode = 'explicit';
    this.stereo.channelInterpretation = 'speakers';
    this.split = ctx.createChannelSplitter(2);
    this.left = ctx.createGain();
    this.right = ctx.createGain();
    this.merge = ctx.createChannelMerger(2);
    this.feed.connect(this.gain);
    this.gain.connect(this.stereo);
    this.stereo.connect(this.split);
    this.split.connect(this.left, 0);
    this.split.connect(this.right, 1);
    this.left.connect(this.merge, 0, 0);
    this.right.connect(this.merge, 0, 1);
    this.merge.connect(this.wet);
  }

  apply(p) {
    this.ramp(this.gain.gain, dbToGain(p.gainDb));
    const { left, right } = panGains(p.pan);
    this.ramp(this.left.gain, left);
    this.ramp(this.right.gain, right);
  }
}
