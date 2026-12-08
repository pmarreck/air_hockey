// Lifting the paddle. With no finger on the table the paddle lifts where it
// is and passes over the puck. It flies to where the finger next goes down at
// its usual top speed, and lands there. Set down partly over the puck, it
// carries the puck until it lifts again, as players free a stuck puck on a
// real table. Both the JavaScript reference and the shipped Roc core must
// play these rules, bit for bit alike.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const asset = name => pathToFileURL(join(website, name));
const [{compileCore}, {newMatch, createPhysics, TABLE, HZ}, {digest}, {createCore}] = await Promise.all(
  ['core.mjs', 'physics.mjs', 'protocol.mjs', 'core-wasm.mjs'].map(name => import(asset(name))));
const coreMath = new WebAssembly.Module(await readFile(new URL(asset('core-math.wasm'))));
const engines = {
  reference: createPhysics(compileCore(coreMath)),
  roc: createCore(new WebAssembly.Module(await readFile(new URL(asset('core.wasm')))), coreMath),
};
const UP = 1;
// The north paddle parked out of the way.
const away = [1.05, .2];

// Run `ticks` ticks of `targets` (the south player's, with the north paddle
// parked) from `state`, returning every state.
function run(physics, state, ticks, south) {
  const states = [state];
  for (let n = 0; n < ticks; n++) states.push(state = physics.step(state, [away, south(n, state)]));
  return states;
}
const at = (puck, south) => ({...newMatch(), puck, mallets: [[...away, 0, 0], south]});

