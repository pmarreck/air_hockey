// The game in the browser: the table, the frame loop, touch input and
// networked matches. The interface around the table (mode, scores, status
// and the pairing lobby) is the Joy app in ui/app.roc; `ui` reports events
// to it, and its effects arrive in `handlers`.
import {build} from './build-info.mjs';
import {createCore,fetchVerified,loadRocCore,loadRocModules} from './core-wasm.mjs';
import {airReport,finished,HZ,pace,reportScores} from './match.mjs';
import {lockstepLink} from './lockstep.mjs';
import {newPair} from './pairing.mjs';
import {qrImage} from './qr.mjs';
import {scanQr} from './scan.mjs';
import {sounds} from './sounds.mjs';
import {tableAudio} from './audio.mjs';
import {LEVEL_NAMES,opponent} from './opponent.mjs';
import {differentBuilds} from './protocol.mjs';
import {steering} from './steer.mjs';
import {table} from './table.mjs';
import {mountInterface} from './ui.mjs';

const $ = id => document.getElementById(id);
const canvas=$('table'), rink=table(canvas), tapSound=$('tap-sound');
const standalone=matchMedia('(display-mode: standalone)').matches || navigator.standalone===true;
let ui, installEvent, pair, link=null, pumpTimer=0, pumpLink=null, waiting=false, pointer=steering(), mode='practice', side=1, ready=true;
// The practice opponent's level, kept on this device, and the opponent
// playing the current match at that level.
const LEVEL_KEY='air-hockey-level';
let level=(()=>{ try { return LEVEL_NAMES.includes(localStorage.getItem(LEVEL_KEY))?localStorage.getItem(LEVEL_KEY):'medium'; } catch { return 'medium'; } })();
let cpu=null;
// Sound, on unless the player turned it off on this device.
const SOUND_KEY='air-hockey-sound';
const audio=tableAudio((()=>{ try { return localStorage.getItem(SOUND_KEY)!=='off'; } catch { return true; } })());
// Browsers allow sound once the player touches, clicks or presses a key.
// A press on the sound switch while sound is on but held back is for
// hearing it: its click lets the sound play and keeps the switch on, rather
// than turning sound off. That press leaves the unlocking to its click, so
// the click sees the sound as it was when the press began.
const onSound=event=>event.target instanceof Element && event.target.closest('#sound');
for (const type of ['pointerdown','touchend','keydown']) addEventListener(type,event=>{ if (!onSound(event)) audio.gesture(); },{capture:true,passive:true});
addEventListener('click',event=>{ if (onSound(event) && audio.held()) { event.stopPropagation(); audio.gesture(); } },true);
addEventListener('visibilitychange',()=>audio.shown(!document.hidden));
let heardShown=0;
// Which side the table and the controls take, kept on this device and
// applied before the interface draws, so the table does not jump.
// The table's settings, kept on this device as a list of whole numbers in
// the order of core/Settings.roc. The interface reads them from its flags,
// holds them to their rules and hands them back, and practice and hosting
// play exactly what it hands back, whether or not storage keeps them.
const SETTINGS_KEY='air-hockey-settings';
// Focus follows the table as it turns over: into the back once it shows (at
// once without motion, otherwise as it turns edge-on), and as it closes to
// Look inside, or on a phone to the Menu that button hides behind, unless
// focus is elsewhere, such as on the table when a game gets under way.
function followFocus() {
  const back=document.getElementById('inside'), at=document.activeElement;
  if (!back) return;
  if (document.documentElement.dataset.inside==='open') {
    if (getComputedStyle(back).visibility==='visible' && !back.contains(at)) document.getElementById('inside-back')?.focus({preventScroll:true});
  } else if (!at || at===document.body || back.contains(at)) {
    const toggle=['look-inside','menu'].map(id=>document.getElementById(id)).find(button=>button?.getClientRects().length);
    toggle?.focus({preventScroll:true});
  }
}
document.addEventListener('transitionend',event=>{ if (event.target.id==='inside' && event.propertyName==='visibility') followFocus(); });
let tableSettings=[];
const saved=()=>{
  try {
    const list=JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return Array.isArray(list)&&list.length<=64&&list.every(Number.isInteger)?list:[];
  } catch { return []; }
};
const SIDES_KEY='air-hockey-sides';
const swapped=(()=>{ try { return localStorage.getItem(SIDES_KEY)==='swapped'; } catch { return false; } })();
document.documentElement.dataset.sides=swapped?'swapped':'normal';
// The game opens with practice paused at its first tick; a tap on the table
// starts it, and goes on with a paused practice. There is no match to show
// until the core that makes matches has loaded.
let state=null, input=null, paced=null, paused=true;
// This player's air switch, 0 or 1, which travels with each aim: the air is
// on while both players' switches agree. readAir tells the interface whether
// the air is on or coming on, from each match's frames, starting on.
const airTold=()=>airReport(on=>ui?.air(on));
let airSwitch=0, readAir=airTold();
const switched=aim=>[aim[0],aim[1],aim[2]?1:0,airSwitch];
// Follow the shown frame's air into the blower's sound and the interface's
// switch: the same on both devices, whoever flipped the switch (see
// airReport in web/match.mjs). A practice frame has no status: it is live.
function followAir(frame={state}) {
  audio.air(state.air);
  readAir(frame);
}
let physics, rocModules;
// A match with a friend starts, or ends early: either way the table shows a
// fresh one on that match's settings, `played`, 0 to 0, unpaused, with both
// air switches set back.
let played=[];
function freshMatch(settings) {
  played=settings; state=physics.newMatch(settings); paused=false; waiting=false;
  airSwitch=0; readAir=airTold(); input=paced=state.mallets[side];
}
let last=performance.now(), debt=0;

