// What every part of the game shares about a match, in SI units: the table's
// geometry, the tick rate, the winning score and the starting state. The
// simulation itself is the Roc core (core/Physics.roc), built on the same
// numbers; the renderer and the sounds use them to show and place it.
// Physics version 2: the mallets ("paddles" to players) and the goal mouths
// are twice regulation size, so a paddle shows around a fingertip on a phone
// and still covers the same share of the goal.
export const TABLE = Object.freeze({width:1.22, length:2.34, middleX:.61, middleY:1.17,
  opening:.62, leftPost:.30, rightPost:.92, puck:.0555, mallet:.101, post:.012});
export const HZ = 120;
export const WON_AT = 7;
export const finished = state => state.score.some(score => score >= WON_AT);

// A state is {tick, score: [north, south], puck: [x, y, vx, vy, spin],
// mallets}. A mallet is [x, y, lifted, carrying]: lifted is 1 while the
// paddle is in the air, and carrying is 1 while the puck is caught under its
// rim. A target is [x, y], or [x, y, 1] while no finger is on the table.
export function newMatch() {
  return {tick:0, score:[0,0], puck:[.61,1.17,0,.55,0], air:1,
    mallets:[[.61,.34,0,0],[.61,2.0,0,0]]};
}
