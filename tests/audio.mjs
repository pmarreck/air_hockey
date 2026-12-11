// The table's sounds in Chromium. Each sound, rendered offline, must be
// audible, stay below clipping and die away; hard hits must be louder than
// soft ones, and a hit on the left must sound from the left. In the game,
// sound must start with the player's first click and stop when turned off.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const chromium=await launchChromium();
try {
  const page=await chromium.page('',{width:1440,height:900,mobile:false});
  await page.navigate(url);
  await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",'startup');

  // Peak level and loudness of each channel, for a sound rendered offline.
  const rendered=await page.evaluate(`(async()=>{
    const {voices}=await import('./audio.mjs');

    const measure=async (sound,seconds=2)=>{
      const context=new OfflineAudioContext(2,44100*seconds,44100);
      voices(context).play(sound,0);
      const buffer=await context.startRendering();
      const channels=[0,1].map(n=>buffer.getChannelData(n));
      const peak=Math.max(...channels.map(c=>c.reduce((m,v)=>Math.max(m,Math.abs(v)),0)));
      const rms=channels.map(c=>Math.sqrt(c.reduce((s,v)=>s+v*v,0)/c.length));
      const tail=Math.max(...channels.map(c=>c.subarray(c.length-4410).reduce((m,v)=>Math.max(m,Math.abs(v)),0)));
      return {peak,rms,tail};
    };
    const middle=.5, out={};
    for (const kind of ['paddle','rail','post']) {
      out[kind]=await measure({kind,strength:6,across:middle});
      out[kind+'-soft']=await measure({kind,strength:.5,across:middle});
    }
    out.land=await measure({kind:'land',strength:1,across:middle});
    out.goal=await measure({kind:'goal',strength:1,across:middle});
    out.conceded=await measure({kind:'goal',strength:-1,across:middle});
    out.won=await measure({kind:'won',strength:1,across:middle},3);
    out.lost=await measure({kind:'lost',strength:1,across:middle},3);
    out.left=await measure({kind:'rail',strength:6,across:.04});
    out.right=await measure({kind:'rail',strength:6,across:.96});
    return out;
  })()`);
  for (const [name,{peak,tail}] of Object.entries(rendered)) {
    assert.ok(peak>.02,`${name} is audible: peak ${peak}`);
    assert.ok(peak<=1,`${name} does not clip: peak ${peak}`);
    assert.ok(tail<.001,`${name} dies away: ${tail} at the end`);
  }
  for (const kind of ['paddle','rail','post']) {
    assert.ok(rendered[kind].peak>2*rendered[kind+'-soft'].peak,`a hard ${kind} hit is louder than a soft one`);
  }
  assert.ok(rendered.left.rms[0]>2*rendered.left.rms[1] && rendered.right.rms[1]>2*rendered.right.rms[0],'hits sound from where they happen');

  // The blower spins down with the table's air: quieter and lower, and silent
  // with the air off. Measured over its second second, once it has settled.
  const blower=await page.evaluate(`(async()=>{
    const {voices,HUM}=await import('./audio.mjs');
    const out={};
    for (const air of [1,.3,0]) {
      const context=new OfflineAudioContext(1,88200,44100);
      voices(context).hum(HUM,air);
      const c=(await context.startRendering()).getChannelData(0).subarray(44100);
      let crossings=0;
      for (let i=1;i<c.length;i++) if ((c[i-1]<0)!==(c[i]<0)) crossings++;
      out[air]={rms:Math.sqrt(c.reduce((s,v)=>s+v*v,0)/c.length),crossings};
    }
    return out;
  })()`);
  assert.ok(blower[1].rms>.002,`the blower hums at full air: ${JSON.stringify(blower)}`);
  assert.ok(blower[.3].rms<.5*blower[1].rms && blower[.3].crossings<.8*blower[1].crossings,`and spins down quieter and lower: ${JSON.stringify(blower)}`);
  assert.ok(blower[0].rms<1e-5,`and is silent with the air off: ${JSON.stringify(blower)}`);

  // In the game: silent until the first click, then the puck is heard.
  // Safari's audio session, which Chromium lacks, stands in as a plain object.
  await page.evaluate("Object.defineProperty(navigator,'audioSession',{value:{type:'auto'},configurable:true})");
  await page.evaluate('new Promise(resolve=>setTimeout(resolve,1500))');
  assert.equal(await page.evaluate('document.documentElement.dataset.heard'),undefined,'no sound before the player touches the page');
  const box=await page.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  // The click starts practice, partway up the player's half: the paddle,
  // down where the click was, meets the serve coming down the middle.
  const [x,y]=[box.x+box.width/2,box.y+box.height*.62];
  for (const type of ['mousePressed','mouseReleased']) await page.cdp('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  await page.wait("Number(document.documentElement.dataset.heard)>0",'the puck is heard after a click',20000);
  assert.equal(await page.evaluate('navigator.audioSession.type'),'playback','sound plays through an iPhone\'s silent switch');
  // Turned off, the table goes quiet and stays quiet.
  assert.equal(await page.evaluate("document.getElementById('sound').getAttribute('aria-checked')"),'true');
  await page.evaluate("document.getElementById('sound').click()");
  await page.wait("document.getElementById('sound').getAttribute('aria-checked')==='false'",'sound off');
  const quiet=Number(await page.evaluate('document.documentElement.dataset.heard'));
  await page.evaluate('new Promise(resolve=>setTimeout(resolve,4000))');
  assert.equal(Number(await page.evaluate('document.documentElement.dataset.heard')),quiet,'nothing is heard while sound is off');
  assert.equal(await page.evaluate("localStorage.getItem('air-hockey-sound')"),'off','the choice is kept on this device');
  assert.equal(await page.evaluate('navigator.audioSession.type'),'auto','sound off gives the audio session back');
  // Opened again with sound on, the page is silent until the first press. A
  // first press on the sound switch, which says on, is for hearing the sound:
  // it lets the sound play rather than turning it off.
  await page.evaluate("localStorage.setItem('air-hockey-sound','on')");
  await page.navigate(url);
  await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled && document.getElementById('sound').getAttribute('aria-checked')==='true'",'reopened with sound on');
  await page.evaluate("Object.defineProperty(navigator,'audioSession',{value:{type:'auto'},configurable:true})");
  const sound=await page.evaluate("document.getElementById('sound').getBoundingClientRect().toJSON()");
  for (const type of ['mousePressed','mouseReleased']) await page.cdp('Input.dispatchMouseEvent',{type,x:sound.x+sound.width/2,y:sound.y+sound.height/2,button:'left',clickCount:1});
  for (const type of ['mousePressed','mouseReleased']) await page.cdp('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  await page.wait("Number(document.documentElement.dataset.heard)>0",'the puck is heard after a first press on the sound switch',20000);
  assert.deepEqual(await page.evaluate("[document.getElementById('sound').getAttribute('aria-checked'),localStorage.getItem('air-hockey-sound'),navigator.audioSession.type]"),['true','on','playback'],'sound stays on');
  assert.equal(await page.evaluate("document.getElementById('tap-sound').hidden"),true,'a click lets the sound start: nothing to tap');

  // An iPhone holds sound back from a drag on the table and lets it start
  // only from a quick tap. This phone stands in for one: its sound starts
  // only from a touch that ends on a button.
  const HELD=`{const resume=AudioContext.prototype.resume;
    AudioContext.prototype.resume=function(){const e=window.event;
      return e?.type==='touchend'&&e.target.closest?.('button')?resume.call(this):new Promise(()=>{});};}`;
  const phone=await chromium.page(HELD,{separate:true});
  await phone.navigate(url);
  await phone.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",'the phone opens the game');
  const touch=(type,[x,y]=[])=>phone.cdp('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
  const rink=await phone.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  const at=[rink.x+rink.width/2,rink.y+rink.height*.8];
  // A touch on the waiting table starts practice only as it lifts.
  await touch('touchStart',at);
  await phone.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  assert.ok(await phone.evaluate("document.getElementById('status').textContent.startsWith('Tap the table') && !document.getElementById('practice').hidden"),'nothing starts as the finger lands');
  await touch('touchMove',[at[0]+40,at[1]-30]);
  await touch('touchEnd');
  await phone.wait("!document.getElementById('pause').hidden && document.getElementById('practice').hidden",'practice starts as the finger lifts');
  // That touch was a drag, so the sound is still held back, and a button
  // over the far half of the table offers the tap that lets it play.
  await phone.wait("!document.getElementById('tap-sound').hidden",'the button to tap for sound');
  assert.equal(await phone.evaluate('document.documentElement.dataset.heard'),undefined,'nothing heard while held back');
  const button=await phone.evaluate("document.getElementById('tap-sound').getBoundingClientRect().toJSON()");
  assert.ok(button.top>=rink.y-1&&button.bottom<=rink.y+rink.height/2,'over the far half: '+JSON.stringify([button,rink]));
  await touch('touchStart',[button.x+button.width/2,button.y+button.height/2]);
  await touch('touchEnd');
  await phone.wait("document.getElementById('tap-sound').hidden",'the button goes once the sound may play');
  // The serve rolls down the middle of the player's half, its paddle lifted
  // with the finger. A finger set down behind it and drawn to the player's
  // end meets it: it strikes the puck, or catches and lets it go into the end.
  const [from,to]=[rink.height*.55,rink.height*.95].map(down=>[rink.x+rink.width/2,rink.y+down]);
  await touch('touchStart',from);
  for (let step=1; step<=10; step++) {
    await phone.evaluate('new Promise(r=>setTimeout(r,40))');
    await touch('touchMove',[from[0],from[1]+(to[1]-from[1])*step/10]);
  }
  await phone.evaluate('new Promise(r=>setTimeout(r,200))');
  await touch('touchEnd');
  await phone.wait("Number(document.documentElement.dataset.heard)>0",'heard after the tap',20000);
  assert.deepEqual(chromium.errors,[]);
  console.log('Chromium audio: each table sound is audible, unclipped and dies away, louder for harder hits and placed left to right, the blower spinning down with the air; the game is silent until the first click, then heard through an iPhone\'s silent switch, quiet once sound is turned off, and heard after a first press on the sound switch; on a phone that holds sound back from a drag, practice starts as the finger lifts and a button over the far half offers the tap that lets the sound play');
} finally {
  await chromium.close();
  await new Promise(done=>server.close(done));
}
