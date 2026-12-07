import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixture,replay} from './replay.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const home=await mkdtemp(join(tmpdir(),'air-hockey-browser-'));
// Nix's network namespace only exposes loopback. Use real loopback ICE and DTLS.
const child=spawn(process.env.CHROMIUM,['--headless=new','--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader',
  '--remote-debugging-pipe','--allow-loopback-in-peer-connection','--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows','--user-data-dir='+home,'about:blank'],{stdio:['ignore','ignore','pipe','pipe','pipe']});
const exited=once(child,'exit');
let stderr='';
child.stderr.setEncoding('utf8').on('data',part=>{stderr=(stderr+part).slice(-6000);});
const errors=[];
let chunks='', sequence=0;
const pending=new Map();
for (const stream of [child.stdio[3],child.stdio[4]]) stream.on('error',error=>failPending(error));
child.once('exit',(code,signal)=>failPending(new Error('Chromium exited '+(signal??code))));
function failPending(error){
  for(const waiter of pending.values()){clearTimeout(waiter.timeout);waiter.reject(new Error(error.message+'\n'+stderr));}
  pending.clear();
}
child.stdio[4].setEncoding('utf8');
child.stdio[4].on('data',chunk=>{
  chunks+=chunk;
  for(let index; (index=chunks.indexOf('\0'))!==-1;){
    const message=JSON.parse(chunks.slice(0,index));
    chunks=chunks.slice(index+1);
    const waiter=pending.get(message.id);
    if (waiter) {
      pending.delete(message.id);
      clearTimeout(waiter.timeout);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    }
    if (message.method==='Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description);
  }
});
function send(method,params={},sessionId) {
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('Chromium did not answer '+method));},20000);
    pending.set(id,{resolve,reject,timeout});
    child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
}
const until=async (read,accept,name)=>{
  const end=Date.now()+25000;
  let found;
  while(Date.now()<end) {
    found=await read();
    if(accept(found))return found;
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw new Error(name+' did not become ready. Last value: '+JSON.stringify(found));
};
async function browserPage() {
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const cdp=(method,params)=>send(method,params,sessionId);
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`
    const sendWire=RTCDataChannel.prototype.send;
    window.wire=[];window.ice=[];
    const Peer=window.RTCPeerConnection;
    window.RTCPeerConnection=class extends Peer {
      constructor(options){
        super(options);
        this.addEventListener('icegatheringstatechange',()=>window.ice.push(this.iceGatheringState));
        this.addEventListener('icecandidate',e=>window.ice.push(e.candidate?.type??'end'));
        this.addEventListener('icecandidateerror',e=>window.ice.push(e.errorCode));
      }
    };
    // A seeded generator, so the injected loss and jitter repeat run to run.
    let seed=20261207;
    const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
    RTCDataChannel.prototype.send=function(value){
      // Control messages are JSON; lockstep inputs are binary packets.
      const input=typeof value!=='string';
      if (input) window.wire.push({type:'input',channel:this.label,values:Array.from(new Float64Array(value))});
      else window.wire.push({...JSON.parse(value),channel:this.label});
      // An injected network: control messages arrive 15 ms late and in order;
      // input packets arrive 5 to 30 ms late, out of order, and one in ten is lost.
      if (input&&random()<.1) return;
      setTimeout(()=>{if(this.readyState==='open')sendWire.call(this,value);},input?5+random()*25:15);
    };
  `});
  const evaluate=async expression=>{
    const reply=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(reply.exceptionDetails)throw new Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
    return reply.result.value;
  };
  const wait=(expression,name)=>until(()=>evaluate(expression),Boolean,name);
  return {cdp,evaluate,wait,navigate:href=>cdp('Page.navigate',{url:href})};
}

