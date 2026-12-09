# Deterministic lockstep with bounded rollback

Status: implemented 2026-12-07; see "As built" for where it differs from this
design. Owner decisions: both phones run the simulation
from the same ordered inputs; a late input first freezes play briefly, then
the game predicts forward and corrects by rewinding. This replaces the current
host-authoritative relay, where the host simulates with the guest's latest aim
and the guest replays what the host used. The relay was removed when
lockstep shipped.

## Why

The relay gives the host zero input latency and the guest a full round trip.
The guest's aims land on the host whenever they arrive, so its mallet moves in
bursts at its display rate. In lockstep both players get the same input delay,
every input belongs to an exact tick, and the simulation already has what this
needs: a pure fixed-step function, a twelve-number state, and CoreMath for
platform-independent results.

## Timeline

- The simulation keeps its fixed 120 Hz tick. A slower tick would change the
  physics; input delay absorbs latency instead.
- The host defines the match timeline: tick 0 begins at a host monotonic time
  it announces. The guest maps that onto its own clock with an offset
  estimate (below). Each peer's *timeline tick* is the tick that should be
  showing now.
- A local touch sampled at timeline tick `n` is the local player's input for
  tick `n + D`. It is sent at once and never changed.
- The schedule never moves backward. If `D` shrinks, samples that would land on
  an already scheduled tick are dropped. If `D` grows, the skipped ticks repeat
  the previous input. Each peer sends explicit inputs per tick, so the other
  side never needs to know `D` to stay correct; matching `D` only keeps the
  match fair.

## Inputs on the wire

- A mallet target is quantized at sampling to integer tenths of a millimeter
  (x 0–12200, y 0–23400) and both peers simulate with `k / 10000` meters,
  computed in CoreMath. Quantizing keeps packets small and makes the value both
  peers use identical by construction.
- Inputs travel on an unreliable, unordered WebRTC data channel. A reliable
  ordered channel stalls every later input behind one lost packet.
- Every packet carries:
  - `ack`: the newest tick through which the sender holds every remote input;
  - `first` and `inputs`: the sender's inputs from the remote's last `ack`
    plus one through its newest scheduled tick, capped at 64 per packet;
  - `tick`: the sender's timeline tick when sending;
  - `sent`, `echo`, `held`: the sender's send time, the newest remote `sent`
    it received, and how long it held that before replying (round-trip
    samples without a separate ping);
  - optionally `check`: `[tick, digest]` for a confirmed tick that is a
    multiple of 60.
- A lost packet is covered by the next one, because unacknowledged inputs
  repeat until acknowledged. A dropout heals when packets resume, with no
  special request. Packets are sent once per display frame and whenever new
  inputs are scheduled.
- Control messages (hello and version, timeline start, delay changes, repair
  requests and snapshots) use the existing reliable ordered channel.

## Latency, offset and delay

- Each echoed packet gives one round-trip sample:
  `rtt = now - echo - held`. One-way delay is estimated as `rtt / 2`.
- Keep samples from the last 5 seconds. The clock offset comes from the
  samples with the smallest round trips, as in NTP:
  `offset = remote_sent + rtt / 2 - local_receive`.
- Input delay `D = clamp(ceil(p95(one_way) / tick) + 1, 1, 12)` ticks, where a
  tick is 1/120 s. Use a high percentile: lockstep waits for late packets,
  so sizing to the mean or median would make about half the ticks wait, and
  sizing to the worst sample makes every hit feel slow because phone Wi-Fi
  power saving produces occasional spikes of 100 ms or more. On home Wi-Fi
  `D` is expected to be 2 to 4 ticks.
- The host owns `D`. It announces `delay D from tick K` on the control channel
  with `K` at least the current tick plus the old `D` plus 12, and changes it
  only after it has stayed different for 2 seconds, so the delay does not
  flutter.
- Time sync: the guest estimates the host's current tick as
  `packet.tick + one_way / tick`. When its own timeline is more than one tick
  ahead or behind, it slews by holding or doubling one tick per 250 ms. After
  a gap of more than 30 ticks it snaps to the estimate. The host never slews.

## Running ticks

Each peer keeps:

- the *confirmed* state at tick `C`: every tick through `C` used real inputs
  from both players;
- local and remote input logs keyed by tick;
- the last real remote input, used for prediction.

On each display frame, with timeline tick `L`:

1. Advance the confirmed state while both inputs for `C + 1` are known and
   `C < L`.
2. If `C = L`, show the confirmed state.
3. If `L - C <= F`, *freeze*: show the confirmed state at `C`. The timeline
   keeps running and local touches keep being scheduled.
4. If `F < L - C <= W`, *predict*: copy the confirmed state and run `C + 1`
   through `L`, using real remote inputs where known and the last real remote
   input otherwise. Show the result. When the missing inputs arrive, step 1
   advances the confirmed state with the real inputs. Prediction is always
   recomputed from the confirmed state, which is the rewind. A wrong guess
   shows as a correction on the next frame.
5. If `L - C > W`, *stall*: show the prediction at `C + W`, report that the
   other player is not responding, and hold the timeline until inputs resume.

Starting values: freeze threshold `F = 4` ticks (33 ms) and prediction window
`W = 36` ticks (300 ms). Recomputing a prediction costs at most `W` steps of a
twelve-number state per frame. Both are constants to tune on real phones.

Prediction never feeds back into the confirmed state, the input logs or the
checksums, so a misprediction cannot cause a desync.

