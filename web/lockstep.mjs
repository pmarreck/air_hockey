// Drives a Roc lockstep session over two channels: inputs on an unreliable,
// unordered channel as compact binary packets, and control messages on the
// reliable ordered channel. The clock and both channels are injected, so the
// same code runs in the browser and in tests. See
// docs/plan_context/lockstep.md.
import {quantize, WORLD_FIELDS} from './core-wasm.mjs';
import {build} from './build-info.mjs';
import {dialect} from './protocol.mjs';

export const TICK_MS = 1000 / 120;
export const FREEZE = 4, WINDOW = 36;
const PINGS = 6, HEADER = 10, MAX_INPUTS = 64;
// The host changes the delay after its recommendation has differed this long,
// effective this many ticks past the current delay, so it does not flutter.
const SETTLE_MS = 2000, NOTICE_TICKS = 12, ESTIMATE_MS = 250;
// How far back lead samples count. The fastest packet in this window gives
// the lead estimate.
const LEAD_MS = 1000;
const X_LIMIT = 12200, Y_LIMIT = 23400;

// Round-trip samples from the last five seconds.
export function latency(spanMs = 5000) {
  const samples = [];
  return {
    add(rtt, at) {
      if (!(rtt >= 0 && rtt < 10000)) return;
      samples.push({rtt, at});
      while (samples[0].at < at - spanMs) samples.shift();
    },
    get count() { return samples.length; },
    // One-way delay at a percentile, estimated as half the round trip.
    oneWay(fraction) {
      if (!samples.length) return 0;
      const sorted = samples.map(s => s.rtt).sort((a, b) => a - b);
      return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))] / 2;
    },
  };
}

// Input delay: the 95th-percentile one-way latency in ticks, plus one tick.
export const delayFor = oneWayMs => Math.min(12, Math.max(1, Math.ceil(oneWayMs / TICK_MS) + 1));

// [ack, first, count, check tick, check digest, tick, sent, echo, held,
//  match, x, y, flags, ...]: `match` numbers the match the inputs are for,
// and each input is a target in tenths of a millimeter and its flags, 1
// while the paddle is lifted plus 2 while the air switch is set.
export function encodePacket(p) {
  const values = new Float64Array(HEADER + 3 * p.inputs.length);
  values.set([p.ack, p.first, p.inputs.length, p.check[0], p.check[1], p.tick, p.sent, p.echo, p.held, p.match]);
  p.inputs.forEach((input, i) => values.set(input, HEADER + 3 * i));
  return values.buffer;
}

const whole = (n, most) => Number.isInteger(n) && n >= 0 && n <= most;

export function decodePacket(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength % 8 || buffer.byteLength < HEADER * 8) return null;
  const v = new Float64Array(buffer), count = v[2];
  if (!whole(count, MAX_INPUTS) || v.length !== HEADER + 3 * count) return null;
  if (![v[0], v[1], v[3], v[5], v[9]].every(n => whole(n, 2 ** 40)) || !whole(v[4], 0xffffffff)) return null;
  if (![v[6], v[7], v[8]].every(Number.isFinite)) return null;
  const inputs = [];
  for (let i = 0; i < count; i++) {
    const [x, y, flags] = v.subarray(HEADER + 3 * i, HEADER + 3 * i + 3);
    if (!whole(x, X_LIMIT) || !whole(y, Y_LIMIT) || !whole(flags, 3)) return null;
    inputs.push([x, y, flags]);
  }
  return {ack: v[0], first: v[1], inputs, check: [v[3], v[4]], tick: v[5], sent: v[6], echo: v[7], held: v[8], match: v[9]};
}

// The table's settings the host sends: whole numbers, at most 64 of them. The
// core holds each to its range.
const validSettings = s => Array.isArray(s) && s.length <= 64 && s.every(n => Number.isInteger(n) && Math.abs(n) <= 1e6);

const validSnapshot = s => s && Array.isArray(s.state?.puck) && s.state.puck.length === 5 &&
  typeof s.state.world === 'object' && s.state.world !== null && WORLD_FIELDS.every(key => Number.isFinite(s.state.world[key])) &&
  Array.isArray(s.state.score) && s.state.score.length === 2 && Array.isArray(s.state.mallets) &&
  [s.state.tick, ...s.state.score].every(n => whole(n, 2 ** 40)) &&
  s.state.mallets.length === 2 && s.state.mallets.every(m => Array.isArray(m) && m.length === 4 &&
    Number.isFinite(m[0]) && Number.isFinite(m[1]) && whole(m[2], 1) && whole(m[3], 1)) &&
  s.state.puck.every(Number.isFinite) && typeof s.state.air === 'number' && s.state.air >= 0 && s.state.air <= 1 &&
  whole(s.hostFirst, 2 ** 40) && whole(s.guestFirst, 2 ** 40) &&
  [s.host, s.guest].every(list => Array.isArray(list) && list.length <= 250 &&
    list.every(p => Array.isArray(p) && p.length === 3 && whole(p[0], X_LIMIT) && whole(p[1], Y_LIMIT) && whole(p[2], 3)));

