// The lockstep link: packet encoding, latency and delay, and two links running
// a match on a fake clock over simulated channels.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const asset = name => pathToFileURL(join(website, name));
const [{createCore}, {lockstepLink, encodePacket, decodePacket, latency, delayFor, TICK_MS, WINDOW}, {older, differentBuilds}, {build}, {reportScores, airReport}] =
  await Promise.all(['core-wasm.mjs', 'lockstep.mjs', 'protocol.mjs', 'build-info.mjs', 'match.mjs'].map(name => import(asset(name))));
const coreMathModule = new WebAssembly.Module(await readFile(new URL(asset('core-math.wasm'))));
const coreModule = new WebAssembly.Module(await readFile(new URL(asset('core.wasm'))));

test('packets round-trip, and malformed packets are refused', () => {
  const packet = {ack: 12, first: 10, inputs: [[6100, 3400, 0], [0, 23400, 1]], check: [60, 4294967295],
    tick: 15, sent: 1234.5, echo: 1200.25, held: 3.5, match: 2};
  assert.deepEqual(decodePacket(encodePacket(packet)), packet);
  const values = new Float64Array(encodePacket(packet));
  const broken = edit => { const v = values.slice(); edit(v); return decodePacket(v.buffer); };
  assert.equal(broken(v => { v[2] = 3; }), null, 'count disagrees with length');
  assert.equal(broken(v => { v[9] = .5; }), null, 'a fractional match number');
  assert.equal(broken(v => { v[10] = 6100.5; }), null, 'fractional input');
  assert.equal(broken(v => { v[11] = 23401; }), null, 'input off the table');
  // Flags are 1 for a lifted paddle plus 2 for a set air switch: 0 to 3.
  assert.deepEqual(broken(v => { v[12] = 3; }).inputs[0], [6100, 3400, 3], 'lifted, with the air switch set');
  assert.equal(broken(v => { v[12] = 4; }), null, 'flags beyond lifted and the air switch');
  assert.equal(broken(v => { v[0] = -1; }), null, 'negative acknowledgment');
  assert.equal(decodePacket(new ArrayBuffer(7)), null);
  assert.equal(decodePacket('text'), null);
});

