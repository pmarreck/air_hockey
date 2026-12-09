// What every part of the game shares about a match, in SI units: the table's
// geometry, the tick rate and when a match is over. The simulation itself is
// the Roc core (core/Physics.roc), which makes new matches; each state
// carries its match's world, the table's numbers (see web/core-wasm.mjs).
// Physics version 2: the mallets ("paddles" to players) and the goal mouths
// are twice regulation size, so a paddle shows around a fingertip on a phone
// and still covers the same share of the goal.
export const TABLE = Object.freeze({width:1.22, length:2.34, middleX:.61, middleY:1.17,
  opening:.62, leftPost:.30, rightPost:.92, puck:.0555, mallet:.101, post:.012});
export const HZ = 120;
export const finished = state => state.score.some(score => score >= state.world.wonAt);

// A state is {tick, score: [north, south], puck: [x, y, vx, vy, spin],
// mallets, air, world}. A mallet is [x, y, lifted, carrying]: lifted is 1
// while the paddle is in the air, and carrying is 1 while the puck is caught
// under its rim. A target is [x, y], or [x, y, 1] while no finger is on the
// table.
