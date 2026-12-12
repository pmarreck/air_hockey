// Records a dense replay fixture, such as tests/replay-lift-v5.json, from the
// shipped Roc core:
// seeded spans that mostly aim each mallet at the puck, so mallets, posts and
// rails are hit often, with a checkpoint digest after every span.
//
//   AIR_HOCKEY_PRODUCT=$(./build --no-link --print-out-paths) \
//     node scripts/record-dense-replay.mjs tests/replay-dense-v4.json dense-v4
//
// With `lift` after the version, players also lift their paddles, fly them
// over the puck, carry them through the air as a held mouse button does, and
// set them down partly over it, so it records lifting, flying, landing and
// carrying (tests/replay-lift-v5.json). With `world`, it records
// on a table with every setting changed (tests/replay-world-v4.json), and the
// fixture keeps those settings.
//
// The output is a fixture: rerun it only to create a new version, never to
// make a failing implementation pass.
import {writeFile} from 'node:fs/promises';
import {load, newCore, tableOf} from '../tests/site.mjs';

const [output, version, mode] = process.argv.slice(2);
if (!output || !version || (mode && mode !== 'lift' && mode !== 'world')) {
  throw new Error('usage: node scripts/record-dense-replay.mjs OUTPUT.json VERSION [lift|world]');
}
const lifting = mode === 'lift';
const [{finished}, {digest}] = await Promise.all(['match.mjs', 'protocol.mjs'].map(load));
// The changed table, in the order of core/Settings.roc: first to 21, a bigger
// puck and paddles, a narrower goal, a heavier puck, a 300 g paddle, more
// bounce off paddles and rails and less off posts, more grip, more glide,
// drag and air-off friction, a faster paddle and puck, and a slope toward blue.
const settings = mode === 'world' ? [21, 160, 260, 500, 80, 300, 105, 95, 70, 40, 30, 20, 50, 90, 80, 80, 200, 6] : undefined;
const physics = newCore(), newMatch = () => physics.newMatch(settings), TABLE = tableOf(newMatch().world);

let seed = lifting ? 20261208n : mode === 'world' ? 20261209n : 20261207n;
const random = () => {
  seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
  return Number(seed >> 11n) / 2 ** 53;
};
// Targets are rounded to tenths of a millimeter so the fixture stays short and exact.
const round = x => Math.round(x * 10000) / 10000;
const aim = (state, north) => {
  const [x, y] = state.puck;
  const home = north ? [TABLE.middleX, .34] : [TABLE.middleX, 2.0];
  const onSide = north ? y < TABLE.middleY : y > TABLE.middleY;
  if (lifting) {
    const [mx, my, up] = state.mallets[north ? 0 : 1];
    // Lift, or while lifted come down partly over the puck to carry it.
    if (random() < .2) return [round(mx), round(my), 1];
    // While lifted, carry it through the air to a spot on its half.
    if (up && random() < .3) return [round(random() * TABLE.width), round(north ? random() * TABLE.middleY : TABLE.middleY + random() * TABLE.middleY), 1];
    if (up && onSide && random() < .6) {
      const angle = random() * 2 * Math.PI, reach = .06 + random() * .07;
      return [round(x + Math.cos(angle) * reach), round(y + Math.sin(angle) * reach)];
    }
  }
  if (onSide && random() < .7) return [round(x + (random() - .5) * .08), round(y + (random() - .5) * .08)];
  if (random() < .3) return home;
  return [round(random() * TABLE.width), round(north ? random() * TABLE.middleY : TABLE.middleY + random() * TABLE.middleY)];
};

let state = newMatch(), contacts = 0, landings = 0, carried = 0;
const spans = [], checkpoints = [[state.tick, digest(state)]];
// Once the match is won the state stops changing, so recording ends there.
while (state.tick < 3600 && spans.length < 400 && !finished(state)) {
  const targets = [aim(state, true), aim(state, false)], ticks = 3 + Math.floor(random() * 10);
  for (let n = 0; n < ticks; n++) {
    const before = state;
    state = physics.step(state, targets);
    if (Math.sign(state.puck[2]) !== Math.sign(before.puck[2]) || Math.sign(state.puck[3]) !== Math.sign(before.puck[3])) contacts++;
    landings += state.mallets.filter((m, i) => before.mallets[i][2] && !m[2]).length;
    if (state.mallets.some(m => m[3])) carried++;
  }
  spans.push({ticks, targets});
  checkpoints.push([state.tick, digest(state)]);
}
await writeFile(output, JSON.stringify({version, ...(settings ? {settings} : {}), spans, checkpoints}) + '\n');
console.log(`${spans.length} spans, ${state.tick} ticks, ${contacts} direction changes, score ${state.score}` +
  (lifting ? `, ${landings} landings, ${carried} ticks carrying` : ''));
