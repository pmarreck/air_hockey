# PLAN log

Completed PLAN.md items retired by plan-retire, oldest retirement first.

## Retired 2026-12-07

- [x] [PLAN] Update the shared writing-roc skill for Roc 0.1.0 and add a writing-roc-joy skill for Joy apps, from verified research and this port. Answer: done in the shared skills repository: writing-roc updated and verified on the 0.1.0 release (commit 438d047) and writing-roc-joy added (commit 2b78a4c), each with examples built and run by a flake check and a contract test. Not pushed. (tags: #skills, id: 01a24ef6454a72a69fcf113d657aa935, done: 2026-12-07T00:50:03.798433012-05:00)
- [x] [PLAN] Record a dense replay fixture from the JavaScript reference: seeded random play with many mallet and post collisions and checkpoints every 60 ticks. replay-v1's six checkpoints did not detect a naive hypot or a one-ulp collision change that the differential test caught, so the Roc core needs a stronger recorded oracle before the JavaScript reference can retire. Answer: tests/fixtures/physics-v1/replay-dense-v1.json, 400 spans over 3036 ticks with 272 puck direction changes, recorded by scripts/record-dense-replay.mjs; both deliberately wrong cores fail it alone. (commit: 7c86ea8, id: 01a24f0d564b7c22b9cbf0cf7cec7db7, done: 2026-12-07T00:51:47.140418727-05:00)
