// Two Roc lockstep sessions as peers over a simulated network with seeded
// latency, jitter, loss, duplication and reordering. Their confirmed
// checksums must agree with each other and with a straight replay of the same
// inputs through a separate instance of the Roc core.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load, newCore, tableOf} from './site.mjs';

const [{digest}, {quantize}] = await Promise.all(['protocol.mjs', 'core-wasm.mjs'].map(load));
const reference = newCore(), newMatch = () => reference.newMatch(), TABLE = tableOf(newMatch().world);
const SETTINGS = {delay: 3, freeze: 4, window: 36};

function generator(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 11n) / 2 ** 53;
  };
}
const meters = ([x, y, lifted]) => [x / 10000, y / 10000, lifted];
const hex = n => n.toString(16).padStart(8, '0');

// Seeded touches for one side, mostly small moves with occasional jumps.
function touches(side, seed, still = false) {
  const random = generator(seed), low = side === 0 ? 0 : TABLE.middleY;
  let at = side === 0 ? [.61, .34] : [.61, 2], lifted = false;
  return () => {
    if (still) return quantize(at);
    // Now and then the finger leaves the table, and comes down elsewhere.
    if (random() < .02) lifted = !lifted;
    if (random() < .08) at = [random() * TABLE.width, low + random() * TABLE.middleY];
    else at = [Math.min(TABLE.width, Math.max(0, at[0] + (random() - .5) * .03)),
      Math.min(low + TABLE.middleY, Math.max(low, at[1] + (random() - .5) * .03))];
    return quantize([...at, lifted]);
  };
}

// Runs both peers. `network(tick)` returns {loss, duplicate, latency()} or null
// for a cut link. Returns each side's checksums, status counts and samples.
function play({ticks, network, seed = 1, still = [false, false], after, delayAt = () => SETTINGS.delay, table}) {
  const peers = [0, 1].map(side => newCore().startSession({side, ...SETTINGS, settings: table}));
  const sample = [touches(0, seed * 2 + 1, still[0]), touches(1, seed * 2 + 2, still[1])];
  const samples = [[], []], checks = [new Map(), new Map()], statuses = [{}, {}], shown = [[], []];
  const random = generator(seed * 7 + 3);
  let queue = [];
  const delays = [SETTINGS.delay, SETTINGS.delay];
  for (let tick = 1; tick <= ticks; tick++) {
    for (const side of [0, 1]) {
      if (delayAt(side, tick) !== delays[side]) peers[side].setDelay(delays[side] = delayAt(side, tick));
      const input = sample[side]();
      samples[side][tick] = input;
      peers[side].schedule(tick, input);
      const packet = peers[side].outgoing();
      if (packet.check[0] > 0) checks[side].set(packet.check[0], hex(packet.check[1]));
      const link = network(tick);
      if (!link || random() < link.loss) continue;
      const copies = random() < link.duplicate ? 2 : 1;
      for (let c = 0; c < copies; c++) queue.push({at: tick + link.latency(random), to: 1 - side, packet});
    }
    // Packets due now, in a shuffled order: delivery order is not send order.
    const due = queue.filter(p => p.at <= tick).sort(() => random() - .5);
    queue = queue.filter(p => p.at > tick);
    for (const {to, packet} of due) peers[to].receive(packet);
    for (const side of [0, 1]) {
      const frame = peers[side].frame(tick);
      statuses[side][frame.status] = (statuses[side][frame.status] ?? 0) + 1;
      shown[side][tick] = frame;
    }
    after?.(tick, peers, shown);
  }
  return {peers, samples, checks, statuses, shown};
}

// The straight replay. Each side starts with its starting position for the
// first `delay` ticks. A touch sampled at timeline tick n is its input for tick
// n + delay(n), unless that tick is already scheduled, in which case the touch
// is dropped; skipped ticks repeat the previous input.
function replayDigests(samples, ticks, delayAt = () => SETTINGS.delay, table) {
  const start = reference.newMatch(table).mallets.map(quantize), digests = new Map(), states = [];
  const logs = [0, 1].map(side => {
    const log = [null, ...Array(SETTINGS.delay).fill(start[side])];
    for (let n = 1; n <= ticks; n++) {
      const target = n + delayAt(side, n);
      while (log.length < target) log.push(log.at(-1));
      if (log.length === target) log.push(samples[side][n]);
    }
    return log;
  });
  let state = reference.newMatch(table);
  for (let tick = 1; tick <= ticks; tick++) {
    const input = side => logs[side][tick];
    state = reference.step(state, [meters(input(0)), meters(input(1))]);
    states[tick] = state;
    if (tick % 60 === 0) digests.set(tick, digest(state));
  }
  return {digests, states};
}

