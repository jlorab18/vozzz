// Cadena completa de una pista (orden en chainOrder.js):
//   Puerta -> Autotune -> Compresor -> EQ -> De-esser -> Saturación ->
//   Distorsión -> Armonías -> Doblador -> Chorus -> Radio -> FX -> Reverb -> Volumen
// Se construye una sola vez; después solo se actualizan parámetros.
// Sirve tanto para el AudioContext en vivo como para la exportación offline.

import { AUDIO_BLOCKS } from './chainOrder.js';
import { AutotuneBlock } from './autotune.js';
import { DEFAULT_PARAMS } from './presets.js';
import { CompressorBlock } from './compressor.js';
import { EqBlock } from './eq.js';
import { FxBlock } from './fx.js';
import { ReverbBlock } from './reverb.js';
import { VolumeBlock } from './volume.js';
import { DeesserBlock, GateBlock } from './workletBlock.js';
import { SaturationBlock } from './saturation.js';
import { DoublerBlock } from './doubler.js';
import { HarmonyBlock } from './harmony.js';
import { ChorusBlock, DistortionBlock, RadioBlock } from './creative.js';

const CLASSES = {
  gate: GateBlock,
  autotune: AutotuneBlock,
  compressor: CompressorBlock,
  eq: EqBlock,
  deesser: DeesserBlock,
  saturation: SaturationBlock,
  distortion: DistortionBlock,
  harmony: HarmonyBlock,
  doubler: DoublerBlock,
  chorus: ChorusBlock,
  radio: RadioBlock,
  fx: FxBlock,
  reverb: ReverbBlock,
  volume: VolumeBlock,
};

// Bloques que añaden retardo (el motor lo compensa al reproducir y exportar)
const LATENT = ['autotune', 'harmony'];

export class EffectChainGraph {
  // onLatencyChange: se llama cuando cambia el retardo de la cadena
  constructor(ctx, onLatencyChange = null) {
    this.blocks = {};
    let prev = null;
    for (const id of AUDIO_BLOCKS) {
      const block = new CLASSES[id](ctx);
      this.blocks[id] = block;
      if (prev) prev.output.connect(block.input);
      prev = block;
    }
    this.input = this.blocks[AUDIO_BLOCKS[0]].input;
    this.output = prev.output;
    for (const id of LATENT) this.blocks[id].onLatencyChange = onLatencyChange;
  }

  // Segundos de retardo de la cadena
  get latency() {
    return LATENT.reduce((sum, id) => sum + this.blocks[id].latency, 0);
  }

  // effects: estado de la pista; volumeDb: fader de la pista
  update(effects, volumeDb) {
    const all = !!effects.chainBypass;
    const tuning = effects.autotune?.params ?? DEFAULT_PARAMS.autotune;
    for (const id of AUDIO_BLOCKS) {
      const e = effects[id] ?? { bypass: true, params: DEFAULT_PARAMS[id] };
      if (id === 'volume') {
        // El volumen es el fader de mezcla: no se apaga con el bypass general
        this.blocks.volume.update({ gainDb: volumeDb, pan: e.params.pan }, e.bypass);
      } else if (id === 'harmony') {
        // Las armonías usan la tonalidad de la canción (la del autotune)
        const params = { ...DEFAULT_PARAMS.harmony, ...e.params, key: tuning.key, scale: tuning.scale };
        this.blocks.harmony.update(params, all || e.bypass);
      } else {
        this.blocks[id].update({ ...DEFAULT_PARAMS[id], ...e.params }, all || e.bypass);
      }
    }
  }

  dispose() {
    for (const b of Object.values(this.blocks)) b.dispose();
  }
}
