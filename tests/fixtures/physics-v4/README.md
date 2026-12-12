# Physics version 4 lifting replay

This replay was recorded from physics version 4, in which a lifted paddle
stayed where it lifted until it was aimed down again. Version 5 flies a lifted
paddle toward its aim at its usual top speed, so a held mouse button carries it
through the air over the puck. The tests no longer replay this file. It stays
as the record of how the fourth version lifted.

- `replay-lift-v4.json`: seeded spans of paddles lifting, landing and carrying
  the puck. Its lifted targets were each paddle's own position rounded to a
  tenth of a millimeter, which version 5 flies to.

Version 5 plays `tests/replay-v4.json`, `tests/replay-dense-v4.json` and
`tests/replay-world-v4.json` identically, so they still pin it.
