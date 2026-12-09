# Look inside Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the host change the table's physics and rules between games, from the back of the flipped table, with default play unchanged bit for bit.

**Architecture:** One integer settings record (`core/Settings.roc`, shared by the core and the UI) is the only definition of every adjustable number. `Physics.new_match` converts it once, through CoreMath, into a `World` record that rides inside `Physics.State`, so both peers' simulations, repair snapshots, the renderer, the sounds and the win check all read the same values. The host's settings travel in the lockstep `start` message; the Joy UI draws the sliders on the table's back.

**Tech Stack:** Roc 0.1.0 (core on the custom wasm platform with CoreMath; UI on Joy 0.35.0 / joy-html 0.18.0), plain ES modules, Nix, node:test, headless Chromium.

**Spec:** `docs/superpowers/specs/2026-12-08-look-inside-design.md`

## Global Constraints

- Default play is bit-for-bit today's: `tests/replay-v3.json`, `replay-dense-v3.json`, `replay-lift-v3.json` and every fixture under `tests/fixtures/` pass unchanged, at every commit.
- Every rounding floating-point operation in the core goes through CoreMath; `scripts/check-core-arithmetic.bash` must keep passing. Integer arithmetic and `to_f64` of small integers are exact and allowed.
- Convert each setting with one correctly rounded division of two integers (verified 2026-12-08 to reproduce every default), and keep today's formula around it.
- JavaScript keeps no copy of any physics number. `HZ` (the tick rate) stays in `web/match.mjs`.
- Changed source files stay below 500 code lines (`ui/app.roc` is at 484; put new UI in new modules). Split a module rather than trim comments.
- `roc fmt` clean; American English; no em dashes in copy or docs; no personal details in tracked content.
- Run `./test` before every commit. **Do not push until the owner says their demo of the current build is over**; commit locally only.

## Review Focus

1. Saved settings from another build or a hand-edited `localStorage` (short or long list, non-numbers, out of range) load as clamped values with defaults for the gaps; never a crash or NaN. Test: Task 1 `from_list` expects; Task 6 flags expect.
2. A host's `start` message with garbage settings (strings, fractions, NaN, a 10,000-entry list) makes the guest end the match with the invalid-message notice, never simulate. Test: Task 5.
3. Extreme combinations (largest puck with smallest goal, largest paddle and puck, 150 % bounce with zero friction and full slope, 1.0 m/s paddles) stay finite, serve clear of the paddles and can end a game. Test: Task 3 sweep.
4. A practice settings change after a finished game starts 0–0 with the new settings and waits for the tap. Test: Task 7 browser.
5. A guest never saves the host's settings as their own, and sees their own again after returning to Practice. Test: Task 7 browser.

## Files

- Create `core/Settings.roc`: the integer settings, their slider descriptions and `from_list`/`to_list`. No imports, so the UI compiles the same file.
- Modify `core/Physics.roc`: `World`, the per-step derived values, every constant read from the world. If it passes 500 code lines, move `bot!`, `shoot!` and their distances to `core/Bot.roc`.
- Modify `core/main.roc`, `core/platform/main.roc`, `core/platform/host.zig` (no change expected; the buffer is 2048 slots): the world block and a `new_match!` entry point.
- Modify `core/Lockstep.roc`: `new` takes the settings; starting inputs come from the new match.
- Modify `web/core-wasm.mjs`, `web/match.mjs`, `web/table.mjs`, `web/sounds.mjs`, `web/audio.mjs`, `web/app.mjs`, `web/opponent.mjs`, `web/lockstep.mjs`, `web/ui.mjs`.
- Create `ui/Inside.roc` (the back of the table); modify `ui/State.roc`, `ui/Events.roc`, `ui/Commands.roc`, `ui/Controls.roc`, `ui/Play.roc`, `ui/app.roc`, `ui/Help.roc`, `web/style.css`, `flake.nix` (copy `core/Settings.roc` into the UI build).
- Tests: `tests/core.test.mjs`, new `tests/world.test.mjs`, new `tests/replay-world-v3.json` (recorded by `scripts/record-dense-replay.mjs` with a world flag), `tests/lockstep.test.mjs`, `tests/lockstep-link.test.mjs`, `tests/opponent.test.mjs`, `tests/pilot.test.mjs`, `tests/sounds.test.mjs`, `tests/lift.test.mjs`, `tests/air.test.mjs`, `tests/browser.mjs`, `scripts/*.mjs` that call `newMatch`.
- Docs: `README.md` (Playing, Physics, Layout), `PLAN.md`.

