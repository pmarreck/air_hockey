# Roc + Joy port

Owner decision, 2026-12-07: port the game to Roc + Joy, compiled to
WebAssembly, using core_math_wasm for the simulation's math. Start with the
pure step and the replay fixture, then the lockstep core
([lockstep.md](lockstep.md)), then the user interface.

## Toolchain

- Roc 0.1.0 (tag `0.1.0`, commit `ee835686`), the release binary pinned by
  hash in `flake.nix` as `.#roc`.
- Zig 0.17.1 from the pinned nixpkgs builds the platform host object.
- Joy 0.35.0 pins exactly Roc 0.1.0. Its platform URL is
  `https://github.com/niclas-ahden/joy/releases/download/0.35.0/FtRCTy7CSPSdS2vLzGJPwYfcGurQfoaADXPNT8aJBBCr.tar.zst`
  and it uses joy-html 0.18.0.

## Findings that shape the design

- **Hosted functions are always effectful.** Roc 0.1.0 rejects a pure hosted
  declaration: "Every function the host provides is effectful." A pure
  function cannot call CoreMath through the platform.
- **Joy's entry points are pure.** `init`, `update`, `view` and
  `subscriptions` return effects as data, and Joy's custom effects answer
  asynchronously with a message. Neither can call CoreMath during a step.
- **A small custom wasm platform can call CoreMath directly.** The Zig host
  implements each hosted math function by forwarding to an import named like
  CoreMath's export (`core_math.cr_hypot`). JavaScript instantiates CoreMath
  first and passes its exports as that import module, so a Roc call reaches
  CoreMath wasm-to-wasm, without JavaScript in between. A spike returned the
  same bits as calling `cr_hypot` directly, including subnormal inputs.
- **A hosted function the host never mentions becomes a trap.** Roc compiles
  the call to `unreachable` instead of an import, so the host must define or
  reference every hosted symbol.
- **Basic arithmetic goes through CoreMath too.** core_math_wasm `a439edc`
  exports `cm_add_f64`, `cm_sub_f64`, `cm_mul_f64` and `cm_div_f64`, and the
  core sends every rounding operation through them, as the JavaScript
  reference does through Worth's `fadd`, `fsub`, `fmul` and `fdiv`. In Roc
  that means writing `add!(a, b)` instead of `a + b`, so functions that do
  arithmetic are effectful. Exact operations (negation, comparisons, floor,
  conversions of small integers) stay native, and constants derived from
  literals are evaluated when the core is compiled. Reading counts from the
  exchange buffer floors instead of rounding, because rounding to nearest
  compiles to an `f64.add`. `scripts/check-core-arithmetic.bash` runs in the
  core build and fails on any native add, subtract, multiply, divide or
  square root; one leftover division fails it. Before the change, the Roc
  core already matched the reference bit for bit with native arithmetic; the
  routing costs about 0.9 microseconds per step through the JavaScript
  interface (1.89 to 2.77) and 20 microseconds per frame that predicts 36
  ticks (25 to 45), measured with `scripts/bench-core.mjs` in Node.

## Architecture

- **Core (Roc, custom platform):** the physics step, the practice opponent and
  later the lockstep core. Functions that reach CoreMath are effectful (`!`).
  The core crosses the boundary through hosted reads and writes of a fixed
  array of binary64 values, which avoids depending on Roc's record and list
  layouts in the host ABI.
- **Interface (Roc, Joy):** `ui/app.roc` and `ui/Invite.roc` own the mode,
  scores, status text, lobby state and invite parsing. The JavaScript
  reports events (ready, score, invite, connected, route, waiting,
  problems, connection state, install offers, browser-made closes) on the
  `air/events` subscription; the app answers with `air/play`, `air/lobby`,
  `air/copy` and `air/install` effects. Joy itself stays unmodified. Its
  root and the app's root div are `display: contents`, so `main`'s grid
  places the app's header, scoreboard and footer around the canvas, which
  Joy never renders or patches.
- **JavaScript:** Canvas drawing, pointer capture, the frame loop, WebRTC,
  pairing, the service worker, and loading CoreMath and the core module.
  These stay at their current boundaries until the Roc core matches the
  replay trace.

## Order of work

1. The Roc physics step and opponent on the custom platform, matching the
   JavaScript reference and `tests/replay-v1.json` bit for bit, in Node and in
   Chromium.
2. Ship the Roc step in the app with the JavaScript step kept as the test
   oracle; the compatibility ID covers the core module's bytes.
3. The lockstep core in Roc, with the tests listed in the lockstep design.
4. The Joy interface.

## The Joy interface as built

- Joy 0.35.0 and joy-html 0.18.0 are fetched by hash and built offline in
  the `ui` derivation, which runs `roc fmt --check`, `roc check`, `roc test`
  (the app's expects plus Joy's own) and `roc build --opt=size`. The site
  ships `ui.wasm` (about 140 KB, 50 KB gzipped), Joy's self-contained
  `runtime.js` as `joy-runtime.js`, and both projects' Apache-2.0 licenses,
  which the bundles do not include. `build-info.mjs` carries the wasm's
  digest and `web/app.mjs` checks it before mounting, as it does for the
  core. The interface is not part of the compatibility ID.
- `index.html` keeps a small placeholder inside the Joy root; mounting
  clears the root and renders the app, so the placeholder shows only while
  loading or if the interface fails to load.
- The lobby is a modal `<dialog>`. Its `close` event runs as a later task,
  and when an effect reopened the dialog first (an invite arriving just
  after the person closed the lobby), Chromium never fired it. The previous
  JavaScript interface had the same race. So the close button is an
  ordinary click handler and Escape is caught by the dialog's `cancel`
  event, both handled synchronously; a close the browser makes without
  `cancel` is reported by `web/app.mjs` only if the dialog is still closed
  when the event runs. The browser check closes the lobby with the button
  and with Escape while a table opens; with the old form-based close the
  first fails, and with neither handler the second fails.
- Headless Chromium fires `beforeinstallprompt` for this installable page,
  so Install there takes the browser's prompt path, not the instructions.
