// The practice opponent at a chosen difficulty. The core's opponent (`bot`)
// always plays its best: it sees the table as it is and moves its paddle as
// fast as the physics allows. Easier levels see the table late, as a human
// reacts late, and move their paddle more slowly.
//
// `reaction` is in seconds and `speed` in meters per second, on a table whose
// paddles top out at the usual 6.4 m/s; on another table each level moves at
// the same share of that table's top speed.
export const LEVELS = Object.freeze({
  easy: Object.freeze({reaction:.25, speed:2}),
  medium: Object.freeze({reaction:.1, speed:3.2}),
  hard: Object.freeze({reaction:.07, speed:4.8}),
  pro: Object.freeze({reaction:0, speed:6.4}),
});
export const LEVEL_NAMES = Object.freeze(Object.keys(LEVELS));

// How long, in seconds, the opponent holds back at the start of a match and
// after each goal, so the player can get into place. Holding back, it guards
// its goal from its home line, following the puck across, but does not attack.
export const READY = 1.5;
const USUAL_TOP = 6.4;
// Holding back, it follows the puck across its home line, as far to each
// side as the core's opponent guards: wider for a wide goal.
const guard = ([x], world) => {
  const low = Math.min(.25, Math.max(world.leftPost, world.mallet));
  const high = Math.max(.97, Math.min(world.rightPost, world.width - world.mallet));
  return [Math.min(high, Math.max(low, x)), .34];
};

// An opponent for one match: call `target(state)` once per tick, in order.
// `ready` overrides how long it holds back, in seconds.
export function opponent(bot, level, hz, {ready = READY} = {}) {
  const {reaction, speed} = LEVELS[level] ?? LEVELS.medium;
  const delay = Math.round(reaction*hz);
  // The states of the last `delay` ticks and this one, oldest first.
  const seen = [];
  let score = null, holdUntil = 0;
  return Object.freeze({
    target(state) {
      if (score === null || state.score[0] !== score[0] || state.score[1] !== score[1]) {
        score = state.score;
        holdUntil = state.tick + Math.round(ready*hz);
      }
      seen.push(state);
      if (seen.length > delay+1) seen.shift();
      const [x,y,lifted] = state.tick < holdUntil ? guard(seen[0].puck, state.world) : bot(seen[0]);
      const [mx,my,up] = state.mallets[0];
      // Its paddle lifts where it is now, not where it saw it, and once
      // lifted flies to where it goes down at the table's top speed, as a
      // player's does (core/Physics.roc).
      if (lifted) return [mx,my,1];
      if (up) return [x,y];
      // The share is exactly 1 on a table with the usual top speed.
      const reach = speed*(state.world.paddleTop/USUAL_TOP)/hz;
      const dx = x-mx, dy = y-my, distance = Math.hypot(dx,dy);
      if (distance <= reach) return [x,y];
      return [mx+dx/distance*reach, my+dy/distance*reach];
    },
  });
}
