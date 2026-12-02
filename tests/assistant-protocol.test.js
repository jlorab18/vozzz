import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOOL_DEFINITIONS,
  applyClipTool,
  applyMixTool,
  contextBlock,
  prepareClipEdits,
  prepareMixChanges,
  projectContext,
  validatePreview,
} from '../src/assistant/protocol.js';
import { DEFAULT_PARAMS, defaultEffects } from '../src/audio/effects/presets.js';
import { emptyHistory, recordHistory, undoState } from '../src/state/history.js';

function state() {
  return {
    selectedTrackId: 'voice',
    bpm: 94,
    tracks: ['voice', 'double'].map((id) => ({
      id,
      name: id,
      kind: 'voice',
      effects: defaultEffects('voice'),
      volumeDb: 0,
      clips: [{ id: `${id}-c1`, start: 3, in: 0, len: 4, fadeIn: 0, fadeOut: 0, src: 'private-buffer-id' }],
      takes: [{ id: 'k', private: 'take-content', src: 'private-buffer-id' }],
    })),
    history: emptyHistory,
  };
}

test('only session metadata is sent; audio ids, take contents and private fields stay local', () => {
  const value = state();
  value.apiKey = 'private-key';
  const context = projectContext(value);
  assert.equal(context.tracks[0].end, 7);
  assert.equal(context.tracks[0].clips.length, 1);
  assert.equal(context.tracks[0].takes, 1);
  assert.equal(context.selectedTrackId, 'voice');
  for (const secret of ['private-key', 'private-buffer-id', 'take-content']) assert.ok(!JSON.stringify(context).includes(secret));
  assert.match(contextBlock(value).text, /^<estado_sesion>\{.*\}<\/estado_sesion>$/s);
});

test('every effect block of the chain is exposed to the producer', () => {
  const context = projectContext(state());
  for (const block of ['gate', 'autotune', 'compressor', 'eq', 'deesser', 'saturation', 'harmony', 'doubler', 'fx', 'reverb', 'volume']) {
    assert.ok(context.tracks[0].effects[block], block);
    for (const key of Object.keys(context.tracks[0].effects[block].params)) assert.ok(key in DEFAULT_PARAMS[block], `${block}.${key}`);
  }
  assert.deepEqual(TOOL_DEFINITIONS.map((t) => t.name), ['analyze_voice', 'adjust_mix', 'edit_clips', 'play_preview']);
});

test('effect edits preserve other parameters and original state', () => {
  const value = state();
  const original = structuredClone(value);
  const { changes: [change] } = prepareMixChanges(value, { changes: [{ trackId: 'voice', effects: { eq: { bypass: false, params: { high: 3 } } } }] });
  assert.equal(change.patch.effects.eq.params.high, 3);
  assert.equal(change.patch.effects.eq.params.lowCut, value.tracks[0].effects.eq.params.lowCut);
  assert.deepEqual(change.patch.effects.compressor, value.tracks[0].effects.compressor);
  assert.deepEqual(value, original);
});

test('vocal-pro blocks, mute/solo and song key can be set', () => {
  const dispatched = [];
  applyMixTool(state(), {
    songKey: { key: 9, scale: 'minor' },
    changes: [{ trackId: 'voice', muted: false, solo: true, effects: { deesser: { bypass: false, params: { amount: 6 } }, harmony: { bypass: false, params: { voice1: '3up' } } } }],
  }, (a) => dispatched.push(a));
  assert.equal(dispatched[0].type, 'SET_SONG_KEY');
  assert.equal(dispatched[0].meta, undefined);
  assert.deepEqual(dispatched[1].meta, { history: 'merge' });
  assert.equal(dispatched[1].patch.solo, true);
  assert.equal(dispatched[1].patch.effects.deesser.params.amount, 6);
  assert.equal(dispatched[1].patch.effects.harmony.params.voice1, '3up');
});