test('players on different builds are told whose game is out of date', () => {
  assert.equal(older('r40-abcdef', 'r42-123456'), 'ours');
  assert.equal(older('r42-123456', 'r40-abcdef'), 'theirs');
  assert.equal(older('r42-123456', null), 'theirs', 'a build too old to name itself');
  assert.equal(older('development', 'r42-123456'), null, 'an uncommitted build has no place in line');
  assert.equal(older('r42-123456', 'r42-654321'), null);
  assert.match(differentBuilds({ours: 'r40-abcdef', theirs: 'r42-123456'}), /^Your game is out of date \(build r40-abcdef; the other player has r42-123456\)\. Open the menu, tap Check for update/);
  assert.match(differentBuilds({ours: 'r42-123456', theirs: 'r40-abcdef'}), /^The other player's game is out of date \(build r40-abcdef; yours is r42-123456\)\. Ask them/);
  assert.match(differentBuilds({ours: 'r42-123456', theirs: null}), /out of date \(an older build; yours is r42-123456\)/);
  assert.match(differentBuilds({ours: 'development', theirs: 'r42-123456'}), /^Your games are different builds \(yours development, theirs r42-123456\)\. Check for an update on both/);
});

test('the delay covers the 95th-percentile one-way latency', () => {
  const samples = latency();
  for (let i = 0; i < 100; i++) samples.add(i < 95 ? 10 : 200, 1000 + i);
  assert.equal(samples.oneWay(.95), 5);
  assert.equal(samples.oneWay(1), 100);
  assert.equal(samples.oneWay(0), 5, 'the fastest sample');
  assert.equal(delayFor(5), 2);
  assert.equal(delayFor(0), 1);
  assert.equal(delayFor(1000), 12);
  samples.add(10, 7000);
  assert.equal(samples.count, 1, 'samples older than five seconds are dropped');
});

test('a link refuses another build and anything before a matching hello', () => {
  const core = createCore(coreModule, coreMathModule), messages = [];
  const link = lockstepLink({role: 'guest', core, now: () => 0, sendControl: m => messages.push(m), sendInput: () => {}});
  assert.equal(link.receiveControl({type: 'start', delay: 2}), false, 'start before hello');
  assert.equal(link.receiveControl({type: 'hello', version: 'air-hockey/1:old'}), false, 'another build');
  assert.deepEqual(link.mismatch, {ours: build.revision, theirs: null}, 'a build too old to name itself');
  assert.equal(link.started, false);
  link.open();
  assert.equal(messages[0].type, 'hello');
  assert.equal(messages[0].build, build.revision, 'the hello names this build');
  const other = lockstepLink({role: 'host', core, now: () => 0, sendControl: () => {}, sendInput: () => {}});
  assert.equal(other.receiveControl({type: 'hello', version: 'air-hockey/2:else', build: 'r40-abcdef'}), false);
  assert.deepEqual(other.mismatch, {ours: build.revision, theirs: 'r40-abcdef'});
  assert.equal(link.receiveControl({type: 'hello', version: messages[0].version, build: build.revision}), true);
  assert.equal(link.receiveControl({type: 'start', delay: 99, settings: [], match: 1}), false, 'an impossible delay');
  assert.equal(link.receiveControl({type: 'start', delay: 2, match: 1}), false, 'no settings');
  assert.equal(link.receiveControl({type: 'start', delay: 2, settings: []}), false, 'no match number');
  assert.equal(link.receiveControl({type: 'start', delay: 2, settings: [], match: 1}), true);
  assert.equal(link.started, true);
  assert.equal(link.receiveControl({type: 'delay', delay: 0, from: 40}), false, 'a zero delay');
  assert.equal(link.receiveControl({type: 'delay', delay: 4, from: 4.5}), false, 'a fractional tick');
  assert.equal(link.receiveControl({type: 'delay', delay: 4, from: 40}), true);
  assert.deepEqual(link.pendingDelay, {delay: 4, from: 40});
});

// Players must run the very same build, not only the same rules: a change
// the rules' fingerprint misses, such as a default or a library, would
// otherwise pair unnoticed.
test('a link refuses a build under another label, even with the same rules', () => {
  const core = createCore(coreModule, coreMathModule), messages = [];
  const link = lockstepLink({role: 'host', core, now: () => 0, sendControl: m => messages.push(m), sendInput: () => {}});
  link.open();
  const [{version}] = messages;
  assert.equal(link.receiveControl({type: 'hello', version, build: 'r1-abcdef'}), false);
  assert.deepEqual(link.mismatch, {ours: build.revision, theirs: 'r1-abcdef'});
  assert.notEqual(version, 'air-hockey/2:' + build.compatibility, 'builds from before this rule refuse this one too');
});

test('a start message with settings that are not a short list of whole numbers ends the match', () => {
  for (const settings of ['7', [7.5], [NaN], new Array(65).fill(7), [1e7], [7, '111'], null]) {
    const core = createCore(coreModule, coreMathModule), sent = [];
    const link = lockstepLink({role: 'guest', core, now: () => 0, sendControl: m => sent.push(m), sendInput: () => {}});
    link.open();
    assert.equal(link.receiveControl({type: 'hello', version: sent[0].version, build: build.revision}), true);
    assert.equal(link.receiveControl({type: 'start', delay: 2, settings, match: 1}), false, JSON.stringify(settings));
    assert.equal(link.started, false);
  }
});

// Two links on a shared fake clock. Control messages arrive in order after
// `controlMs`; input packets after `inputMs`, some of them lost. The host
// plays with `settings`.
function match({inputMs = () => 4, loss = 0, seed = 3, controlMs = 3, settings} = {}) {
  let clock = 1000, s = seed, latencyOf = inputMs;
  const random = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sessions = {}, sent = {host: [], guest: []}, controls = {host: [], guest: []}, queue = [];
  const heardPause = {host: [], guest: []}, started = {host: [], guest: []}, ended = {host: 0, guest: 0};
  // Each frame shown, stamped with the clock, and when each pause was heard.
  const frames = {host: [], guest: []}, heardAt = {host: [], guest: []};
  const rematches = {host: 0, guest: 0}, tallies = {host: [], guest: []};
  const deliver = (at, to, kind, data) => queue.push({at, to, kind, data});
  const links = {};
  for (const role of ['host', 'guest']) {
    const other = role === 'host' ? 'guest' : 'host';
    const core = createCore(coreModule, coreMathModule);
    const capture = {...core, startSession: options => (sessions[role] = core.startSession(options))};
    links[role] = lockstepLink({role, core: capture, now: () => clock,
      onPaused: on => { heardPause[role].push(on); heardAt[role].push(clock); },
      onState: shown => frames[role].push({...shown, at: clock}),
      settings: role === 'host' ? settings : undefined, onStarted: info => started[role].push(info), onEnded: () => ended[role]++,
      onRematch: () => rematches[role]++, onTally: wins => tallies[role].push(wins),
      sendControl: m => { controls[role].push(m); deliver(clock + controlMs, other, 'control', JSON.parse(JSON.stringify(m))); },
      sendInput: b => {
        sent[role].push(decodePacket(b));
        if (random() >= loss) deliver(clock + latencyOf(random), other, 'input', b.slice(0));
      }});
  }
  const run = (ms, {pump = {host: true, guest: true}} = {}) => {
    for (const end = clock + ms; clock < end; clock += 2) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].at > clock) continue;
        const {to, kind, data} = queue.splice(i, 1)[0];
        assert.ok(kind === 'control' ? links[to].receiveControl(data) : links[to].receiveInput(data));
      }
      for (const role of ['host', 'guest']) if (pump[role]) links[role].pump();
    }
  };
  links.host.open(); links.guest.open();
  return {links, sessions, sent, controls, heardPause, heardAt, frames, started, ended, rematches, tallies, run, setLatency(f) { latencyOf = f; }, get clock() { return clock; }};
}

