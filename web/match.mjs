// What every part of the game shares about a match: the tick rate and when a
// match is over. The simulation itself is the Roc core (core/Physics.roc),
// which makes new matches; each state carries its match's world, the table's
// numbers in SI units (see web/core-wasm.mjs).
export const HZ = 120;
export const finished = state => state.score.some(score => score >= state.world.wonAt);

// A state is {tick, score: [north, south], puck: [x, y, vx, vy, spin],
// mallets, air, world}. A mallet is [x, y, lifted, carrying]: lifted is 1
// while the paddle is in the air, and carrying is 1 while the puck is caught
// under its rim. A target is [x, y], or [x, y, 1] while no finger is on the
// table.
