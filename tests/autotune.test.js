// Autotune (public/worklets/autotune-processor.js) medido con voces sintéticas:
// afinación de la salida, arranques y finales de frase, bypass y armonías.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SR, cents, loadProcessors, pitchTrack, run, send, voice } from './helpers/worklet.js';

const Proc = (await loadProcessors('autotune-processor.js'))['autotune-processor'];
const mask = (key, steps) => {
  const m = new Array(12).fill(false);
  for (const s of steps) m[(key + s) % 12] = true;
  return m;
};
const A_MINOR = mask(9, [0, 2, 3, 5, 7, 8, 10]);
const make = (o = {}) => new Proc({ processorOptions: { mask: A_MINOR, speed: 0, amount: 1, bypass: false, ...o } });
const detune = (f, c) => f * Math.pow(2, c / 1200);

// Errores (cents) de la salida respecto a la nota esperada, ya descontada la latencia
function errors(proc, input, expected, from = 0.3) {
  const lat = proc.latency / SR;
  const y = run(proc, input);
  return pitchTrack(y)
    .filter((p) => p.t - lat >= from && p.f > 0)
    .map((p) => cents(p.f, typeof expected === 'function' ? expected(p.t - lat) : expected));
}
const worst = (errs) => Math.max(...errs.map(Math.abs));

test('afina notas sostenidas desafinadas en graves, medios y agudos (< 3 cents)', () => {
  for (const [f, c] of [[87.31, 25], [110, 30], [220, 35], [220, -40], [659.26, 30], [880, -30]]) {
    const errs = errors(make(), voice(1.5, () => detune(f, c)), f);
    assert.ok(errs.length > 100, `${f} Hz: no se detecta la voz`);
    assert.ok(worst(errs) < 3, `${f} Hz ${c} c: peor error ${worst(errs).toFixed(1)} c`);
  }
});

test('con mucho aire o sin fundamental no hay errores de octava', () => {
  const breathy = errors(make(), voice(1.5, () => detune(220, 30), { breath: 0.35 }), 220);
  assert.ok(worst(breathy) < 25, `aire: ${worst(breathy).toFixed(1)} c`);
  // Voz grave por un micro que apenas recoge la fundamental (paso alto a 220 Hz)
  const x = voice(1.5, () => detune(98, 30));
  for (let pass = 0; pass < 3; pass++) {
    let prevIn = 0;
    let prevOut = 0;
    const a = 1 / (1 + (2 * Math.PI * 220) / SR);
    for (let i = 0; i < x.length; i++) {
      const out = a * (prevOut + x[i] - prevIn);
      prevIn = x[i];
      prevOut = out;
      x[i] = out;
    }
  }
  const thin = errors(make(), x, 98);
  assert.ok(worst(thin) < 10, `sin fundamental: ${worst(thin).toFixed(1)} c`);
});

test('modo duro: el vibrato queda plano; modo natural lo conserva', () => {
  const vib = (t) => detune(220, 40 * Math.sin(2 * Math.PI * 5.5 * t));
  const hard = errors(make(), voice(2, vib), 220);
  assert.ok(worst(hard) < 8, `duro: ${worst(hard).toFixed(1)} c`);
  const natural = errors(make({ speed: 80 }), voice(2, vib), 220);
  assert.ok(worst(natural) > 20, 'el modo natural no debe aplastar el vibrato');
});

test('las frases salen afinadas de principio a fin (arranques y colas)', () => {
  const phrases = voice(3, () => detune(220, 30), {
    amp: (t) => {
      const u = t % 0.5;
      return u < 0.38 ? 0.3 * Math.min(1, u / 0.03) : 0;
    },
  });
  const errs = errors(make(), phrases, 220);
  const bad = errs.filter((c) => Math.abs(c) > 15).length;
  assert.ok(bad <= 2, `${bad} ventanas desafinadas de ${errs.length}`);
});

test('al cambiar de nota salta a la nueva sin quedarse a medias', () => {
  const jump = voice(2, (t) => (t < 1 ? detune(220, 20) : detune(261.63, -20)));
  const errs = errors(make(), jump, (t) => (t < 1 ? 220 : 261.63));
  assert.ok(errs.filter((c) => Math.abs(c) > 15).length <= 1);
});

test('bypass: sale la original exacta con la misma latencia, y se puede activar sin clics', () => {
  const p = make({ bypass: true });
  const x = voice(1.5, () => 220);
  let toggled = false;
  const y = run(p, x, {
    onBlock: (i) => {
      if (!toggled && i >= SR * 0.8) {
        toggled = true;
        send(p, { bypass: false });
      }
    },
  });
  for (let i = p.latency; i < SR * 0.8; i++) assert.equal(y[i], x[i - p.latency]);
  let jump = 0;
  for (let i = 1; i < y.length; i++) {
    assert.ok(Number.isFinite(y[i]));
    jump = Math.max(jump, Math.abs(y[i] - y[i - 1]));
  }
  let inJump = 0;
  for (let i = 1; i < x.length; i++) inJump = Math.max(inJump, Math.abs(x[i] - x[i - 1]));
  assert.ok(jump < inJump * 2.5, `salto de ${jump.toFixed(3)} (entrada ${inJump.toFixed(3)})`);
});

test('armonías: tercera dentro de la escala y octavas', () => {
  const sung = () => voice(1.5, () => detune(220, 10));
  const third = errors(make({ harmony: { deg: 2, semis: 0 }, speed: 12 }), sung(), 261.63); // La -> Do
  assert.ok(worst(third) < 3, `tercera: ${worst(third).toFixed(1)} c`);
  const up = errors(make({ harmony: { deg: 0, semis: 12 }, speed: 12 }), sung(), 440);
  assert.ok(worst(up) < 3, `octava arriba: ${worst(up).toFixed(1)} c`);
  const down = errors(make({ harmony: { deg: 0, semis: -12 }, speed: 12 }), sung(), 110);
  assert.ok(worst(down) < 3, `octava abajo: ${worst(down).toFixed(1)} c`);
});

test('la latencia del worklet coincide con la que compensa el motor', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/audio/effects/autotune.js', import.meta.url), 'utf8');
  assert.match(src, /Math\.ceil\(2\.5 \* Math\.ceil\(sr \/ 80\)\) \+ 160/);
  assert.equal(make().latency, Math.ceil(2.5 * Math.ceil(SR / 80)) + 160);
});
