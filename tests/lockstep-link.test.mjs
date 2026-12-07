// The lockstep link: packet encoding, latency and delay, and two links running
// a match on a fake clock over simulated channels.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const asset = name => pathToFileURL(join(website, name));
const [{createCore}, {lockstepLink, encodePacket, decodePacket, latency, delayFor, TICK_MS, WINDOW}] =
  await Promise.all(['core-wasm.mjs', 'lockstep.mjs'].map(name => import(asset(name))));
const coreMathModule = new WebAssembly.Module(await readFile(new URL(asset('core-math.wasm'))));
const coreModule = new WebAssembly.Module(await readFile(new URL(asset('core.wasm'))));

test('packets round-trip, and malformed packets are refused', () => {
  const packet = {ack: 12, first: 10, inputs: [[6100, 3400], [0, 23400]], check: [60, 4294967295],
    tick: 15, sent: 1234.5, echo: 1200.25, held: 3.5};
  assert.deepEqual(decodePacket(encodePacket(packet)), packet);
  const values = new Float64Array(encodePacket(packet));
  const broken = edit => { const v = values.slice(); edit(v); return decodePacket(v.buffer); };
  assert.equal(broken(v => { v[2] = 3; }), null, 'count disagrees with length');
  assert.equal(broken(v => { v[9] = 6100.5; }), null, 'fractional input');
  assert.equal(broken(v => { v[10] = 23401; }), null, 'input off the table');
  assert.equal(broken(v => { v[0] = -1; }), null, 'negative acknowledgment');
  assert.equal(decodePacket(new ArrayBuffer(7)), null);
  assert.equal(decodePacket('text'), null);
});

test('the delay covers the 95th-percentile one-way latency', () => {
  const samples = latency();
  for (let i = 0; i < 100; i++) samples.add(i < 95 ? 10 : 200, 1000 + i);
  assert.equal(samples.oneWay(.95), 5);
  assert.equal(samples.oneWay(1), 100);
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
  assert.equal(link.started, false);
  link.open();
  assert.equal(messages[0].type, 'hello');
  assert.equal(link.receiveControl({type: 'hello', version: messages[0].version}), true);
  assert.equal(link.receiveControl({type: 'start', delay: 99}), false, 'an impossible delay');
  assert.equal(link.receiveControl({type: 'start', delay: 2}), true);
  assert.equal(link.started, true);
});

// Two links on a shared fake clock. Control messages arrive in order after
// `controlMs`; input packets after a jittered delay, some of them lost.
function match({inputMs = () => 4, loss = 0, seed = 3} = {}) {
  let clock = 1000, s = seed;
  const random = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sessions = {}, sent = {host: [], guest: []}, queue = [];
  const deliver = (at, to, kind, data) => queue.push({at, to, kind, data});
  const links = {};
  for (const role of ['host', 'guest']) {
    const other = role === 'host' ? 'guest' : 'host';
    const core = createCore(coreModule, coreMathModule);
    const capture = {...core, startSession: options => (sessions[role] = core.startSession(options))};
    links[role] = lockstepLink({role, core: capture, now: () => clock,
      sendControl: m => deliver(clock + 3, other, 'control', JSON.parse(JSON.stringify(m))),
      sendInput: b => {
        sent[role].push(decodePacket(b));
        if (random() >= loss) deliver(clock + inputMs(random), other, 'input', b.slice(0));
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
  return {links, sessions, sent, run, get clock() { return clock; }};
}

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
