// The built site's modules and its Roc core, for the tests and the replay
// recorders. Set AIR_HOCKEY_PRODUCT to a build (./build --print-out-paths).
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
export const load = name => import(pathToFileURL(join(website, name)));
const compile = name => readFile(join(website, name)).then(bytes => new WebAssembly.Module(bytes));
const [{createCore}, coreModule, coreMathModule] =
  await Promise.all([load('core-wasm.mjs'), compile('core.wasm'), compile('core-math.wasm')]);
// A fresh instance of the core, the game's simulation, with its own memory.
export const newCore = () => createCore(coreModule, coreMathModule);
// The table's sizes, by the names the tests use, from a match's world.
export const tableOf = world => ({...world, length: world.height, middleX: world.width / 2, middleY: world.height / 2});
