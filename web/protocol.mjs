import {build} from './build-info.mjs';

// Peers must run the same protocol and the same simulation bytes. The lockstep
// link in web/lockstep.mjs compares this in its hello message.
export const dialect = 'air-hockey/2:' + build.compatibility;

// Each paddle's lifted and carrying flags count only when one is set, so a
// match in which no paddle ever lifts hashes as it did before paddles could
// lift, and its recorded checkpoints still hold.
const rawFields = s => {
  const flags = s.mallets.flatMap(m => [m[2] ?? 0, m[3] ?? 0]);
  return [s.tick,...s.score,...s.puck,...s.mallets.flatMap(m => [m[0],m[1]]),...(flags.some(Boolean) ? flags : [])];
};

// FNV-1a over the canonical state: binary64 fields in order, big-endian bytes,
// zeros normalized. core/Lockstep.roc computes the same digest for its
// checkpoint checksums.
export function digest(s) {
  const fields = rawFields(s), buffer = new DataView(new ArrayBuffer(8));
  let hash = 2166136261;
  for (const n of fields) {
    buffer.setFloat64(0,n === 0 ? 0 : n);
    for (let i=0; i<8; i++) hash = Math.imul(hash ^ buffer.getUint8(i),16777619);
  }
  return (hash>>>0).toString(16).padStart(8,'0');
}
