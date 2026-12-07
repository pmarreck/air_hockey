import {build} from './build-info.mjs';
import {loadCore} from './core.mjs';
import {createPhysics,finished,HZ,newMatch,TABLE} from './physics.mjs';
import {guestMatch,hostMatch} from './protocol.mjs';
import {inviteId,newPair} from './pairing.mjs';
import {table} from './table.mjs';

const $ = id => document.getElementById(id);
const canvas=$('table'), lobby=$('lobby'), rink=table(canvas);
const standalone=matchMedia('(display-mode: standalone)').matches || navigator.standalone===true;
const show=(id,visible)=>{$(id).hidden=!visible;};
const status=text=>{$('status').textContent=text;};
const notice=text=>{$('lobby-note').textContent=text;};
let installEvent, pair, match, pointer=null, mode='practice', side=1, ready=true;
let state=newMatch(), input=state.mallets[1], paced=input, displayed=state, drawnAt=0, source=state;
let physics;
let last=performance.now(), debt=0;
const helps='Drag on your half to move your mallet.';

function labels() {
  $('mode').textContent=mode==='practice'?'Practice':mode==='host'?'Hosting':'Guest';
  $('red-label').textContent=mode==='practice'?'CPU':side===0?'YOU':'GUEST';
  $('blue-label').textContent=side===1?'YOU':'HOST';
  $('red-score').value=state.score[0];
  $('blue-score').value=state.score[1];
  if (finished(state)) status(state.score[side]>state.score[1-side]?'You won.':'The other player won.');
}
function showLobby(title, text, flags=[]) {
  $('lobby-title').textContent=title;
  notice(text);
  for (const id of ['qr','invite-label','invite','copy','connect','install-invite','install-note']) {
    show(id,flags.includes(id));
  }
  if (!lobby.open) lobby.showModal();
}

function reset(role) {
  pair?.close(); pair=null; match=null; pointer=null; state=newMatch();
  displayed=state; source=state; drawnAt=0; debt=0;
  mode=role; side=role==='guest'?0:1; input=state.mallets[side]; paced=input;
  ready=role==='practice';
  delete $('status').dataset.route;
  labels();
}

function configureChannel(channel,role) {
  const send=data=>{
    if (channel.readyState!=='open') return;
    if (channel.bufferedAmount>262144) { channel.close(); return; }
    channel.send(JSON.stringify(data));
  };
  const receive = (latest,isReady) => {
    if (role==='guest') { source=displayed; drawnAt=performance.now(); }
    const first=!ready, scoreChanged=latest.score[0]!==state.score[0]||latest.score[1]!==state.score[1];
    state=latest;
    ready=isReady;
    if (first||scoreChanged) labels();
    if (first) {
      if (lobby.open) lobby.close();
      status('Connected · '+helps);
      const connected=pair;
      connected?.connectionPath().then(path=>{
        if (pair!==connected || finished(state) || !path?.every(Boolean)) return;
        $('status').dataset.route=path.join('/');
        if (path.every(candidate=>candidate==='host')) status('Connected directly · '+helps);
      }).catch(()=>{});
    }
  };
  match=(role==='host'?hostMatch:guestMatch)(physics,send,receive);
  const opened=()=>match?.start();
  if (channel.readyState==='open') opened();
  else channel.addEventListener('open',opened,{once:true});
  channel.addEventListener('message',event=>{
    if (typeof event.data!=='string'||event.data.length>4096) {channel.close();return;}
    try {
      if (!match?.receive(JSON.parse(event.data))) {
        channel.close();
        status('Both players need the same build. Reload and pair again.');
      }
    } catch {
      channel.close();
      status('An invalid game message ended the match. Pair again.');
    }
  });
}

function connect(role,room) {
  reset(role);
  status(role==='host'?'Opening a table…':'Joining the table…');
  showLobby(role==='host'?'Host a game':'Joining the game','Connecting over shared Wi-Fi…');
  let session;
  try {
    session=newPair(role, channel=>{
      configureChannel(channel,role);
      channel.addEventListener('close',()=>{
        if (pair===session && ready) {ready=false;status('Match disconnected. Host a new game or return to Practice.');}
      });
    }, connection=>{
      if (pair!==session) return;
      if (connection==='failed'||connection==='disconnected') {
        if (connection==='failed') ready=false;
        const text='Connection '+connection+'. Check shared Wi-Fi or make a new invite.';
        status(text);
        if (lobby.open) notice(text);
      }
    });
  } catch (error) { notice(error.message); status(error.message); return; }
  pair=session;
  function displayInvite(invite) {
    if (pair!==session || ready) return;
    showLobby('Invite a player','Have the other player scan this code on the same Wi-Fi.',
      ['qr','invite-label','invite','copy']);
    $('invite').value=invite.url;
    $('qr').src=invite.qr;
    status('Waiting for the other player…');
  }
  const attempt = role==='host' ? session.host(displayInvite) : session.join(room);
  attempt.catch(error=>{
    if (session.signal.aborted) return;
    notice(error.message);
    status(error.message);
  });
}

