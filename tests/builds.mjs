// Players on different builds. A host whose guest runs an older game says
// whose game is out of date, and keeps saying so after the guest gives up
// and the connection drops, rather than a connection message that hides why
// the pairing ended.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium,until} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const chromium=await launchChromium({flags:['--allow-loopback-in-peer-connection']}), {errors}=chromium;
// Every state each page's connection reaches.
const states=`window.states=[];
  const Peer=window.RTCPeerConnection;
  window.RTCPeerConnection=class extends Peer {
    constructor(options){super(options);this.addEventListener('connectionstatechange',()=>window.states.push(this.connectionState));}
  };`;
// The guest's hello is an older build's, one too old to name itself.
const older=`const send=RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send=function(value){
    if (typeof value==='string' && JSON.parse(value).type==='hello') value=JSON.stringify({type:'hello',version:'air-hockey/1'});
    return send.call(this,value);
  };`;
const told=/^The other player's game is out of date \(an older build; yours is [^)]+\)\. Ask them/;
const shows=`[document.getElementById('lobby-note').textContent,document.getElementById('status').textContent]`;

try {
  const host=await chromium.page(states), guest=await chromium.page(states+older,{separate:true});
  await host.navigate(url);
  await host.wait('document.documentElement?.dataset.ready','host startup');
  await host.evaluate("document.getElementById('host').click()");
  const invite=await until(()=>host.evaluate("document.getElementById('qr').naturalWidth && document.getElementById('invite').value"),Boolean,'invite');
  await guest.navigate(invite);
  await guest.wait("document.getElementById('lobby')?.open && !document.getElementById('connect').hidden",'invite landing');
  await guest.evaluate("document.getElementById('connect').click()");
  const reply=await until(()=>guest.evaluate("document.getElementById('lobby-title').textContent==='Show your reply' && document.getElementById('invite').value"),Boolean,'guest reply');
  await host.evaluate(`(()=>{const field=document.getElementById('code');field.value=${JSON.stringify(reply)};field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('connect').click();})()`);
  await until(()=>host.evaluate(shows),texts=>texts.every(text=>told.test(text)),'the host says whose game is out of date');
  // The guest's player gives up and practices; the host's connection drops.
  await guest.evaluate("document.querySelector('#lobby .close').click()");
  await host.wait("window.states.includes('disconnected')",'the dropped connection',30000);
  const after=await host.evaluate(shows);
  assert.ok(after.every(text=>told.test(text)),'still says why, after the connection drops: '+JSON.stringify(after));
  assert.equal(await host.evaluate("document.getElementById('lobby').open"),true);
  assert.deepEqual(errors,[]);
  console.log('Chromium: a host paired with an older build says whose game is out of date, and still does after the connection drops');
} finally {
  await chromium.close();
  server.close();
}