---

### Task 1: The settings record

**Files:**
- Create: `core/Settings.roc`
- Modify: `core/main.roc` (import it so `roc test main.roc` runs its expects)

**Interfaces:**
- Produces:
  - `Settings.Values : { winning_score, puck_mm, paddle_mm, goal_mm, puck_g, paddle_g, paddle_bounce, rail_bounce, post_bounce, paddle_grip, rail_grip, post_grip, glide, air_drag, air_off, paddle_top, puck_top, slope : I64 }`
  - `Settings.Field : { key : Str, group : Str, label : Str, unit : Str, scale : I64, low : I64, high : I64, step : I64, get : Values -> I64, set : Values, I64 -> Values }`. `scale` is the divisor for display (10 shows 64 as 6.4).
  - `Settings.fields : List(Field)` in wire order, the same order as the record above. Append new settings only at the end.
  - `Settings.defaults : Values`, `Settings.to_list : Values -> List(I64)`, `Settings.from_list : List(I64) -> Values`, `Settings.held : I64` (= 0).

Fields, in order (key, group, label, unit, scale, default, low, high, step):

| key | group | label | unit | scale | default | low | high | step |
|---|---|---|---|---|---|---|---|---|
| winning_score | Game | Winning score | | 1 | 7 | 1 | 21 | 1 |
| puck_mm | Sizes | Puck | mm | 1 | 111 | 40 | 300 | 1 |
| paddle_mm | Sizes | Paddle | mm | 1 | 202 | 60 | 400 | 1 |
| goal_mm | Sizes | Goal | mm | 1 | 620 | 150 | 1190 | 10 |
| puck_g | Weights | Puck | g | 1 | 50 | 10 | 500 | 5 |
| paddle_g | Weights | Paddle | g | 1 | 0 (Held) | 20 | 2000 | 10 |
| paddle_bounce | Bounce | Off a paddle | % | 1 | 91 | 0 | 150 | 1 |
| rail_bounce | Bounce | Off a rail | % | 1 | 88 | 0 | 150 | 1 |
| post_bounce | Bounce | Off a post | % | 1 | 84 | 0 | 150 | 1 |
| paddle_grip | Grip | Paddle | % | 1 | 25 | 0 | 100 | 1 |
| rail_grip | Grip | Rail | % | 1 | 15 | 0 | 100 | 1 |
| post_grip | Grip | Post | % | 1 | 10 | 0 | 100 | 1 |
| glide | Table and air | Glide with air on | /s | 100 | 36 | 0 | 300 | 1 |
| air_drag | Table and air | Air drag | /m | 100 | 60 | 0 | 300 | 1 |
| air_off | Table and air | Friction with air off | m/s² | 10 | 50 | 0 | 200 | 1 |
| paddle_top | Speeds | Paddle top speed | m/s | 10 | 64 | 10 | 150 | 1 |
| puck_top | Speeds | Puck top speed | m/s | 10 | 160 | 20 | 300 | 5 |
| slope | Speeds | Slope toward blue | m/s² | 10 | 0 | -30 | 30 | 1 |

`from_list` rules: a missing entry takes its default; each value is clamped to `[low, high]`, except `paddle_g`, where 0 stays 0 (Held) and anything else clamps to 20–2000 (a negative value becomes Held); then `goal_mm` is raised to at least `puck_mm + 34` (the puck must pass between posts 12 mm in radius, with 10 mm to spare); entries past the last field are ignored.