test('the guest plays the host\'s settings, and both hear which they are', () => {
  const changed = [3, 250, 300, 600, 100, 400, 120, 100, 100, 50, 50, 50, 10, 20, 100, 100, 200, 10];
  const m = match({settings: changed});
  m.run(300);
  assert.deepEqual(m.started.host.map(s => s.settings), [changed]);
  assert.deepEqual(m.started.guest.map(s => s.settings), [changed]);
  for (const role of ['host', 'guest']) {
    const {world} = m.links[role].pump().state;
    assert.deepEqual([world.puck, world.wonAt], [.125, 3], role);
  }
});

const checks = packets => new Map(packets.filter(p => p.check[0] > 0).map(p => [p.check[0], p.check[1]]));

test('two links agree on a delay, stay in step and confirm the same checksums', () => {
  const m = match({inputMs: random => 2 + random() * 8, loss: .1});
  m.run(100);
  assert.ok(m.links.host.started && m.links.guest.started);
  assert.equal(m.links.host.delay, m.links.guest.delay);
  assert.ok(m.links.host.delay >= 1 && m.links.host.delay <= 3, `delay ${m.links.host.delay}`);
  let shown;
  m.links.guest.aim([.2, .9]);
  m.run(6000);
  shown = m.links.host.pump();
  assert.ok(Math.abs(m.links.host.tick - m.links.guest.tick) <= 3, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
  assert.ok(m.links.host.tick > 600, `host reached tick ${m.links.host.tick}`);
  // The guest's aim reached the host's simulation.
  assert.ok(Math.hypot(shown.state.mallets[0][0] - .2, shown.state.mallets[0][1] - .9) < .01, JSON.stringify(shown.state.mallets));
  const [host, guest] = [checks(m.sent.host), checks(m.sent.guest)];
  let compared = 0;
  for (const [tick, digest] of host) if (guest.has(tick)) { assert.equal(guest.get(tick), digest, `tick ${tick}`); compared++; }
  assert.ok(compared >= 8, `compared ${compared} checksums`);
  // Jitter within one recommendation changes the delay at most once.
  assert.ok(m.controls.host.filter(c => c.type === 'delay').length <= 1, JSON.stringify(m.controls.host));
});

test('either player pauses the match for both, and resumes it for both, still in step', () => {
  const m = match({inputMs: random => 2 + random() * 6});
  m.run(1500);
  m.links.guest.setPaused(true);
  m.run(200);
  const held = {host: m.links.host.tick, guest: m.links.guest.tick};
  m.run(2000);
  assert.deepEqual([m.links.host.tick, m.links.guest.tick], [held.host, held.guest], 'neither timeline moves while paused');
  assert.ok(m.links.host.paused && m.links.guest.paused);
  assert.deepEqual(m.heardPause, {host: [true], guest: []}, 'the host hears the guest pause');
  m.links.host.setPaused(false);
  m.run(3000);
  assert.ok(!m.links.host.paused && !m.links.guest.paused);
  assert.deepEqual(m.heardPause, {host: [true], guest: [false]}, 'the guest hears the host resume');
  assert.ok(m.links.host.tick > held.host + 300 && Math.abs(m.links.host.tick - m.links.guest.tick) <= 3,
    `ticks ${m.links.host.tick}, ${m.links.guest.tick} after ${held.host}`);
  const [host, guest] = [checks(m.sent.host), checks(m.sent.guest)];
  const after = [...host].filter(([tick]) => tick > held.host && guest.has(tick));
  assert.ok(after.length >= 3 && after.every(([tick, digest]) => guest.get(tick) === digest), 'checksums still agree after the pause');
  // Pressed on both sides at once, opposite ways: both settle on the host's.
  m.links.host.setPaused(true);
  m.links.guest.setPaused(false);
  m.run(100);
  assert.ok(m.links.host.paused && m.links.guest.paused, 'both settle on the host\'s change');
});

// Whether the two links confirmed the same checksums in the current match
// past `tick`, at least `least` of them, and the guest never asked for a
// repair since `asked`.
function inStep(m, tick, least, asked = 0) {
  const current = packets => checks(packets.filter(p => p.match === m.links.host.match));
  const [host, guest] = [current(m.sent.host), current(m.sent.guest)];
  const shared = [...host].filter(([at]) => at > tick && guest.has(at));
  return shared.length >= least && shared.every(([at, digest]) => guest.get(at) === digest) &&
    m.controls.guest.slice(asked).every(c => c.type !== 'repair');
}

test('either player ends the match for both, and the host plays again on the same link', () => {
  const m = match({inputMs: random => 2 + random() * 6});
  m.run(1500);
  assert.equal(m.links.guest.end(), true);
  assert.equal(m.links.guest.end(), false, 'nothing left to end');
  m.run(200);
  assert.ok(!m.links.host.started && !m.links.guest.started, 'the match ended on both');
  assert.deepEqual(m.ended, {host: 1, guest: 0}, 'the host hears the guest end it');
  assert.equal(m.links.host.pump(), null, 'nothing to show or send between games');
  assert.equal(m.links.guest.again([3]), false, 'only the host plays again');
  // The guest's last packet of the last match, still in flight: it must not
  // acknowledge ticks of the new one the guest has not seen.
  const stale = encodePacket(m.sent.guest.at(-1));
  const asked = m.controls.guest.length;
  assert.equal(m.links.host.again([3]), true);
  assert.equal(m.links.host.receiveInput(stale), true);
  m.run(3000);
  assert.ok(m.links.host.started && m.links.guest.started, 'the next match runs on both');
  assert.deepEqual(m.started.guest.map(s => s.settings), [[], [3]], 'the guest plays the host\'s new table');
  assert.deepEqual([m.links.host.match, m.links.guest.match], [2, 2]);
  assert.equal(m.links.guest.pump().state.world.wonAt, 3);
  assert.ok(Math.abs(m.links.host.tick - m.links.guest.tick) <= 3 && m.links.host.tick < 400, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
  assert.ok(inStep(m, 0, 3, asked), 'the next match is in step, with no repair');
  assert.ok(!m.links.host.paused && !m.links.guest.paused);
});

test('an end, a pause or a packet from the last match changes nothing in the next', () => {
  const m = match({inputMs: random => 2 + random() * 6});
  m.run(1500);
  // The host ends the match and starts the next at once, while the guest,
  // not yet aware, pauses and then ends the last one.
  m.links.host.end();
  m.links.host.again([]);
  m.links.guest.setPaused(true);
  m.links.guest.end();
  m.run(3000);
  assert.ok(m.links.host.started && m.links.guest.started, 'the next match runs on both');
  assert.deepEqual(m.ended, {host: 0, guest: 0}, 'neither end reached a match it was not for');
  assert.ok(!m.links.host.paused && !m.links.guest.paused && m.heardPause.host.length === 0, 'the last match\'s pause is not the next one\'s');
  assert.ok(m.links.host.tick > 300 && inStep(m, 0, 3), `in step at tick ${m.links.host.tick}`);
});

test('either player asks for a rematch: the guest\'s request reaches the host only for its current match', () => {
  const m = match({inputMs: random => 2 + random() * 6});
  m.run(1500);
  assert.equal(m.links.host.rematch(), false, 'the host starts the next match itself');
  assert.equal(m.links.guest.rematch(), true);
  m.run(100);
  assert.deepEqual(m.rematches, {host: 1, guest: 0}, 'the host hears the guest ask');
  // Both asked at once: the host started match 2 itself, and the guest's
  // request for match 1 arrives after it.
  m.links.host.again([]);
  m.run(100);
  assert.equal(m.links.host.receiveControl({type: 'rematch', match: 1}), true);
  assert.deepEqual(m.rematches, {host: 1, guest: 0}, 'a request for the last match starts nothing');
  assert.deepEqual([m.links.host.match, m.links.guest.match], [2, 2]);
});

test('the host\'s tally of games won reaches the guest, and the guest\'s goes nowhere', () => {
  const m = match();
  m.run(300);
  m.links.host.tally([2, 1]);
  const before = m.controls.guest.length;
  m.links.guest.tally([5, 5]);
  m.run(100);
  assert.deepEqual(m.tallies, {host: [], guest: [[2, 1]]});
  assert.equal(m.controls.guest.length, before, 'a guest sends no tally');
});

test('a malformed tally or rematch request ends the match', () => {
  const m = match();
  m.run(300);
  for (const wins of [[1], [1, -1], [1, .5], 'x', undefined]) assert.equal(m.links.guest.receiveControl({type: 'tally', wins}), false, JSON.stringify(wins));
  for (const number of [1.5, -1, 'x']) assert.equal(m.links.host.receiveControl({type: 'rematch', match: number}), false, JSON.stringify(number));
  assert.deepEqual(m.tallies.guest, []);
  assert.equal(m.rematches.host, 0);
});

test('a predicted final goal is not a won game until it is confirmed, and one the confirmed timeline undoes never was', () => {
  const won = {...createCore(coreModule, coreMathModule).newMatch([1]), score: [0, 1]};
  const frame = (score, status) => ({state: {...won, score}, status});
  const reports = [], report = reportScores((score, over) => reports.push([...score, over]));
  // Predicted, the goal shows but the game is not over; confirmed, it is.
  report(frame([0, 1], 'predicting'));
  report(frame([0, 1], 'live'));
  report(frame([0, 1], 'frozen'));
  // A predicted goal the confirmed timeline undoes is never a win.
  report(frame([1, 0], 'stalled'));
  report(frame([0, 0], 'live'));
  assert.deepEqual(reports, [[0, 1, false], [0, 1, true], [1, 0, false], [0, 0, false]]);
});

test('either player turns the air off for both, in step, and back on', () => {
  const m = match({inputMs: random => 2 + random() * 6});
  m.run(1000);
  // The guest flips its air switch: the switches disagree, so the air goes off.
  m.links.guest.aim([.61, .34, 0, 1]);
  m.run(2500);
  const air = () => [m.links.host.pump().state.air, m.links.guest.pump().state.air];
  assert.deepEqual(air(), [0, 0], 'the air is off on both');
  // The host flips its switch too: they agree again, and the air comes back.
  m.links.host.aim([.61, 2, 0, 1]);
  m.run(2500);
  assert.deepEqual(air(), [1, 1], 'and back on for both');
  const [host, guest] = [checks(m.sent.host), checks(m.sent.guest)];
  const shared = [...host].filter(([tick]) => guest.has(tick));
  assert.ok(shared.length >= 8 && shared.every(([tick, digest]) => guest.get(tick) === digest), 'the checksums agree throughout');
});

test('the air is read from confirmed frames: off once, on once, and nothing after the other player pauses', () => {
  // Inputs as the browser check sends them, 5 to 30 ms late and one in ten
  // lost, then later still while the air spins back up, as on a busy network.
  const m = match({inputMs: random => 5 + random() * 25, loss: .1, seed: 2, controlMs: 15});
  m.run(1000);
  m.links.guest.aim([.61, .34, 0, 1]);
  m.run(2500);
  m.links.guest.aim([.61, .34, 0, 0]);
  m.run(100);
  m.setLatency(random => 65 + random() * 25);
  m.run(100);
  m.links.guest.setPaused(true);
  m.run(300);
  m.setLatency(random => 5 + random() * 25);
  m.run(1500);
  const heard = m.heardAt.host[0];
  const changes = frames => {
    const found = [];
    let at;
    const read = airReport(on => found.push([on, at]));
    for (const frame of frames) { at = frame.at; read(frame); }
    return found;
  };
  // Mid-spin, a frozen frame can be ticks behind the predicted frame shown
  // before it, so its lower level looks like the air going off. Read from
  // every frame, such a change lands after the pause and would replace the
  // host's status line, which says the other player paused.
  const every = changes(m.frames.host.map(frame => ({...frame, status: 'live'})));
  assert.ok(every.some(([, at]) => at > heard), 'every frame read, the air seems to change after the pause: ' + JSON.stringify({every, heard}));
  const read = changes(m.frames.host);
  assert.deepEqual(read.map(([on]) => on), [false, true], 'confirmed frames: off once, then on once');
  assert.ok(read.every(([, at]) => at < heard), 'and nothing after the pause: ' + JSON.stringify({read, heard}));
});

test('the host raises the delay when latency grows and lowers it again when it recovers', () => {
  const m = match();
  m.run(3000);
  const low = m.links.host.delay;
  assert.ok(low <= 2, `starting delay ${low}`);
  // 40 ms each way is 4.8 ticks, so the recommendation is 6.
  m.setLatency(() => 40);
  m.run(1500);
  assert.equal(m.links.host.delay, low, 'no change before the recommendation settles');
  m.run(2500);
  assert.deepEqual([m.links.host.delay, m.links.guest.delay], [6, 6]);
  // High samples leave the five-second window, then the change settles again.
  m.setLatency(() => 4);
  m.run(9000);
  assert.deepEqual([m.links.host.delay, m.links.guest.delay], [low, low]);
  assert.equal(m.controls.host.filter(c => c.type === 'delay').length, 2);
  const [host, guest] = [checks(m.sent.host), checks(m.sent.guest)];
  let compared = 0;
  for (const [tick, digest] of host) if (guest.has(tick)) { assert.equal(guest.get(tick), digest, `tick ${tick}`); compared++; }
  assert.ok(compared >= 20, `compared ${compared} checksums`);
  assert.equal(m.links.host.pump().desync, false);
});

test('heavy jitter does not slow the match: only a peer that is really ahead holds a tick', () => {
  // Regression: each peer judged its lead from the newest packet plus the median
  // one-way time. With 60 ms of jitter that swings by about three ticks, so
  // both peers kept holding ticks and the match ran about 2% slow.
  const m = match({inputMs: random => 2 + random() * 60, seed: 9});
  m.run(100);
  const from = m.clock, startTick = m.links.host.tick;
  m.run(10000);
  const expected = (m.clock - from) / TICK_MS;
  for (const role of ['host', 'guest']) {
    const gained = m.links[role].tick - startTick;
    assert.ok(gained >= expected - 4, `${role} advanced ${gained} of ${Math.round(expected)} ticks`);
  }
  assert.ok(Math.abs(m.links.host.tick - m.links.guest.tick) <= 3, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
});

test('a peer that starts ahead holds ticks until the two are in step', () => {
  // Slow control delivery: the guest hears `start` 60 ms, about seven ticks,
  // after the host's timeline begins.
  const m = match({controlMs: 60});
  while (!m.links.guest.started) m.run(2);
  m.run(20);
  assert.ok(m.links.host.tick - m.links.guest.tick >= 5, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
  m.run(3000);
  assert.ok(Math.abs(m.links.host.tick - m.links.guest.tick) <= 1, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
});

test('a desync detected by the guest is repaired with the host snapshot over the control channel', () => {
  const m = match();
  m.run(2000);
  const snap = m.sessions.host.snapshot();
  snap.state.score[0] += 1;
  m.sessions.guest.restore(snap);
  m.run(2000);
  const [host, guest] = [checks(m.sent.host), checks(m.sent.guest)];
  const latest = Math.max(...host.keys());
  assert.equal(guest.get(latest), host.get(latest), 'the guest matches the host again');
  assert.equal(m.links.guest.pump().desync, false);
});

test('a repair snapshot on another table than the match started with ends the match', () => {
  const m = match();
  m.run(2000);
  const snap = JSON.parse(JSON.stringify(m.sessions.host.snapshot()));
  assert.equal(m.links.guest.receiveControl({type: 'snapshot', snapshot: snap}), true, 'the same table repairs');
  for (const [key, value] of [['puck', 0], ['wonAt', 1], ['mallet', .0505]]) {
    const other = {...snap, state: {...snap.state, world: {...snap.state.world, [key]: value}}};
    assert.equal(m.links.guest.receiveControl({type: 'snapshot', snapshot: other}), false, key);
  }
  assert.equal(m.links.guest.pump().state.world.puck, snap.state.world.puck, 'the guest keeps its table');
});

test('a peer that stops pumping pauses the match instead of falling behind', () => {
  const m = match();
  m.run(2000);
  // The guest is suspended for three seconds, as a backgrounded phone would be.
  m.run(3000, {pump: {host: true, guest: false}});
  const held = m.links.host.tick;
  assert.ok(m.links.host.pump().status === 'stalled', 'the host stalls');
  m.run(1000);
  assert.ok(m.links.host.tick - held < 1000 / TICK_MS + WINDOW, 'the host held its timeline during the pause');
  m.run(1000);
  assert.ok(Math.abs(m.links.host.tick - m.links.guest.tick) <= 3, `ticks ${m.links.host.tick}, ${m.links.guest.tick}`);
  assert.equal(m.links.host.pump().status, 'live');
});
