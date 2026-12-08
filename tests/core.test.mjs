// The Roc core (core.wasm) against the JavaScript reference physics and the
// recorded replay. Both must agree bit for bit, signed zeros included.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {fixture, replay} from './replay.mjs';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const asset = name => pathToFileURL(join(website, name));
const [{compileCore}, {Batch}, {newMatch, createPhysics, TABLE}, {digest}, {createCore}] = await Promise.all(
  ['core.mjs', 'core-math/batch.mjs', 'physics.mjs', 'protocol.mjs', 'core-wasm.mjs'].map(name => import(asset(name))));
const coreMathModule = new WebAssembly.Module(await readFile(new URL(asset('core-math.wasm'))));
const coreModule = new WebAssembly.Module(await readFile(new URL(asset('core.wasm'))));
const reference = createPhysics(compileCore(coreMathModule));
const roc = createCore(coreModule, coreMathModule);

// A small deterministic generator, so every failure reproduces.
function generator(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 11n) / 2 ** 53;
  };
}
const fields = state => [state.tick, ...state.score, ...state.puck, ...state.mallets.flat()];
function assertSame(actual, expected, where) {
  const a = fields(actual), e = fields(expected);
  for (let i = 0; i < e.length; i++) {
    if (!Object.is(a[i], e[i])) assert.fail(`${where}: field ${i} is ${a[i]} in Roc, ${e[i]} in JavaScript`);
  }
}

test('CoreMath Worth programs agree with the scalar exports the Roc core calls', () => {
  const batch = new Batch(coreMathModule), scalar = new WebAssembly.Instance(coreMathModule, {}).exports;
  const program = (inputs, expression) => batch.compileDirect(expression, Array(inputs).fill('f64'), ['f64']);
  const hypot = program(2, '$0 $1 hypot f.'), exp = program(1, '$0 exp f.');
  const clamp = program(3, '$0 $1 fmax $2 fmin f.');
  // The reference's Worth arithmetic and the direct exports the Roc core imports.
  const arithmetic = ['add', 'sub', 'mul', 'div'].map(op => [op, program(2, `$0 $1 f${op} f.`), scalar[`cm_${op}_f64`]]);
  const special = [0, -0, 5e-324, -5e-324, 1e-300, 1, -1, 0.037, 16, 1e300, Infinity, -Infinity, NaN];
  const random = generator(7);
  for (const x of special) {
    assert.ok(Object.is(exp(x), scalar.cr_exp(x)), `exp(${x})`);
    for (const y of special) {
      assert.ok(Object.is(hypot(x, y), scalar.cr_hypot(x, y)), `hypot(${x}, ${y})`);
      for (const [op, worth, direct] of arithmetic) assert.ok(Object.is(worth(x, y), direct(x, y)), `${op}(${x}, ${y})`);
      for (const z of special) assert.ok(Object.is(clamp(x, y, z), Math.min(Math.max(x, y), z)), `clamp(${x}, ${y}, ${z})`);
    }
  }
  for (let i = 0; i < 20000; i++) {
    const x = (random() - .5) * 40, y = (random() - .5) * 40 * 10 ** Math.floor(random() * 6 - 3);
    assert.ok(Object.is(hypot(x, y), scalar.cr_hypot(x, y)), `hypot(${x}, ${y})`);
    assert.ok(Object.is(exp(x / 2), scalar.cr_exp(x / 2)), `exp(${x / 2})`);
    for (const [op, worth, direct] of arithmetic) assert.ok(Object.is(worth(x, y), direct(x, y)), `${op}(${x}, ${y})`);
  }
});

test('the Roc core reproduces the recorded replay checkpoints', () => {
  assert.deepEqual(replay(roc, newMatch(), digest, fixture), fixture.checkpoints);
});