- [ ] **Step 1: Write the failing expects** in `core/Settings.roc`:
  - `from_list([]) == defaults` and `from_list(to_list(defaults)) == defaults`
  - `fields.len() == to_list(defaults).len()` and `fields.map(|f| (f.get)(defaults)) == to_list(defaults)`
  - every field's default lies in `[low, high]` (paddle_g excepted for Held), and `(f.set)(defaults, v)` then `(f.get)` returns `v`
  - `from_list([0]).winning_score == 1`, `from_list([99]).winning_score == 21`
  - `from_list(to_list({ ..defaults, puck_mm: 300, goal_mm: 150 })).goal_mm == 334`
  - `from_list(to_list({ ..defaults, paddle_g: 0 })).paddle_g == 0`, `... paddle_g: 5 ...) == 20`, `... paddle_g: -4 ...) == 0`
- [ ] **Step 2: Run** `nix build .#core` and expect the expects to fail to compile (no `Settings` yet).
- [ ] **Step 3: Implement** the module (records in a list hold `get`/`set` closures; call them through a name, as `Controls.roc` does with `on.level`).
- [ ] **Step 4: Run** `nix build .#core`; expect PASS.
- [ ] **Step 5: Commit** `core/Settings.roc core/main.roc`: "Add the table settings record".

### Task 2: The world in the match state, defaults unchanged

