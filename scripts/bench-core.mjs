// Measures the shipped Roc core: microseconds per physics step on a fixed
// trace of mallet targets, and per lockstep frame that predicts the whole
// 36-tick window. Run against a built product:
//   AIR_HOCKEY_PRODUCT=$(./build --no-link --print-out-paths) node scripts/bench-core.mjs
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const {createCore, quantize} = await import(pathToFileURL(join(website, 'core-wasm.mjs')));
const {newMatch} = await import(pathToFileURL(join(website, 'physics.mjs')));
const coreMath = new WebAssembly.Module(await readFile(join(website, 'core-math.wasm')));
const coreModule = new WebAssembly.Module(await readFile(join(website, 'core.wasm')));
const core = createCore(coreModule, coreMath);

// A fixed trace: both mallets sweep their halves, so the puck keeps moving.
const trace = Array.from({length: 1200}, (_, i) => [
  [.61 + .4 * Math.sin(i / 37), .5 + .3 * Math.sin(i / 23)],
  [.61 + .4 * Math.sin(i / 29), 1.85 + .3 * Math.sin(i / 31)],
]);
const steps = (n) => {
  let s = newMatch();
  for (let i = 0; i < n; i++) s = core.step(s, trace[i % trace.length]);
  return s;
};
const time = (run) => { const t = process.hrtime.bigint(); run(); return Number(process.hrtime.bigint() - t) / 1000; };

steps(5000);
const stepRuns = Array.from({length: 7}, () => time(() => steps(20000)) / 20000).sort((a, b) => a - b);

// A guest whose inputs stop arriving: each frame predicts up to the window.
const session = core.startSession({side: 1, delay: 3, freeze: 4, window: 36});
const touch = quantize([.61, 2]);
for (let t = 1; t <= 36; t++) session.schedule(t, touch);
for (let t = 0; t < 200; t++) session.frame(36);
const frameRuns = Array.from({length: 7}, () => time(() => { for (let t = 0; t < 500; t++) session.frame(36); }) / 500)
  .sort((a, b) => a - b);

console.log(JSON.stringify({
  step_us: {median: +stepRuns[3].toFixed(3), best: +stepRuns[0].toFixed(3)},
  predicted_frame_us: {median: +frameRuns[3].toFixed(1), best: +frameRuns[0].toFixed(1), status: session.frame(36).status},
}));
