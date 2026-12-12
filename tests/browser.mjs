import assert from 'node:assert/strict';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium,until} from './chromium.mjs';
import {fixture,replay} from './replay.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
// Nix's network namespace only exposes loopback. Use real loopback ICE and DTLS.
const chromium=await launchChromium({flags:['--allow-loopback-in-peer-connection']}), {errors}=chromium;
const browserPage=options=>chromium.page(`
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
  `,options);

try {
  // Two phones: the guest has storage and an offline worker of its own.
  const host=await browserPage(), guest=await browserPage({separate:true});
  await host.navigate(url);
  await host.wait('document.documentElement?.dataset.ready','CoreMath startup');
  await host.wait('Boolean(navigator.serviceWorker.controller)','active offline worker');
  // The shipped Roc core, as the page loads it in Chromium's engine,
  // reproduces the recorded replay.
  const browserReplay=await host.evaluate(`(async()=>{
    const [{digest},{loadRocCore}]=await Promise.all([
      import('/protocol.mjs'),import('/core-wasm.mjs')]);
    const replay=${replay.toString()}, fixture=${JSON.stringify(fixture)};
    const core=await loadRocCore();
    return replay(core,core.newMatch(),digest,fixture);
  })()`);
  assert.deepEqual(browserReplay,fixture.checkpoints);
  // Closing the lobby while a table opens abandons it for practice. The
  // dialog's own close event has to reach the Joy interface for this.
  await host.evaluate("document.getElementById('host').click()");
  await host.wait("document.getElementById('lobby')?.open && document.getElementById('red-label').textContent==='GUEST'",'hosting lobby');
  await host.evaluate("document.querySelector('#lobby .close').click()");
  await host.wait("!document.getElementById('lobby').open && document.getElementById('red-label').textContent==='“HI”' && document.getElementById('status').textContent.startsWith('Tap the table')",'closed lobby returns to practice, waiting for a tap');
  // The host's saved settings were edited by hand, far out of range: the
  // table plays them held to their ranges, first to 21, and hosting sends
  // those. Look inside turns the table over to its settings, between games.
  const slide=(key,value)=>`(s=>{s.value='${value}';s.dispatchEvent(new Event('input',{bubbles:true}));})(document.getElementById('setting-${key}'))`;
  const reads=key=>`document.querySelector('label[for=setting-${key}] output').textContent`;
  await host.evaluate("localStorage.setItem('air-hockey-settings','[100000000]')");
  await host.navigate(url);
  await host.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",'the host reloads');
  await host.evaluate("document.getElementById('look-inside').click()");
  await host.wait(`document.documentElement.dataset.inside==='open' && ${reads('winning_score')}==='21'`,'the host looks inside: first to 21');
  await host.evaluate("document.getElementById('inside-back').click()");
  await host.wait("document.documentElement.dataset.inside==='closed'",'back to the table');
  await host.evaluate("document.getElementById('host').click()");
  const offered=await until(()=>host.evaluate(`({
    image: document.getElementById('qr').naturalWidth, src: document.getElementById('qr').getAttribute('src'),
    invite: document.getElementById('invite').value, ice: window.ice,
    status: document.getElementById('status').textContent, note: document.getElementById('lobby-note').textContent,
  })`),r=>r.image&&r.invite,'QR invite');
  const invite=offered.invite;
  assert.equal(new URL(invite).origin,url);
  assert.match(new URL(invite).hash,/^#o=[A-Za-z0-9_-]{60,}$/,'the invite carries the host\'s code');
  assert.match(offered.src,/^data:image\/svg\+xml,/,'the QR code is drawn in the page, with no server');
  // Escape abandons an opening table too, through the dialog's cancel event.
  await guest.navigate(url);
  await guest.wait('document.documentElement?.dataset.ready','guest startup');
  await guest.evaluate("document.getElementById('host').click()");
  await guest.wait("document.getElementById('lobby')?.open && document.getElementById('red-label').textContent==='GUEST'",'guest hosting lobby');
  for (const type of ['keyDown','keyUp']) await guest.cdp('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await guest.wait("!document.getElementById('lobby').open && document.getElementById('red-label').textContent==='“HI”'",'escape returns to practice');
  // In practice, the close button closes a lobby opened there, as Join and
  // Install's help open it.
  await guest.evaluate("document.getElementById('join').click()");
  await guest.wait("document.getElementById('lobby')?.open && document.getElementById('lobby-title').textContent==='Join a game'",'join lobby');
  await guest.evaluate("document.querySelector('#lobby .close').click()");
  await guest.wait("!document.getElementById('lobby').open",'the close button closes the join lobby');
  // Opened fresh, as a link from the camera app opens.
  await guest.navigate('about:blank');
  await guest.navigate(invite);
  await guest.wait("document.getElementById('lobby')?.open && !document.getElementById('install-invite').hidden",'invite install path');
  assert.equal(await guest.evaluate("document.getElementById('code').value"),invite);
  assert.equal(await guest.evaluate('location.hash'),'','the invite leaves the address once read');
  await guest.evaluate("document.getElementById('connect').click()");
  // The guest shows its reply; the host pastes it.
  const reply=await until(()=>guest.evaluate("document.getElementById('lobby-title').textContent==='Show your reply' && document.getElementById('qr').naturalWidth && document.getElementById('invite').value"),Boolean,'guest reply');
  assert.match(new URL(reply).hash,/^#a=[A-Za-z0-9_-]{60,}$/);
  await host.evaluate(`(()=>{const field=document.getElementById('code');field.value=${JSON.stringify(reply)};field.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('connect').click();})()`);
  await Promise.all([host.wait("document.getElementById('status').textContent.startsWith('Connected')",'host connection'),
    guest.wait("document.getElementById('status').textContent.startsWith('Connected')",'guest connection')]);
  await host.wait("document.getElementById('status').dataset.route==='host/host'",'direct ICE pair');
  // Each page says hello once, though a guest's channels are open by the
  // time it gets them: a second hello came with a pump timer nothing stopped.
  for (const page of [host,guest]) assert.equal(await page.evaluate("window.wire.filter(p=>p.type==='hello').length"),1,'one hello from each page');
  // The guest's input packets carry its touch: targets other than its start,
  // in tenths of a millimeter, after the ten header values.
  const touched=`window.wire.some(p=>p.type==='input'&&p.values.slice(10).some((v,i)=>i%3<2&&v!==(i%3?3400:6100)))`;
  await guest.wait(`window.wire.some(p=>p.type==='input'&&p.values.length>10)`,'guest inputs');
  assert.equal(await guest.evaluate(touched),false,'no touch yet');
  const box=await guest.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  // Each move of the touch, with the table's place on the screen as it moved.
  await guest.evaluate("window.moves=[];(t=>t.addEventListener('pointermove',e=>moves.push([t.getBoundingClientRect().toJSON(),e.clientX,e.clientY,e.pointerType])))(document.getElementById('table'))");
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.left+box.width*.36,y:box.top+box.height*.8}]});
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.left+box.width*.57,y:box.top+box.height*.69}]});
  await guest.cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await guest.wait(touched,'guest touch inputs');
  // A finger's paddle sits 36 CSS pixels up the screen from it, toward the
  // host, so it shows past the fingertip: the guest aims there, lifted once
  // the finger is up, in tenths of a millimeter.
  const aimed=await guest.evaluate(`import('/table.mjs').then(({pointOn})=>{const [rect,x,y,type]=moves.at(-1);return [type,...[0,36].map(above=>pointOn(rect,x,y,0,{width:1.22,height:2.34},above).map(v=>Math.round(v*10000)).join())];})`);
  assert.equal(aimed[0],'touch');
  assert.notEqual(aimed[1],aimed[2],'the finger\'s lift moves the aim');
  await guest.wait(`window.wire.filter(p=>p.type==='input'&&p.values.length>10).at(-1).values.slice(-3).join()==='${aimed[2]},1'`,'the guest aims above its finger');
  // A mouse steers by hovering, with no press, its paddle on the table where
  // it points, and holding its button lifts the paddle. The press takes the
  // mouse: while held, the paddle moves as far as the mouse does (see shift
  // in web/table.mjs), and it comes down where it is when the button comes
  // up.
  const newest=mark=>`window.wire.slice(${mark}).filter(p=>p.type==='input'&&p.values.length>10).map(p=>p.values.slice(-3).join())`;
  const mouse={x:box.left+box.width*.3,y:box.top+box.height*.85};
  await guest.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',...mouse});
  const [kind,hovered,moved]=await guest.evaluate(`import('/table.mjs').then(({pointOn,shift})=>{
    const [rect,x,y,type]=moves.at(-1), world={width:1.22,height:2.34,mallet:.101}, aim=pointOn(rect,x,y,0,world);
    return [type,...[aim,shift(rect,aim,40,0,0,world)].map(at=>at.map(v=>Math.round(v*10000)).join())];
  })`);
  assert.equal(kind,'mouse');
  await guest.wait(`${newest(0)}.at(-1)==='${hovered},0'`,'the guest steers by hovering, its paddle on the table');
  let mark=await guest.evaluate('window.wire.length');
  await guest.cdp('Input.dispatchMouseEvent',{type:'mousePressed',...mouse,button:'left',clickCount:1});
  await guest.wait(`document.pointerLockElement?.id==='table' && ${newest(mark)}.at(-1)==='${hovered},1'`,'the press lifts the paddle and takes the mouse');
  // A move of 40 CSS pixels to the right, held, as the mouse reports it.
  await guest.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:mouse.x+40,y:mouse.y,button:'left',buttons:1});
  await guest.wait(`${newest(mark)}.at(-1)==='${moved},1'`,'the taken mouse moves the lifted paddle as far as it moves');
  mark=await guest.evaluate('window.wire.length');
  await guest.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:mouse.x+40,y:mouse.y,button:'left',clickCount:1});
  await guest.wait(`${newest(mark)}.at(-1)==='${moved},0'`,'and the release sets it down there');
  // Chrome only animates the foreground tab; the lockstep pump runs on a timer.
  await host.cdp('Page.bringToFront');
  const started=await host.evaluate(`window.wire.find(p=>p.type==='start')`);
  assert.ok(started.delay>=1&&started.delay<=12,JSON.stringify(started));
  // The guest plays the host's table, sees it read-only, and keeps its own.
  assert.equal(started.settings[0],21,'the host sends its settings: '+JSON.stringify(started.settings));
  await guest.wait("(s=>s.value==='21'&&s.disabled)(document.getElementById('setting-winning_score'))",'the guest sees the host\'s table, read-only');
  assert.equal(await guest.evaluate("JSON.parse(localStorage.getItem('air-hockey-settings'))[0]"),7,'the guest keeps its own settings, first to 7');
  // Each match's checksums, by tick: the tenth header value numbers the match.
  const checks=(page,match=1)=>page.evaluate(`Object.fromEntries(window.wire.filter(p=>p.type==='input'&&p.values[9]===${match}&&p.values[3]>0).map(p=>[p.values[3],p.values[4]]))`);
  await host.wait(`window.wire.some(p=>p.type==='input'&&p.values[3]>=120)`,'host checksum checkpoints');
  await guest.wait(`window.wire.some(p=>p.type==='input'&&p.values[3]>=120)`,'guest checksum checkpoints');
  const [hostChecks,guestChecks]=[await checks(host),await checks(guest)];
  const shared=Object.keys(hostChecks).filter(tick=>tick in guestChecks);
  assert.ok(shared.length>=2,JSON.stringify({hostChecks,guestChecks}));
  for (const tick of shared) assert.equal(guestChecks[tick],hostChecks[tick],'checksum at tick '+tick);
  for (const page of [host,guest]) {
    assert.equal(await page.evaluate(`window.wire.some(p=>p.type==='repair'||p.type==='snapshot')`),false);
  }
  // Either player pauses the match for both, and either resumes it. The tick
  // each input packet was sent at stands still while paused.
  const sentTick="window.wire.filter(p=>p.type==='input').at(-1).values[5]";
  await guest.evaluate("document.getElementById('pause').click()");
  await host.wait("document.getElementById('pause').textContent==='Play' && document.getElementById('status').textContent==='The other player paused the match.'",'the host sees the guest pause');
  await host.evaluate('new Promise(r=>setTimeout(r,200))');
  const frozen=await host.evaluate(sentTick);
  await host.evaluate('new Promise(r=>setTimeout(r,600))');
  assert.equal(await host.evaluate(sentTick),frozen,'the host\'s timeline stands still while paused');
  await host.evaluate("document.getElementById('pause').click()");
  await guest.wait("document.getElementById('pause').textContent==='Pause' && !document.getElementById('status').textContent.startsWith('The other player paused')",'the guest sees the host resume');
  await host.wait(`${sentTick}>${frozen}+30`,'the match goes on');
  // The guest's mouse lets go of the table, as Esc makes it: the match pauses
  // for both. A press on the table takes the mouse again and plays on.
  for (const type of ['mousePressed','mouseReleased']) await guest.cdp('Input.dispatchMouseEvent',{type,...mouse,button:'left',clickCount:1});
  await guest.wait("document.pointerLockElement?.id==='table'",'the guest\'s press takes the mouse again');
  await guest.evaluate('document.exitPointerLock()');
  await host.wait("document.getElementById('status').textContent==='The other player paused the match.'",'letting go of the mouse pauses the match for both');
  await guest.wait("document.getElementById('status').textContent==='Paused. Tap the table to play on.' && !document.pointerLockElement",'the guest is told how to play on');
  const held=await host.evaluate(sentTick);
  for (const type of ['mousePressed','mouseReleased']) await guest.cdp('Input.dispatchMouseEvent',{type,...mouse,button:'left',clickCount:1});
  await host.wait(`!document.getElementById('status').textContent.startsWith('The other player paused') && ${sentTick}>${held}+30`,'a press on the table plays on for both');
  await guest.wait("document.pointerLockElement?.id==='table'",'with the mouse taken');
  // Either player's air switch turns the table's air off for both, and the
  // other player hears about it; flipped back, the air returns for both.
  const airOn="document.getElementById('air').getAttribute('aria-checked')";
  // The status line is shared: a waiting or route message may replace the
  // air's a moment later, so the host keeps every status it shows.
  await host.evaluate("window.statuses=[];new MutationObserver(()=>statuses.push(document.getElementById('status').textContent)).observe(document.querySelector('footer'),{subtree:true,childList:true,characterData:true})");
  await guest.evaluate("document.getElementById('air').click()");
  await host.wait(`${airOn}==='false' && statuses.includes('The other player turned the air off!')`,'the host hears the air go off');
  await guest.wait(`${airOn}==='false'`,'the guest sees the air go off');
  await guest.evaluate("document.getElementById('air').click()");
  await host.wait(`${airOn}==='true' && statuses.includes('The other player turned the air back on.')`,'the host hears the air come back');
  await guest.wait(`${airOn}==='true'`,'the guest sees the air come back');
  // Either player looks inside mid-game, which pauses the match for both,
  // and can end it there, for both. The host changes the table, the guest
  // asks for a rematch on the same link, and plays the host's new table.
  await guest.evaluate("document.getElementById('look-inside').click()");
  await until(()=>host.evaluate("document.getElementById('status').textContent"),text=>text==='The other player paused the match.','looking inside pauses the match for both');
  await guest.wait("document.documentElement.dataset.inside==='open' && !document.getElementById('inside-end').hidden && document.getElementById('setting-winning_score').disabled",'the guest looks inside: read-only, and End this game');
  await guest.evaluate("document.getElementById('inside-end').click()");
  const ended=status=>`document.getElementById('red-score').textContent==='0' && document.getElementById('blue-score').textContent==='0' && document.getElementById('status').textContent==='${status}' && document.getElementById('pause').hidden`;
  const rematch="!document.getElementById('rematch').hidden";
  await host.wait(`${ended('The other player ended the game.')} && ${rematch}`,'the host sees the game end, and Rematch');
  await guest.wait(`${ended('You ended the game.')} && document.getElementById('inside-end').hidden && !(${rematch})`,'the guest ended it, its table still turned over');
  // A table first to 1, sloped toward the host's goal.
  await host.evaluate(`document.getElementById('look-inside').click();${slide('winning_score',1)};${slide('slope',30)};document.getElementById('inside-back').click()`);
  await host.wait(`document.documentElement.dataset.inside==='closed' && ${reads('winning_score')}==='1'`,'the host sets the next table: first to 1');
  await guest.evaluate("document.getElementById('inside-back').click()");
  await guest.wait(`document.documentElement.dataset.inside==='closed' && ${rematch}`,'back to the table, under Rematch');
  // Rematch sits over the middle of the table. Layout boxes, not the
  // screen's: the table may still be turning back over.
  const middles=await guest.evaluate("['rematch','table'].map(id=>(e=>[e.offsetParent.tagName,e.offsetLeft+e.offsetWidth/2,e.offsetTop+e.offsetHeight/2])(document.getElementById(id)))");
  assert.equal(middles[0][0],middles[1][0],'both placed in the page\'s grid');
  middles.forEach(m=>m.shift());
  assert.ok(Math.abs(middles[0][0]-middles[1][0])<=2&&Math.abs(middles[0][1]-middles[1][1])<=2,'Rematch over the table\'s middle: '+JSON.stringify(middles));
  await guest.evaluate("document.getElementById('rematch').click()");
  await guest.wait(`document.getElementById('setting-winning_score').value==='1' && document.getElementById('status').textContent.startsWith('Connected') && !document.getElementById('pause').hidden && !(${rematch})`,'the guest\'s Rematch starts the next game, on the host\'s new table');
  assert.deepEqual((await host.evaluate("window.wire.filter(p=>p.type==='start')")).map(p=>[p.settings[0],p.match]),[[21,1],[1,2]]);
  for (const page of [host,guest]) await page.wait(`window.wire.some(p=>p.type==='input'&&p.values[9]===2&&p.values[3]>=120)`,'checksum checkpoints in the next match');
  const [nextHost,nextGuest]=[await checks(host,2),await checks(guest,2)];
  const nextShared=Object.keys(nextHost).filter(tick=>tick in nextGuest);
  assert.ok(nextShared.length>=2&&nextShared.every(tick=>nextGuest[tick]===nextHost[tick]),JSON.stringify({nextHost,nextGuest}));
  for (const page of [host,guest]) assert.equal(await page.evaluate(`window.wire.some(p=>p.type==='repair'||p.type==='snapshot')`),false,'no repair in either match');
  // The host's mouse moves its paddle out of the way, and the puck rolls into
  // the host's goal: the guest, red, wins. The host's page counts the win and
  // sends its tally to the guest's.
  const hostBox=await host.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  await host.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:hostBox.left+hostBox.width*.15,y:hostBox.top+hostBox.height*.85});
  const tally=(red,blue)=>`document.getElementById('red-wins').textContent==='WINS ${red}' && document.getElementById('blue-wins').textContent==='WINS ${blue}'`;
  await host.wait(`document.getElementById('status').textContent==='The other player won.' && ${tally(1,0)} && ${rematch}`,'the guest wins on the host\'s page, counted');
  await guest.wait(`document.getElementById('status').textContent==='You won.' && ${tally(1,0)} && ${rematch} && document.getElementById('reset-tally').hidden`,'and on the guest\'s, with the host\'s tally and no reset');
  // Only the host resets the tally, after a yes, for both.
  await host.evaluate("document.getElementById('reset-tally').click()");
  await host.wait("!document.getElementById('reset-text').closest('.confirm').hidden",'the host is asked first');
  await host.evaluate("document.getElementById('reset-confirm').click()");
  await host.wait(`document.getElementById('reset-text').closest('.confirm').hidden && ${tally(0,0)}`,'the host resets the tally');
  await guest.wait(tally(0,0),'and the guest\'s follows');
  assert.ok(box.bottom<844&&box.width>270);
  const footerBottom=await guest.evaluate("document.querySelector('footer').getBoundingClientRect().bottom");
  assert.ok(footerBottom<=844,'connection status fits below the table');
  await guest.cdp('Page.bringToFront');
  await guest.evaluate('new Promise(requestAnimationFrame)');
  // Two points of the drawn rink, in its 430 by 780 drawing units: the playing
  // surface and the dark rail beside it, at whatever resolution it was drawn.
  const sample=await guest.evaluate("(function(){const canvas=document.getElementById('table'),c=canvas.getContext('2d'),k=canvas.width/430;return [65,18.5].map(x=>Array.from(c.getImageData(Math.round(x*k),Math.round(215*k),1,1).data));})()");
  assert.ok(sample[0][0]>170&&sample[0][3]===255&&sample[1][0]<150&&sample[1][3]===255,JSON.stringify(sample));
  if(process.env.AH_BROWSER_SCREENSHOT) {
    const image=await guest.cdp('Page.captureScreenshot',{format:'png'});
    await writeFile(process.env.AH_BROWSER_SCREENSHOT,Buffer.from(image.data,'base64'));
  }
  // The guest's offline copy is installed and active, so the game opens
  // offline. Its worker claims open pages once, as it activates, and a page
  // still loading then can miss that, so this asks for the worker, not for
  // control of this page; the offline load below shows the worker serves it.
  await guest.wait("navigator.serviceWorker.ready.then(r=>r.active?.state==='activated')",'guest offline launcher');
  await guest.cdp('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await guest.navigate(url);
  await guest.wait("document.documentElement?.dataset.ready && Boolean(navigator.serviceWorker.controller) && document.getElementById('red-label').textContent==='“HI”' && !document.getElementById('practice').hidden && document.getElementById('pause').hidden",'offline practice, from the offline copy, Practice in place of Pause until the tap');
  // The game opens with practice waiting for a tap on the table, against
  // “HI”. The serve keeps the puck moving through the first seconds of play.
  const frame="document.getElementById('table').toDataURL()", wait=ms=>guest.evaluate(`new Promise(r=>setTimeout(r,${ms}))`);
  const moving=async()=>{ const before=await guest.evaluate(frame); await wait(300); return before!==await guest.evaluate(frame); };
  // A new status line can change the table's height, and the table redraws at
  // its new size within two frames: compare frames only after that.
  const settled=()=>guest.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
  assert.deepEqual(await guest.evaluate("[document.getElementById('red-label').textContent,document.getElementById('pause').textContent,document.getElementById('status').textContent.startsWith('Tap the table to play “HI” (Heuristic Intelligence)')]"),['“HI”','Play',true]);
  // The air can change only while the puck is in play, so its switch waits
  // until then: a flip while paused would land later, by surprise.
  const airUsable="!document.getElementById('air').disabled";
  assert.equal(await guest.evaluate(airUsable),false,'no air switch before the first tap');
  await settled();
  assert.equal(await moving(),false,'nothing moves before the first tap');
  // Back in practice the guest has its own table, and between games it can
  // look inside and change it. 0.105 m right of the waiting puck's center lies
  // inside a 250 mm puck but outside the usual 111 mm one.
  const puckSide=`(()=>{const c=document.getElementById('table'),k=c.width/430;return c.getContext('2d').getImageData(Math.round((31+.715*368/1.22)*k),Math.round(390*k),1,1).data[0];})()`;
  assert.deepEqual(await guest.evaluate("(s=>[s.value,s.disabled])(document.getElementById('setting-winning_score'))"),['7',false],'its own table again');
  assert.ok(await guest.evaluate(puckSide)>150,'the usual puck leaves that spot bare');
  // Look inside again turns it back, and once more over. Focus goes into the
  // back when it opens and, on this phone, to the Menu that Look inside hides
  // behind when it closes, so a keyboard is never left on a hidden control.
  for (const [side,focus] of [['open','inside-back'],['closed','menu'],['open','inside-back']]) {
    await guest.evaluate("document.getElementById('look-inside').click()");
    await guest.wait(`document.documentElement.dataset.inside==='${side}' && document.activeElement?.id==='${focus}'`,`Look inside turns the table ${side}, focus on ${focus}`);
  }
  // Each slider marks its default; the paddle's weight marks Held, its top.
  assert.deepEqual(await guest.evaluate("['puck_mm','paddle_g'].map(key=>[document.querySelector(`#setting-${key}-usual option`).value,document.getElementById('setting-'+key).max])"),[['111','300'],['2010','2010']],'each default marked on its slider');
  await guest.evaluate(slide('puck_mm',250));
  await guest.wait(`${reads('puck_mm')}==='250 mm'`,'a bigger puck');
  await guest.evaluate("document.getElementById('inside-back').focus();document.getElementById('inside-back').click()");
  await guest.wait("document.documentElement.dataset.inside==='closed' && document.activeElement?.id==='menu'",'and back, focus on the Menu');
  await settled();
  assert.ok(await guest.evaluate(puckSide)<110,'the bigger puck is drawn bigger');
  // Kept on the device, and Reset to defaults restores the usual puck.
  await guest.navigate(url);
  await guest.wait("document.documentElement?.dataset.ready && document.getElementById('setting-puck_mm')?.value==='250'",'the setting survives a reload');
  await guest.evaluate("document.getElementById('look-inside').click()");
  await guest.wait("document.documentElement.dataset.inside==='open'",'turned over again');
  await guest.evaluate("document.getElementById('inside-reset').click()");
  await guest.wait(`${reads('puck_mm')}==='111 mm'`,'reset to defaults');
  await guest.evaluate("document.getElementById('inside-back').click()");
  await guest.wait("document.documentElement.dataset.inside==='closed'",'and back again');
  await settled();
  assert.ok(await guest.evaluate(puckSide)>150,'the usual puck again');
  // With storage refused, a change still plays at once; it is just not kept.
  await guest.evaluate("window.keep=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw new Error('storage refused');}");
  await guest.evaluate("document.getElementById('look-inside').click()");
  await guest.evaluate(slide('puck_mm',250));
  await guest.evaluate("document.getElementById('inside-back').click()");
  await guest.wait("document.documentElement.dataset.inside==='closed'",'back with storage refused');
  await settled();
  assert.ok(await guest.evaluate(puckSide)<110,'the change plays without storage');
  await guest.evaluate("Storage.prototype.setItem=window.keep;document.getElementById('look-inside').click();document.getElementById('inside-reset').click();document.getElementById('inside-back').click()");
  await guest.wait(`document.documentElement.dataset.inside==='closed' && document.getElementById('setting-puck_mm').value==='111'`,'reset with storage back');
  // Outside of play the scoreboard opens the note, and the note's button closes it.
  const note="(n=>n.hidden?null:[n.querySelector('#note-text').textContent,n.querySelector('#note-close').textContent])(document.querySelector('.note'))";
  await guest.evaluate("document.querySelector('.scoreboard').click()");
  await guest.wait(`${note}!==null`,'the note opens');
  assert.deepEqual(await guest.evaluate(note),['For Stephanie, my favorite air hockey opponent, so we can play anywhere.','Merry Xmas! 🎄']);
  await guest.evaluate("document.getElementById('note-close').click()");
  await guest.wait(`${note}===null`,'the note closes');
  // A tap on the table starts practice.
  const table=await guest.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  for (const type of ['mousePressed','mouseReleased']) await guest.cdp('Input.dispatchMouseEvent',{type,x:table.x+table.width/2,y:table.y+table.height*.85,button:'left',clickCount:1});
  await guest.wait(`document.getElementById('pause').textContent==='Pause' && document.getElementById('practice').hidden && ${airUsable}`,'a tap starts practice, Pause takes Practice\'s place, and the air switch works');
  assert.ok(await moving(),'the serve moves the puck');
  // During play the scoreboard opens nothing; a stray tap must not cover the table.
  await guest.evaluate("document.querySelector('.scoreboard').click()");
  await wait(100);
  assert.equal(await guest.evaluate(note),null,'no note during play');
  // Paused, the practice table stands still; played on, it goes on.
  await guest.evaluate("document.getElementById('pause').click()");
  await guest.wait(`document.getElementById('pause').textContent==='Play' && document.getElementById('status').textContent.startsWith('Paused') && !(${airUsable})`,'practice paused, and its air switch');
  await settled();
  const still=await guest.evaluate(frame);
  await wait(700);
  assert.equal(await guest.evaluate(frame),still,'nothing moves while practice is paused');
  await guest.evaluate("document.getElementById('pause').click()");
  await guest.wait(`document.getElementById('pause').textContent==='Pause' && ${airUsable}`,'practice played on, and its air switch');
  assert.ok(await moving(),'play goes on');
  // Help explains the game, pairing and the name “HI”, and pauses practice meanwhile.
  await guest.evaluate("document.getElementById('help').click()");
  await guest.wait("!document.querySelector('.sheet').hidden && document.getElementById('pause').textContent==='Play'",'help opens and pauses practice');
  assert.deepEqual(await guest.evaluate("[...document.querySelectorAll('.help h2')].map(h=>h.textContent)"),['How to play','Playing a friend','Why “HI”?']);
  await guest.evaluate("document.getElementById('help-close').click()");
  await guest.wait("document.querySelector('.sheet').hidden",'help closes');
  // Looking inside pauses practice, and ending the game there sets up a
  // fresh match waiting for the tap, its table open to change.
  await guest.evaluate("document.getElementById('pause').click()");
  await guest.wait("document.getElementById('pause').textContent==='Pause'",'played on after help');
  await guest.evaluate("document.getElementById('look-inside').click()");
  await guest.wait("document.documentElement.dataset.inside==='open' && document.getElementById('pause').textContent==='Play' && !document.getElementById('inside-end').hidden && document.getElementById('setting-winning_score').disabled",'looking inside pauses practice');
  await guest.evaluate("document.getElementById('inside-end').click()");
  await guest.wait("document.getElementById('status').textContent.startsWith('Tap the table') && document.getElementById('inside-end').hidden && !document.getElementById('setting-winning_score').disabled",'ending practice: a fresh match, its table open to change');
  await guest.evaluate("document.getElementById('inside-back').click()");
  await guest.wait("document.documentElement.dataset.inside==='closed'",'back to the table');
  // After a finished game the table can be changed again, and the next
  // match starts 0 to 0, waiting for the tap. A table first to 1, sloped
  // toward the player's own goal, finishes as soon as the serve rolls in
  // past a paddle moved out of its way.
  await guest.evaluate("document.getElementById('practice').click()");
  await guest.wait(`document.getElementById('pause').textContent==='Play' && !document.getElementById('look-inside').disabled`,'a fresh practice match');
  await guest.evaluate(`document.getElementById('look-inside').click();${slide('winning_score',1)};${slide('slope',30)};document.getElementById('inside-back').click()`);
  await guest.wait(`document.documentElement.dataset.inside==='closed' && ${reads('slope')}==='3.0 m/s² toward blue'`,'first to 1, sloped toward blue');
  for (const type of ['mousePressed','mouseReleased']) await guest.cdp('Input.dispatchMouseEvent',{type,x:table.x+table.width*.15,y:table.y+table.height*.85,button:'left',clickCount:1});
  const lost=wins=>`document.getElementById('red-score').textContent==='1' && document.getElementById('status').textContent==='The other player won.' && document.getElementById('pause').hidden && !document.getElementById('rematch').hidden && document.getElementById('red-wins').textContent==='WINS ${wins}'`;
  await guest.wait(lost(1),'the game is over: nothing to pause, Rematch, and “HI” has won one');
  // Rematch: a fresh game waiting for the tap, the tally kept, and “HI” wins
  // that one too.
  await guest.evaluate("document.getElementById('rematch').click()");
  await guest.wait("document.getElementById('red-score').textContent==='0' && document.getElementById('status').textContent.startsWith('Tap the table') && document.getElementById('rematch').hidden && document.getElementById('red-wins').textContent==='WINS 1'",'a rematch, waiting for the tap');
  for (const type of ['mousePressed','mouseReleased']) await guest.cdp('Input.dispatchMouseEvent',{type,x:table.x+table.width*.15,y:table.y+table.height*.85,button:'left',clickCount:1});
  await guest.wait(lost(2),'“HI” has won two');
  await guest.evaluate(`document.getElementById('look-inside').click();${slide('winning_score',7)}`);
  await guest.wait("document.getElementById('red-score').textContent==='0' && document.getElementById('blue-score').textContent==='0' && document.getElementById('pause').textContent==='Play' && document.getElementById('status').textContent.startsWith('Tap the table')",'a fresh match, 0 to 0, waiting for the tap');
  await guest.evaluate("document.getElementById('inside-reset').click();document.getElementById('inside-back').click()");
  await guest.wait("document.documentElement.dataset.inside==='closed' && document.getElementById('setting-slope').value==='0'",'reset to defaults');
  assert.deepEqual(errors,[]);
  console.log('Chromium: mobile layout, QR install landing, two WebRTC peers in lockstep over injected delay and loss with matching checksums, touch, a mouse steering by hovering, lifting its paddle while held and moving it once taken, either player pausing and resuming for both, the mouse letting go pausing for both and a press on the table playing on, turning the air off and on and ending the game for both, the guest asking for a rematch on the host\'s new table, Rematch over the table\'s middle, the host\'s tally of games won reaching the guest and reset by the host alone, and offline practice against “HI” that waits for a tap and pauses, with Rematch and a tally, the note from the scoreboard only outside of play, help, and Look inside: pausing a game and ending it, the host\'s settings reaching the guest read-only, and a practice table changed, drawn, kept and reset');
} finally {
  await chromium.close();
  await new Promise(resolve=>server.close(resolve));
}
