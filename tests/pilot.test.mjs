import assert from 'node:assert/strict';
import {once} from 'node:events';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {newCore, tableOf} from './site.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const website=join(root,'web'), asset=name=>pathToFileURL(join(website,name));
const [{build},{makeServer}]=
  await Promise.all([import(asset('build-info.mjs')),import(pathToFileURL(join(root,'server.mjs')))]);
// The shipped Roc core, the game's simulation.
const physics=newCore(), newMatch=()=>physics.newMatch(), TABLE=tableOf(newMatch().world), idle=newMatch().mallets;

const advance=(s,n,targets=idle)=>{
  for(let i=0;i<n;i++)s=physics.step(s,targets);
  return s;
};

// Mallets parked by the west rail, out of the puck's way down the middle.
const parked=[[.15,.34],[.15,2.0]];
const speed=s=>Math.hypot(s.puck[2],s.puck[3]);

test('a hard shot loses most of its pace crossing the table, while a slow puck glides on',()=>{
  // Table friction takes 0.36 of the speed per second and air drag 0.6 of it
  // per meter, so a 12 m/s shot is down to about 3.8 m/s after 1.75 m:
  // v(x) = (v0 + 0.36/0.6) exp(-0.6 x) - 0.36/0.6. Without air drag it
  // would still be doing over 11 m/s.
  let shot={...newMatch(),puck:[.61,.25,0,12,0],mallets:parked}, ticks=0;
  while (shot.puck[1]<2&&ticks<240) { shot=physics.step(shot,parked); ticks++; }
  assert.ok(speed(shot)>3.4&&speed(shot)<4.2,'hard shot arrives at '+speed(shot));
  assert.ok(ticks>=30,'and takes a quarter second or more: '+ticks+' ticks');
  // A 0.5 m/s puck keeps over half its speed through a full second.
  const glide=advance({...newMatch(),puck:[.61,.6,0,.5,0],mallets:parked},120,parked);
  assert.ok(speed(glide)>.26&&speed(glide)<.3,'slow puck after a second: '+speed(glide));
});

test('puck rebounds from rails without adding energy',()=>{
  const bounced=advance({...newMatch(),puck:[.07,1.17,-8,.6,0]},4);
  assert.ok(bounced.puck[0]>TABLE.puck&&bounced.puck[2]>4&&bounced.puck[2]<8,JSON.stringify(bounced.puck));
  assert.notEqual(bounced.puck[4],0);
});

test('a glancing paddle strike spins the puck, and spin bends its next rail bounce',()=>{
  // A paddle crossing a resting puck at an angle: friction where the two
  // surfaces slide past each other sets the puck spinning.
  let struck={...newMatch(),puck:[.61,1.6,0,0,0],mallets:[[.61,.34],[.5,1.95]]}, spin=0;
  for (let i=0;i<40;i++) {
    struck=physics.step(struck,[[.61,.34],[.8,1.3]]);
    if (Math.abs(struck.puck[4])>Math.abs(spin)) spin=struck.puck[4];
  }
  // Measured at the rim, so the bound holds for any puck size.
  assert.ok(Math.abs(spin)*TABLE.puck>1.1,'rim speed after a glancing strike: '+Math.abs(spin)*TABLE.puck+' m/s');
  // The same straight-on rail bounce with no spin, and with spin either way:
  // the spinning puck grips the rail and leaves it sideways.
  const bounce=w=>advance({...newMatch(),puck:[.2,1.17,-4,0,w],mallets:parked},12,parked).puck;
  const [left,none,right]=[bounce(-100),bounce(0),bounce(100)];
  assert.equal(none[3],0);
  assert.ok(left[3]<-.5&&right[3]>.5,'sideways speeds '+left[3]+' and '+right[3]);
  assert.ok(left[2]>2.5&&right[2]>2.5,'both still leave the rail');
});

test('moving mallets strike at plausible speed and remain on their own side',()=>{
  let s={...newMatch(),puck:[.61,1.78,0,0,0]};
  s=advance(s,5,[[.61,2.12],[.61,.8]]);
  assert.ok(s.puck[1]<1.55&&s.puck[3]<-6,'struck: '+s.puck);
  // Both paddles then close on the middle line, leaving no room between them:
  // squeezed there, the puck is held, not driven to its top speed.
  s=advance(s,9,[[.61,2.12],[.61,.8]]);
  assert.ok(s.mallets[0][1]<=TABLE.middleY-TABLE.mallet&&s.mallets[1][1]>=TABLE.middleY+TABLE.mallet);
  assert.ok(Math.hypot(s.puck[2],s.puck[3])<1,'held between the paddles: '+s.puck);
});