**Files:**
- Modify: `core/Physics.roc`, `core/main.roc`, `core/Lockstep.roc` (call site only), `core/platform/main.roc`, `web/core-wasm.mjs`
- Test: `tests/core.test.mjs`, the tests and scripts that build states with `newMatch()` (switch them to the core's)

**Interfaces:**
- Consumes: `Settings.Values`, `Settings.defaults`, `Settings.from_list`.
- Produces:
  - `Physics.World : { width, height : F64, won_at : U64, r, mr, left_post, right_post, share, drag_weight, paddle_bounce, rail_impulse, post_bounce, paddle_grip, rail_grip, post_grip, glide, air_drag, air_off, paddle_top, puck_top, slope : F64 }`
  - `Physics.State` gains `world : World`.
  - `Physics.world! : Settings.Values => World` (effectful: it divides with CoreMath), `Physics.start : World -> State` (pure: today's starting positions with the given world), and `Physics.new_match! = |settings| start(world!(settings))`. `Physics.finished` reads `state.world.won_at`.
  - `Lockstep.new : Physics.State, U64, U64, U64, U64 -> Session` takes the starting state first and stays pure, so its expects still run; they build a state with `Physics.start` and a literal test world. `start_north` and `start_south` stay constants, because paddles always start at y 0.34 and 2.0. `session_new!` in `core/main.roc` passes `Physics.new_match!(Settings.defaults)` until Task 5.
  - Exchange buffer: the world occupies slots `WORLD = 1900` through `1920`, in the field order above, and is read and written with every state (only one state is ever in the buffer at a time). A new entry point `roc_new_match` reads a settings count at slot 0 and the values from slot 1, then writes the new state at 0 and its world at `WORLD`.
  - JS: `createCore(...).newMatch(settings = [])` returns a state; every state has `world`, a frozen object with keys `width, height, wonAt, puck, mallet, leftPost, rightPost, share, dragWeight, paddleBounce, railImpulse, postBounce, paddleGrip, railGrip, postGrip, glide, airDrag, airOff, paddleTop, puckTop, slope` in buffer order. `step` returns `world: prior.world` (the world never changes during a match).

Conversions in `new_match!` (integers are converted with `to_f64`, then one `CoreMath.div!`):

| World field | From | Default |
|---|---|---|
| width, height | constants 1.22, 2.34 | |
| won_at | winning_score | 7 |
| r, mr | puck_mm / 2000, paddle_mm / 2000 | 0.0555, 0.101 |
| left_post, right_post | (1220 − goal_mm) / 2000, (1220 + goal_mm) / 2000 | 0.30, 0.92 |
| share | Held: 1.0; else paddle_g / (puck_g + paddle_g) | 1.0 |
| drag_weight | 50 / puck_g | 1.0 |
| paddle_bounce, post_bounce | / 100 | 0.91, 0.84 |
| rail_impulse | (100 + rail_bounce) / 100 | 1.88 |
| grips | / 100 | 0.25, 0.15, 0.10 |
| glide | glide / 48000 (the exponent per substep) | 0.00075 |
| air_drag | / 100 (per meter) | 0.6 |
| air_off | / 10 (m/s²) | 5.0 |
| paddle_top, puck_top | / 10 | 6.4, 16.0 |
| slope | / 10 (m/s², positive toward the south, blue goal) | 0.0 |

Uses in the step (replacing today's constants and literals; build them in one `Derived` record from the world once per `step!` and once per `bot!`, with CoreMath):
- Every top-level constant derived from `r`, `mr`, the posts or the table size (`right`, `bottom`, `far_goal`, `near_goal`, `outer_mallet`, `max_north`, `min_south`, `south_limit`, `mallet_overlap`, `post_overlap`, `dead_south`, and `behind`, `touching`, `clear_side`, `wide`, `windup`, `committed`), by today's formula.
- `slide_decay = exp!(−glide)`; air drag per substep `mul!(mul!(air_drag, drag_weight), h)`; the air-off brake `mul!(air_off, h)` and its spin brake unchanged (`100 × h`).
- `hit!` takes the restitution and grip from the world; for paddles, scale the bounce impulse and the grip impulse by `share` after the clamp (posts use 1.0). Spin changes use the scaled grip impulse. Pushing the puck out of overlap is unchanged.
- `rail!` uses `rail_impulse` and `rail_grip`; `striker!` uses `paddle_top`; `slide!` caps at `puck_top`.
- Slope: when `slope` is not zero, add `mul!(slope, h)` to `vy` of a free (not carried) puck each substep, before it moves. When it is zero, skip it, so default play does no extra operation.
- Serves and starts: the north serve's y is `fmax(0.52, 0.34 + mallet_overlap + 0.02)`, the south serve's `fmin(1.82, 2.0 − mallet_overlap − 0.02)`. Paddles still start at y 0.34 and 2.0 (a 0.2 m paddle radius fits).
- `bot!`: the 0.095 stand-off becomes `fmin(0.095, 0.61 × mallet_overlap)`; the side limits 0.25 and 0.97 become `fmin(0.25, fmax(left_post, mr))` and `fmax(0.97, fmin(right_post, width − mr))`. The other literals stay.

- [ ] **Step 1: Write the failing test** in `tests/core.test.mjs`, "a new match's world is today's constants, bit for bit": `const w = roc.newMatch().world;` then `Object.is` on each of `w.puck === .0555`, `w.mallet === .101`, `w.leftPost === .30`, `w.rightPost === .92`, `w.wonAt === 7`, `w.share === 1`, `w.dragWeight === 1`, `w.paddleBounce === .91`, `w.railImpulse === 1.88`, `w.postBounce === .84`, `w.paddleGrip === .25`, `w.railGrip === .15`, `w.postGrip === .1`, `w.glide === .00075`, `w.airDrag === .6`, `w.airOff === 5`, `w.paddleTop === 6.4`, `w.puckTop === 16`, `w.slope === 0`, `w.width === 1.22`, `w.height === 2.34`. Switch the replay tests to `roc.newMatch()`.
- [ ] **Step 2: Run** `./build` and expect the failure (`roc.newMatch is not a function`).
- [ ] **Step 3: Implement** the world in the core, the buffer block, `roc_new_match` (platform `requires`/`provides`/`exports`), and `newMatch` plus world reading and writing in `web/core-wasm.mjs`. Keep `TABLE` and the JS `newMatch` in `web/match.mjs` for now; Task 4 removes them.
- [ ] **Step 4: Run** `./test`. Expect every replay, lockstep and browser test to pass unchanged, and the arithmetic check to pass.
- [ ] **Step 5: Commit**: "Carry the table's settings in the match state".

### Task 3: Non-default worlds play, and play safely

**Files:**
- Create: `tests/world.test.mjs`, `tests/replay-world-v3.json`
- Modify: `scripts/record-dense-replay.mjs` (a `world` mode that records from a fixed non-default settings list stored in the fixture), `core/Physics.roc` only if a test exposes a problem

**Interfaces:**
- Consumes: `newMatch(settings)` and `step` from Task 2; `Settings.fields` order.
- Produces: the fixture `tests/replay-world-v3.json` holding `{settings, spans, checkpoints}`.

- [ ] **Step 1: Write the failing tests** in `tests/world.test.mjs`. Build settings lists by position, using a helper that copies the defaults list `[7,111,202,620,50,0,91,88,84,25,15,10,36,60,50,64,160,0]` and sets named indices.
  - "winning score 1 ends at the first goal": puck driven into the south goal; `finished` is true after one goal; `state.world.wonAt === 1`.
  - "a bigger puck collides at its own radius": `puck_mm: 300`; a puck moving left at 4 m/s bounces off the west rail at x = 0.15, not 0.0555.
  - "the goal widens to let the biggest puck through": `[..., puck 300, ..., goal 150]` gives `leftPost === (1220-334)/2000` and a puck aimed down the middle scores.
  - "a light paddle shoves gently": the same strike with `paddle_g: 20, puck_g: 500` leaves the puck slower than with Held, and the puck never ends a substep overlapping the paddle.
  - "a heavier puck coasts further": a free puck at 3 m/s travels further in 120 ticks with `puck_g: 500` than with 50.
  - "slope pulls toward blue": `slope: 30`, a puck at rest at the center gains positive `vy`; `slope: -30` negative.
  - "serves clear the biggest paddle and puck": `paddle_mm 400, puck_mm 300`; after a goal, the served puck does not overlap the paddle at its start.
  - "the ranges' corners stay finite and can finish": for 32 seeded corner combinations (each setting at its low or its high) and 32 seeded random points, run 60 s of HI (via `bot`) against a scripted south player that drives at the puck toward the north goal; every state and world field stays finite, and at least one goal is scored. Use the seeded generator from `tests/core.test.mjs`.
  - "the non-default world replay": `replay(roc, roc.newMatch(fixture.settings), digest, fixture)` equals the recorded checkpoints.
- [ ] **Step 2: Run** `./build`; expect the new tests to fail (no fixture yet, and any physics problem they find).
- [ ] **Step 3: Fix** whatever the tests expose in the core, then record the fixture with `node scripts/record-dense-replay.mjs world` against the build. The fixture must pass `./test` twice in a row.
- [ ] **Step 4: Run** `./test`; expect PASS.
- [ ] **Step 5: Commit**: "Test tables with changed settings, and pin one with a replay".

### Task 4: The page reads the world

**Files:**
- Modify: `web/match.mjs` (remove `TABLE`, `WON_AT`, `newMatch`; `finished(state)` reads `state.world.wonAt`), `web/table.mjs`, `web/sounds.mjs`, `web/audio.mjs`, `web/app.mjs`, `web/opponent.mjs`
- Test: `tests/pilot.test.mjs`, `tests/sounds.test.mjs`, `tests/opponent.test.mjs`, `tests/lift.test.mjs`, `tests/air.test.mjs`, `tests/browser.mjs`, `tests/audio.mjs`, `scripts/bench-core.mjs`, `scripts/record-replay.mjs`, `scripts/record-dense-replay.mjs`

**Interfaces:**
- Consumes: `state.world` (Task 2).
- Produces: `table(canvas).render(state, side)` draws the puck, paddles, goal mouths and creases from `state.world`, redrawing its cached rink when the world object changes; `target(clientX, clientY, side, world)` maps to meters with `world.width`/`world.height`; `audio` pans from the world's width passed with each play; `opponent(bot, level, hz, {ready, world})` guards between `fmin`/`fmax` limits computed as in Task 2's `bot!` and moves at `level.speed × (world.paddleTop / 6.4)`.
- `web/app.mjs`: before the core loads, `state` is `null` and the frame loop draws nothing; once loaded, `state = physics.newMatch(saved)` where `saved` is the settings list stored under `localStorage['air-hockey-settings']` (a JSON array; anything else means `[]`).

- [ ] **Step 1: Update the tests first** to read sizes from `roc.newMatch().world` instead of `TABLE`, and add to `tests/opponent.test.mjs` "level speeds follow the paddle top speed": with `paddle_top: 32`, Pro moves at most 3.2/120 m per tick.
- [ ] **Step 2: Run** `./build`; expect failures from the removed exports and the new test.
- [ ] **Step 3: Implement** the page changes.
- [ ] **Step 4: Run** `./test`; expect PASS, including the existing `tests/opponent.test.mjs` save rates at defaults.
- [ ] **Step 5: Commit**: "Draw and play from the match's world, not a copy of its numbers".

### Task 5: The host's settings reach the guest

**Files:**
- Modify: `core/main.roc`, `web/core-wasm.mjs`, `web/lockstep.mjs`, `web/app.mjs`
- Test: `tests/lockstep.test.mjs`, `tests/lockstep-link.test.mjs`

**Interfaces:**
- Consumes: `Physics.new_match!` (Task 2), `Settings.from_list` (Task 1).
- Produces:
  - Session start buffer: 0 side, 1 delay, 2 freeze, 3 window, 4 settings count, 5.. settings; `session_new!` passes `Physics.new_match!(Settings.from_list(those))` to `Lockstep.new`.
  - `core.startSession({side, delay, freeze, window, settings})`.
  - `lockstepLink({..., settings})`: the host sends `{type: 'start', delay, settings}`; `onStarted({delay, settings})` reports the settings in force to both sides. The guest accepts only an array of at most 64 integers with absolute value at most 10^6, else `receiveControl` returns false.
  - `validSnapshot` also requires `state.world` with every key finite.
  - `web/app.mjs` passes the saved settings to `lockstepLink` when hosting.

- [ ] **Step 1: Write the failing tests**: in `tests/lockstep.test.mjs`, "a host with changed settings and its guest agree": host settings `[3, 250, 300, 600, 100, 400, 120, 100, 100, 50, 50, 50, 10, 20, 100, 100, 200, 10]`; over the lossy simulated network every checksum matches, and the guest's shown state has `world.puck === .125` and `world.wonAt === 3`. "a repair restores the world": corrupt the guest's session world through a snapshot with defaults, then the host's snapshot repairs it and checksums agree. In `tests/lockstep-link.test.mjs`, "a start message with bad settings ends the match": each of `'7'`, `[7.5]`, `[NaN]`, `new Array(65).fill(7)`, `[1e7]` makes `receiveControl` return false.
- [ ] **Step 2: Run** `./build`; expect failures.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `./test`; expect PASS.
- [ ] **Step 5: Commit**: "Send the host's table settings to the guest".

### Task 6: Look inside in the interface

**Files:**
- Create: `ui/Inside.roc`
- Modify: `ui/State.roc`, `ui/Events.roc`, `ui/Commands.roc`, `ui/Controls.roc`, `ui/Play.roc`, `ui/app.roc`, `ui/Help.roc`, `web/ui.mjs`, `web/app.mjs`, `web/style.css`, `flake.nix`

**Interfaces:**
- Consumes: `Settings` (Task 1), copied into the UI build by `flake.nix` (`cp ${./core/Settings.roc} Settings.roc` before `roc fmt --check`).
- Produces:
  - Model fields: `settings : Settings.Values` (this device's own), `hosted : [Own, Host(Settings.Values)]` (the match's settings when this device is a connected guest), `inside : Bool` (flipped), `fresh : Bool` (a practice match waiting for its first tap).
  - Messages: `InsideToggled(Bool)`, `SettingChanged(U64, Str)` (field index, the slider's value), `SettingsReset`.
  - Event 19 `Hosted(List(I64))`: Wire `u8 count` then `count × i64`; sets `hosted` to `Host(from_list(list))`. `web/app.mjs` sends it with `ui.matchSettings(list)` from the link's `onStarted({settings})`, on the guest only.
  - Effect `air/settings`: Wire `u8 count` then `count × i64`; JS stores the list under `localStorage['air-hockey-settings']` and, in practice, replaces the match with `physics.newMatch(list)`, paused, waiting for the tap.
  - Effect `air/inside`: Wire `bool`; JS sets `document.documentElement.dataset.inside` to `'open'` or `'closed'`.
  - Flags gain an eighth line: the saved settings as comma-separated integers, parsed with `I64.from_str` into `Settings.from_list`; an unparsable entry takes that field's default in place.
  - `Play.between_games : Model -> Bool` = practice: `model.over or model.fresh`; with a friend: `model.over or !model.connected`.
  - `Play.can_edit : Model -> Bool` = `between_games` and not a connected guest.
  - Practice (the button, and returning from the lobby) now starts a fresh match waiting for the tap, like opening the game: `fresh: True`, `paused: True`, status `waiting_to_play`; JS `play('practice')` leaves `paused = true`. The tap that starts play sets `fresh: False`.
  - A settings change in practice resets the score to 0–0, `over: False`, `fresh: True`.
- Look: the back is a `<section class="inside" aria-label="Under the table">` placed in the `table` grid area over the canvas. The canvas and the section flip with `transform: rotateY(180deg)`, `backface-visibility: hidden` and a 0.6 s transition under `main { perspective: 1200px }`; under `prefers-reduced-motion` the swap is instant. The back is a dark panel, the color of the table's frame, with group headings, one `<input type="range">` per field labeled with its value and unit (a `scale` of 10 or 100 shows one or two decimals; `paddle_g` 0 shows "Held", and the slider's lowest stop is Held), a tick at the default, and two buttons: "Back to the table" and "Reset to defaults". A connected guest sees disabled sliders and "The host set up this table." A host after a finished match sees "Changes apply to your next game."
- Controls: "Look inside" button after Help, `disabled(!Play.between_games(model))`. Help card: one sentence about Look inside.

- [ ] **Step 1: Write the failing expects** in `ui/app.roc` (or `ui/Inside.roc`):
  - opening practice: `between_games` and `can_edit`; after the table tap starts play: neither; after `Score(…, finished = True)`: both
  - a connected guest after the match: `between_games` but not `can_edit`, and the shown values are the host's after `Hosted([3, …])`
  - `SettingChanged(0, "3")` in practice emits `air/settings` with the list starting 3, and sets `fresh: True`, red and blue 0
  - `SettingsReset` emits `air/settings` with the defaults
  - `SettingChanged(0, "abc")` changes nothing and emits nothing
  - flags with line 8 `"3,abc,250"` give winning_score 3, puck_mm 111 (an unparsable entry keeps its position and takes the default) and paddle_mm 250
  - `InsideToggled(True)` emits `air/inside` with true; it is refused (no change) when not between games
- [ ] **Step 2: Run** `nix build .#ui`; expect failures.
- [ ] **Step 3: Implement** the modules, the JS effects and event, the CSS and the flake copy.
- [ ] **Step 4: Run** `./test`; expect PASS.
- [ ] **Step 5: Commit**: "Look inside: change the table's settings between games".

### Task 7: Browser checks and documentation

**Files:**
- Modify: `tests/browser.mjs`, `README.md`, `PLAN.md`

- [ ] **Step 1: Write the browser checks** in `tests/browser.mjs`:
  - Practice: Look inside is enabled at opening; click it, `dataset.inside === 'open'`; set the Puck slider to 250 (dispatch `input`); Back to the table; a canvas pixel at the puck's start, 0.1 m right of center (inside a 125 mm radius, outside 55.5 mm), is puck-colored; reload and the setting is still 250; Reset to defaults restores 111.
  - Tap to play: Look inside is disabled; after `localStorage` and the page agree, finish a game quickly by setting Winning score to 1 first, then scoring through the existing test helpers; Look inside is enabled again and the score shows 0–0 after a change.
  - Pairing (the existing two-tab test): the host sets Winning score to 3 before Host; after connecting, the guest's Look inside shows 3 with disabled sliders; the guest's `localStorage['air-hockey-settings']` is unchanged; after the guest returns to Practice, its sliders are enabled and show its own values.
- [ ] **Step 2: Run** `./test`; expect PASS. Run the browser checks a second time to confirm they are stable.
- [ ] **Step 3: Update docs**: README Playing (Look inside, who and when), Physics (settings in the state, conversion exactness, the world replay), Layout (`core/Settings.roc`, `ui/Inside.roc`); PLAN.md: add "Play again with the same friend without pairing again, carrying the host's settings" and a checked item for Look inside with its answer; run `plan-retire` and `plan-lint`.
- [ ] **Step 4: Commit**: "Check Look inside in the browser; document it".
- [ ] **Step 5: Ship after the owner's demo**: when the owner says the demo is over, push `yolo`, verify `origin/yolo`, and watch Mechatron Prime and GitHub Actions to green and the live build label.