for (const [name, physics] of Object.entries(engines)) {
  test(`${name}: a lifted paddle stays where it lifted and the puck slides under it`, () => {
    // The puck heads straight at the south paddle.
    const start = at([.61, 1.4, 0, 2, 0], [.61, 2.0, 0, 0]);
    const down = run(physics, start, 60, () => [.61, 2.0]);
    assert.ok(down.at(-1).puck[3] < 0, 'a paddle on the table turns the puck back');
    const lifted = run(physics, start, 60, () => [.3, 1.5, UP]);
    assert.deepEqual(lifted[1].mallets[1], [.61, 2.0, 1, 0], 'it lifts at once, where it was');
    assert.ok(lifted.every(state => state.mallets[1][0] === .61 && state.mallets[1][1] === 2.0), 'with no finger it does not move');
    assert.ok(lifted.at(-1).puck[3] > 0 && lifted.at(-1).puck[1] > 2.0, 'the puck slides on under it');
  });

  test(`${name}: a lifted paddle flies over the puck at top speed and lands where the finger is`, () => {
    // Lifted at the near end, with the puck between it and the finger.
    const start = at([.61, 1.6, 0, 0, 0], [.61, 2.0, 1, 0]);
    const states = run(physics, start, 40, () => [.61, 1.3]);
    const landed = states.findIndex(state => state.mallets[1][2] === 0);
    // 0.7 m at 6.4 m/s takes 13 ticks.
    assert.ok(landed >= 13 && landed <= 15, `lands after its flight: tick ${landed}`);
    assert.deepEqual(states[landed].mallets[1].slice(0, 2), [.61, 1.3], 'lands on the finger');
    assert.deepEqual(states.at(-1).puck.slice(0, 2), [.61, 1.6], 'never touched the puck it flew over');
    const hover = run(physics, at([.61, 1.6, 0, 0, 0], [.4, 1.9, 1, 0]), 1, () => [.4, 1.9]);
    assert.deepEqual(hover[1].mallets[1], [.4, 1.9, 0, 0], 'a finger on the spot it hovers over sets it down at once');
  });

  test(`${name}: set down partly over a stuck puck, the paddle carries it out and lets go when lifted`, () => {
    // A puck at rest in the near corner, against the end rail beside the goal.
    const corner = [.1, TABLE.length - .04, 0, 0, 0];
    const still = physics.step(at(corner, [.61, 2.0, 0, 0]), [away, [.61, 2.0]]);
    assert.notDeepEqual(still.puck.slice(0, 2), corner.slice(0, 2), 'a resting puck there is served again');
    // Lifted, the paddle lands partly over it.
    const landing = [.15, TABLE.length - .12];
    let state = at(corner, [...landing, 1, 0]);
    state = physics.step(state, [away, landing]);
    assert.deepEqual(state.mallets[1], [...landing, 0, 1], 'it lands holding the puck');
    assert.deepEqual(state.puck.slice(0, 2), corner.slice(0, 2), 'held, the puck is not served again');
    const offset = [state.puck[0] - state.mallets[1][0], state.puck[1] - state.mallets[1][1]];
    // Dragged toward the middle of the table, the puck comes along.
    const pulled = run(physics, state, 60, () => [.5, 1.6]);
    const end = pulled.at(-1);
    assert.equal(end.mallets[1][3], 1, 'still carrying');
    assert.ok(Math.abs(end.puck[0] - end.mallets[1][0] - offset[0]) < 1e-9 && Math.abs(end.puck[1] - end.mallets[1][1] - offset[1]) < 1e-9,
      'the puck keeps its place under the rim');
    // Pulled along and let go mid-move, it slides on at the paddle's speed.
    const moving = run(physics, end, 3, () => [.9, 1.5]).at(-1);
    const speed = Math.hypot(moving.puck[2], moving.puck[3]);
    assert.ok(speed > 3, `pulled fast: ${speed} m/s`);
    const released = run(physics, moving, 30, () => [.9, 1.5, UP]);
    assert.equal(released[1].mallets[1][3], 0, 'lifting lets go');
    assert.ok(Math.hypot(released[1].puck[0] - moving.puck[0], released[1].puck[1] - moving.puck[1]) > .01, 'and the puck slides on');
    assert.ok(released.at(-1).puck[1] < moving.puck[1] - .1, 'in the direction it was pulled');
  });

  test(`${name}: a held puck dragged into a rail stays on the table, held, and comes back out`, () => {
    const landing = [.3, 1.8];
    let state = physics.step(at([.2, 1.75, 0, 0, 0], [...landing, 1, 0]), [away, landing]);
    assert.equal(state.mallets[1][3], 1);
    // Dragged hard into the side rail, the puck is pressed between the rail
    // and the paddle: it goes further under the rim, not through the rail.
    const pressed = run(physics, state, 30, () => [TABLE.mallet, 1.8]);
    assert.ok(pressed.every(s => s.puck[0] >= TABLE.puck && s.mallets[1][3] === 1), 'held, and never through the rail');
    const back = run(physics, pressed.at(-1), 30, () => [.6, 1.8]).at(-1);
    assert.equal(back.mallets[1][3], 1);
    assert.ok(back.puck[0] > .4, 'the puck comes away from the rail with the paddle');
  });
}

test('a match where no paddle lifts hashes as before; a lifted paddle changes the hash', () => {
  const state = newMatch();
  assert.equal(digest(state), digest({...state, mallets: state.mallets.map(m => m.slice(0, 2))}));
  const lifted = {...state, mallets: [state.mallets[0], [.61, 2.0, 1, 0]]};
  assert.notEqual(digest(lifted), digest(state));
  assert.notEqual(digest(lifted), digest({...state, mallets: [state.mallets[0], [.61, 2.0, 0, 1]]}));
});

test('the reference and the Roc core agree bit for bit in random play with lifting', () => {
  for (const seed of [3, 11, 29]) {
    let a = 1103515245 * seed >>> 0;
    const random = () => (a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    let expected = newMatch(), actual = newMatch(), targets = [[.61, .34], [.61, 2.0]];
    for (let tick = 0; tick < 4 * HZ * 5; tick++) {
      if (random() < .08) {
        targets = [[random() * TABLE.width, random() * TABLE.middleY, random() < .3 ? UP : 0],
          [random() * TABLE.width, TABLE.middleY + random() * TABLE.middleY, random() < .3 ? UP : 0]];
      }
      expected = engines.reference.step(expected, targets);
      actual = engines.roc.step(actual, targets);
      assert.deepEqual(actual, expected, `seed ${seed} tick ${tick}`);
    }
  }
});
