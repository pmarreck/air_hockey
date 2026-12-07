// The Roc core (core.wasm) with the same step and bot shapes as
// web/physics.mjs. CoreMath's exports are bound as the core's `core_math`
// imports, so the core calls them wasm to wasm. Values cross through the
// core's binary64 exchange buffer; the slot layout matches core/main.roc.

const TARGETS = 12, OPPONENT = 16;

export function createCore(coreModule, coreMathModule) {
  const coreMath = new WebAssembly.Instance(coreMathModule, {}).exports;
  let memory, failure = null;
  const report = (kind, ptr, length) => {
    const text = new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, length));
    if (kind === 2) failure = text;
    else console.warn(kind === 0 ? 'Core dbg:' : 'Core expect failed:', text);
  };
  const {exports} = new WebAssembly.Instance(coreModule, {
    core_math: {cr_hypot: coreMath.cr_hypot, cr_exp: coreMath.cr_exp},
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
    b[0] = state.tick; b[1] = state.score[0]; b[2] = state.score[1];
    b.set(state.puck, 3);
    b[8] = state.mallets[0][0]; b[9] = state.mallets[0][1];
    b[10] = state.mallets[1][0]; b[11] = state.mallets[1][1];
    return b;
  }
  function take(prior) {
    const b = io();
    // Keep the score array when it is unchanged: callers compare it by identity.
    const score = b[1] === prior.score[0] && b[2] === prior.score[1] ? prior.score : [b[1], b[2]];
    return {tick: b[0], score, puck: Array.from(b.subarray(3, 8)),
      mallets: [[b[8], b[9]], [b[10], b[11]]]};
  }
  return Object.freeze({
    step(state, targets) {
      const b = put(state);
      b[TARGETS] = targets[0][0]; b[TARGETS + 1] = targets[0][1];
      b[TARGETS + 2] = targets[1][0]; b[TARGETS + 3] = targets[1][1];
      call(exports.roc_step);
      return take(state);
    },
    bot(state) {
      put(state);
      call(exports.roc_bot);
      const b = io();
      return [b[OPPONENT], b[OPPONENT + 1]];
    },
  });
}

async function verified(name, expected) {
  const response = await fetch(new URL(name, import.meta.url));
  if (!response.ok) throw new Error(name + ' did not load');
  const bytes = await response.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
  if (!expected.endsWith(':' + digest)) throw new Error(name + ' does not match this build');
  return WebAssembly.compile(bytes);
}

// Fetch the core and CoreMath, check both against this build's digests, and
// bind them together.
export async function loadRocCore() {
  const {build} = await import('./build-info.mjs');
  const [core, coreMath] = await Promise.all([verified('core.wasm', build.core), verified('core-math.wasm', build.provider)]);
  return createCore(core, coreMath);
}
