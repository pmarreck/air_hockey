import {Batch} from './core-math/batch.mjs';
import {build} from './build-info.mjs';

export const provider = build.provider;

export function compileCore(module) {
  if (WebAssembly.Module.imports(module).length) throw new Error('CoreMath must be self-contained');
  const batch = new Batch(module);
  const f = (inputs, expression, outputs = 1) =>
    batch.compileDirect(expression, Array(inputs).fill('f64'), Array(outputs).fill('f64'));
  return Object.freeze({
    add: f(2, '$0 $1 fadd f.'), sub: f(2, '$0 $1 fsub f.'), mul: f(2, '$0 $1 fmul f.'), div: f(2, '$0 $1 fdiv f.'),
    clamp: f(3, '$0 $1 fmax $2 fmin f.'),
    dot: f(4, '$0 $2 fmul $1 $3 fmul fadd f.'),
    length: f(2, '$0 $1 hypot f.'),
    friction: f(1, '$0 exp f.'),
    offset: f(3, '$0 $1 $2 fmul fadd f.'),
    move: f(5, '$0 $2 $4 fmul fadd f. $1 $3 $4 fmul fadd f.', 2),
    negate: f(1, '$0 fneg f.'),
  });
}

export async function loadCore() {
  const response = await fetch(new URL('core-math.wasm', import.meta.url));
  if (!response.ok) throw new Error('CoreMath did not load');
  const bytes = await response.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2,'0')).join('');
  if (provider !== 'core-math-wasm/sha256:' + digest) throw new Error('The CoreMath binary does not match this build');
  return compileCore(await WebAssembly.compile(bytes));
}
