// The practice opponent at a chosen difficulty. The core's opponent (`bot`)
// always plays its best: it sees the table as it is and moves its paddle as
// fast as the physics allows. Easier levels see the table late, as a human
// reacts late, and move their paddle more slowly.
//
// `reaction` is in seconds and `speed` in meters per second; 6.4 m/s is the
// fastest any paddle moves.
export const LEVELS = Object.freeze({
  easy: Object.freeze({reaction:.25, speed:2}),
  medium: Object.freeze({reaction:.15, speed:3.2}),
  hard: Object.freeze({reaction:.07, speed:4.8}),
  pro: Object.freeze({reaction:0, speed:6.4}),
});
export const LEVEL_NAMES = Object.freeze(Object.keys(LEVELS));

// How long, in seconds, the opponent holds back at the start of a match and
// after each goal, so the player can get into place. Holding back, it guards
// its goal from its home line, following the puck across, but does not attack.
export const READY = 1.5;
const guard = ([x]) => [Math.min(.97,Math.max(.25,x)),.34];

// An opponent for one match: call `target(state)` once per tick, in order.
// `ready` overrides how long it holds back, in seconds.
export function opponent(bot, level, hz, {ready = READY} = {}) {
  const {reaction, speed} = LEVELS[level] ?? LEVELS.medium;
  const delay = Math.round(reaction*hz), reach = speed/hz;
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
      const [x,y] = state.tick < holdUntil ? guard(seen[0].puck) : bot(seen[0]);
      const [mx,my] = state.mallets[0];
      const dx = x-mx, dy = y-my, distance = Math.hypot(dx,dy);
      if (distance <= reach) return [x,y];
      return [mx+dx/distance*reach, my+dy/distance*reach];
    },
  });
}