// Recorded by scripts/record-dense-replay.mjs: 400 spans of frequent mallet,
// post and rail contacts, checked after every span. Unlike replay-v1, it
// fails a one-ulp collision change or a naive hypot without the reference.
const dense = JSON.parse(await readFile(new URL('replay-dense-v2.json', import.meta.url), 'utf8'));

test('the reference and the Roc core both reproduce the dense collision replay', () => {
  assert.equal(dense.checkpoints.length, dense.spans.length + 1);
  assert.deepEqual(replay(reference, newMatch(), digest, dense), dense.checkpoints);
  assert.deepEqual(replay(roc, newMatch(), digest, dense), dense.checkpoints);
});

// Recorded by scripts/record-dense-replay.mjs in its lift mode: paddles lift,
// fly over the puck, land partly over it and carry it, checked after every span.
const lift = JSON.parse(await readFile(new URL('replay-lift-v2.json', import.meta.url), 'utf8'));

test('the reference and the Roc core both reproduce the lifting and carrying replay', () => {
  assert.equal(lift.checkpoints.length, lift.spans.length + 1);
  assert.deepEqual(replay(reference, newMatch(), digest, lift), lift.checkpoints);
  assert.deepEqual(replay(roc, newMatch(), digest, lift), lift.checkpoints);
  // The replay has to exercise the rules it pins.
  let state = newMatch(), landings = 0, carrying = 0;
  for (const {ticks, targets} of lift.spans) for (let n = 0; n < ticks; n++) {
    const next = reference.step(state, targets);
    landings += next.mallets.filter((m, i) => state.mallets[i][2] && !m[2]).length;
    if (next.mallets.some(m => m[3])) carrying++;
    state = next;
  }
  assert.ok(landings > 50 && carrying > 500, `${landings} landings, ${carrying} ticks carrying`);
});

test('the Roc core matches the JavaScript physics bit for bit in random play', () => {
  for (const seed of [1, 2, 3, 4]) {
    const random = generator(seed);
    let expected = newMatch(), actual = newMatch(), targets = expected.mallets;
    for (let tick = 0; tick < 2400; tick++) {
      // Mostly small moves, with occasional jumps across the mallet's half.
      if (random() < .1) {
        targets = [[random() * TABLE.width, random() * TABLE.middleY],
          [random() * TABLE.width, TABLE.middleY + random() * TABLE.middleY]];
      } else {
        targets = targets.map(([x, y]) => [x + (random() - .5) * .02, y + (random() - .5) * .02]);
      }
      const opponent = reference.bot(expected), rocOpponent = roc.bot(actual);
      assert.ok(Object.is(rocOpponent[0], opponent[0]) && Object.is(rocOpponent[1], opponent[1]),
        `seed ${seed} tick ${tick}: opponent ${rocOpponent} in Roc, ${opponent} in JavaScript`);
      expected = reference.step(expected, targets);
      actual = roc.step(actual, targets);
      assertSame(actual, expected, `seed ${seed} tick ${tick}`);
    }
  }
});

test('the Roc opponent plays the same practice games from rails, corners and the goal line', () => {
  const home = newMatch().mallets[1];
  for (const [x, y] of [[.05, .1], [1.17, .1], [.05, .55], [1.17, 1], [.61, .1], [.2, .25], [.61, 1.12], [1, .7]]) {
    let expected = {...newMatch(), puck: [x, y, 0, 0, 0], mallets: [[.61, 1.1], home]}, actual = expected;
    for (let tick = 0; tick < 300; tick++) {
      expected = reference.step(expected, [reference.bot(expected), home]);
      actual = roc.step(actual, [roc.bot(actual), home]);
      assertSame(actual, expected, `puck from ${x},${y} tick ${tick}`);
    }
  }
});

test('the Roc core keeps a finished match and an unchanged score array as they were', () => {
  const done = {...newMatch(), score: [7, 3]};
  assert.deepEqual(roc.step(done, done.mallets), done);
  const state = newMatch();
  assert.equal(roc.step(state, state.mallets).score, state.score);
});
