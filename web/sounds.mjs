// What the table would sound like between two shown states of a match. This
// reads the states only; the simulation never knows sound exists.
//
// Between collisions the puck keeps its direction: table friction and air
// drag shrink its velocity without turning it, and spin acts only at the next
// collision. So any change of direction, or any gain in speed, is a hit, and
// its size in meters per second says how hard. Whatever the puck sits closest
// to after the hit (a paddle, a goal post or a rail) is what it struck.
import {finished} from './match.mjs';

// Hits softer than this, in m/s, make no sound: a puck resting against a
// paddle or a rail still collides on many ticks without anything to hear.
export const QUIET = .25;
// Farther than any puck travels in a tick, in meters: a puck that moved this
// far was placed, not hit.
const JUMP = .2;

// How hard the puck was hit between two states, in m/s: none when drag and
// friction alone explain its new velocity (the same direction, no faster),
// and otherwise the whole change in its velocity, so a head-on bounce counts
// both the speed it lost and the speed it came back with.
export function impulse(before, after) {
  const [vx, vy] = [before[2], before[3]], [wx, wy] = [after[2], after[3]];
  const speed2 = vx*vx + vy*vy;
  const kept = speed2 ? Math.max(0, Math.min(1, (wx*vx + wy*vy) / speed2)) : 0;
  // Rounding each component apart turns a slowing puck by far less than this.
  const unexplained = Math.hypot(wx - kept*vx, wy - kept*vy);
  return unexplained > 1e-6 ? Math.hypot(wx - vx, wy - vy) : 0;
}

// What the puck at `puck` struck, given where the mallets are, on a table
// with the sizes of `world`.
export function struck(puck, mallets, world) {
  const {width, height: length, puck: r, mallet, post, leftPost, rightPost} = world;
  const [x, y] = puck;
  // The end rails stop at the goal posts; between them is the goal mouth.
  const mouth = x > leftPost && x < rightPost;
  const gaps = [
    ...mallets.map(([mx, my]) => ['paddle', Math.hypot(x - mx, y - my) - r - mallet]),
    ...[[leftPost, 0], [rightPost, 0], [leftPost, length], [rightPost, length]]
      .map(([px, py]) => ['post', Math.hypot(x - px, y - py) - r - post]),
    ['rail', Math.min(x - r, width - r - x, mouth ? Infinity : y - r, mouth ? Infinity : length - r - y)],
  ];
  return gaps.reduce((best, gap) => gap[1] < best[1] ? gap : best)[0];
}

// The sounds between two states, for the player on `side` (0 or 1, the index
// of their paddle and score). Each is {kind, strength, x}: kind is paddle,
// post, rail, land (a lifted paddle set down), goal, won or lost; strength is
// in m/s for a hit, and for a goal
// says whose it was (1 for this player's, -1 for the other's); across is
// where across the table, from 0 at this player's left to 1 at their right.
export function sounds(before, after, side) {
  const width = after.world.width, across = x => (side === 1 ? x : width - x) / width;
  const heard = [];
  const goal = after.score[side] - before.score[side] - (after.score[1-side] - before.score[1-side]);
  if (after.score[0] !== before.score[0] || after.score[1] !== before.score[1]) {
    // The puck is served again after a goal: there is no hit to hear.
    heard.push({kind: 'goal', strength: Math.sign(goal) || 1, across: across(before.puck[0])});
    if (finished(after) && !finished(before)) {
      heard.push({kind: after.score[side] > after.score[1-side] ? 'won' : 'lost', strength: 1, across: .5});
    }
    return heard;
  }
  // A puck at rest against an end wall is served again from its half: it
  // jumps there rather than being hit.
  const moved = Math.hypot(after.puck[0] - before.puck[0], after.puck[1] - before.puck[1]);
  if (moved > JUMP * Math.max(1, after.tick - before.tick)) return heard;
  after.mallets.forEach((mallet, i) => {
    if (before.mallets[i][2] && !mallet[2]) heard.push({kind: 'land', strength: 1, across: across(mallet[0])});
  });
  // A puck held under a paddle's rim turns whenever the paddle does: those
  // are the paddle's moves, not hits.
  if (before.mallets.some(mallet => mallet[3]) || after.mallets.some(mallet => mallet[3])) return heard;
  const strength = impulse(before.puck, after.puck);
  if (strength >= QUIET) heard.push({kind: struck(after.puck, after.mallets, after.world), strength, across: across(after.puck[0])});
  return heard;
}