const scored=()=>ui?.score(state.score,finished(state));

function reset(role) {
  pair?.close(); pair=null; clearInterval(pumpTimer); pumpTimer=0; link=null; waiting=false;
  // A practice match waits for a tap on the table, as the game opens.
  pointer=steering(); state=physics.newMatch(tableSettings); debt=0; cpu=null; paused=role==='practice'; airSwitch=0; readAir=airTold();
  mode=role; side=role==='guest'?0:1; input=state.mallets[side]; paced=input;
  ready=role==='practice';
}

function connected() {
  ui.started();
  const current=pair;
  current?.connectionPath().then(path=>{
    if (pair!==current || finished(state) || !path?.every(Boolean)) return;
    ui.route(...path);
  }).catch(()=>{});
}

// A networked match: a lockstep link on its own Roc core, pumped by a short
// timer so inputs keep flowing even when the display is not animating. The
// display shows the link's latest frame. `ended` hears why the link ended,
// when it ends itself.
function configureChannels({control,inputs},role,ended) {
  const {core,coreMath}=rocModules;
  inputs.binaryType='arraybuffer';
  const end=text=>{ended();control.close();inputs.close();ui.status(text);};
  const sendControl=data=>{
    if (control.readyState!=='open') return;
    if (control.bufferedAmount>262144) { control.close(); return; }
    control.send(JSON.stringify(data));
  };
  const sendInput=buffer=>{
    if (inputs.readyState==='open' && inputs.bufferedAmount<65536) inputs.send(buffer);
  };
  const report=reportScores((score,over)=>ui.score(score,over));
  const onState=shown=>{
    audio.play(sounds(state,shown.state,side));
    state=shown.state;
    followAir(shown);
    report(shown);
    const stalled=shown.status==='stalled';
    if (stalled!==waiting && !finished(state) && !paused) {
      waiting=stalled;
      ui.waiting(stalled);
    }
  };
  link=lockstepLink({role,core:createCore(core,coreMath),now:()=>performance.now(),sendControl,sendInput,onState,
    settings:role==='host'?tableSettings:[],
    onPaused:on=>{paused=on;ui.paused(on);if(on)letGo();},
    onEnded:()=>{freshMatch(played); ui.ended();},
    onRematch:()=>ui.rematch(), onTally:wins=>ui.tally(wins),
    onStarted:({settings})=>{freshMatch(settings); ready=true; if (role==='guest') ui.matchSettings(settings); connected();}});
  const ownLink=link;
  control.addEventListener('message',event=>{
    if (link!==ownLink) return;
    if (typeof event.data!=='string'||event.data.length>65536) { end('An invalid game message ended the match. Pair again.'); return; }
    let message;
    try { message=JSON.parse(event.data); } catch { end('An invalid game message ended the match. Pair again.'); return; }
    if (!link.receiveControl(message)) {
      if (link.mismatch) { end(differentBuilds(link.mismatch)); ui.problem(differentBuilds(link.mismatch)); }
      else end('An invalid game message ended the match. Pair again.');
    }
  });
  inputs.addEventListener('message',event=>{
    if (link===ownLink && !link.receiveInput(event.data)) end('An invalid game message ended the match. Pair again.');
  });
  // Begins once both channels are open. A guest's channels are often open
  // when it gets them, and may still fire `open` after: a second hello and
  // a second pump timer, which nothing stops, would follow.
  let begun=false;
  const begin=()=>{
    if (begun || link!==ownLink || control.readyState!=='open' || inputs.readyState!=='open') return;
    begun=true;
    link.open();
    pumpLink=()=>{
      const from=paced, to=input, direct=from[2]||to[2];
      const shown=link.pump(fraction=>switched(direct?to:[lerp(from[0],to[0],fraction),lerp(from[1],to[1],fraction)]));
      if (shown?.advanced) paced=to;
    };
    pumpTimer=setInterval(pumpLink,4);
  };
  control.addEventListener('open',begin,{once:true});
  inputs.addEventListener('open',begin,{once:true});
  begin();
}

