# Air Hockey

Build a realistic, touch-first air hockey game that you can install on a phone.
Use it as a small test of multiplayer before committing that architecture to
a larger game.

Two players on the same Wi-Fi should be able to start a game by scanning one
invite. The hosting phone is authoritative. Both phones run the same CoreMath
physics against the same accepted inputs, so normal play needs only inputs and
occasional checksums. The signaling server introduces the players. WebRTC
carries the match directly between their browsers. Practice should work offline
after installation.

Success means two physical phones can install, pair, check the selected ICE
route, complete a match, and diagnose or repair a state mismatch. The air hockey
table should look and play like a physical table. The prototype should also be
small enough to use as a reference if the project is ported to Roc + Joy.
