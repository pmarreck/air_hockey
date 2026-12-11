// The Roc core (core.wasm), the game's simulation: newMatch(settings),
// step(state, targets) and bot(state), on the state shapes in web/match.mjs. CoreMath's exports are
// bound as the core's `core_math`
// imports, so the core calls them wasm to wasm. Values cross through the
// core's binary64 exchange buffer; the slot layout matches core/main.roc.

const TARGETS = 17, OPPONENT = 23, WORLD = 1900;
// A state's world: the table's numbers for its match, which the core makes
// from the match's settings (core/Settings.roc) and never changes during it.
// They occupy slots 1900 onward in this order, Physics.World's in
// core/main.roc: the table's width and length, the winning score, the puck's
// and paddles' radii, the goal posts, the numbers only the physics uses, and
// the posts' radius.
export const WORLD_FIELDS = Object.freeze(['width', 'height', 'wonAt', 'puck', 'mallet', 'leftPost', 'rightPost',
  'share', 'dragWeight', 'paddleBounce', 'railImpulse', 'postBounce', 'paddleGrip', 'railGrip', 'postGrip', 'glide',
  'airDrag', 'airOff', 'paddleTop', 'puckTop', 'slope', 'post']);
// The world in the buffer, or `prior` when it holds the same numbers, so a
// world keeps its identity from frame to frame.
function readWorld(s, prior) {
  if (prior && WORLD_FIELDS.every((key, i) => Object.is(prior[key], s[WORLD + i]))) return prior;
  return Object.freeze(Object.fromEntries(WORLD_FIELDS.map((key, i) => [key, s[WORLD + i]])));
}
// A state occupies seventeen slots: tick, scores, puck, both mallets' places,
// each mallet's lifted and carrying flags as 0 or 1, then the air.
const flag = value => value ? 1 : 0;
// A target [x, y, lifted, airSwitch] crosses as x, y and its flags: 1 while
// the paddle is lifted, plus 2 while the player's air switch is set.
const targetFlags = target => flag(target[2]) + 2 * flag(target[3]);
function writeStateAt(s, base, state) {
  s[base] = state.tick; s[base + 1] = state.score[0]; s[base + 2] = state.score[1];
  s.set(state.puck, base + 3);
  const [north, south] = state.mallets;
  s[base + 8] = north[0]; s[base + 9] = north[1]; s[base + 10] = south[0]; s[base + 11] = south[1];
  s[base + 12] = flag(north[2]); s[base + 13] = flag(north[3]); s[base + 14] = flag(south[2]); s[base + 15] = flag(south[3]);
  s[base + 16] = state.air;
  WORLD_FIELDS.forEach((key, i) => { s[WORLD + i] = state.world[key]; });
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
    return {tick: b[0], score, puck: Array.from(b.subarray(3, 8)), mallets: readMallets(b, 0), air: b[16], world: prior.world};
  }
  return Object.freeze({
    // A new match with these settings, a list of whole numbers in the order
    // of core/Settings.roc; the core holds each to its range, and a missing
    // one takes its default.
    newMatch(settings = []) {
      const args = io();
      args[0] = settings.length; args.set(settings, 1);
      call(exports.roc_new_match);
      // Making the match can grow the core's memory, which detaches `args`.
      const b = io();
      return {tick: b[0], score: [b[1], b[2]], puck: Array.from(b.subarray(3, 8)), mallets: readMallets(b, 0), air: b[16],
        world: readWorld(b, null)};
    },
    step(state, targets) {
      const b = put(state);
      b[TARGETS] = targets[0][0]; b[TARGETS + 1] = targets[0][1]; b[TARGETS + 2] = targetFlags(targets[0]);
      b[TARGETS + 3] = targets[1][0]; b[TARGETS + 4] = targets[1][1]; b[TARGETS + 5] = targetFlags(targets[1]);
      call(exports.roc_step);
      return take(state);
    },
    bot(state) {
      put(state);
      call(exports.roc_bot);
      const b = io();
      return [b[OPPONENT], b[OPPONENT + 1], b[OPPONENT + 2]];
    },
    // Start this core's lockstep session (one per core), replacing any other,
    // on a table with these settings. Buffer layouts match core/main.roc.
    startSession({side, delay, freeze, window, settings = []}) {
      const b = io();
      b[0] = side; b[1] = delay; b[2] = freeze; b[3] = window; b[4] = settings.length; b.set(settings, 5);
      call(exports.air_session_start);
      const event = kind => call(() => exports.air_session_event(kind));
      let world = null;
      const readState = base => {
        const s = io();
        world = readWorld(s, world);
        return {tick: s[base], score: [s[base + 1], s[base + 2]], puck: Array.from(s.subarray(base + 3, base + 8)),
          mallets: readMallets(s, base), air: s[base + 16], world};
      };
      const writeState = (base, state) => writeStateAt(io(), base, state);
      // Inputs cross as x, y, flags triples, already quantized.
      const readInputs = (slot, count) => {
        const s = io(), inputs = [];
        for (let i = 0; i < count; i++) inputs.push([s[slot + 3 * i], s[slot + 3 * i + 1], s[slot + 3 * i + 2]]);
        return inputs;
      };
      const writeInputs = (slot, inputs) => {
        const s = io();
        inputs.forEach(([x, y, flags], i) => { s[slot + 3 * i] = x; s[slot + 3 * i + 1] = y; s[slot + 3 * i + 2] = flags; });
      };
      return Object.freeze({
        // A local touch sampled at timeline tick `tick`, quantized: tenths
        // of a millimeter and flags.
        schedule(tick, [x, y, flags]) {
          const s = io();
          s[0] = tick; s[1] = x; s[2] = y; s[3] = flags;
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
          return {state: readState(0), status: STATUS[s[17]], confirmed: s[18], desync: s[19] === 1};
        },
        outgoing() {
          event(4);
          const s = io();
          return {ack: s[0], first: s[1], inputs: readInputs(5, s[2]), check: [s[3], s[4]]};
        },
        snapshot() {
          event(5);
          const s = io(), hostCount = s[18];
          return {state: readState(0), hostFirst: s[17], host: readInputs(21, hostCount),
            guestFirst: s[19], guest: readInputs(21 + 3 * hostCount, s[20])};
        },
        restore(snapshot) {
          const s = io();
          writeState(0, snapshot.state);
          s[17] = snapshot.hostFirst; s[18] = snapshot.host.length;
          s[19] = snapshot.guestFirst; s[20] = snapshot.guest.length;
          writeInputs(21, snapshot.host);
          writeInputs(21 + 3 * snapshot.host.length, snapshot.guest);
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

// Mallet targets travel as integer tenths of a millimeter and the target's
// flags: 1 for a lifted paddle, plus 2 for a set air switch.
export const quantize = target => [Math.round(target[0] * 10000), Math.round(target[1] * 10000), targetFlags(target)];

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
