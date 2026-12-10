# Rematch and a tally of games won

Status: approved by the owner on 2026-12-09 (a short design: the owner
approved the proposal in conversation and added the button's place and the
tally's reset).

## Why

Two players on one link should be able to play game after game without
opening a menu between games, and see a running count of who has won how
many. Today only the host can start the next game, with "Play again" behind
the Menu button on a phone, and nothing counts wins.

## What the players see

- **Rematch**: a big button over the center of the table, once a game is
  over: won, or ended early with End this game. It shows for both players in
  a game with a friend, and in practice after a won game. It hides while the
  table is turned over (Look inside).
- A tap starts the next game for both players at once, on the host's table as
  it is now. A guest's tap asks the host's page to start it. Taps from both
  at once still start one game. In practice a rematch is a fresh game waiting
  for the tap on the table, as every practice game is.
- **Games won**: each side's count shows by its score on the scoreboard
  (`WINS 2`). A game ended early counts for nobody. The count lasts as long
  as the two stay paired; pairing again, or changing between practice and a
  friend, starts it at 0. Practice keeps its own count against "HI" until
  the player leaves practice.
- **Reset game tally**: in the match controls (the menu on a phone, the side
  column otherwise), for the host only. In practice the player is their own
  host and has it too. It asks for confirmation in a dialog; a yes sets both
  counts to 0 for both players. Opening the dialog pauses a game in play, as
  Look inside does.
- "Play again" goes away; Rematch replaces it. After an early end the status
  says who ended it ("You ended the game." or "The other player ended the
  game.").

## Approaches

1. **The host's page keeps the tally** and sends it to the guest whenever it
   changes (a win, or a reset), over the reliable ordered control channel.
   The guest shows what the host last sent. Chosen: one source of truth, so
   the two counts cannot drift, and a reset can never race a final goal.
2. Each page counts its own wins from the shared lockstep result, and the
   host sends only resets. Rejected: a reset sent near a final goal could
   reach the guest before or after its own count of that goal, and the two
   pages would disagree until the next reset.
3. Counting inside the lockstep core. Rejected: the tally is a matter of the
   interface, not the simulation, and changing the core alters the recorded
   replays.

## Decisions

- Rematch from a guest: a `rematch` control message carrying the match
  number. The host's page acts on it only for its current match and only once
  that match is over (the same check as the host's own tap), so a stale or
  early request changes nothing.
- Tally message: `tally` with `wins: [north, south]`, whole numbers, host to
  guest only; anything else in it ends the match as an invalid game message,
  like every other malformed control message.
- A game counts only once its final goal is confirmed. A shown frame may be
  a prediction that the confirmed timeline undoes, so the page reports a
  game over only from a live or frozen frame (found in review).
- The reset dialog closes once play goes on, as the back of the table does,
  so a resume or a rematch from the other player never runs a game under it
  (found in review).
- The button sits in the table's grid cell, centered, above the canvas, so it
  is over the table in every layout. Pointer steering listens on the canvas,
  so a tap on the button does not move a paddle.
- My calls: the reset button's label uses the controls' sentence case,
  "Reset game tally"; the dialog asks "Reset the game tally?" with Cancel
  and Reset buttons.

## Left to the builder

The button's exact size and colors, and where the wins line sits in each
scoreboard layout, within the page's existing style.
