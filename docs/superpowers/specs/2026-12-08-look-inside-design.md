# Look inside: adjustable table physics

Status: approved by the owner on 2026-12-08. Builder: plan from this
document; the owner is not available for questions.

## Why

The owner wants two things from one feature: to tune the table's feel, and
to play silly variants (a giant puck, tiny goals, first to one) with young
players. Today every physics number is a module-wide constant in
`core/Physics.roc`, so changing one means a new build. The renderer also keeps
its own copy of the sizes (`TABLE` in `web/match.mjs`). The owner's view, which
this design adopts: these numbers should always have been one record of
"world" settings with defaults computed when the game is built, never literals
scattered through the simulation. Making that true is half of this work, and
it removes the JavaScript copy.

## What the player sees

A **Look inside** button in the match controls flips the table over, like a
card turned around its long axis, to show the table's underside. The settings
live there, grouped, each as a slider showing its value and unit, with a mark
at its default. A **Reset to defaults** button restores all of them, and
**Back to the table** (or Look inside again) flips the table back.

```
 ┌───────────── Under the table ─────────────┐
 │ [Back to the table]     [Reset to defaults]│
 │ Game                                       │
 │   Winning score      ──●───────────   7    │
 │ Sizes                                      │
 │   Puck               ────●─────────  111 mm│
 │   Paddle             ─────●────────  202 mm│
 │   Goal               ──────●───────  620 mm│
 │ Weights                                    │
 │   Puck               ...                   │
 │ Bounce · Grip · Table and air · Speeds     │
 │   ...                                      │
 └────────────────────────────────────────────┘
```

- **Who can change them.** In practice, the player. In a match with a
  friend, the host. The guest can look inside but the sliders are read-only,
  with a line saying the host set them.
- **Where.** Look inside is a button in the match controls, beside Help. The
  pairing lobby is a modal dialog over everything, so the button is out of
  reach while it is open.
- **When.** Only between games: in practice, before the first tap starts the
  match or after it is over (Practice starts a fresh match, which counts); in a
  match with a friend, once it is over. While a game is under way, Look inside
  is grayed out, like Air while paused.
- **What it shows.** The settings of the match on the table. A connected
  guest sees the host's, read-only, even after the match ends. Everyone else
  sees, and may change, their own saved settings.
- **What a change does.** It applies to the next match this device starts. In
  practice, a change starts a fresh match at once, waiting for the tap, so
  flipping back shows the new sizes. A host whose match with a friend has ended
  sees a line saying changes apply to their next game (Practice or Host).
- **Kept on the device.** Each device remembers its own settings, as it does
  the level and sound. A device that joins as the guest plays with the host's
  settings for that match only and keeps its own.

## The settings

Each setting is an integer counting its slider's steps in the unit shown
(for example tenths of a meter per second for the speeds). Integers are what the
sliders produce, what is stored and what crosses the network, so ranges are
whole-number checks and no float is ever parsed. The core turns them into the
numbers the simulation uses.

