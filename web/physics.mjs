// SI units. The renderer and wire use the same table coordinates. Physics
// version 2: the mallets ("paddles" to players) and the goal mouths are twice
// regulation size, so a paddle shows around a fingertip on a phone and still
// covers the same share of the goal.
export const TABLE = Object.freeze({width:1.22, length:2.34, middleX:.61, middleY:1.17,
  opening:.62, leftPost:.30, rightPost:.92, puck:.037, mallet:.101, post:.012});
// How the puck slows and spins. The table's friction takes a fixed share of
// the speed in each substep, and air drag grows with the square of the speed,
// so a hard shot loses most of its pace crossing the table while a slow puck
// glides on. Spin comes from friction where the puck slides across a paddle,
// post or rail, and changes the puck's next carom the same way.
export const MOTION = Object.freeze({friction:-.00075, air:.6, spinDecay:-.001,
  malletGrip:.25, postGrip:.10, railGrip:.15});
export const HZ = 120;
export const WON_AT = 7;
export const finished = state => state.score.some(score => score >= WON_AT);
const substeps = 4;
const h = 0.0020833333333333333;

// A mallet is [x, y, lifted, carrying]: lifted is 1 while the paddle is in
// the air, and carrying is 1 while the puck is caught under its rim. A target
// is [x, y], or [x, y, 1] while no finger is on the table.
export function newMatch() {
  return {tick:0, score:[0,0], puck:[.61,1.17,0,.55,0],
    mallets:[[.61,.34,0,0],[.61,2.0,0,0]]};
}

