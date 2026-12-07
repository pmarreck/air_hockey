import {readFile} from 'node:fs/promises';

export const fixture=JSON.parse(await readFile(new URL('replay-v2.json',import.meta.url),'utf8'));

export function replay(physics,state,digest,fixture) {
  const samples=[[state.tick,digest(state)]];
  for (const {ticks,targets} of fixture.spans) {
    for (let n=0; n<ticks; n++) state=physics.step(state,targets);
    samples.push([state.tick,digest(state)]);
  }
  return samples;
}