test('preset and custom adjustment can be combined', () => {
  const { changes: [change] } = prepareMixChanges(state(), { changes: [{ trackId: 'voice', presetId: 'rnb-calido', volumeDb: -3, effects: { reverb: { params: { mix: 0.12 } } } }] });
  assert.equal(change.patch.effects.preset, 'rnb-calido');
  assert.equal(change.patch.effects.reverb.params.mix, 0.12);
  assert.equal(change.patch.volumeDb, -3);
});

test('a batch is atomic when a later change is invalid', () => {
  const dispatched = [];
  assert.throws(() => applyMixTool(state(), { changes: [{ trackId: 'voice', volumeDb: -4 }, { trackId: 'missing', volumeDb: -4 }] }, (action) => dispatched.push(action)));
  assert.equal(dispatched.length, 0);
});

test('rejects unknown fields, invalid enums, non-numbers and duplicates', () => {
  for (const change of [
    { trackId: 'voice', clips: [] },
    { trackId: 'voice', presetId: 'invented' },
    { trackId: 'voice', effects: { eq: { params: { high: Infinity } } } },
    { trackId: 'voice', effects: { autotune: { params: { key: 1.5 } } } },
    { trackId: 'voice', effects: { autotune: { params: { scale: 'invented' } } } },
    { trackId: 'voice', effects: { harmony: { params: { voice1: 'invented' } } } },
    { trackId: 'voice', effects: { reverb: { bypass: 'maybe' } } },
    { trackId: 'voice', effects: { eq: { params: { constructor: 1 } } } },
    { trackId: 'voice', effects: { constructor: { bypass: false } } },
    { trackId: 'voice', effects: { eq: { treble: 3 } } },
    { trackId: 'voice', volumeDb: 'alto' },
    { trackId: 'voice', muted: 'yes' },
    { trackId: 'nope', volumeDb: -1 },
  ]) assert.throws(() => prepareMixChanges(state(), { changes: [change] }));
  assert.throws(() => prepareMixChanges(state(), { changes: [{ trackId: 'voice', volumeDb: -1 }, { trackId: 'voice', volumeDb: -2 }] }));
  assert.throws(() => prepareMixChanges(state(), { changes: [] }));
});

test('errors tell the AI exactly what to fix', () => {
  assert.throws(() => prepareMixChanges(state(), { changes: [{ trackId: 'voice', effects: { eq: { params: { treble: 3 } } } }] }), /«treble».*lowCut, low, mid, midFreq, high/);
  assert.throws(() => prepareMixChanges(state(), { changes: [{ trackId: 'nope', volumeDb: -1 }] }), /«nope».*voice \(«voice»\)/);
  assert.throws(() => prepareMixChanges(state(), { changes: [{ trackId: 'voice', effects: { harmony: { params: { voice1: 'sexta' } } } }] }), /Opciones: off, 3up/);
});

test('unambiguous slips from the AI are accepted (Gemini, local models)', () => {
  const value = state();
  value.tracks[1].name = 'Voz principal';
  const { changes, songKey } = prepareMixChanges(value, {
    songKey: { key: 'La', scale: 'menor' },
    changes: [
      // nombre en vez de id, números como texto, bypass como texto, parámetros sin «params», alias de bloque
      { trackId: 'voz principal', volumeDb: '-3', effects: { reverb: { bypass: 'false', mix: '0.2' }, delay: { bypass: false, params: { pingpong: 'true' } }, autotune: { params: { key: 'C#', scale: 'Major' } } } },
      // fuera de rango: se ajusta al límite y se avisa
      { trackId: 'voice', volumeDb: 100, effects: { compressor: true } },
    ],
  });
  assert.deepEqual(songKey, { key: 9, scale: 'minor' });
  const [a, b] = changes;
  assert.equal(a.id, 'double');
  assert.equal(a.patch.volumeDb, -3);
  assert.equal(a.patch.effects.reverb.bypass, false);
  assert.equal(a.patch.effects.reverb.params.mix, 0.2);
  assert.equal(a.patch.effects.fx.params.pingpong, true);
  assert.equal(a.patch.effects.autotune.params.key, 1);
  assert.equal(a.patch.effects.autotune.params.scale, 'major');
  assert.equal(b.patch.volumeDb, 6);
  assert.ok(b.summary.some((s) => /fuera de rango: ajustado a 6/.test(s)));
  assert.equal(b.patch.effects.compressor.bypass, false);
  // Un solo cambio sin la lista alrededor
  assert.equal(prepareMixChanges(state(), { changes: { trackId: 'voice', volumeDb: -2 } }).changes[0].patch.volumeDb, -2);
  // Campos de la pista fuera de changes (lo hizo Gemini 3.5 flash-lite en una prueba real)
  assert.equal(prepareMixChanges(state(), { trackId: 'voice', volumeDb: -5 }).changes[0].patch.volumeDb, -5);
  assert.equal(prepareMixChanges(state(), { trackId: 'voice', changes: [{ volumeDb: -4 }] }).changes[0].id, 'voice');
  assert.equal(prepareMixChanges(state(), { trackId: 'voice', changes: [{ trackId: 'voice', volumeDb: -4 }] }).changes.length, 1);
});

