// The Roc core (core.wasm), the game's simulation: step(state, targets) and
// bot(state), on the state shapes in web/match.mjs. CoreMath's exports are
// bound as the core's `core_math`
// imports, so the core calls them wasm to wasm. Values cross through the
// core's binary64 exchange buffer; the slot layout matches core/main.roc.

const TARGETS = 16, OPPONENT = 22;
// A state occupies sixteen slots: tick, scores, puck, both mallets' places,
// then each mallet's lifted and carrying flags as 0 or 1.
const flag = value => value ? 1 : 0;
function writeStateAt(s, base, state) {
  s[base] = state.tick; s[base + 1] = state.score[0]; s[base + 2] = state.score[1];
  s.set(state.puck, base + 3);
  const [north, south] = state.mallets;
  s[base + 8] = north[0]; s[base + 9] = north[1]; s[base + 10] = south[0]; s[base + 11] = south[1];
  s[base + 12] = flag(north[2]); s[base + 13] = flag(north[3]); s[base + 14] = flag(south[2]); s[base + 15] = flag(south[3]);
}
const readMallets = (s, base) => [[s[base + 8], s[base + 9], s[base + 12], s[base + 13]],
  [s[base + 10], s[base + 11], s[base + 14], s[base + 15]]];

export function createCore(coreModule, coreMathModule) {
  const coreMath = new WebAssembly.Instance(coreMathModule, {}).exports;
  let memory, failure = null;
  const report = (kind, ptr, length) => {
    const text = new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, length));
    if (kind === 2) failure = text;
    else console.warn(kind === 0 ? 'Core dbg:' : 'Core expect failed:', text);
  };
  const {exports} = new WebAssembly.Instance(coreModule, {
    core_math: {
      cm_add_f64: coreMath.cm_add_f64, cm_sub_f64: coreMath.cm_sub_f64,
      cm_mul_f64: coreMath.cm_mul_f64, cm_div_f64: coreMath.cm_div_f64,
      cr_hypot: coreMath.cr_hypot, cr_exp: coreMath.cr_exp,
    },
    env: {air_report: report},
  });
  memory = exports.memory;
  let slots = null;
  // A memory that grows detaches earlier views, so take a fresh one if needed.
  const io = () => {
    if (!slots || slots.buffer !== memory.buffer) {
      slots = new Float64Array(memory.buffer, exports.air_io_ptr(), exports.air_io_len());
    }
    return slots;
  };
  const call = run => {
    try { run(); } catch (error) {
      throw new Error('The Roc core stopped: ' + (failure ?? error.message));
    }
  };
  function put(state) {
    const b = io();
    writeStateAt(b, 0, state);
    return b;
  }
  function take(prior) {
    const b = io();
    // Keep the score array when it is unchanged: callers compare it by identity.
    const score = b[1] === prior.score[0] && b[2] === prior.score[1] ? prior.score : [b[1], b[2]];
    return {tick: b[0], score, puck: Array.from(b.subarray(3, 8)), mallets: readMallets(b, 0)};
  }
  return Object.freeze({
    step(state, targets) {
      const b = put(state);
      b[TARGETS] = targets[0][0]; b[TARGETS + 1] = targets[0][1]; b[TARGETS + 2] = flag(targets[0][2]);
      b[TARGETS + 3] = targets[1][0]; b[TARGETS + 4] = targets[1][1]; b[TARGETS + 5] = flag(targets[1][2]);
      call(exports.roc_step);
      return take(state);
    },
    bot(state) {
      put(state);
      call(exports.roc_bot);
      const b = io();
      return [b[OPPONENT], b[OPPONENT + 1]];
    },
    // Start this core's lockstep session (one per core), replacing any other.
    // Buffer layouts match core/main.roc.
    startSession({side, delay, freeze, window}) {
      const b = io();
      b[0] = side; b[1] = delay; b[2] = freeze; b[3] = window;
      call(exports.air_session_start);
      const event = kind => call(() => exports.air_session_event(kind));
      const readState = base => {
        const s = io();
        return {tick: s[base], score: [s[base + 1], s[base + 2]], puck: Array.from(s.subarray(base + 3, base + 8)),
          mallets: readMallets(s, base)};
      };
      const writeState = (base, state) => writeStateAt(io(), base, state);
      // Inputs cross as x, y, lifted triples.
      const readInputs = (slot, count) => {
        const s = io(), inputs = [];
        for (let i = 0; i < count; i++) inputs.push([s[slot + 3 * i], s[slot + 3 * i + 1], s[slot + 3 * i + 2]]);
        return inputs;
      };
      const writeInputs = (slot, inputs) => {
        const s = io();
        inputs.forEach(([x, y, lifted], i) => { s[slot + 3 * i] = x; s[slot + 3 * i + 1] = y; s[slot + 3 * i + 2] = flag(lifted); });
      };
      return Object.freeze({
        // A local touch sampled at timeline tick `tick`, in tenths of a
        // millimeter, lifted while no finger is on the table.
        schedule(tick, [x, y, lifted]) {
          const s = io();
          s[0] = tick; s[1] = x; s[2] = y; s[3] = flag(lifted);
          event(1);
        },
        // The other peer's packet. Returns whether the checksums disagree.
        receive(packet) {
          const s = io();
          s[0] = packet.ack; s[1] = packet.first; s[2] = packet.inputs.length;
          s[3] = packet.check[0]; s[4] = packet.check[1];
          writeInputs(5, packet.inputs);
          event(2);
          return io()[0] === 1;
        },
        frame(tick) {
          io()[0] = tick;
          event(3);
          const s = io();
          return {state: readState(0), status: STATUS[s[16]], confirmed: s[17], desync: s[18] === 1};
        },
        outgoing() {
          event(4);
          const s = io();
          return {ack: s[0], first: s[1], inputs: readInputs(5, s[2]), check: [s[3], s[4]]};
        },
        snapshot() {
          event(5);
          const s = io(), hostCount = s[17];
          return {state: readState(0), hostFirst: s[16], host: readInputs(20, hostCount),
            guestFirst: s[18], guest: readInputs(20 + 3 * hostCount, s[19])};
        },
        restore(snapshot) {
          const s = io();
          writeState(0, snapshot.state);
          s[16] = snapshot.hostFirst; s[17] = snapshot.host.length;
          s[18] = snapshot.guestFirst; s[19] = snapshot.guest.length;
          writeInputs(20, snapshot.host);
          writeInputs(20 + 3 * snapshot.host.length, snapshot.guest);
          event(6);
        },
        // The input delay for samples from now on.
        setDelay(delay) {
          io()[0] = delay;
          event(7);
        },
      });
    },
  });
}

