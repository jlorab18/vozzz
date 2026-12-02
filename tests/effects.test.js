// Efectos creativos: presets, proyectos antiguos y lo que puede tocar el productor IA.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARAMS, PRESETS, defaultEffects, ensureEffects, presetEffects } from '../src/audio/effects/presets.js';
import { AUDIO_BLOCKS } from '../src/audio/effects/chainOrder.js';
import { applyMixTool, projectContext } from '../src/assistant/protocol.js';
import { panGains } from '../src/audio/effects/volume.js';

test('panorama de potencia constante: el centro no cambia y a un lado no sube el volumen', () => {
  const power = (p) => panGains(p).left ** 2 + panGains(p).right ** 2;
  assert.ok(Math.abs(panGains(0).left - 1) < 1e-9 && Math.abs(panGains(0).right - 1) < 1e-9);
  for (const p of [-1, -0.5, 0.3, 1]) assert.ok(Math.abs(power(p) - 2) < 1e-9, `pan ${p}`);
  assert.ok(Math.abs(panGains(-1).right) < 1e-9);
});

test('cada bloque de la cadena tiene valores por defecto y aparece una sola vez', () => {
  assert.equal(new Set(AUDIO_BLOCKS).size, AUDIO_BLOCKS.length);
  for (const b of AUDIO_BLOCKS) assert.ok(DEFAULT_PARAMS[b], b);
  assert.ok(AUDIO_BLOCKS.indexOf('radio') < AUDIO_BLOCKS.indexOf('fx'));
});

test('un proyecto guardado antes de los efectos creativos se completa sin cambiar su sonido', () => {
  const old = defaultEffects('voice');
  delete old.chorus;
  delete old.radio;
  delete old.distortion;
  old.fx = { bypass: false, params: { time: 300, feedback: 0.2, mix: 0.1, bpm: 100 } };
  const fixed = ensureEffects(old);
  for (const b of ['chorus', 'radio', 'distortion']) assert.equal(fixed[b].bypass, true);
  assert.equal(fixed.fx.params.time, 300);
  assert.equal(fixed.fx.params.pingpong, false);
  assert.equal(fixed.fx.params.duck, 0);
  assert.equal(ensureEffects(fixed), fixed); // ya completo: mismo objeto
});

test('los presets nuevos activan sus efectos y ajustan el eco al tempo', () => {
  const fx = presetEffects('dancehall-adlib', defaultEffects('voice'), 120);
  assert.equal(fx.distortion.bypass, false);
  assert.equal(fx.fx.params.pingpong, true);
  assert.equal(fx.fx.params.time, 250); // corchea a 120 BPM
  assert.equal(fx.chorus.bypass, true);
  const radio = presetEffects('intro-radio', fx, 100);
  assert.equal(radio.radio.bypass, false);
  assert.equal(radio.distortion.bypass, true); // lo que el preset no usa se apaga
  const clean = presetEffects('sin-efectos', radio, 100);
  for (const b of ['radio', 'chorus', 'distortion', 'fx']) assert.equal(clean[b].bypass, true);
  assert.ok(PRESETS.some((p) => p.id === 'rnb-sedoso'));
});

test('el productor IA puede usar ping-pong, los creativos y el hueco de la base', () => {
  const state = {
    bpm: 100,
    tracks: [
      { id: 'b', name: 'Base', kind: 'base', clips: [], effects: defaultEffects('base') },
      { id: 'v', name: 'Voz', kind: 'voice', clips: [], effects: defaultEffects('voice') },
    ],
  };
  const actions = [];
  applyMixTool(
    state,
    {
      changes: [
        { trackId: 'b', duckDb: 3 },
        { trackId: 'v', effects: { fx: { bypass: false, params: { pingpong: true, duck: 0.6 } }, radio: { bypass: false, params: { center: 1500 } } } },
      ],
    },
    (a) => actions.push(a),
  );
  assert.equal(actions[0].patch.duckDb, 3);
  assert.equal(actions[1].patch.effects.fx.params.pingpong, true);
  assert.equal(actions[1].patch.effects.radio.bypass, false);
  assert.throws(() => applyMixTool(state, { changes: [{ trackId: 'v', duckDb: 3 }] }, () => {}), /base/);
  assert.throws(() => applyMixTool(state, { changes: [{ trackId: 'v', effects: { fx: { params: { pingpong: 'si' } } } }] }, () => {}));
  const ctx = projectContext(state);
  assert.equal(ctx.tracks[0].duckDb, 0);
  assert.equal(ctx.tracks[1].effects.chorus.bypass, true);
});