export function createPhysics(m) {
  const {add,sub,mul,div,clamp,dot,length,offset,move,negate} = m;
  const {width,length:height,middleX,middleY,leftPost,rightPost,puck:r,mallet:mr,post} = TABLE;
  const right = sub(width,r), bottom = sub(height,r);
  const farGoal = add(height,r), nearGoal = negate(r);
  const outerMallet = sub(width,mr), maxNorth = sub(middleY,mr), minSouth = add(middleY,mr);
  const southLimit = sub(height,mr), malletOverlap = add(r,mr), postOverlap = add(r,post);
  const deadSouth = sub(height,malletOverlap);
  // A serve from one half toward the middle, clear of a mallet at its home spot.
  const serve = north => [middleX,north ? .52 : 1.82,0,north ? .5 : -.5,0];
  const slideDecay = m.friction(MOTION.friction), spinDecay = m.friction(MOTION.spinDecay);
  // Air drag per substep for each meter per second of speed.
  const airDrag = mul(MOTION.air,h);
  const stops = [[leftPost,0],[rightPost,0],[leftPost,height],[rightPost,height]];

  // Time left in the tick at each substep. A mallet spreads a tick's move
  // evenly across it, so it meets the puck at the speed it actually moved.
  // Finishing the move in the first substep would hit at several times that.
  const remaining = Array.from({length:substeps}, (_,slice) => mul(h,substeps-slice));

  // A mallet's move in one substep: [x, y, vx, vy, lifted, carrying, landed].
  // With no finger on the table the paddle lifts where it is, letting go of
  // any puck under its rim. A lifted paddle flies to the next place a finger
  // goes down at its usual top speed, over the puck, and lands when it gets
  // there: at once on the spot it hovers over, or at the end of the tick in
  // which it arrives.
  function striker(pos, target, side, slice) {
    if (target[2]) return [pos[0],pos[1],0,0,1,0,0];
    const lifted = pos[2] === 1, carrying = pos[3] === 1 ? 1 : 0;
    const x = clamp(target[0], mr, outerMallet);
    const y = side === 0 ? clamp(target[1], mr, maxNorth) : clamp(target[1], minSouth, southLimit);
    const dx = sub(x,pos[0]), dy = sub(y,pos[1]);
    const distance = length(dx,dy);
    if (distance === 0) return [pos[0],pos[1],0,0,0,carrying,lifted ? 1 : 0];
    const needed = div(distance,remaining[slice]);
    const speed = clamp(needed,0,6.4);
    const vx = mul(div(dx,distance),speed), vy = mul(div(dy,distance),speed);
    const [nextX,nextY] = move(pos[0],pos[1],vx,vy,h);
    const lands = lifted && slice === substeps - 1 && needed <= 6.4;
    return [nextX,nextY,vx,vy,lifted && !lands ? 1 : 0,carrying,lands ? 1 : 0];
  }

  // Whether the puck overlaps a paddle, so a paddle set down there holds it.
  const under = (puck, paddle) => length(sub(puck[0],paddle[0]),sub(puck[1],paddle[1])) < malletOverlap;

  function hit(puck, cx, cy, cvx, cvy, clearance, restitution, grip) {
    const dx = sub(puck[0],cx), dy = sub(puck[1],cy);
    const distance = length(dx,dy);
    if (distance >= clearance) return puck;
    const vx = sub(puck[2],cvx), vy = sub(puck[3],cvy);
    // Choose an outward normal even if a restored puck exactly overlaps a post.
    const relativeSpeed = length(vx,vy);
    const nx = distance > 0 ? div(dx,distance) : relativeSpeed > 0 ? div(negate(vx),relativeSpeed) : 1;
    const ny = distance > 0 ? div(dy,distance) : relativeSpeed > 0 ? div(negate(vy),relativeSpeed) : 0;
    const x = offset(cx,nx,clearance), y = offset(cy,ny,clearance);
    const incoming = dot(vx,vy,nx,ny);
    if (incoming >= 0) return [x,y,puck[2],puck[3],puck[4]];
    const tx = negate(ny), ty = nx;
    const normalImpulse = mul(negate(incoming),add(1,restitution));
    const slip = sub(dot(vx,vy,tx,ty),mul(puck[4],r));
    const frictionLimit = mul(normalImpulse,grip);
    const slipImpulse = clamp(mul(slip,-.29),negate(frictionLimit),frictionLimit);
    return [x,y,add(offset(puck[2],nx,normalImpulse),mul(tx,slipImpulse)),
      add(offset(puck[3],ny,normalImpulse),mul(ty,slipImpulse)),
      sub(puck[4],div(mul(slipImpulse,2),r))];
  }

  function rail(puck, nx, ny) {
    const incoming = dot(puck[2],puck[3],nx,ny);
    if (incoming >= 0) return;
    const tx = negate(ny), ty = nx;
    const impulse = mul(incoming,-1.88);
    const limit = mul(impulse,MOTION.railGrip);
    const slip = sub(dot(puck[2],puck[3],tx,ty),mul(puck[4],r));
    const tangential = clamp(mul(slip,-.25),negate(limit),limit);
    puck[2] = add(offset(puck[2],nx,impulse),mul(tx,tangential));
    puck[3] = add(offset(puck[3],ny,impulse),mul(ty,tangential));
    puck[4] = sub(puck[4],div(mul(tangential,2),r));
  }

  function slide(puck, north, south) {
    const carrier = north[5] ? north : south[5] ? south : null;
    let next;
    if (carrier) {
      // Held under a paddle's rim, the puck moves with the paddle.
      const [x,y] = move(puck[0],puck[1],carrier[2],carrier[3],h);
      next = [x,y,carrier[2],carrier[3],0];
    } else {
      const [x,y] = move(puck[0],puck[1],puck[2],puck[3],h);
      const decay = div(slideDecay,add(1,mul(airDrag,length(puck[2],puck[3]))));
      next = [x,y,mul(puck[2],decay),mul(puck[3],decay),mul(puck[4],spinDecay)];
    }
    // A lifted paddle passes over the puck; a carrying one holds it.
    if (!north[4] && !north[5]) next = hit(next,north[0],north[1],north[2],north[3],malletOverlap,.91,MOTION.malletGrip);
    if (!south[4] && !south[5]) next = hit(next,south[0],south[1],south[2],south[3],malletOverlap,.91,MOTION.malletGrip);
    for (const [px,py] of stops) next = hit(next,px,py,0,0,postOverlap,.84,MOTION.postGrip);
    if (next[0] < r) { next[0]=r; rail(next,1,0); }
    if (next[0] > right) { next[0]=right; rail(next,-1,0); }
    if (next[0] <= leftPost || next[0] >= rightPost) {
      if (next[1] < r) { next[1]=r; rail(next,0,1); }
      if (next[1] > bottom) { next[1]=bottom; rail(next,0,-1); }
    }
    const speed = length(next[2],next[3]);
    if (speed > 16) {
      const factor = div(16,speed);
      next[2]=mul(next[2],factor);
      next[3]=mul(next[3],factor);
    }
    next[4] = clamp(next[4],-400,400);
    return next;
  }

  function step(state, targets) {
    if (finished(state)) return state;
    let {puck,mallets,score} = state;
    for (let slice=0; slice<substeps; slice++) {
      const north = striker(mallets[0],targets[0],0,slice), south = striker(mallets[1],targets[1],1,slice);
      // A paddle set down partly over the puck catches it under its rim.
      if (north[6] && !south[5] && under(puck,north)) north[5] = 1;
      if (south[6] && !north[5] && under(puck,south)) south[5] = 1;
      puck = slide(puck,north,south);
      // The rim lets go of a puck that a collision pushed out from under it.
      if (north[5] && !under(puck,north)) north[5] = 0;
      if (south[5] && !under(puck,south)) south[5] = 0;
      mallets = [[north[0],north[1],north[4],north[5]],[south[0],south[1],south[4],south[5]]];
      if (puck[1] < nearGoal || puck[1] > farGoal) {
        const northConceded = puck[1] < nearGoal;
        score = northConceded ? [score[0],score[1]+1] : [score[0]+1,score[1]];
        // The side that conceded serves.
        puck = serve(northConceded);
        mallets = [[north[0],north[1],north[4],0],[south[0],south[1],south[4],0]];
        break;
      }
      // A puck at rest against an end wall, where no mallet can get behind
      // it, would stall the game. That half's player serves it again, unless
      // a paddle holds it.
      if (!north[5] && !south[5] && (puck[1] < malletOverlap || puck[1] > deadSouth) && length(puck[2],puck[3]) < .01) {
        puck = serve(puck[1] < middleY);
      }
    }
    return {tick:state.tick+1,score,puck,mallets};
  }

  // Distances for lining up a shot, in multiples of mallet-to-puck contact.
  const behind = negate(mul(malletOverlap,.5)), touching = negate(malletOverlap);
  const clearSide = mul(malletOverlap,1.1), wide = mul(malletOverlap,1.4);
  const windup = negate(mul(malletOverlap,1.6)), committed = mul(malletOverlap,1.7);
  const reachable = ([px,py]) => px >= mr && px <= outerMallet && py >= mr && py <= maxNorth;

  // Shoot a slow puck toward the far goal. Work in a frame along the line from
  // the puck to that goal: line up behind the puck, then drive at it. A mallet
  // that is beside or ahead of the puck first steps out sideways and circles
  // behind it, so it never knocks the puck toward its own goal. A puck on a
  // rail leaves no room on that side, so the mallet circles the other way.
  // Against a rail or the goal line the wind-up point can lie outside the
  // mallet's half. Then any spot behind the puck within 75 degrees of the line
  // will do, because the shot still carries the puck away from the goal.
  // The shot aims at the puck's center, which the striker reaches at full
  // speed. A mallet close behind the puck and within 60 degrees of the line
  // stays committed, so a shot that drifts slightly as it closes still lands.
  function shoot([x,y], [mx,my]) {
    const gx = sub(middleX,x), gy = sub(height,y), gl = length(gx,gy);
    const dx = div(gx,gl), dy = div(gy,gl);
    const rx = sub(mx,x), ry = sub(my,y);
    const along = dot(rx,ry,dx,dy), across = dot(rx,ry,negate(dy),dx);
    const at = (a,c) => [offset(offset(x,dx,a),negate(dy),c), offset(offset(y,dy,a),dx,c)];
    // Cones behind the puck around the line to the goal: 45, 60 and 75 degrees.
    const ahead = negate(along), steep = mul(ahead,1.73), angled = mul(ahead,3.73);
    const lined = along < behind && across < ahead && across > along;
    const holding = along < behind && across < steep && across > negate(steep) && length(rx,ry) < committed;
    const angledIn = along < 0 && across < angled && across > negate(angled);
    if (lined || holding) return [x,y];
    if (along < touching) {
      const spot = at(windup,0);
      return reachable(spot) || !angledIn ? spot : [x,y];
    }
    const side = across < 0 ? negate(wide) : wide;
    if (angledIn && !reachable(at(windup,side))) return [x,y];
    // No room beside the puck on this side: get clear ahead, then cross over.
    if (!reachable(at(0,side)) && reachable(at(0,negate(side)))) {
      return along < malletOverlap ? at(wide,across) : at(along,negate(side));
    }
    if (across >= clearSide || across <= negate(clearSide)) return at(windup,side);
    return at(along,side);
  }

  function bot(state) {
    const [x,y,vx,vy] = state.puck;
    // A slow puck on this half would otherwise come to rest out of reach.
    if (y < middleY && length(vx,vy) < 1) return shoot(state.puck,state.mallets[0]);
    if (y < middleY && vy < 0) return [x,clamp(sub(y,.095),.13,.8)];
    return [clamp(offset(x,vx,.17),.25,.97),.34];
  }

  return Object.freeze({step,bot});
}
