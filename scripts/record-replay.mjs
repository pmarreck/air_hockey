// Records a replay fixture's checkpoints from the JavaScript reference
// physics: the spans of SOURCE, replayed from a new match, with a digest of
// the state after each span.
//
//   AIR_HOCKEY_PRODUCT=$(./build --no-link --print-out-paths) \
//     node scripts/record-replay.mjs SOURCE.json OUTPUT.json VERSION
//
// The output is a fixture: run it only to create a new physics version from
// an earlier version's spans, never to make a failing implementation pass.
import {readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
// The same replay as tests/replay.mjs, which loads the current fixture and so
// cannot be imported before that fixture exists.
function replay(physics, state, digest, fixture) {
  const samples = [[state.tick, digest(state)]];
  for (const {ticks, targets} of fixture.spans) {
    for (let n = 0; n < ticks; n++) state = physics.step(state, targets);
    samples.push([state.tick, digest(state)]);
  }
  return samples;
}

const [source, output, version] = process.argv.slice(2);
if (!source || !output || !version) throw new Error('usage: node scripts/record-replay.mjs SOURCE.json OUTPUT.json VERSION');
const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const load = name => import(pathToFileURL(join(website, name)));
const [{compileCore}, {newMatch, createPhysics}, {digest}] =
  await Promise.all(['core.mjs', 'physics.mjs', 'protocol.mjs'].map(load));
const physics = createPhysics(compileCore(new WebAssembly.Module(await readFile(join(website, 'core-math.wasm')))));
const {spans} = JSON.parse(await readFile(source, 'utf8'));
const checkpoints = replay(physics, newMatch(), digest, {spans});
await writeFile(output, JSON.stringify({version, spans, checkpoints}, null, 2) + '\n');
console.log(`${spans.length} spans, ${checkpoints.at(-1)[0]} ticks`);
