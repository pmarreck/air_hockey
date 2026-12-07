const valid = value => /^[a-zA-Z0-9_-]{22}$/.test(value ?? '');

export function inviteId(value) {
  if (valid(value)) return value;
  try {
    const room = new URL(value,location.href).searchParams.get('join');
    return valid(room) ? room : null;
  } catch { return null; }
}

async function rpc(path, {method='GET',body,host,signal}={}) {
  const headers = {};
  if (body) headers['Content-Type']='application/json';
  if (host) headers.Authorization='Bearer '+host;
  const response = await fetch('/api/rooms'+path,{method,headers,body:body&&JSON.stringify(body),signal,cache:'no-store'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Pairing service unavailable');
  return data;
}

function gathered(peer,signal) {
  if (peer.iceGatheringState==='complete') return Promise.resolve();
  return new Promise((resolve,reject) => {
    const done = failure => {
      clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange',check);
      signal.removeEventListener('abort',abort);
      if (failure) reject(failure);
      else resolve();
    };
    const check = () => {if (peer.iceGatheringState==='complete') done();};
    const abort = () => done(signal.reason);
    const timeout = setTimeout(() => done(new Error('Could not gather local WebRTC addresses')),10000);
    peer.addEventListener('icegatheringstatechange',check);
    signal.addEventListener('abort',abort,{once:true});
    if (signal.aborted) abort();
    else check();
  });
}

export function newPair(role,onChannel,onStatus) {
  const controller = new AbortController(), {signal} = controller;
  const peer = new RTCPeerConnection({iceServers:[]});
  let channel;
  const attach = dc => {channel=dc; onChannel(dc);};
  if (role==='host') attach(peer.createDataChannel('air-hockey',{ordered:true}));
  else peer.addEventListener('datachannel', e => attach(e.channel), {once:true});
  peer.addEventListener('connectionstatechange', () => {
    if (!signal.aborted) onStatus(peer.connectionState);
  });
  const close = () => {controller.abort(); channel?.close(); peer.close();};
  async function host(showInvite) {
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer,signal);
    const result = await rpc('',{method:'POST',body:peer.localDescription,signal});
    showInvite({url:result.invite,qr:'/api/rooms/'+result.room+'/qr'});
    const endpoint='/'+result.room+'/answer';
    while (!signal.aborted) {
      const answer=await rpc(endpoint,{host:result.host,signal});
      if (answer) { await peer.setRemoteDescription(answer); return; }
      await new Promise(resolve => setTimeout(resolve,550));
    }
  }
  async function join(room) {
    if (!valid(room)) throw new Error('Enter an invite link or room code');
    const path='/'+room;
    await peer.setRemoteDescription(await rpc(path+'/offer',{signal}));
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer,signal);
    await rpc(path+'/answer',{method:'POST',body:peer.localDescription,signal});
  }
  async function connectionPath() {
    const states=await peer.getStats();
    const transport=[...states.values()].find(report=>report.type==='transport'&&report.selectedCandidatePairId);
    const pair=transport ? states.get(transport.selectedCandidatePairId) :
      [...states.values()].find(report=>report.type==='candidate-pair'&&report.nominated&&report.state==='succeeded');
    if (!pair) return null;
    return [states.get(pair.localCandidateId)?.candidateType,states.get(pair.remoteCandidateId)?.candidateType];
  }
  return {host,join,close,connectionPath,signal};
}
