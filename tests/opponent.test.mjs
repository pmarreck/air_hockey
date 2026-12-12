// The practice opponent's difficulty levels: easier levels see the table late
// and move their paddle slowly, so they save fewer shots and shoot softer.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load, newCore, tableOf} from './site.mjs';
import {LEVELS, LEVEL_NAMES, opponent, READY} from '../web/opponent.mjs';

const {HZ} = await load('match.mjs');
const physics = newCore(), newMatch = () => physics.newMatch(), TABLE = tableOf(newMatch().world);
const parked = [.15, 2.0];

test('the levels run from easiest to hardest, and an unknown level plays medium', () => {
  assert.deepEqual(LEVEL_NAMES, ['easy', 'medium', 'hard', 'pro']);
  const named = LEVEL_NAMES.map(name => LEVELS[name]);
  for (let i = 1; i < named.length; i++) {
    assert.ok(named[i].reaction < named[i - 1].reaction && named[i].speed > named[i - 1].speed);
  }
  assert.deepEqual(LEVELS.pro, {reaction: 0, speed: 6.4}, 'the hardest level is the full-strength opponent');
  const seen = [];
  const unknown = opponent(state => { seen.push(state); return state.mallets[0]; }, 'impossible', HZ, {ready: 0});
  const states = Array.from({length: 30}, (_, tick) => ({...newMatch(), tick}));
  for (const state of states) unknown.target(state);
  assert.equal(seen.at(-1).tick, 29 - Math.round(LEVELS.medium.reaction * HZ));
});

test('each level decides from the table as it was its reaction time ago', () => {
  for (const name of LEVEL_NAMES) {
    const seen = [], delay = Math.round(LEVELS[name].reaction * HZ);
    const cpu = opponent(state => { seen.push(state.tick); return state.mallets[0]; }, name, HZ, {ready: 0});
    for (let tick = 0; tick < 60; tick++) cpu.target({...newMatch(), tick});
    // Until it has seen that far back, it plays from the first state.
    assert.deepEqual(seen, Array.from({length: 60}, (_, tick) => Math.max(0, tick - delay)), name);
  }
});

test('each level moves its paddle no faster than its speed', () => {
  for (const name of LEVEL_NAMES) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0});
    let state = {...newMatch(), puck: [.3, .9, 1.5, -2.5, 0]}, fastest = 0;
    for (let tick = 0; tick < HZ * 4; tick++) {
      const [x, y] = state.mallets[0];
      state = physics.step(state, [cpu.target(state), parked]);
      fastest = Math.max(fastest, Math.hypot(state.mallets[0][0] - x, state.mallets[0][1] - y) * HZ);
    }
    assert.ok(fastest <= LEVELS[name].speed + 1e-9, `${name} moved at ${fastest} m/s`);
    assert.ok(fastest > LEVELS[name].speed * .9, `${name} reaches its speed: ${fastest} m/s`);
  }
});

test('each level\'s speed is its share of the table\'s paddle top speed', () => {
  // A table whose paddles top out at 3.2 m/s, half the usual 6.4.
  const slow = physics.newMatch([7, 111, 202, 620, 50, 0, 91, 88, 84, 25, 15, 10, 36, 60, 50, 32]);
  assert.equal(slow.world.paddleTop, 3.2);
  for (const name of LEVEL_NAMES) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0}), speed = LEVELS[name].speed / 2;
    let state = {...slow, puck: [.3, .9, 1.5, -2.5, 0]}, fastest = 0;
    for (let tick = 0; tick < HZ * 4; tick++) {
      const [x, y] = state.mallets[0];
      state = physics.step(state, [cpu.target(state), parked]);
      fastest = Math.max(fastest, Math.hypot(state.mallets[0][0] - x, state.mallets[0][1] - y) * HZ);
    }
    assert.ok(fastest <= speed + 1e-9 && fastest > speed * .9, `${name} moved at ${fastest} m/s, not ${speed}`);
  }
});

// A seeded set of shots at the opponent's goal, from the near side of the
// center line at 6 to 14 m/s.
let seed = 7n;
const random = () => {
  seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
  return Number(seed >> 11n) / 2 ** 53;
};
const shots = Array.from({length: 100}, () => {
  const x = .1 + random() * 1.02, y = 1.2 + random() * .4, speed = 6 + random() * 8;
  const aim = TABLE.leftPost + .04 + random() * (TABLE.rightPost - TABLE.leftPost - .08);
  const dx = aim - x, dy = -y, length = Math.hypot(dx, dy);
  return [x, y, dx / length * speed, dy / length * speed, 0];
});

function saves(name) {
  let saved = 0;
  for (const puck of shots) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0});
    let state = {...newMatch(), puck, mallets: [[.61, .34], parked]};
    for (let tick = 0; tick < HZ * 3 && state.score[1] === 0; tick++) state = physics.step(state, [cpu.target(state), parked]);
    if (state.score[1] === 0) saved++;
  }
  return saved;
}