test('a slowly moving mallet hits with its actual speed, whatever the contact timing',()=>{
  // Regression: the striker finished each tick's move in its first substep, so
  // a gentle block hit at several times the hand's speed when contact fell in
  // that substep, and as if stationary otherwise.
  const rebounds=[];
  for (let i=0;i<16;i++) {
    let s={...newMatch(),puck:[.61,1.6+i*.025/16,0,3,0]}, t=0;
    while (s.puck[3]>0&&t<120) {
      t++;
      s=physics.step(s,[idle[0],[.61,idle[1][1]-.3*t/120]]);
    }
    rebounds.push(Math.hypot(s.puck[2],s.puck[3]));
  }
  // The 3 m/s puck slows to about 2.5 m/s over the quarter meter to the
  // mallet. Meeting the mallet advancing at 0.3 m/s with restitution 0.91,
  // it leaves at about 0.91 * (2.5 + 0.3) + 0.3 = 2.85 m/s. The bug gave
  // several times that, or 0.91 * 2.5 = 2.3 m/s as if the mallet stood still.
  assert.ok(rebounds.every(speed=>speed>2.75&&speed<2.95),rebounds.map(v=>v.toFixed(2)).join(' '));
});

test('the practice opponent clears a resting puck from anywhere on its half',()=>{
  // Regression: the opponent only chased a puck moving toward its own goal,
  // so a puck that came to rest on its half stayed there for good.
  const home=idle[1], failures=[];
  for (const start of [[.61,.34],[.61,1.1],[.15,.6],[1.07,.9]])
    for (const x of [.05,.2,.4,.61,.8,1,1.17])
      for (const y of [.1,.25,.4,.55,.7,.85,1,1.12]) {
        if (Math.hypot(x-start[0],y-start[1])<TABLE.puck+TABLE.mallet) continue;
        let s={...newMatch(),puck:[x,y,0,0,0],mallets:[start,home]}, ticks=0;
        // Five simulated seconds, inside the seven-second rule for a puck on one half.
        while (s.puck[1]<TABLE.middleY&&s.score[1]===0&&ticks<600) {
          s=physics.step(s,[physics.bot(s),home]);
          ticks++;
        }
        if (s.score[1]!==0) failures.push(`own goal from ${x},${y} with the opponent at ${start}`);
        else if (s.puck[1]<TABLE.middleY) failures.push(`stuck at ${x},${y} with the opponent at ${start}`);
      }
  assert.deepEqual(failures,[]);
});

test('fast shots score once only through the mouth, while a near-post shot deflects',()=>{
  // Mallets parked out of the shots' way.
  const kick=x=>advance({...newMatch(),puck:[x,.18,0,-16,0],mallets:[[.95,.6],[.61,2]]},6);
  assert.deepEqual(kick(.61).score,[0,1]);
  // Wide of the mouth, and just inside the post, where the puck hits it.
  const wideOfPost=TABLE.leftPost-.09, onPost=TABLE.leftPost+.007;
  assert.deepEqual(kick(wideOfPost).score,[0,0]);
  assert.deepEqual(kick(onPost).score,[0,0]);
  assert.ok(kick(onPost).puck[3]>0);
  const opposite=advance({...newMatch(),puck:[.61,2.24,0,16,0]},4);
  assert.deepEqual(opposite.score,[1,0]);
  const won=advance({...newMatch(),score:[6,2],puck:[.61,2.24,0,16,0]},4);
  assert.deepEqual(won.score,[7,2]);
  // A won match stands still while its clock runs on.
  assert.deepEqual(advance(won,30),{...won,tick:won.tick+30});
});

test('the packaged server serves the site with its content types, and no pairing service',async t=>{
  const server=await makeServer({root:website});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const req=(path,opts)=>fetch(base+path,opts);
  const type=async path=>(await req(path,{method:'HEAD'})).headers.get('content-type');
  assert.match(build.provider,/^core-math-wasm\/sha256:[0-9a-f]{64}$/);
  assert.equal(await type('/core-math.wasm'),'application/wasm');
  assert.equal(await type('/vendor/jsQR.js'),'text/javascript; charset=utf-8');
  assert.equal(await type('/vendor/qrcode.mjs'),'text/javascript; charset=utf-8');
  assert.equal(await type('/licenses/jsqr/LICENSE'),'text/plain; charset=utf-8');
  assert.equal(await type('/licenses/qrcode-generator/LICENSE'),'text/plain; charset=utf-8');
  // Players pair by exchanging codes; nothing answers at the old pairing service.
  assert.equal((await req('/api/rooms',{method:'POST',body:'{}'})).status,404);
  const manifest=await (await req('/app.webmanifest')).json();
  assert.equal(manifest.display,'standalone');
  // Icon paths are relative to the manifest, so the site works under any path.
  const icon=src=>new URL(src,base+'/app.webmanifest').href;
  for (const [url,size] of [...manifest.icons.map(entry=>[icon(entry.src),Number(entry.sizes.split('x')[0])]),[icon('icons/apple-touch-icon.png'),180]]) {
    const png=new DataView(await (await fetch(url)).arrayBuffer());
    assert.deepEqual([png.getUint32(16),png.getUint32(20)],[size,size]);
  }
});