const STATUS = ['live', 'frozen', 'predicting', 'stalled'];

// Mallet targets travel as integer tenths of a millimeter, with 1 for a
// lifted paddle.
export const quantize = ([x, y, lifted]) => [Math.round(x * 10000), Math.round(y * 10000), lifted ? 1 : 0];

// The bytes of a file this build shipped, checked against its digest in
// build-info.mjs (`sha256:<hex>`, or a name ending in `:<hex>`).
export async function fetchVerified(name, expected) {
  const response = await fetch(new URL(name, import.meta.url));
  if (!response.ok) throw new Error(name + ' did not load');
  const bytes = await response.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
  if (!expected?.endsWith(':' + digest)) throw new Error(name + ' does not match this build');
  return bytes;
}

const verified = async (name, expected) => WebAssembly.compile(await fetchVerified(name, expected));

// Fetch the core and CoreMath once, checked against this build's digests.
let modules = null;
export function loadRocModules() {
  modules ??= import('./build-info.mjs').then(({build}) => Promise.all(
    [verified('core.wasm', build.core), verified('core-math.wasm', build.provider)]))
    .then(([core, coreMath]) => ({core, coreMath}));
  return modules;
}

// A core instance bound to its own CoreMath. Each instance holds one lockstep
// session, so a networked match takes its own.
export async function loadRocCore() {
  const {core, coreMath} = await loadRocModules();
  return createCore(core, coreMath);
}
