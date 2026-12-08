// The Roc core (core.wasm), the game's simulation, against the recorded
// replays, which hold it to exact behavior, signed zeros included. The v3
// replays were recorded from the core itself once the behavior tests passed
// with the bigger puck. The v2 replays they replace, in tests/fixtures, came
// from an earlier, independent JavaScript copy of the physics, which the core
// matched exactly before the puck grew.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {fixture, replay} from './replay.mjs';
import {load, newCore} from './site.mjs';

const [{newMatch, TABLE}, {digest}] = await Promise.all(['match.mjs', 'protocol.mjs'].map(load));
const roc = newCore();
const recorded = name => readFile(new URL(name, import.meta.url), 'utf8').then(JSON.parse);

// A small deterministic generator, so every failure reproduces.
function generator(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 11n) / 2 ** 53;
  };
}

test('the Roc core reproduces the recorded replay checkpoints', () => {
  assert.deepEqual(replay(roc, newMatch(), digest, fixture), fixture.checkpoints);
});

// Recorded by scripts/record-dense-replay.mjs: a match of frequent mallet,
// post and rail contacts, checked after every span. Unlike replay-v1, the
// dense replays fail a one-ulp collision change or a naive hypot.
const dense = await recorded('replay-dense-v3.json');

test('the Roc core reproduces the dense collision replay', () => {
  assert.equal(dense.checkpoints.length, dense.spans.length + 1);
  assert.deepEqual(replay(roc, newMatch(), digest, dense), dense.checkpoints);
});

// Recorded by scripts/record-dense-replay.mjs in its lift mode: paddles lift,
// fly over the puck, land partly over it and carry it, checked after every span.
const lift = await recorded('replay-lift-v3.json');

test('the Roc core reproduces the lifting and carrying replay', () => {
  assert.equal(lift.checkpoints.length, lift.spans.length + 1);
  assert.deepEqual(replay(roc, newMatch(), digest, lift), lift.checkpoints);
  // The replay has to exercise the rules it pins.
  let state = newMatch(), landings = 0, carrying = 0;
  for (const {ticks, targets} of lift.spans) for (let n = 0; n < ticks; n++) {
    const next = roc.step(state, targets);
    landings += next.mallets.filter((m, i) => state.mallets[i][2] && !m[2]).length;
    if (next.mallets.some(m => m[3])) carrying++;
    state = next;
  }
  assert.ok(landings > 50 && carrying > 500, `${landings} landings, ${carrying} ticks carrying`);
});

test('two instances of the core play the same random game, lifting included, and it stays on the table', () => {
  const {width, length, puck: r, mallet, middleY} = TABLE;
  const other = newCore();
  const fields = state => [state.tick, ...state.score, ...state.puck, ...state.mallets.flat()];
  for (const seed of [1, 2, 3, 4]) {
    const random = generator(seed);
    let a = newMatch(), b = newMatch(), targets = [[.61, .34], [.61, 2.0]];
    for (let tick = 0; tick < 2400; tick++) {
      // Mostly small moves, with occasional jumps across the mallet's half,
      // and now and then a finger leaving the table.
      if (random() < .1) {
        targets = [[random() * width, random() * middleY, random() < .2 ? 1 : 0],
          [random() * width, middleY + random() * middleY, random() < .2 ? 1 : 0]];
      } else {
        targets = targets.map(([x, y, up]) => [x + (random() - .5) * .02, y + (random() - .5) * .02, up]);
      }
      const opponent = [roc.bot(a), other.bot(b)];
      assert.ok(opponent[0].every((v, i) => Object.is(v, opponent[1][i])), `seed ${seed} tick ${tick}: opponents differ`);
      a = roc.step(a, targets);
      b = other.step(b, targets);
      const [x, y] = [fields(a), fields(b)];
      assert.ok(x.every((v, i) => Object.is(v, y[i])), `seed ${seed} tick ${tick}: ${x} against ${y}`);
      const [px, py] = a.puck;
      assert.ok(a.puck.every(Number.isFinite), `seed ${seed} tick ${tick}: ${a.puck}`);
      // The puck stays between the side rails, and within a puck of the end
      // lines: it leaves only through a goal mouth, and is served again.
      assert.ok(px >= r && px <= width - r && py >= -r && py <= length + r, `seed ${seed} tick ${tick}: puck at ${px},${py}`);
      assert.ok(a.mallets[0][1] <= middleY - mallet && a.mallets[1][1] >= middleY + mallet, `seed ${seed} tick ${tick}: a mallet crossed the middle`);
    }
  }
});

test('the Roc core keeps a finished match and an unchanged score array as they were', () => {
  const done = {...newMatch(), score: [7, 3]};
  assert.deepEqual(roc.step(done, done.mallets), done);
  const state = newMatch();
  assert.equal(roc.step(state, state.mallets).score, state.score);
});
