# Physics version 1 replays

These replays were recorded from physics version 1: regulation-size mallets
(50.5 mm radius) and goal mouths (310 mm), a puck slowed only by table
friction, and weaker spin. Version 2 doubled the mallets and goals, added air
drag that grows with the square of the puck's speed, and strengthened spin
(see the motion constants in `core/Physics.roc`). The tests no longer replay these files.
They stay as the record of how the first version played, so a later change
that claims to restore it can be checked against them.

- `replay-v1.json`: a hand-written game with a checkpoint after each span.
- `replay-dense-v1.json`: 400 seeded spans of frequent mallet, post and rail
  contacts, recorded by `scripts/record-dense-replay.mjs`.