const steady = latency => () => ({loss: 0, duplicate: 0, latency: () => latency});

test('peers on a lossy, jittery network confirm the same states as a straight replay', () => {
  const ticks = 1500;
  const lossy = tick => tick > ticks - 120 ? steady(2)() : {loss: .2, duplicate: .1, latency: random => 1 + Math.floor(random() * 10)};
  const run = play({ticks, network: lossy});
  const {digests} = replayDigests(run.samples, ticks);
  let compared = 0;
  for (const [tick, expected] of digests) {
    for (const side of [0, 1]) {
      if (!run.checks[side].has(tick)) continue;
      assert.equal(run.checks[side].get(tick), expected, `side ${side} tick ${tick}`);
      compared++;
    }
  }
  assert.ok(compared >= 40, `compared ${compared} checksums`);
  for (const side of [0, 1]) {
    assert.ok(run.statuses[side].frozen > 0 && run.statuses[side].predicting > 0, JSON.stringify(run.statuses[side]));
    assert.equal(run.shown[side][ticks].desync, false);
    assert.equal(run.shown[side][ticks].status, 'live');
  }
});

test('the input delay can change mid-match, at different ticks on each peer', () => {
  const ticks = 1200;
  // Longer, then shorter than the start; the guest switches a few ticks late.
  const delayAt = (side, tick) => tick < 300 + 5 * side ? 3 : tick < 700 + 5 * side ? 9 : 1;
  const run = play({ticks, network: steady(4), delayAt});
  const {digests} = replayDigests(run.samples, ticks, delayAt);
  let compared = 0;
  for (const [tick, expected] of digests) {
    for (const side of [0, 1]) {
      if (!run.checks[side].has(tick)) continue;
      assert.equal(run.checks[side].get(tick), expected, `side ${side} tick ${tick}`);
      compared++;
    }
  }
  assert.ok(compared >= 30, `compared ${compared} checksums`);
  for (const side of [0, 1]) assert.equal(run.shown[side][ticks].desync, false);
});

test('a correct guess predicts exactly the state that is later confirmed', () => {
  const ticks = 600;
  // The guest holds still, so repeating its last input is always right.
  const run = play({ticks, network: steady(8), still: [true, false]});
  const {states} = replayDigests(run.samples, ticks);
  let predicted = 0;
  for (let tick = 1; tick <= ticks; tick++) {
    const frame = run.shown[1][tick];
    if (frame.status !== 'predicting') continue;
    assert.equal(digest(frame.state), digest(states[tick]), `host prediction at tick ${tick}`);
    predicted++;
  }
  assert.ok(predicted > 100, `${predicted} predicted frames`);
});

test('a cut link stalls after the prediction window and recovers', () => {
  const ticks = 600;
  const run = play({ticks, network: tick => (tick > 200 && tick <= 280 ? null : steady(2)())});
  for (const side of [0, 1]) {
    const stalled = run.shown[side].filter(frame => frame?.status === 'stalled');
    assert.ok(stalled.length > 10, `side ${side} stalled ${stalled.length} frames`);
    for (const frame of stalled) assert.equal(frame.state.tick, frame.confirmed + SETTINGS.window);
    assert.equal(run.shown[side][ticks].status, 'live');
  }
  const {digests} = replayDigests(run.samples, ticks);
  for (const side of [0, 1]) assert.equal(run.checks[side].get(540), digests.get(540));
});

test('a corrupted guest is caught by checksum and repaired from the host snapshot', () => {
  const ticks = 900;
  let corruptedAt = 0, detectedAt = 0, diverged = false;
  const run = play({ticks, network: steady(2), after(tick, [guest, host], shown) {
    if (tick === 300) {
      // Deliberate divergence that play cannot erase: a goal resets the puck,
      // so nudge the score instead.
      const snap = host.snapshot();
      snap.state.score[0] += 1;
      guest.restore(snap);
      corruptedAt = tick;
    } else if (corruptedAt && !detectedAt) {
      const [own, other] = [guest.outgoing().check, host.outgoing().check];
      if (own[0] === other[0] && own[0] > corruptedAt && own[1] !== other[1]) diverged = true;
      if (shown[0][tick].desync || shown[1][tick].desync) {
        detectedAt = tick;
        guest.restore(host.snapshot());
      }
    }
  }});
  assert.ok(diverged, 'the corrupted guest reported a different checksum');
  assert.ok(detectedAt > corruptedAt && detectedAt <= corruptedAt + 70, `detected at ${detectedAt}`);
  const {digests} = replayDigests(run.samples, ticks);
  for (const tick of [780, 840]) {
    for (const side of [0, 1]) assert.equal(run.checks[side].get(tick), digests.get(tick), `side ${side} tick ${tick}`);
  }
  assert.equal(run.shown[0][ticks].desync, false);
  assert.equal(run.shown[1][ticks].desync, false);
});

