// What every part of the game shares about a match: the tick rate and when a
// match is over. The simulation itself is the Roc core (core/Physics.roc),
// which makes new matches; each state carries its match's world, the table's
// numbers in SI units (see web/core-wasm.mjs).
export const HZ = 120;
export const finished = state => state.score.some(score => score >= state.world.wonAt);

// Reports a networked match's score, and whether the match is over, as
// report(score, over), each time either changes in the frames shown. A shown
// frame may be a prediction, which the confirmed timeline can undo, so a
// match is over only once its final goal is confirmed: shown live or frozen.
export function reportScores(report) {
  let last = '';
  return ({state, status}) => {
    const over = finished(state) && (status === 'live' || status === 'frozen');
    const now = `${state.score}|${over}`;
    if (now !== last) { last = now; report(state.score, over); }
  };
}

// A state is {tick, score: [north, south], puck: [x, y, vx, vy, spin],
// mallets, air, world}. A mallet is [x, y, lifted, carrying]: lifted is 1
// while the paddle is in the air, and carrying is 1 while the puck is caught
// under its rim. A target is [x, y], or [x, y, 1] while no finger is on the
// table.
