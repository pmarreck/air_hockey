// The table's air, in the shipped Roc core. Each player's target carries their
// air switch; the air is on while the two switches agree, so either player can
// turn it off or back on. The blower takes a second to spin down or up, and
// without the air the puck drags on the table to a stop.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load, newCore} from './site.mjs';

const [{HZ}, {digest}] = await Promise.all(['match.mjs', 'protocol.mjs'].map(load));
const physics = newCore(), newMatch = () => physics.newMatch();
// Both paddles parked by the side rails, clear of the puck's path; `north`
// and `south` are the two players' switches.
const targets = (north, south) => [[1.1, .2, 0, north], [.12, 2.2, 0, south]];
const at = puck => ({...newMatch(), puck, mallets: [[1.1, .2, 0, 0], [.12, 2.2, 0, 0]]});
function run(state, ticks, north, south) {
  const states = [state];
  for (let n = 0; n < ticks; n++) states.push(state = physics.step(state, targets(north, south)));
  return states;
}
const speed = state => Math.hypot(state.puck[2], state.puck[3]);
// A puck sliding slowly across the table, clear of the rails and paddles.
const sliding = [.3, 1.17, 1.2, 0, 0];

test('with the switches agreeing the air stays on, and play is the same either way', () => {
  const off = run(at(sliding), 240, 0, 0), on = run(at(sliding), 240, 1, 1);
  assert.deepEqual(on.at(-1), off.at(-1));
  assert.ok(on.every(state => state.air === 1));
});

test('either switch turns the air off over a second, and the puck drags to a stop', () => {
  for (const [north, south] of [[1, 0], [0, 1]]) {
    const states = run(at(sliding), 2 * HZ, north, south);
    assert.ok(states[1].air < 1 && states[1].air > .99, `spinning down: ${states[1].air}`);
    assert.ok(states.slice(1).every((state, n) => state.air <= states[n].air), 'never spins back up');
    const stopped = states.findIndex(state => state.air === 0);
    assert.ok(stopped >= HZ && stopped <= HZ + 1, `the blower stops after a second: tick ${stopped}`);
    const rest = states.findIndex(state => speed(state) === 0);
    assert.ok(rest > 0 && rest < .7 * HZ, `the puck drags to rest within 0.7 s: tick ${rest}`);
    // On the air it is still sliding after two seconds.
    assert.ok(speed(run(at(sliding), 2 * HZ, 0, 0).at(-1)) > .2);
  }
  // Even a hard shot dies within a second.
  const shot = run(at([.3, 1.17, 8, 0, 0]), 2 * HZ, 1, 0);
  assert.ok(shot.findIndex(state => speed(state) === 0) < HZ, 'a hard shot stops');
  assert.ok(speed(run(at([.3, 1.17, 8, 0, 0]), 2 * HZ, 0, 0).at(-1)) > 0, 'on the air it is still going');
});

test('without the air a spinning puck stops turning', () => {
  const spinning = run(at([.61, 1.17, 0, 0, 80]), 2 * HZ, 1, 0).at(-1);
  assert.equal(spinning.puck[4], 0);
  assert.ok(run(at([.61, 1.17, 0, 0, 80]), 2 * HZ, 0, 0).at(-1).puck[4] > 20, 'on the air it keeps spinning');
});

test('either switch turns it back on, and then the puck slides as if it had never gone off', () => {
  const off = run(at(sliding), 2 * HZ, 1, 0).at(-1);
  const back = run(off, 2 * HZ, 1, 1);
  const full = back.findIndex(state => state.air === 1);
  assert.ok(full >= HZ && full <= HZ + 1, `the blower is back to full after a second: tick ${full}`);
  const slid = run({...back.at(-1), puck: sliding}, HZ, 1, 1).at(-1);
  assert.deepEqual(slid.puck, run(at(sliding), HZ, 0, 0).at(-1).puck);
});

test('the air counts in the digest only below full', () => {
  const state = at(sliding);
  const before = digest({tick: state.tick, score: state.score, puck: state.puck, mallets: state.mallets});
  assert.equal(digest(state), before, 'a match with the air on hashes as it did before the switch');
  assert.notEqual(digest({...state, air: .5}), before);
});