try {
  const host=await browserPage(), guest=await browserPage();
  await host.navigate(url);
  await host.wait('document.documentElement?.dataset.ready','CoreMath startup');
  await host.wait('Boolean(navigator.serviceWorker.controller)','active offline worker');
  // The JavaScript reference and the shipped Roc core, both in Chromium's engine:
  // each must reproduce the recorded replay, and they must agree on every field
  // of a seeded random game, signed zeros included.
  const browserReplay=await host.evaluate(`(async()=>{
    const [{loadCore},{createPhysics,newMatch},{digest},{loadRocCore}]=await Promise.all([
      import('/core.mjs'),import('/physics.mjs'),import('/protocol.mjs'),import('/core-wasm.mjs')]);
    const replay=${replay.toString()}, fixture=${JSON.stringify(fixture)};
    const reference=createPhysics(await loadCore()), roc=await loadRocCore();
    let seed=1, expected=newMatch(), actual=newMatch(), targets=expected.mallets, mismatch=null;
    const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
    const fields=s=>[s.tick,...s.score,...s.puck,...s.mallets.flat()];
    for (let tick=0; tick<1200&&!mismatch; tick++) {
      if (random()<.1) targets=[[random()*1.22,random()*1.17],[random()*1.22,1.17+random()*1.17]];
      expected=reference.step(expected,targets); actual=roc.step(actual,targets);
      const e=fields(expected), a=fields(actual);
      if (e.some((x,i)=>!Object.is(x,a[i]))) mismatch={tick,expected:e,actual:a};
    }
    return {reference:replay(reference,newMatch(),digest,fixture),roc:replay(roc,newMatch(),digest,fixture),mismatch};
  })()`);
  assert.deepEqual(browserReplay.reference,fixture.checkpoints);
  assert.deepEqual(browserReplay.roc,fixture.checkpoints);
  assert.equal(browserReplay.mismatch,null);
  // Closing the lobby while a table opens abandons it for practice. The
  // dialog's own close event has to reach the Joy interface for this.
  await host.evaluate("document.getElementById('host').click()");
  await host.wait("document.getElementById('lobby')?.open && document.getElementById('mode').textContent==='Hosting'",'hosting lobby');
  await host.evaluate("document.querySelector('#lobby .close').click()");
  await host.wait("!document.getElementById('lobby').open && document.getElementById('mode').textContent==='Practice' && document.getElementById('status').textContent.startsWith('Drag')",'closed lobby returns to practice');
  await host.evaluate("document.getElementById('host').click()");
  const offered=await until(()=>host.evaluate(`({
    image: document.getElementById('qr').naturalWidth, src: document.getElementById('qr').getAttribute('src'),
    invite: document.getElementById('invite').value, ice: window.ice,
    status: document.getElementById('status').textContent, note: document.getElementById('lobby-note').textContent,
  })`),r=>r.image&&r.invite,'QR invite');
  const invite=offered.invite;
  assert.equal(new URL(invite).origin,url);
  // Escape abandons an opening table too, through the dialog's cancel event.
  await guest.navigate(url);
  await guest.wait('document.documentElement?.dataset.ready','guest startup');
  await guest.evaluate("document.getElementById('host').click()");
  await guest.wait("document.getElementById('lobby')?.open && document.getElementById('mode').textContent==='Hosting'",'guest hosting lobby');
  for (const type of ['keyDown','keyUp']) await guest.cdp('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await guest.wait("!document.getElementById('lobby').open && document.getElementById('mode').textContent==='Practice'",'escape returns to practice');
  await guest.navigate(invite);
  await guest.wait("document.getElementById('lobby')?.open && !document.getElementById('install-invite').hidden",'invite install path');
  assert.equal(await guest.evaluate("document.getElementById('invite').value"),invite);
  await guest.evaluate("document.getElementById('connect').click()");
  await Promise.all([host.wait("document.getElementById('status').textContent.startsWith('Connected')",'host connection'),
    guest.wait("document.getElementById('status').textContent.startsWith('Connected')",'guest connection')]);
  await host.wait("document.getElementById('status').dataset.route==='host/host'",'direct ICE pair');
  const box=await guest.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.left+box.width*.36,y:box.top+box.height*.8}]});
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.left+box.width*.57,y:box.top+box.height*.69}]});
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  // The guest's input packets carry its touch: targets other than its start, in
  // tenths of a millimeter, after the nine header values.
  await guest.wait(`window.wire.some(p=>p.type==='input'&&p.values.slice(9).some((v,i)=>v!==(i%2?3400:6100)))`,'guest touch inputs');
  // Chrome only animates the foreground tab; the lockstep pump runs on a timer.
  await host.cdp('Page.bringToFront');
  const started=await host.evaluate(`window.wire.find(p=>p.type==='start')`);
  assert.ok(started.delay>=1&&started.delay<=12,JSON.stringify(started));
  const checks=page=>page.evaluate(`Object.fromEntries(window.wire.filter(p=>p.type==='input'&&p.values[3]>0).map(p=>[p.values[3],p.values[4]]))`);
  await host.wait(`window.wire.some(p=>p.type==='input'&&p.values[3]>=120)`,'host checksum checkpoints');
  await guest.wait(`window.wire.some(p=>p.type==='input'&&p.values[3]>=120)`,'guest checksum checkpoints');
  const [hostChecks,guestChecks]=[await checks(host),await checks(guest)];
  const shared=Object.keys(hostChecks).filter(tick=>tick in guestChecks);
  assert.ok(shared.length>=2,JSON.stringify({hostChecks,guestChecks}));
  for (const tick of shared) assert.equal(guestChecks[tick],hostChecks[tick],'checksum at tick '+tick);
  for (const page of [host,guest]) {
    assert.equal(await page.evaluate(`window.wire.some(p=>p.type==='repair'||p.type==='snapshot')`),false);
  }
  assert.ok(box.bottom<844&&box.width>270);
  const footerBottom=await guest.evaluate("document.querySelector('footer').getBoundingClientRect().bottom");
  assert.ok(footerBottom<=844,'connection status fits below the table');
  await guest.cdp('Page.bringToFront');
  await guest.evaluate('new Promise(requestAnimationFrame)');
  const sample=await guest.evaluate("(function(){const c=document.getElementById('table').getContext('2d');return [130,37].map(x=>Array.from(c.getImageData(x,430,1,1).data));})()");
  assert.ok(sample[0][0]>170&&sample[0][3]===255&&sample[1][0]<150&&sample[1][3]===255,JSON.stringify(sample));
  if(process.env.AH_BROWSER_SCREENSHOT) {
    const image=await guest.cdp('Page.captureScreenshot',{format:'png'});
    await writeFile(process.env.AH_BROWSER_SCREENSHOT,Buffer.from(image.data,'base64'));
  }
  await guest.wait('Boolean(navigator.serviceWorker.controller)','guest offline launcher');
  await guest.cdp('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await guest.navigate(url);
  await guest.wait("document.documentElement?.dataset.ready && document.getElementById('mode').textContent==='Practice'",'offline practice');
  assert.deepEqual(errors,[]);
  console.log('Chromium: mobile layout, QR install landing, two WebRTC peers in lockstep over injected delay and loss with matching checksums, touch, and offline practice');
} finally {
  await send('Browser.close').catch(()=>{});
  await exited;
  await new Promise(resolve=>server.close(resolve));
  await rm(home,{recursive:true,force:true});
}