// A link to this page carrying a pairing code: `o` for the host's invite,
// `a` for the guest's reply. It works from any address the site is served at.
const linkTo=(kind,code)=>location.origin+location.pathname+'#'+kind+'='+code;

function connect(role,code) {
  let session, ended=false;
  try {
    session=newPair(role, channels=>{
      configureChannels(channels,role,()=>{ended=true;});
      for (const channel of [channels.control,channels.inputs]) channel.addEventListener('close',()=>{
        if (pair===session && ready) {
          ready=false; clearInterval(pumpTimer); pumpTimer=0;
          ui.disconnected();
        }
      });
    }, connection=>{
      // A pairing that ended for a reason, as when the games are different
      // builds, goes on saying why when the other device leaves.
      if (pair!==session || ended) return;
      if (connection==='failed'||connection==='disconnected') {
        if (connection==='failed') ready=false;
        ui.connection(connection);
      }
    });
  } catch (error) { ui.problem(error.message); return; }
  pair=session;
  const report=error=>{ if (!session.signal.aborted) ui.problem(error.message); };
  if (role==='host') {
    session.host(offer=>{
      if (pair!==session || ready) return;
      const link=linkTo('o',offer);
      ui.invited(link,qrImage(link));
    }).catch(report);
  } else {
    session.join(code,reply=>{
      if (pair!==session || ready) return;
      const link=linkTo('a',reply);
      ui.replied(link,qrImage(link));
    }).catch(report);
  }
}

// Reading QR codes with the camera, for the lobby's scan button.
let scanning=null;
function scan(on) {
  scanning?.abort();
  scanning=null;
  if (!on) return;
  const controller=new AbortController();
  scanning=controller;
  scanQr($('scanner'),controller.signal).then(text=>{
    if (scanning===controller) { scanning=null; ui.scanned(text); }
  },error=>{
    if (!controller.signal.aborted) { scanning=null; ui.problem(error.message); }
  });
}

// A reply link opened with the camera app on the hosting device opens a new
// page; it hands the reply to the hosting page in the same browser.
const replies=typeof BroadcastChannel==='function' ? new BroadcastChannel('air-hockey-replies') : null;
replies?.addEventListener('message',event=>{
  if (mode==='host' && pair && !ready && typeof event.data?.reply==='string') ui.scanned(event.data.reply);
});