// The median speed of the shot each level makes from a resting puck.
function shotSpeed(name) {
  const speeds = [];
  for (const x of [.2, .4, .61, .8, 1]) for (const y of [.35, .55, .75, .95]) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0});
    let state = {...newMatch(), puck: [x, y, 0, 0, 0], mallets: [[.61, .2], parked]}, fastest = 0;
    for (let tick = 0; tick < HZ * 4 && state.puck[1] <= TABLE.middleY; tick++) {
      state = physics.step(state, [cpu.target(state), parked]);
      if (state.puck[3] > 0) fastest = Math.max(fastest, Math.hypot(state.puck[2], state.puck[3]));
    }
    speeds.push(fastest);
  }
  return speeds.sort((a, b) => a - b)[speeds.length >> 1];
}

test('harder levels save more shots and shoot harder', () => {
  const saved = LEVEL_NAMES.map(saves), speed = LEVEL_NAMES.map(shotSpeed);
  const report = JSON.stringify({saved, speed});
  for (let i = 1; i < LEVEL_NAMES.length; i++) {
    assert.ok(saved[i] >= saved[i - 1], report);
    assert.ok(speed[i] > speed[i - 1] + 1.5, report);
  }
  assert.ok(saved[3] >= 95, 'the full-strength opponent saves nearly everything: ' + report);
  assert.ok(saved[0] <= 80, 'the easiest lets a fifth or more through: ' + report);
});

// A puck at rest against the opponent's end wall, where it cannot get behind
// it, is not served again: at every level the opponent lifts its paddle,
// sets it down on the puck, drags it clear and plays it.
test('the opponent fetches a puck resting against its end wall, carrying it clear', () => {
  const {puck: r} = newMatch().world;
  for (const name of LEVEL_NAMES) for (const x of [r, .61, TABLE.width - r]) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0});
    let state = {...newMatch(), puck: [x, r, 0, 0, 0], mallets: [[.61, .34, 0, 0], [...parked, 0, 0]]}, carried = false, jump = 0;
    for (let tick = 0; tick < HZ * 6 && state.puck[1] < .5; tick++) {
      const before = state.puck;
      state = physics.step(state, [cpu.target(state), parked]);
      carried ||= state.mallets[0][3] === 1;
      jump = Math.max(jump, Math.hypot(state.puck[0] - before[0], state.puck[1] - before[1]));
    }
    assert.ok(state.puck[1] >= .5, `${name} left the puck from ${x}: ${state.puck}`);
    assert.ok(carried && jump < .1, `${name} carried it from ${x} (${carried}), not served again (${jump} m in a tick)`);
  }
});

// The opponent sees the table late, but its paddle lifts where the paddle is
// now: a lifted paddle flies to its aim (core/Physics.roc).
test('the opponent lifts its paddle where it is, not where it last saw it', () => {
  const {puck: r} = newMatch().world;
  let late = 0;
  for (const name of LEVEL_NAMES) {
    const cpu = opponent(physics.bot, name, HZ, {ready: 0});
    // Its paddle sweeps across its end, and after half a second a puck comes
    // to rest against its end wall.
    let lifted = null;
    for (let tick = 0; tick < HZ * 2 && !lifted; tick++) {
      const paddle = [.2 + tick * .004, .34, 0, 0], puck = tick < HZ / 2 ? [.61, 1.8, 0, 0, 0] : [.61, r, 0, 0, 0];
      const aim = cpu.target({...newMatch(), tick, puck, mallets: [paddle, [...parked, 0, 0]]});
      if (aim[2]) lifted = {aim, paddle, tick};
    }
    assert.ok(lifted, `${name} lifts its paddle to fetch the puck`);
    assert.deepEqual(lifted.aim, [...lifted.paddle.slice(0, 2), 1], `${name} lifts where its paddle is, at tick ${lifted.tick}`);
    late = Math.max(late, lifted.tick - HZ / 2);
  }
  assert.ok(late > 0, 'some level sees the puck come to rest late');
});

test('the opponent holds back at the start of a match and after each goal, guarding but not attacking', () => {
  // A resting puck on the opponent's half, which it would otherwise go for at once.
  const cpu = opponent(physics.bot, 'pro', HZ);
  let state = {...newMatch(), puck: [.4, .7, 0, 0, 0]};
  for (let tick = 0; tick < Math.round(READY * HZ); tick++) {
    const aim = cpu.target(state);
    assert.equal(aim[1], .34, `tick ${tick}: it guards from its home line`);
    state = physics.step(state, [aim, parked]);
  }
  assert.deepEqual(state.puck.slice(0, 2), [.4, .7], 'the puck is untouched');
  assert.ok(Math.abs(state.mallets[0][0] - .4) < .01, 'lined up with the puck, in front of its goal');
  // Then it attacks.
  for (let tick = 0; tick < HZ * 3 && state.puck[3] <= 0; tick++) state = physics.step(state, [cpu.target(state), parked]);
  assert.ok(state.puck[3] > 0, 'then it shoots');
  // A goal starts the wait again.
  const conceded = {...state, score: [0, 1], puck: [.4, .7, 0, 0, 0], mallets: [[.61, .34, 0, 0], state.mallets[1]]};
  assert.equal(cpu.target(conceded)[1], .34, 'it holds back again after a goal');
});
