import {build} from './build-info.mjs';

// Peers must run the very same build. The lockstep link in web/lockstep.mjs
// compares this dialect, which names the protocol and the simulation bytes,
// and the build's label in its hello message. Version 3 is the first to
// require the same label, so builds from before refuse it as well.
export const dialect = 'air-hockey/3:' + build.compatibility;

// Which of two builds is older, by the commit counts in their labels
// (rN-abcdef): 'ours', 'theirs', or null when the labels cannot tell. A
// build too old to name itself (null) is older than this one.
export function older(ours, theirs) {
  if (theirs === null) return 'theirs';
  const count = label => /^r(\d+)-[0-9a-f]{6}$/.exec(label)?.[1];
  const [a, b] = [count(ours), count(theirs)];
  if (a === undefined || b === undefined || a === b) return null;
  return Number(a) < Number(b) ? 'ours' : 'theirs';
}

// What to tell a player whose partner runs a game build this one cannot play.
export function differentBuilds({ours, theirs}) {
  switch (older(ours, theirs)) {
    case 'ours':
      return `Your game is out of date (build ${ours}; the other player has ${theirs}). Open the menu, tap Check for update, then pair again.`;
    case 'theirs':
      return `The other player's game is out of date (${theirs ? 'build ' + theirs : 'an older build'}; yours is ${ours}). Ask them to open the menu and tap Check for update, then pair again.`;
    default:
      return `Your games are different builds (yours ${ours}, theirs ${theirs}). Check for an update on both, then pair again.`;
  }
}

// Each paddle's lifted and carrying flags count only when one is set, and
// the air only below full, so a match in which no paddle lifts and the air
// stays on hashes as it did before either was possible, and its recorded
// checkpoints still hold.
const rawFields = s => {
  const flags = s.mallets.flatMap(m => [m[2] ?? 0, m[3] ?? 0]), air = s.air ?? 1;
  return [s.tick,...s.score,...s.puck,...s.mallets.flatMap(m => [m[0],m[1]]),...(flags.some(Boolean) ? flags : []),
    ...(air < 1 ? [air] : [])];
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