// The interface's effects.
const handlers={
  play(role,code) {
    reset(role);
    if (role!=='practice') connect(role,code);
  },
  lobby(open) {
    const lobby=$('lobby');
    if (open && !lobby.open) lobby.showModal();
    else if (!open && lobby.open) lobby.close();
  },
  async copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch { $('invite')?.focus(); $('invite')?.select(); return false; }
  },
  async install() {
    const prompt=installEvent;
    installEvent=null;
    await prompt?.prompt();
  },
  checkForUpdate() { return checkForUpdate(true); },
  reload() { location.reload(); },
  accept(code) {
    const session=pair;
    if (!session || mode!=='host') return;
    session.accept(code).catch(error=>{ if (pair===session && !session.signal.aborted) ui.problem(error.message); });
  },
  scan,
  // Flip this player's air switch.
  air() { airSwitch^=1; },
  pause(on) {
    paused=on;
    if (on) letGo();
    if (mode!=='practice') link?.setPaused(on);
  },
  swap(on) {
    document.documentElement.dataset.sides=on?'swapped':'normal';
    try { localStorage.setItem(SIDES_KEY,on?'swapped':'normal'); } catch {}
  },
  sound(on) {
    audio.set(on);
    try { localStorage.setItem(SOUND_KEY,on?'on':'off'); } catch {}
  },
  // This device's new table settings: kept, and in practice a fresh match
  // with them, waiting for the tap. A match with a friend uses them next time.
  settings(list) {
    tableSettings=list;
    try { localStorage.setItem(SETTINGS_KEY,JSON.stringify(list)); } catch {}
    if (mode==='practice') reset('practice');
  },
  // This player ends the match with a friend, for both. Either player starts
  // the next on the same link: the host's page with this device's settings as
  // they are now, and a guest's page by asking the host's.
  end() { if (link?.end()) freshMatch(played); },
  again() { if (mode==='host') link?.again(tableSettings); else link?.rematch(); },
  // The host's page sends its tally of games won to the guest's.
  tally(wins) { link?.tally(wins); },
  // The table turns over to show its settings, or back; the page's CSS turns it.
  inside(open) {
    document.documentElement.dataset.inside=open?'open':'closed';
    requestAnimationFrame(followFocus);
  },
  level(name) {
    if (!LEVEL_NAMES.includes(name)) return;
    level=name; cpu=null;
    try { localStorage.setItem(LEVEL_KEY,name); } catch {}
  },
};

// Updates. The offline worker keeps one build for the installed app; asking
// the browser to update the worker fetches a newer build if the site has
// one. The new worker takes over at once, and the next load runs its build.
let registration=null, lastCheck=-Infinity;
function activated(worker) {
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>finish(false),60000);
    function finish(success) {
      clearTimeout(timeout);
      worker.removeEventListener('statechange',changed);
      if (success) resolve(); else reject(new Error('The new build did not install.'));
    }
    function changed() {
      if (worker.state==='activated') finish(true);
      else if (worker.state==='redundant') finish(false);
    }
    worker.addEventListener('statechange',changed);
    changed();
  });
}
// Asked for (`shown`), every step shows; the automatic checks stay quiet
// unless they find a new build, which the worker taking over reports.
async function checkForUpdate(shown) {
  if (!registration) { if (shown) ui.update('unavailable'); return; }
  lastCheck=performance.now();
  if (shown) ui.update('checking');
  try {
    await registration.update();
    const next=registration.installing??registration.waiting;
    if (next) await activated(next);
    else if (shown) ui.update('latest');
  } catch { if (shown) ui.update('failed'); }
}
function watchForUpdates(found) {
  registration=found;
  let current=navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    // The first worker to take over a fresh page brings the same build.
    if (current) ui.update('ready');
    current=navigator.serviceWorker.controller;
  });
  // Check when the app comes back into view, at most once a minute.
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && performance.now()-lastCheck>60000) checkForUpdate(false);
  });
  checkForUpdate(false);
}
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault(); installEvent=event; ui?.installOffer(true);
});
window.addEventListener('appinstalled',()=>{installEvent=null; ui?.installOffer(false);});
// The interface hears the close button and Escape itself. A browser can also
// close the dialog without a cancel event; its close event arrives as a later
// task, so report it only if the dialog is still closed by then.
document.addEventListener('close',event=>{
  if (event.target.id==='lobby' && !event.target.open) ui?.lobbyClosed();
},true);