## Checksums and repair

- Each peer sends `[tick, digest]` for confirmed ticks that are multiples of 60.
  The digest is the existing FNV-1a over the canonical state.
- On a mismatch the guest asks for repair. The host stays authoritative: it
  sends its confirmed state at a tick `K` and its input log after `K`. The
  guest replaces its confirmed state, replays, and continues.
- Each peer keeps local inputs until the other side acknowledges them and
  remote inputs for 600 ticks (5 s). A peer that rejoins on a new data
  channel, or whose `ack` is older than the other side's retained log, gets a
  snapshot of the host's confirmed state plus the inputs after it.

## Interfaces

Each part can be replaced separately, including by a Roc implementation:

- **Signaling**: the existing room server and pairing code.
- **Transport**: the WebRTC connection with one reliable control channel and
  one unreliable input channel. Bytes in, bytes out.
- **Clock and latency**: a pure estimator fed timestamps by the caller. It
  returns the offset, one-way percentile and recommended `D`.
- **Lockstep core**: a pure state machine. Its events are
  `schedule(local_tick, target)`, `receive(packet)` and `frame(timeline_tick)`.
  It returns the state to show, its status (live, frozen, predicting or
  stalled), and the packets to send. It takes `step` and `digest` as
  parameters and never reads a clock.
- **Authority**: host-side snapshot and repair; guest-side apply.

## Tests the design needs

- Rollback equivalence: for random input sequences and random arrival orders,
  delays and losses, both peers' confirmed digests match a straight-through
  replay of the same inputs, at every checksum tick.
- Freeze, predict and stall each happen at their thresholds and recover.
- Losing any subset of packets never loses an input once later packets
  arrive; acknowledgments stop retransmission.
- A peer whose acknowledgment falls behind the retained log is repaired by
  snapshot.
- A deliberately corrupted confirmed state is detected at the next checksum
  and repaired (the negative control the current protocol already has).
- The latency estimator returns the expected percentile, offset and delay for
  synthetic samples, including spikes.
- A two-tab browser run over real WebRTC with injected delay and loss.

## As built

- `core/Lockstep.roc` is the lockstep core. It runs inside `core.wasm` with
  the physics, so `step` and `digest` are the Roc ones rather than
  parameters. The session lives in Roc's heap as a box the Zig host keeps
  between calls; events and results cross the binary64 exchange buffer.
- `web/lockstep.mjs` is the transport and clock glue. The host measures six
  round trips over the control channel before the match, picks `D` from
  their 95th percentile, and sends `start`; each peer starts its timeline
  when it sends or receives `start`. Packets echo send times, so round-trip
  samples continue during play. Every 250 ms the host recomputes the
  recommended `D`; once it has differed from the current value for 2
  seconds, the host announces `delay D from tick K` with `K` the current
  tick plus the old `D` plus 12, and both peers switch when their timelines
  reach `K`. The session applies a change with the schedule rule above, and
  the peers need not switch at the same tick for correctness.
- Time sync is symmetric and hold-only, with an NTP-style estimate. Each
  input packet gives a lead sample: this peer's fractional timeline tick at
  arrival minus the tick the packet was sent at. The smallest sample of the
  last second, minus the fastest one-way time of the last five seconds,
  estimates how far this timeline runs ahead of the other. A peer more than
  one tick ahead holds one tick per 250 ms and shifts its stored samples by
  the held tick. An earlier estimate, the newest packet's tick plus the
  median one-way time, swung by about three ticks under 60 ms of jitter, so
  both peers kept holding and play ran 2% slow. Neither peer doubles a tick,
  and there is no snap after a long gap. A peer that stops pumping
  (a backgrounded phone) leaves the other stalled one tick past the window;
  when it resumes, it advances at most `W + 1` ticks at once and the two
  converge within a few ticks.
- Local inputs are kept until acknowledged, and the timeline never runs more
  than `W + 1` ticks past the confirmed tick, so retained inputs are bounded
  without the 600-tick rule, and an acknowledgment can never fall behind a
  pruned log. Rejoining on a new data channel is not supported; each new
  connection uses a fresh invite.
- Checksums from before a repair are ignored on both sides, so a mismatch
  reported in flight does not trigger a second repair.
- Either player can end the match under way for both with an `end` control
  message, and the host can then start the next one on the same channels
  with another `start`, carrying its current table. Matches are numbered:
  `start`, `end`, `pause` and every input packet carry the number, and each
  peer drops what arrives for another match than its own. Without the
  number, the last match's input packets still in flight would land in the
  next one; one that acknowledges ticks the new match has not reached makes
  the sender prune inputs the other side never got, and the match stalls.
  Each match starts a fresh timeline, unpaused, at a delay from the latest
  round trips.
- Tests: `tests/lockstep.test.mjs` (two cores over a seeded lossy,
  duplicating, reordering network against a straight replay; prediction
  equals the later confirmed state; delay changes at different ticks on
  each peer; stall and recovery; corruption detected
  and repaired; acknowledgment pruning), `tests/lockstep-link.test.mjs`
  (packet codec, latency percentile and delay, version refusal, two links on
  a fake clock including repair, a paused peer, delay changes as latency
  rises and falls, heavy jitter without slowdown, a late-starting guest
  catching up, ending a match and playing again, and an end, a pause and a
  packet from the last match arriving in the next) and the Chromium check
  (two tabs over WebRTC with injected delay, jitter and 10 % input loss).
