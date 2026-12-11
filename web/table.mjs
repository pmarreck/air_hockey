// The rink, drawn W by H units with its playing surface at left, top, width
// by height units, scaled from the match's world: its table's size, goal
// posts, puck and paddles.
const W=430,H=780,left=31,top=31,width=368,height=718;
const C={red:['#ff7961','#bf312d','#701d24'],blue:['#76d6ff','#237ac4','#123d66']};
// Drawing units per meter across the table; discs are drawn to this scale.
const perMeter = world => width/world.width;
const xOf = (x,world) => left + x*perMeter(world);
const yOf = (y,world) => top + y/world.height*height;

function circle(ctx,x,y,r) { ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); }
function fill(ctx,x,y,w,h,r,color) {
  ctx.fillStyle=color;
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
}
function gradient(ctx,x,y,a,b,stops) {
  const paint=ctx.createLinearGradient(x,y,a,b);
  stops.forEach(([at,color])=>paint.addColorStop(at,color));
  return paint;
}

function rink(ctx,world) {
  fill(ctx,4,7,422,766,24,'#11161b');
  fill(ctx,8,10,414,756,21,gradient(ctx,8,0,421,18,[[0,'#a9b0b2'],[.045,'#313b41'],[.51,'#626d72'],[.94,'#2c373d'],[1,'#b2b8b9']]));
  fill(ctx,16,16,398,747,15,'#151e24');
  fill(ctx,23,24,384,732,10,gradient(ctx,23,0,407,0,[[0,'#9ba4a4'],[.04,'#f5f6ee'],[.9,'#fffcf3'],[1,'#777f80']]));
  const surface=gradient(ctx,30,30,399,748,[[0,'#dfe4e5'],[.22,'#f8faf6'],[.73,'#edf0ed'],[1,'#cfd7d8']]);
  fill(ctx,left,top,width,height,3,surface);
  ctx.save();ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();
  ctx.fillStyle='#435e6640';
  for(let y=35;y<749;y+=7)for(let x=35;x<399;x+=7)ctx.fillRect(x+(y%2?0:1),y,.9,.9);
  ctx.strokeStyle='#3d739c';ctx.lineWidth=2;
  ctx.strokeRect(43,44,344,692);
  ctx.beginPath();ctx.moveTo(left,390);ctx.lineTo(399,390);ctx.stroke();
  circle(ctx,215,390,56);
  ctx.fillStyle='#eaf0f2b0';ctx.fill();
  ctx.lineWidth=3;ctx.stroke();
  circle(ctx,215,390,4);ctx.fillStyle='#39678c';ctx.fill();
  // Goal creases: an inner arc through the goal posts and a wider outer one.
  const crease=(xOf(world.rightPost,world)-xOf(world.leftPost,world))/2;
  for(const [y,tint,start,end] of [[top,'#b6433b',0,Math.PI],[749,'#236aa0',Math.PI,2*Math.PI]]){
    ctx.beginPath();ctx.arc(215,y,crease*1.45,start,end);ctx.strokeStyle=tint;ctx.lineWidth=3;ctx.stroke();
    ctx.beginPath();ctx.arc(215,y,crease,start,end);ctx.lineWidth=1;ctx.stroke();
  }
  ctx.restore();
  for(const y of [19,744]){
    const goal=gradient(ctx,0,y,0,y+17,[[0,'#4d545a'],[.25,'#121820'],[.7,'#050810'],[1,'#3b4850']]);
    fill(ctx,xOf(world.leftPost,world),y,xOf(world.rightPost,world)-xOf(world.leftPost,world),17,4,goal);
    for(const x of [xOf(world.leftPost,world),xOf(world.rightPost,world)]) {
      circle(ctx,x,y+8,3.1);ctx.fillStyle='#bcc3c8';ctx.fill();
    }
  }
  for(const y of [63,236,544,716])for(const x of [20,410]){
    circle(ctx,x,y,2.5);ctx.fillStyle='#79868d';ctx.fill();
    ctx.beginPath();ctx.moveTo(x-1,y+1);ctx.lineTo(x+1,y-1);ctx.strokeStyle='#20292f';ctx.lineWidth=.8;ctx.stroke();
  }
}