// A table with every setting changed, in the order of core/Settings.roc: first
// to 3, a 250 mm puck, 300 mm paddles, and so on.
const CHANGED = [3, 250, 300, 600, 100, 400, 120, 100, 100, 50, 50, 50, 10, 20, 100, 100, 200, 10];

test('peers on a table with changed settings confirm the same states as a straight replay of it', () => {
  const ticks = 1200;
  const run = play({ticks, network: tick => tick > ticks - 120 ? steady(2)() : {loss: .2, duplicate: .1, latency: random => 1 + Math.floor(random() * 10)}, table: CHANGED});
  const {digests, states} = replayDigests(run.samples, ticks, undefined, CHANGED);
  let compared = 0;
  for (const [tick, expected] of digests) {
    for (const side of [0, 1]) {
      if (!run.checks[side].has(tick)) continue;
      assert.equal(run.checks[side].get(tick), expected, `side ${side} tick ${tick}`);
      compared++;
    }
  }
  assert.ok(compared >= 30, `compared ${compared} checksums`);
  // The same inputs on the default table play out differently.
  assert.notEqual(digest(replayDigests(run.samples, 600).states[600]), digest(states[600]));
  for (const side of [0, 1]) {
    const {world} = run.shown[side][ticks].state;
    assert.deepEqual([world.puck, world.wonAt], [.125, 3]);
    assert.equal(run.shown[side][ticks].desync, false);
  }
});

test('a repair restores a guest\'s world along with its positions', () => {
  const ticks = 900, usual = reference.newMatch().world;
  let corruptedAt = 0, repairedAt = 0;
  const run = play({ticks, network: steady(2), table: CHANGED, after(tick, [guest, host], shown) {
    if (tick === 300) {
      const snap = host.snapshot();
      snap.state.world = usual;
      guest.restore(snap);
      corruptedAt = tick;
    } else if (corruptedAt && !repairedAt && (shown[0][tick].desync || shown[1][tick].desync)) {
      repairedAt = tick;
      guest.restore(host.snapshot());
    }
  }});
  assert.ok(repairedAt > corruptedAt && repairedAt <= corruptedAt + 70, `repaired at ${repairedAt}`);
  assert.equal(run.shown[0][corruptedAt + 1].state.world.puck, usual.puck, 'the guest played the wrong table');
  assert.equal(run.shown[0][ticks].state.world.puck, .125);
  const {digests} = replayDigests(run.samples, ticks, undefined, CHANGED);
  for (const tick of [780, 840]) {
    for (const side of [0, 1]) assert.equal(run.checks[side].get(tick), digests.get(tick), `side ${side} tick ${tick}`);
  }
});

// Regression: a session froze once its match was over, stepping the same
// finished tick forever.
test('a session goes on confirming ticks after its match is over', () => {
  const session = newCore().startSession({side: 1, delay: 1, freeze: 4, window: 36});
  for (let tick = 1; tick <= 10; tick++) session.schedule(tick, quantize([.61, 2]));
  session.receive({ack: 0, first: 1, inputs: Array(12).fill(quantize([.61, .34])), check: [0, 0]});
  const over = session.snapshot();
  over.state.score = [7, 0];
  session.restore(over);
  const shown = session.frame(5);
  assert.deepEqual([shown.state.tick, shown.state.score, shown.status], [5, [7, 0], 'live']);
});

test('acknowledgments keep each packet to the unacknowledged inputs', () => {
  const run = play({ticks: 400, network: steady(3)});
  for (const side of [0, 1]) {
    const packet = run.peers[side].outgoing();
    assert.ok(packet.inputs.length <= SETTINGS.delay + 3 + 2, `side ${side} sends ${packet.inputs.length} inputs`);
    assert.ok(packet.ack >= 400 - 4, `side ${side} acknowledges ${packet.ack}`);
  }
});