function prepareJoin(room) {
  $('invite').value=room ? new URL('/?join='+room,location.origin).href : '';
  $('connect').textContent=standalone?'Join match':'Join in browser';
  showLobby(room?'You’re invited':'Join a game',room ?
    'Join now, or install Air Hockey and keep this invite.' :
    'Paste the invite from the player hosting the game.',
  ['invite-label','invite','connect',...(!standalone&&room?['copy','install-invite']:[])]);
}

async function install() {
  if (installEvent) {
    await installEvent.prompt();
    installEvent=null;
  } else {
    if (!lobby.open) showLobby('Install Air Hockey','Add the game to your Home Screen for offline practice.');
    show('install-note',true);
  }
}
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();installEvent=event;show('install',true);
});
window.addEventListener('appinstalled',()=>{installEvent=null;show('install',false);});

$('practice').onclick=()=>{reset('practice');status(helps);if(lobby.open)lobby.close();};
$('host').onclick=()=>connect('host');
$('join').onclick=()=>prepareJoin(null);
$('connect').onclick=()=>{
  const room=inviteId($('invite').value.trim());
  if (room) connect('guest',room);
  else notice('Enter a valid invite link or room code.');
};
$('copy').onclick=async()=>{
  const invite=$('invite');
  try {await navigator.clipboard.writeText(invite.value); notice('Invite copied.');}
  catch {invite.focus();invite.select();}
};
$('install').onclick=install;
$('install-invite').onclick=install;
if (!standalone) show('install',true);
lobby.addEventListener('close',()=>{
  if (lobby.open) return;
  if (!ready && pair) {reset('practice');status(helps);}
});

canvas.addEventListener('pointerdown',event=>{
  if (pointer!==null) return;
  const point=rink.target(event.clientX,event.clientY,side);
  if (side===1 ? point[1]<TABLE.middleY : point[1]>TABLE.middleY) return;
  pointer=event.pointerId;
  canvas.setPointerCapture(pointer);
  input=point;
});
canvas.addEventListener('pointermove',event=>{
  if (event.pointerId===pointer) input=rink.target(event.clientX,event.clientY,side);
});
for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,event=>{
  if (event.pointerId===pointer) pointer=null;
});
canvas.addEventListener('keydown',event=>{
  const move={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
  if (!move) return;
  event.preventDefault();
  const step=side===0?-.045:.045;
  input=[Math.max(0,Math.min(TABLE.width,input[0]+step*move[0])),
    Math.max(0,Math.min(TABLE.length,input[1]+step*move[1]))];
});

const duration=1000/HZ;
const lerp=(a,b,t)=>a+(b-a)*t;
function frame(now) {
  const elapsed=Math.min(70,now-last);last=now;
  if (mode==='guest') match?.aim(input);
  else if (ready) {
    debt+=elapsed;
    // Touch input updates once per display frame, often every second tick.
    // Spread the frame's move across its ticks so the mallet keeps an even
    // speed instead of jumping on the first tick and standing still after.
    const ticks=Math.floor(debt/duration), from=paced;
    for (let n=1; n<=ticks; n++) {
      const aim=n===ticks?input:[lerp(from[0],input[0],n/ticks),lerp(from[1],input[1],n/ticks)];
      if (mode==='practice') {
        const prior=state.score;
        state=physics.step(state,[physics.bot(state),aim]);
        if(prior!==state.score)labels();
      } else match.step(aim);
    }
    if (ticks) paced=input;
    debt-=ticks*duration;
  }
  const t=mode==='guest'?Math.max(0,Math.min(1,(now-drawnAt)/32)):1;
  displayed=t===1?state:{puck:state.puck.map((x,i)=>lerp(source.puck[i],x,t)),
    mallets:state.mallets.map((p,i)=>p.map((x,j)=>lerp(source.mallets[i][j],x,t)))};
  rink.render(displayed,side);
  requestAnimationFrame(frame);
}

try {
  physics=createPhysics(await loadCore());
  labels();status(helps);
  document.documentElement.dataset.ready='true';
  document.documentElement.dataset.build=build.revision;
  const room=inviteId(location.href);
  if (room && standalone) connect('guest',room);
  else if (room) prepareJoin(room);
  requestAnimationFrame(frame);
  navigator.serviceWorker?.register('/service-worker.js').catch(error=>{console.warn('Offline setup failed',error);});
} catch (error) {
  for (const id of ['host','join','practice']) $(id).disabled=true;
  status(error.message);
}
