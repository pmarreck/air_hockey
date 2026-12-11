// Tables with changed settings: each setting does what its slider says, every
// combination in range stays playable, and one changed table is pinned by a
// replay. Settings are whole numbers in the order of core/Settings.roc.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {replay} from './replay.mjs';
import {load, newCore} from './site.mjs';

const [{finished}, {digest}] = await Promise.all(['match.mjs', 'protocol.mjs'].map(load));
const roc = newCore();

// Each setting's key, default and range, as core/Settings.roc has them.
const SETTINGS = [
  ['winning_score', 7, 1, 21], ['puck_mm', 111, 40, 300], ['paddle_mm', 202, 60, 400], ['goal_mm', 620, 150, 1190],
  ['puck_g', 50, 10, 500], ['paddle_g', 0, 20, 2000], ['paddle_bounce', 91, 0, 150], ['rail_bounce', 88, 0, 150],
  ['post_bounce', 84, 0, 150], ['paddle_grip', 25, 0, 100], ['rail_grip', 15, 0, 100], ['post_grip', 10, 0, 100],
  ['glide', 36, 0, 300], ['air_drag', 60, 0, 300], ['air_off', 50, 0, 200], ['paddle_top', 64, 10, 150],
  ['puck_top', 160, 20, 300], ['slope', 0, -30, 30],
];
const settings = (changes = {}) => SETTINGS.map(([key, value]) => changes[key] ?? value);
const match = (changes, fields = {}) => ({...roc.newMatch(settings(changes)), ...fields});
// Paddles parked out of the puck's way, aiming where they are.
const parked = [[1.0, .5, 0, 0], [1.0, 1.9, 0, 0]];
const run = (state, ticks, targets = parked, each = () => {}) => {
  for (let n = 0; n < ticks; n++) { state = roc.step(state, targets); each(state); }
  return state;
};

test('the defaults written here are the core\'s', () => {
  assert.deepEqual(roc.newMatch(settings()).world, roc.newMatch().world);
});

test('a winning score of 1 ends the match at the first goal', () => {
  const shot = {puck: [.61, 2.24, 0, 16, 0], mallets: parked};
  const one = run(match({winning_score: 1}, shot), 10), seven = run(match({}, shot), 10);
  assert.deepEqual([one.score, one.world.wonAt, finished(one)], [[1, 0], 1, true]);
  assert.deepEqual([seven.score, finished(seven)], [[1, 0], false]);
});

test('a bigger puck meets the rail at its own radius', () => {
  const nearest = changes => {
    let least = Infinity;
    const end = run(match(changes, {puck: [.6, 1.17, -4, 0, 0], mallets: parked}), 60, parked, s => { least = Math.min(least, s.puck[0]); });
    return {least, radius: end.world.puck, back: end.puck[2] > 0};
  };
  assert.deepEqual(nearest({puck_mm: 300}), {least: .15, radius: .15, back: true});
  assert.deepEqual(nearest({}), {least: .0555, radius: .0555, back: true});
});

test('the goal widens to let the biggest puck through, and it scores', () => {
  const state = match({puck_mm: 300, goal_mm: 150}, {puck: [.61, .6, 0, -6, 0], mallets: parked});
  assert.equal(state.world.leftPost, (1220 - 340) / 2000);
  assert.equal(state.world.rightPost, (1220 + 340) / 2000);
  assert.deepEqual(run(state, 60).score, [0, 1]);
});

// A paddle drives up the middle into a puck at rest.
function strike(changes) {
  const targets = [parked[0], [.61, 1.2]];
  let fastest = 0, closest = Infinity;
  run(match(changes, {puck: [.61, 1.6, 0, 0, 0], mallets: [parked[0], [.61, 2.0, 0, 0]]}), 40, targets, s => {
    fastest = Math.max(fastest, Math.hypot(s.puck[2], s.puck[3]));
    closest = Math.min(closest, Math.hypot(s.puck[0] - s.mallets[1][0], s.puck[1] - s.mallets[1][1]) - s.world.puck - s.world.mallet);
  });
  return {fastest, closest};
}

test('a light paddle shoves the puck gently and never passes through it', () => {
  const held = strike({}), light = strike({paddle_g: 20, puck_g: 500});
  assert.ok(held.fastest > 9, `held: ${held.fastest} m/s`);
  assert.ok(light.fastest < held.fastest / 2, `light ${light.fastest} m/s against held ${held.fastest} m/s`);
  assert.ok(light.closest > -1e-9 && held.closest > -1e-9, `overlaps: light ${light.closest}, held ${held.closest}`);
});

