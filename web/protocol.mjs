import {finished,newMatch,TABLE,WON_AT} from './physics.mjs';
import {build} from './build-info.mjs';

export const dialect = 'air-hockey/1:' + build.compatibility;
export const initialTargets = () => newMatch().mallets;
const tickValid = n => Number.isSafeInteger(n) && n >= 0;
const bounded = (n,lo,hi) => Number.isFinite(n) && n >= lo && n <= hi;
export const validTarget = p => Array.isArray(p) && p.length===2 &&
  bounded(p[0],0,TABLE.width) && bounded(p[1],0,TABLE.length);
const rawFields = s => [s.tick,...s.score,...s.puck,...s.mallets.flat()];
const same = (a,b) => a[0] === b[0] && a[1] === b[1];

export function digest(s) {
  const fields = rawFields(s), buffer = new DataView(new ArrayBuffer(8));
  let hash = 2166136261;
  for (const n of fields) {
    buffer.setFloat64(0,n === 0 ? 0 : n);
    for (let i=0; i<8; i++) hash = Math.imul(hash ^ buffer.getUint8(i),16777619);
  }
  return (hash>>>0).toString(16).padStart(8,'0');
}

function unpack(data) {
  if (!Array.isArray(data) || data.length!==12) return null;
  const [tick,a,b,x,y,vx,vy,spin,nx,ny,sx,sy] = data;
  if (![tick,a,b].every(tickValid) || a>WON_AT || b>WON_AT || !bounded(x,0,TABLE.width) || !bounded(y,-.04,2.38) ||
    !bounded(vx,-16.01,16.01) || !bounded(vy,-16.01,16.01) || !bounded(spin,-400,400) ||
    !validTarget([nx,ny]) || !validTarget([sx,sy])) return null;
  return {tick,score:[a,b],puck:[x,y,vx,vy,spin],mallets:[[nx,ny],[sx,sy]]};
}

// The reliable ordered channel acknowledges a single timeline. A routine
// packet names the exact targets used for 1–4 ticks and carries no world state.
export function hostMatch(physics,send,changed) {
  let state = newMatch(), remote = initialTargets()[0], nextTargets = [], first = 1, ready = false;
  let lastPacket = '';
  const snapshot = () => send({type:'snapshot',frame:rawFields(state)});
  function flush() {
    if (!nextTargets.length) return;
    const data = {type:'ticks',first,targets:nextTargets};
    if (state.tick % 120 === 0) data.digest = digest(state);
    send(data);
    nextTargets = [];
  }
  return {
    start() { send({type:'hello',version:dialect}); },
    receive(data) {
      if (data?.type === 'hello') {
        if (data.version !== dialect) return false;
        if (!ready) { ready = true; snapshot(); changed(state,true); }
      } else if (ready && data?.type === 'aim' && validTarget(data.target)) {
        remote = data.target;
      } else if (ready && data?.type === 'repair' && tickValid(data.tick)) {
        flush();
        const request = JSON.stringify(data.tick);
        if (request !== lastPacket) { snapshot(); lastPacket = request; }
      }
      return true;
    },
    step(local) {
      if (!ready || finished(state)) return;
      if (!nextTargets.length) first = state.tick+1;
      const previous = state;
      state = physics.step(state,[remote,local]);
      nextTargets.push([remote,local]);
      if (nextTargets.length === 4 || previous.score !== state.score || state.tick % 120 === 0) flush();
      changed(state,true);
    },
  };
}

export function guestMatch(physics,send,changed) {
  let state = null, compatible = false, repairing = false, lastAim = null;
  const ask = () => {
    if (!repairing) { repairing = true; send({type:'repair',tick:state?.tick ?? 0}); }
  };
  return {
    start() { send({type:'hello',version:dialect}); },
    aim(target) {
      if (compatible && (!lastAim || !same(target,lastAim))) {
        send({type:'aim',target}); lastAim = target;
      }
    },
    receive(data) {
      if (data?.type === 'hello') {
        compatible = data.version === dialect;
        return compatible;
      }
      if (!compatible) return false;
      if (data?.type === 'snapshot') {
        const restored = unpack(data.frame);
        if (!restored) return false;
        state = restored; repairing = false; changed(state,true);
      }
      if (data?.type === 'ticks' && !repairing) {
        if (!state || data.first !== state.tick+1 || !Array.isArray(data.targets) ||
          data.targets.length < 1 || data.targets.length > 4 ||
          !data.targets.every(pair => Array.isArray(pair) && pair.length===2 && pair.every(validTarget))) {
          ask(); return true;
        }
        for (const targets of data.targets) state = physics.step(state,targets);
        if (data.digest && data.digest !== digest(state)) ask();
        else changed(state,true);
      }
      return true;
    },
  };
}