// A finger hides what is under it, so a finger's paddle sits this many CSS
// pixels, about 6 mm on a phone, up the screen from it (see pointOn in
// web/table.mjs). A mouse or pen points where it is.
const FINGER=36;
const aimAt=event=>rink.target(event.clientX,event.clientY,side,state.world,event.pointerType==='touch'?FINGER:0);
// A mouse, a trackpad's included, steers by hovering over the table, and
// holding its left button lifts the paddle, which the mouse then carries
// through the air until the button comes up. A press on the table takes the
// mouse (pointer lock): the pointer hides and stays on the table, and the
// paddle moves as far as the mouse does, held where it can reach (see shift
// in web/table.mjs). Esc, or anything else that lets go of the mouse during
// play, pauses, and a press on the table takes it again and plays on. When
// play stops for another reason the game lets go of the mouse itself, so the
// pointer can reach the controls.
let hovered=null, pressed=false;
const held=()=>document.pointerLockElement===canvas, letGo=()=>{ if (held()) document.exitPointerLock(); };
// Whether there is a game to take the mouse for: practice, or a match with a
// friend under way, and not over.
const playable=()=>state && !finished(state) && (mode==='practice' || !!link);
function aim() { if (hovered) input=[...hovered,pressed?1:0]; }
// A press on the table plays on a paused game, as Play does, and starts a
// practice match waiting for one: a mouse's as it goes down, a finger's as it
// lifts. An iPhone lets a page start sound only from a quick tap, never from
// a drag, so the touch that starts play should be one.
function begin() { if (paused && playable()) ui.grabbed(true); }
canvas.addEventListener('pointerdown',event=>{
  if (!state) return;
  if (event.pointerType==='mouse') {
    if (event.button!==0 || !held() && !rink.over(event.clientX,event.clientY)) return;
    // A taken mouse is the table's already, and refuses a capture.
    if (!held()) {
      canvas.setPointerCapture(event.pointerId);
      hovered=aimAt(event);
      // Some browsers return no promise, and one refused leaves hovering.
      if (playable()) canvas.requestPointerLock()?.catch(()=>{});
    }
    begin();
    pressed=true; aim();
    return;
  }
  hovered=null;
  // A press steers when the finger itself is on the player's half.
  const point=rink.target(event.clientX,event.clientY,side,state.world), middle=state.world.height/2;
  if (!pointer.down(event.pointerId,side===1 ? point[1]>=middle : point[1]<=middle)) return;
  canvas.setPointerCapture(event.pointerId);
  input=aimAt(event);
});
canvas.addEventListener('pointermove',event=>{
  if (event.pointerType==='mouse') {
    if (!state) return;
    if (held()) { if (hovered) hovered=rink.moveBy(hovered,event.movementX,event.movementY,side,state.world); }
    else if (pressed || rink.over(event.clientX,event.clientY)) hovered=aimAt(event);
    aim();
  }
  else if (pointer.steers(event.pointerId)) input=aimAt(event);
});
document.addEventListener('pointerlockchange',()=>{ if (!held()) ui?.grabbed(false); });
// With no finger on the table the paddle lifts where it is; it comes down
// where the finger next touches.
for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,event=>{
  // A browser may end the capture as it takes the mouse: only the button ends
  // a press.
  if (event.pointerType==='mouse') { if (pressed && event.type!=='lostpointercapture') { pressed=false; aim(); } }
  else if (pointer.up(event.pointerId)) input=[input[0],input[1],1];
});
canvas.addEventListener('pointerup',event=>{ if (event.pointerType!=='mouse') begin(); });
canvas.addEventListener('keydown',event=>{
  const move={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
  if (!move || !input) return;
  event.preventDefault();
  hovered=null;
  const step=side===0?-.045:.045;
  input=[Math.max(0,Math.min(state.world.width,input[0]+step*move[0])),
    Math.max(0,Math.min(state.world.height,input[1]+step*move[1]))];
});

const lerp=(a,b,t)=>a+(b-a)*t;
function frame(now) {
  const elapsed=Math.min(70,now-last);last=now;
  if (mode==='practice' && ready && physics && !paused) {
    // Touch input updates once per display frame, often every second tick.
    // Spread the frame's move across its ticks so the mallet keeps an even
    // speed instead of jumping on the first tick and standing still after.
    // A lifted paddle, or one coming down, aims straight at the finger: the
    // in-between aims that smooth a dragged paddle would set it down early.
    const [ticks,carried]=pace(debt,elapsed), from=paced, direct=from[2]||input[2];
    debt=carried;
    for (let n=1; n<=ticks; n++) {
      const aim=n===ticks||direct?input:[lerp(from[0],input[0],n/ticks),lerp(from[1],input[1],n/ticks)];
      const prior=state.score;
      cpu??=opponent(physics.bot,level,HZ);
      const next=physics.step(state,[cpu.target(state),switched(aim)]);
      audio.play(sounds(state,next,side));
      state=next;
      if(prior!==state.score)scored();
    }
    if (ticks) { paced=input; followAir(); }
  }
  // A match with a friend shows the link as it is at each frame, not as the
  // timer last left it, so every frame moves on by the same number of ticks
  // however late the timer runs.
  if (pumpTimer) pumpLink();
  if (state) rink.render(state,side);
  if (state && finished(state)) letGo();
  if (audio.heard()!==heardShown) document.documentElement.dataset.heard=heardShown=audio.heard();
  const stuck=audio.stuck();
  if (tapSound.hidden===stuck) tapSound.hidden=!stuck;
  requestAnimationFrame(frame);
}

try {
  ui=await mountInterface({wasm:await fetchVerified('ui.wasm',build.ui),root:$('ui'),
    flags:[standalone?'1':'0',location.origin,location.href,build.revision,level,
      (()=>{ try { return localStorage.getItem(SOUND_KEY)==='off'?'0':'1'; } catch { return '1'; } })(),swapped?'1':'0',
      saved().join(',')].join('\n'),handlers});
  if (installEvent) ui.installOffer(true);
  // A pairing code in the address is read once, by the interface above: an
  // invite is used up by joining, and a reply goes on to the page hosting in
  // this browser. A reload starts clean.
  const opened=location.hash;
  if (/^#[oa]=/.test(opened)) {
    history.replaceState(null,'',location.pathname+location.search);
    if (opened.startsWith('#a=')) replies?.postMessage({reply:opened.slice(3)});
  }
  // A code arriving in the address of a page already open, as when a link is
  // pasted into its address bar, is taken at once: an invite joins, and a
  // reply goes to the game this page is hosting.
  addEventListener('hashchange',()=>{
    const code=location.hash;
    if (!/^#[oa]=/.test(code)) return;
    history.replaceState(null,'',location.pathname+location.search);
    ui.scanned(code.slice(3));
  });
} catch (error) {
  // Without the interface, say why in the page's own placeholder.
  $('status').textContent=error.message;
  throw error;
}
requestAnimationFrame(frame);
try {
  physics=await loadRocCore();
  rocModules=await loadRocModules();
  state=physics.newMatch(tableSettings); input=state.mallets[1]; paced=input;
  ui.ready();
  document.documentElement.dataset.ready='true';
  document.documentElement.dataset.build=build.revision;
  navigator.serviceWorker?.register('service-worker.js',{updateViaCache:'none'}).then(watchForUpdates)
    .catch(error=>{console.warn('Offline setup failed',error);});
} catch (error) {
  ui.failed(error.message);
}
