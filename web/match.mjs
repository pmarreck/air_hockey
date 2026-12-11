// What every part of the game shares about a match: the tick rate and when a
// match is over. The simulation itself is the Roc core (core/Physics.roc),
// which makes new matches; each state carries its match's world, the table's
// numbers in SI units (see web/core-wasm.mjs).
export const HZ = 120;
export const finished = state => state.score.some(score => score >= state.world.wonAt);

// Whether a networked match's shown frame is confirmed: live, or frozen at
// the last confirmed tick. A predicted or stalled frame may be undone, and a
// frozen frame can be ticks behind a predicted one shown just before it.
export const confirmed = status => status === 'live' || status === 'frozen';

// Reports whether the table's air is on, as report(on), each time the frames
// shown change it: the air's level (0 to 1) climbs to 1 while it is on and
// falls to 0 while it is off. Only confirmed frames count, whose ticks only
// move forward; mid-spin, a frozen frame behind a predicted one would seem to
// fall, as if the air went off. Practice frames, with no status, are live.
export function airReport(report) {
  let before = 1, on = true;
  return ({state, status = 'live'}) => {
    if (!confirmed(status)) return;
    const now = state.air === 1 || state.air > before ? true : state.air === 0 || state.air < before ? false : on;
    before = state.air;
    if (now !== on) report(on = now);
  };
}

// Reports a networked match's score, and whether the match is over, as
// report(score, over), each time either changes in the frames shown. A shown
// frame may be a prediction, which the confirmed timeline can undo, so a
// match is over only once its final goal is confirmed.
export function reportScores(report) {
  let last = '';
  return ({state, status}) => {
    const over = finished(state) && confirmed(status);
    const now = `${state.score}|${over}`;
    if (now !== last) { last = now; report(state.score, over); }
  };
}

// A state is {tick, score: [north, south], puck: [x, y, vx, vy, spin],
// mallets, air, world}. A mallet is [x, y, lifted, carrying]: lifted is 1
// while the paddle is in the air, and carrying is 1 while the puck is caught
// under its rim. A target is [x, y], or [x, y, 1] while no finger is on the
// table.
