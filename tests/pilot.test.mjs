import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {fixture,replay} from './replay.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const website=join(root,'web'), asset=name=>pathToFileURL(join(website,name));
const [{compileCore,provider},{newMatch,createPhysics,TABLE},{hostMatch,guestMatch,digest,dialect},{makeServer,matchmaker}]=
  await Promise.all([import(asset('core.mjs')),import(asset('physics.mjs')),import(asset('protocol.mjs')),
    import(pathToFileURL(join(root,'server.mjs')))]);
const module=new WebAssembly.Module(await readFile(asset('core-math.wasm')));
const physics=createPhysics(compileCore(module)), idle=newMatch().mallets;

const advance=(s,n,targets=idle)=>{
  for(let i=0;i<n;i++)s=physics.step(s,targets);
  return s;
};

test('puck glides, loses some speed and rebounds from rails without adding energy',()=>{
  const glide=advance({...newMatch(),puck:[.61,1.17,1,0,0]},18);
  assert.ok(glide.puck[0]>.75&&glide.puck[2]>.90&&glide.puck[2]<1);
  const bounced=advance({...newMatch(),puck:[.07,1.17,-8,.6,0]},4);
  assert.ok(bounced.puck[0]>TABLE.puck&&bounced.puck[2]>6&&bounced.puck[2]<8);
  assert.notEqual(bounced.puck[4],0);
});

test('moving mallets strike at plausible speed and remain on their own side',()=>{
  let s={...newMatch(),puck:[.61,1.78,0,0,0]};
  s=advance(s,14,[[.61,2.12],[.61,.8]]);
  assert.ok(s.puck[1]<1.55&&s.puck[3]<-6);
  assert.ok(s.mallets[0][1]<=TABLE.middleY-TABLE.mallet&&s.mallets[1][1]>=TABLE.middleY+TABLE.mallet);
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
  // A 3 m/s puck meeting a mallet advancing at 0.3 m/s with restitution 0.91 leaves at about 3.3 m/s.
  assert.ok(rebounds.every(speed=>speed>3.1&&speed<3.5),rebounds.map(v=>v.toFixed(2)).join(' '));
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
  const kick=x=>advance({...newMatch(),puck:[x,.18,0,-16,0]},6);
  assert.deepEqual(kick(.61).score,[0,1]);
  assert.deepEqual(kick(.365).score,[0,0]);
  assert.deepEqual(kick(.462).score,[0,0]);
  assert.ok(kick(.462).puck[3]>0);
  const opposite=advance({...newMatch(),puck:[.61,2.24,0,16,0]},4);
  assert.deepEqual(opposite.score,[1,0]);
  const won=advance({...newMatch(),score:[6,2],puck:[.61,2.24,0,16,0]},4);
  assert.deepEqual(won.score,[7,2]);
  assert.deepEqual(advance(won,30),won);
});

test('versioned replay checkpoints match the recorded game state',()=>{
  assert.deepEqual(replay(physics,newMatch(),digest,fixture),fixture.checkpoints);
});

test('authoritative input replay matches byte checksums and repairs deliberate divergence',()=>{
  const outgoing=[],incoming=[];
  const received=[];
  let alpha,beta,changeOver=false;
  const guestPhysics={step(s,targets){
    const next=physics.step(s,targets);
    if (!changeOver || next.tick!==122)return next;
    return {...next,puck:[...next.puck.slice(0,4),14]};
  }};
  const host=hostMatch(physics,message=>outgoing.push(message),s=>{alpha=s;});
  const guest=guestMatch(guestPhysics,message=>incoming.push(message),s=>{beta=s;received.push(s.tick);});
  const deliver=()=>{
    while(outgoing.length)assert.equal(guest.receive(outgoing.shift()),true);
    while(incoming.length)assert.equal(host.receive(incoming.shift()),true);
  };
  host.start();guest.start();deliver();
  assert.equal(outgoing[0].type,'snapshot');deliver();
  assert.equal(guest.receive({type:'hello',version:'old'}),false);
  assert.equal(guest.receive({type:'hello',version:dialect}),true);
  let checkpoints=0;
  for(let n=1;n<=360;n++){
    guest.aim([n%90<45?.33:.87,.72]);deliver();
    host.step([n%44<22?.4:.81,1.66]);
    for(const packet of outgoing) {
      assert.equal(packet.type,'ticks');
      assert.equal('frame' in packet,false);
      if(packet.digest)checkpoints++;
    }
    if(n===120)changeOver=true;
    deliver();
    if(n===240) {
      assert.equal(outgoing[0]?.type,'snapshot');
      deliver();
    }
  }
  assert.equal(checkpoints,3);
  assert.equal(digest(alpha),digest(beta));
  assert.equal(received.at(-1),360);
  assert.ok(outgoing.length===0&&incoming.length===0);
});

test('QR invite, host access, expiration and artifact content types use the packaged server',async t=>{
  let time=0;
  const server=await makeServer({root:website,rooms:matchmaker({now:()=>time})});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const req=(path,opts)=>fetch(base+path,opts);
  const fake=type=>({method:'POST',body:JSON.stringify({type,sdp:'v=0\r\n'})});
  const request=await req('/api/rooms',fake('offer'));
  assert.equal(request.status,201);
  const {room,host,invite}=await request.json(), endpoint='/api/rooms/'+room;
  assert.equal(invite,base+'/?join='+room);
  assert.equal((await req(endpoint+'/offer')).status,200);
  const image=await req(endpoint+'/qr');
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.deepEqual([...new Uint8Array(await image.arrayBuffer()).slice(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal((await req(endpoint+'/answer')).status,403);
  assert.equal((await req(endpoint+'/answer',fake('answer'))).status,201);
  assert.equal((await req(endpoint+'/answer',fake('answer'))).status,409);
  assert.equal((await (await req(endpoint+'/answer',{headers:{Authorization:'Bearer '+host}})).json()).type,'answer');
  time=15*60_000;
  assert.equal((await req(endpoint+'/offer')).status,404);
  assert.match(provider,/^core-math-wasm\/sha256:[0-9a-f]{64}$/);
  assert.equal((await req('/core-math.wasm',{method:'HEAD'})).headers.get('content-type'),'application/wasm');
  const manifest=await (await req('/app.webmanifest')).json();
  assert.equal(manifest.display,'standalone');
  for (const [url,size] of [...manifest.icons.map(icon=>[icon.src,Number(icon.sizes.split('x')[0])]),['/icons/apple-touch-icon.png',180]]) {
    const png=new DataView(await (await req(url)).arrayBuffer());
    assert.deepEqual([png.getUint32(16),png.getUint32(20)],[size,size]);
  }
});