test('a heavier puck coasts further against the air', () => {
  const travel = changes => run(match(changes, {puck: [.61, .6, 0, 3, 0], mallets: parked}), 60).puck[1] - .6;
  const [light, usual, heavy] = [travel({puck_g: 10}), travel({}), travel({puck_g: 500})];
  assert.ok(light < usual && usual < heavy, `${light} < ${usual} < ${heavy}`);
});

test('a slope pulls the puck toward the blue goal, or the red', () => {
  const pulled = slope => run(match({slope}, {puck: [.61, 1.17, 0, 0, 0], mallets: parked}), 30).puck[3];
  assert.ok(pulled(30) > 0, 'toward blue');
  assert.ok(pulled(-30) < 0, 'toward red');
  assert.equal(pulled(0), 0);
});

test('serves clear the biggest paddles and puck', () => {
  const changes = {paddle_mm: 400, puck_mm: 300};
  const reach = (300 + 400) / 2000;
  // Into the south goal: the south player concedes and serves from their half.
  const south = run(match(changes, {puck: [.61, 2.0, 0, 12, 0], mallets: [[.61, .34, 0, 0], [1.0, 1.5, 0, 0]]}), 20,
    [[.61, .34], [1.0, 1.5]]);
  assert.deepEqual(south.score, [1, 0]);
  assert.ok(2.0 - south.puck[1] >= reach, `south serve at ${south.puck[1]}`);
  // Into the north goal: the north player serves.
  const north = run(match(changes, {puck: [.61, .34, 0, -12, 0], mallets: [[1.0, .7, 0, 0], [.61, 2.0, 0, 0]]}), 20,
    [[1.0, .7], [.61, 2.0]]);
  assert.deepEqual(north.score, [0, 1]);
  assert.ok(north.puck[1] - .34 >= reach, `north serve at ${north.puck[1]}`);
});

// A small deterministic generator, so every failure reproduces.
function generator(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 11n) / 2 ** 53;
  };
}

// The south player is HI too, playing the table turned around: it lines up
// shots at slow pucks and blocks fast ones, as a player would.
function player(s) {
  const {width, height} = s.world, turn = ([x, y, ...rest]) => [width - x, height - y, ...rest];
  const [x, y, vx, vy, spin] = s.puck;
  const turned = {...s, score: [s.score[1], s.score[0]], puck: [width - x, height - y, -vx, -vy, spin],
    mallets: [turn(s.mallets[1]), turn(s.mallets[0])]};
  return turn(roc.bot(turned));
}

// Tables at the ranges' corners and at points between them, with the sizes
// at their extremes too, since those are where a table could stop working.
const tables = (() => {
  const random = generator(20261209), found = [];
  const pick = (low, high, corner) => corner ? (random() < .5 ? low : high) : low + Math.floor(random() * (high - low + 1));
  for (let n = 0; n < 64; n++) found.push(settings(Object.fromEntries(SETTINGS.map(([key, , low, high]) =>
    [key, key === 'paddle_g' && random() < .2 ? 0 : pick(low, high, n < 32)]))));
  for (const puck_mm of [40, 300]) for (const paddle_mm of [60, 400]) for (const goal_mm of [150, 1190]) {
    found.push(settings({puck_mm, paddle_mm, goal_mm}));
  }
  return found;
})();

test('a minute of play stays finite on every table', () => {
  for (const table of tables) {
    let state = roc.newMatch(table);
    assert.ok(Object.values(state.world).every(Number.isFinite), `world of ${table}`);
    for (let tick = 0; tick < 120 * 60; tick++) {
      state = roc.step(state, [roc.bot(state), player(state)]);
      const numbers = [...state.puck, ...state.mallets.flat(), state.air];
      if (!numbers.every(Number.isFinite)) assert.fail(`not finite at tick ${tick} with ${table}: ${numbers}`);
    }
  }
});

test('a puck sent into either goal scores on every table', () => {
  for (const table of tables) {
    const {puck: r, width, height} = roc.newMatch(table).world, speed = 2;
    // The table's sizes with the default friction: whether the puck fits and
    // counts, not whether friction lets a shot carry (it may not, on a table
    // set up that way).
    const sized = SETTINGS.map(([key, value], i) => ['puck_mm', 'paddle_mm', 'goal_mm'].includes(key) ? table[i] : value);
    const into = (y, vy) => run({...roc.newMatch(sized), puck: [width / 2, y, 0, vy, 0], mallets: parked}, 120).score;
    assert.deepEqual(into(r + .05, -speed), [0, 1], `north goal with ${table}`);
    assert.deepEqual(into(height - r - .05, speed), [1, 0], `south goal with ${table}`);
  }
});

