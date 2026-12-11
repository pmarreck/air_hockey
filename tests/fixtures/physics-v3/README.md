# Physics version 3 replays

These replays were recorded from physics version 3, the first recorded from
the Roc core itself. In version 3 a puck at rest against an end wall, where no
paddle could get behind it, was served again from that half, and a paddle on
the table could squeeze into a puck the rails or the other paddle held.
Version 4 serves the puck only after a goal: a resting puck stays, for a
paddle set down on it to drag out, and a paddle stops against a puck that
cannot get out of its way. The tests no longer replay these files. They stay
as the record of how the third version played.

- `replay-v3.json`: a hand-written game with a checkpoint after each span.
  Version 4 plays it identically.
- `replay-dense-v3.json`: seeded spans of frequent mallet, post and rail
  contacts, ending in a won match.
- `replay-lift-v3.json`: the same with paddles lifting, landing and carrying
  the puck.
- `replay-world-v3.json`: the same on a table with every setting changed.
