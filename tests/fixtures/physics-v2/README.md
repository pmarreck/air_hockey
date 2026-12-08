# Physics version 2 replays

These replays were recorded from physics version 2, whose puck had a 37 mm
radius. Version 3 made the puck half again as wide (55.5 mm), which changes
every collision. They were recorded from an independent JavaScript copy of the
physics, which the Roc core matched exactly until the puck grew. The tests no
longer replay these files. They stay as the record of how the second version
played.

- `replay-v2.json`: a hand-written game with a checkpoint after each span.
- `replay-dense-v2.json`: 400 seeded spans of frequent mallet, post and rail
  contacts.
- `replay-lift-v2.json`: the same with paddles lifting, landing and carrying
  the puck.
