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
import {load, newCore, tableOf} from './site.mjs';

const [{digest}, {finished}] = await Promise.all(['protocol.mjs', 'match.mjs'].map(load));
const roc = newCore(), newMatch = settings => roc.newMatch(settings), TABLE = tableOf(roc.newMatch().world);
const recorded = name => readFile(new URL(name, import.meta.url), 'utf8').then(JSON.parse);

// A small deterministic generator, so every failure reproduces.
function generator(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 11n) / 2 ** 53;
  };
}

// The page carries a state's world by WORLD_FIELDS, in the order core/main.roc
// keeps it in the exchange buffer. Both are written by hand, so this holds
// them to Physics.World: a field added, dropped or moved in one place and not
// the others fails here.
const camel = name => ({r: 'puck', mr: 'mallet'})[name] ?? name.replace(/_(.)/g, (_, c) => c.toUpperCase());
function worldOrders(physics, main) {
  const body = (text, start) => text.slice(text.indexOf(start)).split('\n}')[0];
  const world = [...physics.match(/World : \{([^}]*)\}/)[1].matchAll(/(\w+) :/g)].map(m => camel(m[1]));
  const reads = [...body(main, 'read_world! = ').matchAll(/(\w+): \w+!\((?:world_base \+ )?(\d+)\)/g)];
  const read = reads.every((m, i) => Number(m[2]) === i) ? reads.map(m => camel(m[1])) : 'out of slot order';
  const write = [...body(main, 'write_world! = ').match(/values = \[([^\]]*)\]/)[1].matchAll(/w\.(\w+)/g)].map(m => camel(m[1]));
  return {world, read, write};
}

test('the page reads and writes the world in the order the core keeps it', async () => {
  const source = name => readFile(new URL(`../core/${name}`, import.meta.url), 'utf8');
  const [physics, main, {WORLD_FIELDS}] = await Promise.all([source('Physics.roc'), source('main.roc'), load('core-wasm.mjs')]);
  const fields = [...WORLD_FIELDS];
  assert.deepEqual(worldOrders(physics, main), {world: fields, read: fields, write: fields});
  const moved = main.replace('w.glide, w.air_drag', 'w.air_drag, w.glide');
  assert.notDeepEqual(worldOrders(physics, moved).write, fields, 'a control: a moved field fails');
});

// The settings' defaults convert to exactly the numbers the physics used as
// constants before it had settings, so default play is unchanged.
test('a new match\'s world is today\'s constants, bit for bit', () => {
  const world = roc.newMatch().world;
  const today = {width: 1.22, height: 2.34, wonAt: 7, puck: .0555, mallet: .101, leftPost: .30, rightPost: .92,
    share: 1, dragWeight: 1, paddleBounce: .91, railImpulse: 1.88, postBounce: .84, paddleGrip: .25, railGrip: .15,
    postGrip: .1, glide: .00075, airDrag: .6, airOff: 5, paddleTop: 6.4, puckTop: 16, slope: 0, post: .012};
  assert.deepEqual(Object.keys(world), Object.keys(today));
  for (const [key, value] of Object.entries(today)) assert.ok(Object.is(world[key], value), `${key}: ${world[key]} is not ${value}`);
});

test('the Roc core reproduces the recorded replay checkpoints', () => {
  assert.deepEqual(replay(roc, newMatch(), digest, fixture), fixture.checkpoints);
});

// Recorded by scripts/record-dense-replay.mjs: a match of frequent mallet,
// post and rail contacts, checked after every span. Unlike replay-v1, the
// dense replays fail a one-ulp collision change or a naive hypot.
const dense = await recorded('replay-dense-v3.json');

// The dense replay's match is won during its last span. It was recorded when
// a finished match's clock stood still, as it no longer does (a lockstep
// session froze on that tick), so its last checkpoint holds the tick the
// match was won on: the final state must match it in everything but the
// tick, which has run on to the span's end.
test('the Roc core reproduces the dense collision replay', () => {
  assert.equal(dense.checkpoints.length, dense.spans.length + 1);
  const played = replay(roc, newMatch(), digest, {spans: dense.spans.slice(0, -1)});
  assert.deepEqual(played, dense.checkpoints.slice(0, -1));
  let state = {...newMatch(), tick: 0};
  for (const {ticks, targets} of dense.spans) for (let n = 0; n < ticks; n++) state = roc.step(state, targets);
  const [wonOn, recorded] = dense.checkpoints.at(-1), last = dense.spans.at(-1).ticks;
  assert.ok(finished(state) && state.tick > wonOn && state.tick === played.at(-1)[0] + last, `ended at tick ${state.tick}`);
  assert.equal(digest({...state, tick: wonOn}), recorded);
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

// A finished match stands still, but its clock runs on: the lockstep session
// confirms one tick after another, and a tick that never came would hold it
// on the same one forever.
test('the Roc core keeps a finished match as it was, ticking on, and an unchanged score array', () => {
  const done = {...newMatch(), score: [7, 3]};
  assert.deepEqual(roc.step(done, done.mallets), {...done, tick: done.tick + 1});
  const state = newMatch();
  assert.equal(roc.step(state, state.mallets).score, state.score);
});