function disc(ctx,x,y,r,colors,mallet) {
  ctx.save();
  ctx.shadowColor='#10202b80';ctx.shadowBlur=5;ctx.shadowOffsetY=4;
  let g=ctx.createRadialGradient(x-r*.31,y-r*.39,r*.07,x,y,r);
  g.addColorStop(0,colors[0]);g.addColorStop(.66,colors[1]);g.addColorStop(1,colors[2]);
  circle(ctx,x,y,r);ctx.fillStyle=g;ctx.fill();
  ctx.restore();
  circle(ctx,x,y,r*.77);
  ctx.lineWidth=1.35;ctx.strokeStyle=mallet?'#ffffff70':'#ffffff55';ctx.stroke();
  if (mallet) {
    g=ctx.createRadialGradient(x-r*.2,y-r*.32,0,x,y,r*.48);
    g.addColorStop(0,colors[0]);g.addColorStop(1,colors[2]);
    circle(ctx,x,y,r*.48);ctx.fillStyle=g;ctx.fill();
    circle(ctx,x,y,r*.38);ctx.stroke();
  }
}

// Device pixels per drawing unit for a W by H rink fitted into `rect`, in
// quarter steps so small layout changes do not redraw the rink. At most 4,
// which keeps a very tall screen's canvas within memory limits.
export function resolution(rect,pixelRatio) {
  const fitted=Math.min(rect.width/W,rect.height/H)*pixelRatio;
  return Math.min(4,Math.max(1,Math.ceil(fitted*4)/4));
}

// Two white dots near the puck's edge, opposite each other at `angle`, so
// its spin shows. Angles turn x toward y in table coordinates, as the
// physics' spin does.
function spinDots(ctx,x,y,r,angle) {
  const dx=Math.cos(angle)*r*.6, dy=Math.sin(angle)*r*.6;
  ctx.fillStyle='#f4f7f8';
  for (const sign of [1,-1]) {circle(ctx,x+sign*dx,y+sign*dy,r*.15);ctx.fill();}
}

// The fastest turn drawn, in radians per second. Faster spin would alias
// into a strobe at display frame rates, so it is shown at this rate.
const SHOWN_SPIN=25;
// How solid a lifted paddle looks, in the air above the table.
const LIFTED=.5;

