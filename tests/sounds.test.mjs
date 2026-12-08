// What the table sounds like, read from successive states of the real
// physics: hits are heard where they happen and as hard as they are, and the
// puck's flight between them is silent however fast drag slows it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {impulse, QUIET, sounds} from '../web/sounds.mjs';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const load = name => import(pathToFileURL(join(website, name)));
const [{compileCore}, {newMatch, createPhysics, TABLE}] = await Promise.all(['core.mjs', 'physics.mjs'].map(load));
const physics = createPhysics(compileCore(new WebAssembly.Module(await readFile(join(website, 'core-math.wasm')))));

// Mallets out of the puck's way, held where they are.
const parked = [[.15, .34], [.15, 2.0]];

// The sounds heard on each tick of `ticks`, from `puck` with the mallets at `mallets`.
function play(puck, ticks, mallets = parked, side = 1) {
  let state = {...newMatch(), puck, mallets};
  const heard = [];
  for (let tick = 1; tick <= ticks; tick++) {
    const next = physics.step(state, mallets);
    for (const sound of sounds(state, next, side)) heard.push({tick, ...sound, at: next.puck.slice(0, 2)});
    state = next;
  }
  return heard;
}

test('a hard shot flies silently, however much drag slows it, until it hits the rail', () => {
  // At 12 m/s the puck loses about 0.7 m/s to drag on every tick: a change in
  // speed alone would sound like a hit on every one.
  let state = {...newMatch(), puck: [1.0, 1.17, 0, -12, 0], mallets: parked};
  const next = physics.step(state, parked);
  assert.ok(Math.hypot(state.puck[2], state.puck[3]) - Math.hypot(next.puck[2], next.puck[3]) > QUIET);
  assert.ok(impulse(state.puck, next.puck) < 1e-9, 'drag alone is no hit');
  const heard = play([1.0, 1.17, 0, -12, 0], 40);
  assert.ok(heard.length >= 1, 'the rail is heard');
  assert.equal(heard[0].kind, 'rail');
  assert.ok(heard[0].at[1] < .1, 'it is heard at the end rail, not on the way there');
  // Drag has slowed the puck a lot by the rail, but it still hits harder
  // than a soft shot does.
  const [soft] = play([1.0, 1.17, 0, -2, 0], 200);
  assert.equal(soft.kind, 'rail');
  assert.ok(heard[0].strength > 1.5 * soft.strength && soft.strength > QUIET, `${heard[0].strength} against ${soft.strength} m/s`);
  assert.ok(Math.abs(heard[0].x - 1.0) < .05, 'it is heard where it hit');
});

test('the puck striking a paddle, and a goal post, is heard as that', () => {
  const paddle = play([.61, 1.17, 0, -4, 0], 40, [[.61, .5], [.15, 2.0]]);
  assert.equal(paddle[0]?.kind, 'paddle');
  const post = play([TABLE.leftPost, .6, 0, -4, 0], 40, [[1.05, .5], [1.05, 2.0]]);
  assert.equal(post[0]?.kind, 'post');
});

test('the opening serve, slow as it is, is heard bouncing off the waiting paddle', () => {
  // A head-on bounce reverses the puck: the hit is the whole change in its
  // velocity, not only the speed it comes back with.
  const match = newMatch();
  const heard = play(match.puck, 600, match.mallets);
  assert.equal(heard[0]?.kind, 'paddle');
  assert.ok(heard[0].strength > QUIET, `${heard[0].strength} m/s`);
});

test('a puck at rest against a rail, or gliding slowly, makes no sound', () => {
  assert.deepEqual(play([TABLE.puck, 1.17, 0, 0, 0], 240), []);
  assert.deepEqual(play([TABLE.puck + .2, 1.17, 0, .1, 0], 240), []);
});

test('a lifted paddle set down is heard landing, and a puck carried under it makes no hit sounds', () => {
  // Lifted beside a resting puck, the paddle comes down partly over it.
  const lifted = [[.15, .34, 0, 0], [.7, 1.9, 1, 0]];
  let state = {...newMatch(), puck: [.6, 1.85, 0, 0, 0], mallets: lifted};
  const heard = [];
  const tick = target => {
    const next = physics.step(state, [parked[0], target]);
    heard.push(...sounds(state, next, 1));
    state = next;
  };
  tick([.65, 1.9]);
  assert.equal(state.mallets[1][3], 1, 'it holds the puck');
  assert.deepEqual(heard.map(s => s.kind), ['land']);
  // Dragged back and forth, the puck turns with it, silently.
  for (const target of [[.4, 1.6], [.9, 1.9], [.5, 1.5], [.8, 2.0]]) for (let n = 0; n < 20; n++) tick(target);
  assert.equal(state.mallets[1][3], 1, 'still holding it');
  assert.deepEqual(heard.map(s => s.kind), ['land']);
});

test('a goal is heard as the player\'s own or the other\'s, and the last one as the match\'s end', () => {
  const before = {...newMatch(), score: [2, 6]};
  const near = {...before, score: [2, 7], puck: [.61, .52, 0, .5, 0]};
  assert.deepEqual(sounds(before, near, 1).map(s => [s.kind, s.strength]), [['goal', 1], ['won', 1]]);
  assert.deepEqual(sounds(before, near, 0).map(s => [s.kind, s.strength]), [['goal', -1], ['lost', 1]]);
  const far = {...before, score: [3, 6]};
  assert.deepEqual(sounds(before, far, 1).map(s => [s.kind, s.strength]), [['goal', -1]]);
});

test('sounds are placed from the listener\'s side of the table', () => {
  const [near] = play([1.0, 1.17, 0, -12, 0], 40, parked, 1);
  const [far] = play([1.0, 1.17, 0, -12, 0], 40, parked, 0);
  assert.ok(Math.abs(near.x - 1.0) < .05 && Math.abs(far.x - (TABLE.width - 1.0)) < .05);
});