| Group | Setting | Default | Range (step) | Replaces |
|---|---|---|---|---|
| Game | Winning score | 7 | 1–21 (1) | `won_at` |
| Sizes | Puck diameter | 111 mm | 40–300 mm (1) | `r` 0.0555 |
| Sizes | Paddle diameter | 202 mm | 60–400 mm (1) | `mr` 0.101 |
| Sizes | Goal width | 620 mm | 150–1190 mm (10) | `left_post` 0.30, `right_post` 0.92 |
| Weights | Puck weight | 50 g | 10–500 g (5) | (new; scales air drag) |
| Weights | Paddle weight | Held | 20–2000 g (10), or Held | (new; Held is today's behavior) |
| Bounce | Paddle | 91 % | 0–150 % (1) | restitution 0.91 in `slide!` |
| Bounce | Rail | 88 % | 0–150 % (1) | the 1.88 in `rail!` |
| Bounce | Post | 84 % | 0–150 % (1) | restitution 0.84 in `slide!` |
| Grip | Paddle | 25 % | 0–100 % (1) | `mallet_grip` |
| Grip | Rail | 15 % | 0–100 % (1) | `rail_grip` |
| Grip | Post | 10 % | 0–100 % (1) | `post_grip` |
| Table and air | Glide with air on | 0.36 /s | 0–3.00 /s (0.01) | `slide_decay` exp(−0.00075) a substep |
| Table and air | Air drag | 0.60 /m | 0–3.00 /m (0.01) | `air_drag` |
| Table and air | Friction with air off | 5.0 m/s² | 0–20.0 m/s² (0.1) | `drag_brake` |
| Speeds | Paddle top speed | 6.4 m/s | 1.0–15.0 m/s (0.1) | the 6.4 in `striker!` |
| Speeds | Puck top speed | 16 m/s | 2–30 m/s (0.5) | the 16.0 in `slide!` |
| Speeds | Slope | 0 | 3.0 m/s² toward red's (north) goal to 3.0 toward blue's (south) (0.1) | (new) |

Calls made here, not by the owner (adjust freely while planning only if a
call proves unworkable, and say so):

- **Weights.** A paddle is moved by a hand, so it acts infinitely heavy, which
  is today's model; that is the default, **Held**, stored as 0 (the core's
  clamp keeps 0 as Held and clamps any other value into 20–2000 g). With a
  finite paddle weight `M` and puck weight `m`, a paddle hit changes the
  puck's velocity by `k = M / (m + M)` of what a held paddle would: both the
  bounce and the grip impulse scale by `k`. The paddle does not recoil (the
  hand holds it), and pushing the puck out of overlap is unchanged, so the
  puck still cannot pass through a paddle; a light paddle just shoves it
  gently. Held skips the scaling, so default play is untouched. The puck's
  weight also scales air drag by 50 g / `m`: a heavy puck coasts further.
  With a held paddle the puck's weight changes only the drag.
- **Bounce above 100 %** makes each bounce add speed, capped by the puck top
  speed. Silly on purpose.
- **Slope** tilts the table along its length, a constant pull on the puck
  toward the red (north) goal or the blue (south) goal, applied each substep
  only when it is not zero. It is the one setting the owner did not list; drop
  it if it causes trouble.
- **Left fixed:** the table's size, the tick rate and substeps, the post size,
  spin friction and its limit, the slip factors in `hit!` and `rail!`, the
  serve speed, the air's one-second ramp and the resting-puck threshold.

## How it is built (approach chosen by the owner)

The settings travel **inside the match state**. The owner chose this over
passing them beside the state, because the state already goes everywhere they
are needed (both peers' simulations, the repair snapshot, the renderer, the
sounds, the win check) and a repair then fixes settings along with positions.

- **One definition.** A new Roc module (for example `core/World.roc`) holds
  the settings: names, units, defaults, ranges and steps, and the conversion
  from integers to the simulation's numbers. The UI is a separate Roc app; it
  should compile the same file rather than keep a copy (the Nix build can
  place it beside `ui/app.roc`). JavaScript keeps no copy of any physics
  number: it reads sizes and the winning score from the state the core
  returns, and gets a new match from the core instead of building one
  (`newMatch()` and `TABLE` in `web/match.mjs` go away or become thin readers).
