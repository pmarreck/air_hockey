# Frame pacing

How many simulation ticks (120 a second) each display frame shows decides how
smoothly the table moves. A steady 60 Hz display should show two ticks every
frame, a 120 Hz display one.

## Practice (fixed in 4703f9d)

Practice ran the ticks due from a tick's edge each frame. Firefox rounds frame
times to about a millisecond, with jitter, for privacy: 600 frames that
headless Firefox 161 gave a 60 Hz page read 16.1 or 17.1 ms. Replayed through
the old count from every starting time, about one start in ten swung between
one tick and three on up to 444 of the 600 frames; Chromium's times, at 0.1 ms,
rarely did. `pace` in web/match.mjs counts the nearest whole ticks and carries
the difference, and tests/match.test.mjs replays those frames
(tests/fixtures/firefox-frames.json).

## A match with a friend

Each frame showed the lockstep link's latest state, pumped by a 4 ms timer not
in step with the display. Measured with the real link and core in Node, on a
simulated clock with 15 ms one-way latency over 20 s:

| Timer | 60 Hz frames off 2 ticks | 120 Hz frames off 1 |
|---|---|---|
| every 4 ms | 0.7% | 0.5% |
| every 4 to 5 ms | 1.7% | 0.9% |
| every 5 to 6 ms | 9.6% | 14.3% |
| every 4 to 5 ms, and pumped at each frame | 0.2% | 0.0% |
| every 5 to 6 ms, and pumped at each frame | 0.0% | 0.4% |

The page now also pumps the link at each frame, just before drawing. This was
not measured in a browser: the browser checks have no view of the tick a page
shows.
