# Air Hockey

Build a realistic, touch-first air hockey game that you can install on a phone.
Use it as a small test of multiplayer before committing that architecture to
a larger game.

Two players on the same Wi-Fi should be able to start a game with no server
at all: each device shows the other a QR code (or a code to copy and paste),
and WebRTC carries the match directly between their browsers. Both devices run
the same CoreMath physics in deterministic lockstep against the same accepted
inputs, so normal play needs only inputs and occasional checksums, and the
host repairs a state mismatch. Any static host can serve the game, and
practice works offline after installation.

Success means two physical phones can install, pair, check the selected ICE
route, complete a match, and diagnose or repair a state mismatch. The air hockey
table should look and play like a physical table, with paddles and goals sized
for fingers on a phone. The game is ported to Roc + Joy and serves as a
reference for that stack.
