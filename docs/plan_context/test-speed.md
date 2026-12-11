# Test speed

A read-only audit of the test suite's speed (2026-12-11) measured each part
once, running directly rather than in the Nix sandbox:

| Part | Time | Tests |
|---|---|---|
| Node tier, 14 files run in parallel | 7.5 s (5.8 s in the sandbox) | 107 |
| serve-tailnet check | 0.95 s | 7 |
| Browser tier, one script after another | about 158 s | 8 scripts |

The browser scripts: networks 87.0 s, speaker 17.4 s, browser 16.1 s, audio
11.3 s, subpath 10.6 s, update 6.0 s, layout 5.8 s, camera 3.5 s. The audit
found no CI run to time. Mechatron built commit 18a5bf9's three targets in
243 s.

## Done: networks.mjs runs beside the other browser checks

About 60 s of networks.mjs is deliberate waiting: the host takes the guest's
reply 45 s late, then two separate networks must fail at the connection
deadline. It now runs in the background while the other seven scripts run one
after another, and its output is printed last. The sandboxed browser run went
from 134.5 to 135.5 s (three runs) to 84.3 to 90.1 s (five runs, all passing).
A failure injected into networks.mjs still failed the build, with its error
printed after the other seven passed.

networks.mjs is now the browser run's long pole. Running the other seven
scripts at the same time as each other would not make the run shorter.

## Suggestions not taken, and why

- **Move networks.mjs, speaker.mjs, most of audio.mjs and world.test.mjs's
  table sweep to a nightly run.** This drops coverage from every push, and
  Mechatron builds only pushes, so nothing would run them. That is the
  owner's call, kept as a PLAN question. The audit says pairing.test.mjs's
  mock timers already cover the late reply. They cover the page's own
  deadlines, not Chromium's: the 45 s check is that the browser's WebRTC
  connection attempt, with its own internal timers, is still waiting when the
  host finally takes the reply. Only a real browser waiting in real time can
  show that.
- **Replace the fixed pauses in speaker.mjs and audio.mjs with polling.** Those
  pauses are the windows over which the tests assert silence, or no clipping
  during a rally. Polling can show that something happened, not that it stayed
  absent, and a shorter window proves less. Only speaker.mjs's 700 ms wait for
  the sound to fade could become a poll, saving under a second.
- **Drop audio.mjs's in-game sequence because speaker.mjs repeats it.** That
  sequence also checks what speaker.mjs does not: Safari's audio session type,
  the stored sound choice, and that a first press on the sound switch plays
  sound (the 2026-12-08 owner report).
- **Split world.test.mjs's sweep, or spread it over worker threads.** That
  would bring the Node tier from about 6 s to about 3 s, at the cost of a shared
  module and some 40 lines, to save about 3 s of a gate of about 4 minutes.
  Not worth it yet.
- **Split browser.mjs into several scripts.** This would isolate failures
  better, but networks.mjs sets the run's length, so it would not save time.
- **Share the changed-table settings between the two lockstep tests, and move
  pilot.test.mjs's server test.** No measurable time.
- **A separate Node check, so editing a test skips the browser run.** Most
  pushes change product code, which reruns everything anyway, and editing a
  browser test reruns the browser run in any case. Possible later.

The audit counts the Node tests that load the built core as integration
tests. They load it because the Roc core is the only simulation and the tests
must exercise the shipped bytes (see AGENTS.md). They are deterministic,
in-process and fast.