- **In the state.** `Physics.State` gains a `world` record holding the
  converted numbers. `Physics.new_match` takes the integer settings, clamps
  each into its range (so a hostile or stale value cannot reach the
  simulation, and both peers clamp identically) and converts them once with
  CoreMath. Every function that used a constant reads it from the world, and
  values derived from several settings (puck plus paddle radius, the rails'
  reach, the paddles' limits) are computed from the world with CoreMath, once
  per step or once per match, as the builder prefers.
- **The exchange buffer** gains a block of slots for the world, read and
  written with every state, including snapshots. Layout is the builder's.
- **The checksum skips the world.** It never changes during a match, and a
  peer with a wrong world diverges in positions anyway, which the repair
  snapshot then fixes along with the world.
- **Pairing.** The host's `start` message carries its integer settings beside
  the input delay. The guest checks it has the right number of whole numbers
  and starts its session with them; the core's clamp does the rest. Both sides
  run the same build (the hello's dialect check), so they agree on the list.
- **Lockstep.** `Lockstep.new` takes the settings and starts from
  `Physics.new_match(settings)`. The quantized starting inputs
  (`start_north`, `start_south`) come from that match, not from constants.
- **Starting places and serves** must clear bigger pieces: paddles start, and
  the puck is served, far enough apart for the sizes in force. At default
  sizes every position stays exactly where it is today (for example, take the
  larger of today's spot and the spot the sizes require).
- **HI** works from the world. `shoot!` already measures in puck-plus-paddle
  radii, which come from the world. The literals in `Physics.bot!` (the 0.095
  stand-off, the 0.13 and 0.8 depth limits, the 0.25 and 0.97 side limits,
  the 0.34 home line, the 0.17 lead) and the guard line in `web/opponent.mjs`
  become values derived from the world that equal today's at defaults, for
  example the larger of today's value and what the sizes require. The level
  speeds in `web/opponent.mjs` become shares of the paddle's top speed
  (2/6.4, 3.2/6.4, 4.8/6.4, 1), and `tests/opponent.test.mjs` must still pass
  at defaults.
- **The renderer and sounds** draw and place from the state's world: puck,
  paddles, goal mouth and creases.
- **The UI.** A new Roc module (for example `ui/Inside.roc`) draws the back
  of the table and its sliders; `ui/app.roc` is near the 500-line limit, so
  only routing goes there. A change sends the settings to JavaScript as an
  effect, which stores them and starts the next practice match with them. The
  saved settings reach the UI in its flags; a guest's UI hears the host's
  settings as an event. The flip is CSS 3D (instant under reduced motion).

## Must not break

- **Default play is bit-for-bit today's.** The v3 replays and every
  recorded fixture must pass unchanged. Each default must produce exactly the
  double today's code uses. A single correctly rounded division of two
  integers lands on the same double as the decimal literal it spells, so
  convert each setting with one division and keep today's formula around it:
  the rail impulse factor is 188/100 (not 1 + 0.88), the glide exponent is
  36/48000 (today's 0.00075), and `drag_brake` stays `5.0 × h`. A check in
  JavaScript's IEEE doubles on 2026-12-08 found every default in the table
  identical this way. A Roc expectation compares every default-derived
  number to today's constant bit for bit.
- **Pairing compatibility needs nothing new.** Peers already must run the same
  build (the hello compares a hash of the core's bytes), and default physics
  is unchanged, so the replays stay "v3".
- **Every combination in range plays.** The puck fits between the posts, a
  paddle fits its half with room to move, serves and starting places clear
  the paddles, nothing becomes NaN or infinite, and a match can always end.
  Where two settings constrain each other (puck diameter and goal width), the
  builder chooses how: dependent slider limits, or the core's clamp adjusting
  one to the other, applied the same way on both peers.
- **Host and guest always simulate the same world.**
- **The core stays the only simulation** and does all rounding arithmetic
  through CoreMath, as the build already enforces.

## Tests

- A Roc expectation: defaults convert to today's constants, bit for bit.
- The existing replays pass unchanged; one new replay recorded with a
  non-default world pins the settings path.
- Lockstep tests: a host with non-default settings and its guest agree on
  every checksum, the guest plays the host's world, and a repair snapshot
  restores the world.
- A sweep of worlds at the range corners and random points inside: no NaN, a
  served puck moves, the puck can enter each goal, and HI against a scripted
  player finishes a game within a bounded number of ticks.
- Browser tests: Look inside flips and flips back; a slider change shows on
  the table (a bigger puck is drawn bigger); Reset to defaults; settings
  survive a reload; the button is grayed out mid-game; the guest's sliders are
  read-only and show the host's values.

## Not in this work

- **Play again** with the same friend without pairing again. Record it as a
  PLAN item; until then a host's new settings take effect on their next Host.
- Presets, sharing settings by link, changing the table's size, changing
  settings mid-game, and tuning the defaults against a real table (an
  existing PLAN item).

## Documentation

Update the README's Playing and Physics sections and the help card. Add the
feature and the Play again follow-up to PLAN.md.
