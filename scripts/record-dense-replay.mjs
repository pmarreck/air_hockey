// Records a dense replay fixture, such as tests/replay-dense-v2.json, from the
// JavaScript reference physics:
// seeded spans that mostly aim each mallet at the puck, so mallets, posts and
// rails are hit often, with a checkpoint digest after every span.
//
//   AIR_HOCKEY_PRODUCT=$(./build --no-link --print-out-paths) \
//     node scripts/record-dense-replay.mjs tests/replay-dense-v2.json dense-v2
//
// The output is a fixture: rerun it only to create a new version, never to
// make a failing implementation pass.
import {readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [output, version] = process.argv.slice(2);
if (!output || !version) throw new Error('usage: node scripts/record-dense-replay.mjs OUTPUT.json VERSION');
const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const load = name => import(pathToFileURL(join(website, name)));
const [{compileCore}, {newMatch, createPhysics, finished, TABLE}, {digest}] =
  await Promise.all(['core.mjs', 'physics.mjs', 'protocol.mjs'].map(load));
const physics = createPhysics(compileCore(new WebAssembly.Module(await readFile(join(website, 'core-math.wasm')))));

let seed = 20261207n;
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
  if (onSide && random() < .7) return [round(x + (random() - .5) * .08), round(y + (random() - .5) * .08)];
  if (random() < .3) return home;
  return [round(random() * TABLE.width), round(north ? random() * TABLE.middleY : TABLE.middleY + random() * TABLE.middleY)];
};

let state = newMatch(), contacts = 0;
const spans = [], checkpoints = [[state.tick, digest(state)]];
// Once the match is won the state stops changing, so recording ends there.
while (state.tick < 3600 && spans.length < 400 && !finished(state)) {
  const targets = [aim(state, true), aim(state, false)], ticks = 3 + Math.floor(random() * 10);
  for (let n = 0; n < ticks; n++) {
    const before = state.puck;
    state = physics.step(state, targets);
    if (Math.sign(state.puck[2]) !== Math.sign(before[2]) || Math.sign(state.puck[3]) !== Math.sign(before[3])) contacts++;
  }
  spans.push({ticks, targets});
  checkpoints.push([state.tick, digest(state)]);
}
await writeFile(output, JSON.stringify({version, spans, checkpoints}) + '\n');
console.log(`${spans.length} spans, ${state.tick} ticks, ${contacts} direction changes, score ${state.score}`);