// One peer of a match. `role` is 'host' (south) or 'guest' (north). Call
// receiveControl and receiveInput with what arrives, pump on a short timer,
// and aim with the local touch in meters. `onState` gets each shown frame.
// `onPaused(paused)` hears the other player pause or resume the match. The
// host plays its `settings`, the table's, and sends them to the guest;
// `onStarted({delay, settings})` tells each side which settings it plays.
// Either player can end the match for both, and `onEnded()` hears the other
// one do it; the host then plays again on the same link. Matches are
// numbered, and whatever arrives for another match than this one is dropped.
// The guest asks the host for a rematch, which `onRematch()` hears on the
// host, and the host's tally of games won, [north, south], reaches the
// guest's `onTally(wins)`.
export function lockstepLink({role, core, now, sendControl, sendInput, onState, onStarted, onPaused, onEnded, onRematch, onTally, settings = []}) {
  const side = role === 'host' ? 1 : 0, rtt = latency();
  let session = null, delay = 0, tick = 0, debt = 0, last = 0, aimed = null;
  let echo = 0, echoAt = 0, sentAt = -Infinity, holdUntil = 0, pings = 0, shown = null;
  let repairAsked = -Infinity, compatible = false, mismatch = null, world = null, match = 0;
  // Whether the match is paused, and the number of the last pause or resume
  // either side made.
  let paused = false, pauseSeq = 0;
  const pause = on => { paused = on; if (!on) { last = now(); debt = 0; } };
  let pending = null, differentSince = null, estimateAt = 0, lead = 0, leads = [];

  // Each match starts with a fresh timeline, unpaused.
  function start(chosen, table, number) {
    match = number; delay = chosen; tick = 0; debt = 0; shown = null; repairAsked = -Infinity; paused = false;
    pending = null; differentSince = null; estimateAt = 0; lead = 0; leads = [];
    const first = core.newMatch(table);
    // A repair keeps this table: same-build peers hold the same world.
    world = first.world;
    // The paddle stays where the match puts it until the first touch.
    aimed ??= quantize(first.mallets[side]);
    session = core.startSession({side, delay, freeze: FREEZE, window: WINDOW, settings: table});
    last = now();
    onStarted?.({delay, settings: table});
  }
  const ping = () => sendControl({type: 'ping', at: now()});
  // The host starts the next match with `table`, at the delay the latest
  // round trips recommend.
  function next(table) {
    const chosen = delayFor(rtt.oneWay(.95));
    sendControl({type: 'start', delay: chosen, settings: table, match: match + 1});
    start(chosen, table, match + 1);
  }

  return {
    get started() { return session !== null; },
    get delay() { return delay; },
    get pendingDelay() { return pending; },
    get tick() { return tick; },
    get match() { return match; },
    open() { sendControl({type: 'hello', version: dialect, build: build.revision}); },
    // The two builds, {ours, theirs}, once the other side's hello shows it
    // runs a different one; theirs is null for a build too old to say.
    get mismatch() { return mismatch; },
    get paused() { return paused; },
    // Pause or resume the match, here and for the other player. Each change
    // is numbered, so presses on both sides at once settle on one state: the
    // higher number wins, and the host's change on a tie.
    setPaused(on) {
      pauseSeq++;
      pause(on);
      sendControl({type: 'pause', paused: on, seq: pauseSeq, match});
    },
    // End the match under way, for both players. Returns whether there was one.
    end() {
      if (!session) return false;
      sendControl({type: 'end', match});
      session = null;
      return true;
    },
    // The host plays again, on `table`, once a match has been played.
    again(table) {
      if (role !== 'host' || !match) return false;
      next(table);
      return true;
    },
    // The guest asks the host to start the next match. Returns whether it
    // asked: a host starts it itself, with `again`.
    rematch() {
      if (role !== 'guest' || !match) return false;
      sendControl({type: 'rematch', match});
      return true;
    },
    // The host sends its tally of games won, [north, south], to the guest.
    tally(wins) { if (role === 'host') sendControl({type: 'tally', wins}); },
    aim(target) { aimed = quantize(target); },
    // Returns false when the other side is incompatible or broke the protocol.
    receiveControl(message) {
      const t = now();
      if (message?.type === 'hello') {
        if (message.version !== dialect || message.build !== build.revision) {
          mismatch = {ours: build.revision, theirs: typeof message.build === 'string' ? message.build.slice(0, 40) : null};
          return false;
        }
        compatible = true;
        if (role === 'host') ping();
      } else if (!compatible) {
        return false;
      } else if (message.type === 'pause' && typeof message.paused === 'boolean' && whole(message.seq, 2 ** 40)) {
        if (session && message.match === match && (message.seq > pauseSeq || (message.seq === pauseSeq && role === 'guest'))) {
          pauseSeq = message.seq;
          if (paused !== message.paused) { pause(message.paused); onPaused?.(message.paused); }
        }
      } else if (message.type === 'ping' && Number.isFinite(message.at)) {
        sendControl({type: 'pong', at: message.at});
      } else if (message.type === 'pong' && role === 'host' && pings < PINGS && Number.isFinite(message.at)) {
        rtt.add(t - message.at, t);
        if (++pings < PINGS) ping();
        else next(settings);
      } else if (message.type === 'start' && role === 'guest') {
        if (!whole(message.delay, 12) || message.delay < 1 || !validSettings(message.settings) || !whole(message.match, 2 ** 40)) return false;
        if (message.match > match) start(message.delay, message.settings, message.match);
      } else if (message.type === 'end') {
        if (session && message.match === match) { session = null; onEnded?.(); }
      } else if (message.type === 'rematch' && role === 'host') {
        if (!whole(message.match, 2 ** 40)) return false;
        if (message.match === match) onRematch?.();
      } else if (message.type === 'tally' && role === 'guest') {
        if (!Array.isArray(message.wins) || message.wins.length !== 2 || !message.wins.every(n => whole(n, 2 ** 40))) return false;
        onTally?.(message.wins);
      } else if (message.type === 'delay' && role === 'guest' && session) {
        if (!whole(message.delay, 12) || message.delay < 1 || !whole(message.from, 2 ** 40)) return false;
        pending = {delay: message.delay, from: message.from};
      } else if (message.type === 'repair' && role === 'host' && session) {
        sendControl({type: 'snapshot', snapshot: session.snapshot()});
      } else if (message.type === 'snapshot' && role === 'guest' && session) {
        if (!validSnapshot(message.snapshot) || !WORLD_FIELDS.every(key => Object.is(message.snapshot.state.world[key], world[key]))) return false;
        session.restore(message.snapshot);
        repairAsked = -Infinity;
      }
      return true;
    },
    receiveInput(buffer) {
      const packet = decodePacket(buffer);
      if (!packet) return false;
      const t = now();
      if (packet.echo > 0) rtt.add(t - packet.echo - packet.held, t);
      echo = packet.sent; echoAt = t;
      if (session && packet.match === match) {
        // How far this timeline is past the tick the packet was sent at,
        // including the packet's time in transit.
        leads.push({at: t, ticks: tick + (debt + t - last) / TICK_MS - packet.tick});
        session.receive(packet);
      }
      return true;
    },
    // Advance the timeline by the ticks real time allows, schedule the local
    // aim for each, show the frame and send the packet. `aim` is a target in
    // meters, or a function from the fraction of this pump's ticks done to a
    // target, which spreads a display frame's move evenly across its ticks.
    pump(aim) {
      if (!session) return null;
      const t = now();
      debt += t - last; last = t;
      // A paused match holds its timeline still and owes no time for the
      // pause. Packets still flow, so the link stays measured and alive.
      if (paused) debt = 0;
      let due = Math.floor(debt / TICK_MS);
      debt -= due * TICK_MS;
      if (t >= estimateAt) {
        estimateAt = t + ESTIMATE_MS;
        // As in NTP, the fastest packet measures the lead best: its transit is
        // closest to the fastest one-way time, which is subtracted.
        while (leads.length && leads[0].at < t - LEAD_MS) leads.shift();
        lead = leads.length ? Math.min(...leads.map(l => l.ticks)) - rtt.oneWay(0) / TICK_MS : 0;
        if (role === 'host' && !pending) {
          const recommended = delayFor(rtt.oneWay(.95));
          if (recommended === delay) differentSince = null;
          else if (differentSince === null) differentSince = t;
          else if (t - differentSince >= SETTLE_MS) {
            pending = {delay: recommended, from: tick + delay + NOTICE_TICKS};
            sendControl({type: 'delay', ...pending});
            differentSince = null;
          }
        }
      }
      // More than a tick ahead of the other peer: hold one tick per 250 ms.
      // A hold moves this timeline back a tick against every stored sample.
      if (due > 0 && lead > 1 && t >= holdUntil) {
        holdUntil = t + 250; due--; lead--;
        for (const l of leads) l.ticks--;
      }
      // Hold the timeline one tick past the prediction window, where the
      // session reports a stall.
      const room = shown ? Math.max(0, shown.confirmed + WINDOW + 1 - tick) : due;
      if (due > room) { due = room; debt = 0; }
      for (let n = 1; n <= due; n++) {
        const target = typeof aim === 'function' ? aim(n / due) : aim;
        if (target) aimed = quantize(target);
        tick++;
        if (pending && tick >= pending.from) {
          session.setDelay(pending.delay);
          delay = pending.delay;
          pending = null;
        }
        session.schedule(tick, aimed);
      }
      const advanced = due > 0;
      shown = {...session.frame(tick), advanced};
      if (advanced || t - sentAt >= 33) {
        const packet = session.outgoing();
        sendInput(encodePacket({...packet, tick, sent: t, echo, held: echo ? t - echoAt : 0, match}));
        sentAt = t;
      }
      if (shown.desync && role === 'guest' && t - repairAsked > 1000) {
        sendControl({type: 'repair', tick: shown.confirmed});
        repairAsked = t;
      }
      onState?.(shown);
      return shown;
    },
  };
}