// A puck come to rest must be within a paddle's reach, or the match could
// never end: pushed by a paddle on the table, or caught by one set down on it
// and dragged out. The hardest spots are against a side rail on the middle
// line, where neither paddle may cross, and the corners, where a pushing
// paddle only holds the puck.
test('a puck at rest is always within reach of a paddle, pushed or carried', () => {
  for (const table of tables) {
    const {puck: r, width, height} = roc.newMatch(table).world, middle = height / 2;
    for (const [x, y] of [[r, middle], [width - r, middle], [width / 2, middle], [r, r], [width - r, height - r], [r, middle - .3], [width - r, middle + .3]]) {
      // Each paddle that may reach the spot tries alone; two at once could
      // pin the puck between them.
      const homes = [[.61, .34], [.61, 2.0]], sides = [y <= middle && 0, y >= middle && 1].filter(side => side !== false);
      const tries = side => {
        const at = target => homes.map((home, i) => i === side ? target : home);
        // Pushed: aimed at the spot. Carried: lifted, set down on the spot,
        // and dragged home.
        return [[[240, at([x, y])]], [[10, at([...homes[side], 1])], [240, at([x, y])], [240, at(homes[side])]]];
      };
      const moved = sides.some(side => tries(side).some(steps => {
        let away = false, state = {...roc.newMatch(table), puck: [x, y, 0, 0, 0], mallets: homes.map(home => [...home, 0, 0])};
        for (const [ticks, targets] of steps) state = run(state, ticks, targets, s => {
          away ||= Math.hypot(s.puck[0] - x, s.puck[1] - y) > .01 || s.score.some(Boolean);
        });
        return away;
      }));
      assert.ok(moved, `a puck at rest at ${x},${y} stays there with ${table}`);
    }
  }
});

// A paddle cannot squeeze into a puck the rails hold: pressed into a corner,
// the puck stays there, still, the paddle stopped against it, and it is not
// served again.
test('a paddle pressing a puck into a corner stops against it and holds it there', () => {
  const start = match({}), {puck: r, mallet: m} = start.world;
  let deepest = 0, jump = 0, state = {...start, puck: [r, r, 0, 0, 0], mallets: [[.4, .45, 0, 0], [1.0, 1.9, 0, 0]]};
  state = run(state, 240, [[0, 0, 0, 0], parked[1]], s => {
    deepest = Math.max(deepest, r + m - Math.hypot(s.puck[0] - s.mallets[0][0], s.puck[1] - s.mallets[0][1]));
    jump = Math.max(jump, Math.hypot(s.puck[0] - r, s.puck[1] - r));
  });
  assert.ok(deepest < 1e-6, `the paddle went ${deepest} m into the puck`);
  assert.ok(jump < .01 && Math.hypot(state.puck[2], state.puck[3]) < .001, 'the puck stays in the corner, still: ' + state.puck);
  assert.ok(Math.abs(Math.hypot(state.puck[0] - state.mallets[0][0], state.puck[1] - state.mallets[0][1]) - (r + m)) < .001, 'the paddle against it');
});

// A puck at rest against an end wall, where no paddle can get behind it,
// stays there: a paddle set down on it catches it under its rim and drags it
// out.
test('a puck at rest against an end wall stays until a paddle set down on it drags it out', () => {
  const start = match({}), {puck: r, mallet: m} = start.world;
  let state = run({...start, puck: [.61, r, 0, 0, 0], mallets: [[.61, .6, 0, 0], [1.0, 1.9, 0, 0]]}, 240, [[.61, .6, 0, 0], parked[1]]);
  assert.deepEqual(state.puck, [.61, r, 0, 0, 0], 'it stays, not served again');
  state = run(state, 10, [[.61, .6, 1, 0], parked[1]]);
  state = run(state, 60, [[.61, m, 0, 0], parked[1]]);
  assert.equal(state.mallets[0][3], 1, 'set down on the puck, the paddle carries it');
  state = run(state, 120, [[.61, .7, 0, 0], parked[1]]);
  assert.ok(state.puck[1] > r + m + .1, 'dragged out: ' + state.puck);
});

// Recorded by scripts/record-dense-replay.mjs in its world mode, on a table
// with every setting changed.
const changed = JSON.parse(await readFile(new URL('replay-world-v4.json', import.meta.url), 'utf8'));

test('the Roc core reproduces the changed table\'s replay', () => {
  assert.notDeepEqual(changed.settings, settings());
  assert.deepEqual(replay(roc, roc.newMatch(changed.settings), digest, changed), changed.checkpoints);
});