export function table(canvas) {
  const ctx=canvas.getContext('2d'), back=document.createElement('canvas'), bg=back.getContext('2d');
  // The canvas is drawn at the resolution of the space it fills, so the rink
  // stays sharp whether it fills a phone or a desktop window's height.
  // The world the cached rink was drawn for: a match with other goals
  // redraws it.
  let pixels=0, stale=true, turned=0, drawn=performance.now(), drawnWorld=null;
  const changed=()=>{stale=true;};
  new ResizeObserver(changed).observe(canvas);
  addEventListener('resize',changed);
  function fit(world) {
    stale=false;
    const next=resolution(canvas.getBoundingClientRect(),devicePixelRatio||1);
    if (next===pixels && world===drawnWorld) return;
    pixels=next; drawnWorld=world;
    canvas.width=back.width=Math.round(W*pixels);
    canvas.height=back.height=Math.round(H*pixels);
    bg.setTransform(pixels,0,0,pixels,0,0);rink(bg,world);
    ctx.setTransform(pixels,0,0,pixels,0,0);
  }
  function render(state,side) {
    const world=state.world;
    if (stale || world!==drawnWorld) fit(world);
    const now=performance.now(), spin=state.puck[4];
    turned=(turned+Math.max(-SHOWN_SPIN,Math.min(SHOWN_SPIN,spin))*Math.min(.1,(now-drawn)/1000))%(2*Math.PI);
    drawn=now;
    ctx.clearRect(0,0,W,H);
    ctx.save();
    if (side===0) {ctx.translate(W,H);ctx.rotate(Math.PI);}
    ctx.drawImage(back,0,0,W,H);
    // Paddles on the table, then the puck, then a paddle holding the puck
    // under its rim, then lifted paddles, half seen-through, in the air.
    const scale=perMeter(world), x=at=>xOf(at,world), y=at=>yOf(at,world);
    const paddle=(p,i)=>disc(ctx,x(p[0]),y(p[1]),world.mallet*scale,i===0?C.red:C.blue,true);
    state.mallets.forEach((p,i)=>{ if (!p[2] && !p[3]) paddle(p,i); });
    disc(ctx,x(state.puck[0]),y(state.puck[1]),world.puck*scale,['#464a50','#292e34','#10161c'],false);
    spinDots(ctx,x(state.puck[0]),y(state.puck[1]),world.puck*scale,turned);
    state.mallets.forEach((p,i)=>{ if (p[3]) paddle(p,i); });
    ctx.globalAlpha=LIFTED;
    state.mallets.forEach((p,i)=>{ if (p[2]) paddle(p,i); });
    ctx.globalAlpha=1;
    ctx.restore();
  }
  const target=(clientX,clientY,side,world,above)=>pointOn(canvas.getBoundingClientRect(),clientX,clientY,side,world,above);
  // Whether a pointer is over the rink as drawn.
  const over=(clientX,clientY)=>onTable(canvas.getBoundingClientRect(),clientX,clientY);
  const moveBy=(aim,dx,dy,side,world)=>shift(canvas.getBoundingClientRect(),aim,dx,dy,side,world);
  return {render,target,over,moveBy};
}

// Where on the table, in meters, a press at (clientX, clientY) puts the
// paddle, for a rink drawn in `rect`. Each player sees their own end at the
// bottom. A finger's paddle sits `above` CSS pixels up the screen from it,
// toward the other player, so it shows past the fingertip; across the band
// twice that wide before the player's own end it eases back under the
// finger, so that end stays in reach.
export function pointOn(rect,clientX,clientY,side,world,above=0) {
  let [x,y,scale]=drawn(rect,clientX,clientY);
  const lift=above/scale;
  if (lift) y-=lift*Math.max(0,Math.min(1,(top+height-y)/(2*lift)));
  if (side===0) {x=W-x;y=H-y;}
  const boundary = (n,max) => Math.max(0,Math.min(n,max));
  return [boundary((x-left)/width*world.width,world.width),boundary((y-top)/height*world.height,world.height)];
}

// Where a move of (dx, dy) CSS pixels takes a paddle aimed at `aim`, in
// meters, for a rink drawn in `rect`: as far as a pointer moving over the
// rink would carry it, seen from the player's own end, and no farther than
// the paddle can go, its own half inside the walls, so a move back carries
// it back at once. Side 1 plays the south half.
export function shift(rect,aim,dx,dy,side,world) {
  const scale=Math.min(rect.width/W,rect.height/H), turn=side===0?-1:1, m=world.mallet, half=world.height/2;
  const clamp=(v,low,high)=>Math.max(low,Math.min(v,high));
  const x=clamp(aim[0]+turn*dx/scale/width*world.width,m,world.width-m), y=aim[1]+turn*dy/scale/height*world.height;
  return [x,side ? clamp(y,half+m,world.height-m) : clamp(y,m,half-m)];
}

// Whether (clientX, clientY) is over the rink drawn in `rect`, rails and all,
// rather than beside it.
export function onTable(rect,clientX,clientY) {
  const [x,y]=drawn(rect,clientX,clientY);
  return x>=0 && x<=W && y>=0 && y<=H;
}

// A point on the screen in the rink's drawing units, and their scale in CSS
// pixels: the rink keeps its shape, centered in `rect`.
function drawn(rect,clientX,clientY) {
  const scale=Math.min(rect.width/W,rect.height/H);
  return [(clientX-rect.left-(rect.width-W*scale)/2)/scale,(clientY-rect.top-(rect.height-H*scale)/2)/scale,scale];
}