test('recording blocks every adjustment', () => {
  assert.throws(() => applyMixTool(state(), { changes: [{ trackId: 'voice', volumeDb: -1 }] }, () => assert.fail('Must not dispatch'), true), /grabación/);
  assert.throws(() => applyClipTool(state(), { trackId: 'voice', operations: [{ op: 'shift', ms: 10 }] }, () => assert.fail('Must not dispatch'), true), /grabación/);
});

test('a multi-track adjustment is one undo step and restores both tracks', () => {
  let value = state();
  const original = structuredClone(value.tracks);
  applyMixTool(value, { changes: [{ trackId: 'voice', volumeDb: -3 }, { trackId: 'double', volumeDb: -8 }] }, (action) => {
    const next = { ...value, tracks: value.tracks.map((track) => (track.id === action.id ? { ...track, ...action.patch } : track)) };
    value = recordHistory(value, next, action);
  });
  assert.equal(value.history.past.length, 1);
  assert.equal(value.tracks[1].volumeDb, -8);
  assert.deepEqual(undoState(value).tracks, original);
});

test('clip edits: fades, silence trimming and shifting are non-destructive and validated', () => {
  const value = state();
  const edit = prepareClipEdits(value, {
    trackId: 'voice',
    operations: [{ op: 'trim_silence', thresholdDb: -45, padMs: 0 }, { op: 'fade', fadeIn: 0.1, fadeOut: 0.3 }, { op: 'shift', ms: -20 }],
  }, { findSilence: () => ({ start: 3.5, end: 6 }) });
  const c = edit.clips[0];
  assert.equal(Math.round(c.start * 1000), 3480); // 3.5 recortado - 20 ms
  assert.equal(c.in, 0.5);
  assert.equal(c.len, 2.5);
  assert.equal(c.fadeIn, 0.1);
  assert.equal(c.fadeOut, 0.3);
  assert.equal(value.tracks[0].clips[0].start, 3); // el estado original no cambia
  assert.throws(() => prepareClipEdits(value, { trackId: 'voice', operations: [{ op: 'shift', ms: -5000 }] }));
  const early = state();
  early.tracks[0].clips[0].start = 0.5;
  assert.throws(() => prepareClipEdits(early, { trackId: 'voice', operations: [{ op: 'shift', ms: -900 }] }), /inicio/);
  assert.throws(() => prepareClipEdits(value, { trackId: 'voice', operations: [{ op: 'erase' }] }));
  assert.throws(() => prepareClipEdits(value, { trackId: 'voice', clipIds: ['nope'], operations: [{ op: 'fade', fadeIn: 1 }] }));
});

test('preview input is validated', () => {
  assert.deepEqual(validatePreview({ action: 'play', from: 10, to: 20 }), { action: 'play', from: 10, to: 20 });
  assert.throws(() => validatePreview({ action: 'play', from: 20, to: 10 }));
  assert.throws(() => validatePreview({ action: 'record' }));
});
