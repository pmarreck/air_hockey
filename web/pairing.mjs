const valid = value => /^[a-zA-Z0-9_-]{22}$/.test(value ?? '');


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

// How long two peers may take to connect once both have the other's
// description. On a shared network they connect within a second or two.
export const CONNECT_MS = 15000;

// Why a pair that did not connect failed, from its WebRTC statistics. Browsers
// name their local addresses with mDNS names that only the same local network
// can resolve; with no candidate pair, neither peer found an address for the
// other. Candidate pairs that never succeeded mean something blocked the
// connection between addresses that were found.
export function unreachable(reports) {
  return reports.some(report => report.type === 'candidate-pair')
    ? 'Found the other device but could not connect to it. A firewall may be blocking the connection. Pair again to retry.'
    : 'Could not find the other device on this network. Both need to be on the same local network. Pair again to retry.';
}

// Resolves once `peer` connects. Rejects, with the reason from `unreachable`,
// if it fails or has not connected within `ms`.
function connection(peer, signal, ms) {
  return new Promise((resolve, reject) => {
    const finish = async failed => {
      clearTimeout(timeout);
      peer.removeEventListener('connectionstatechange', check);
      signal.removeEventListener('abort', abort);
      if (!failed) return resolve();
      let reason;
      try { reason = unreachable([...(await peer.getStats()).values()]); }
      catch { reason = unreachable([]); }
      reject(new Error(reason));
    };
    const check = () => {
      if (peer.connectionState === 'connected') finish(false);
      else if (peer.connectionState === 'failed') finish(true);
    };
    const abort = () => { clearTimeout(timeout); reject(signal.reason); };
    const timeout = setTimeout(() => finish(true), ms);
    peer.addEventListener('connectionstatechange', check);
    signal.addEventListener('abort', abort, {once: true});
    if (signal.aborted) abort();
    else check();
  });
}

// The match uses two channels: reliable and ordered for control messages, and
// unreliable and unordered for lockstep inputs, which repeat until
// acknowledged, so a lost packet never holds up later ones. `onChannels`
// receives both once they exist.
export const CONTROL = 'air-hockey', INPUTS = 'air-hockey-inputs';

export function newPair(role,onChannels,onStatus) {
  const controller = new AbortController(), {signal} = controller;
  const peer = new RTCPeerConnection({iceServers:[]});
  const channels = {};
  const attach = dc => {
    if (dc.label!==CONTROL && dc.label!==INPUTS) { dc.close(); return; }
    channels[dc.label===CONTROL?'control':'inputs']=dc;
    if (channels.control && channels.inputs) onChannels({...channels});
  };
  if (role==='host') {
    attach(peer.createDataChannel(CONTROL,{ordered:true}));
    attach(peer.createDataChannel(INPUTS,{ordered:false,maxRetransmits:0}));
  } else peer.addEventListener('datachannel', e => attach(e.channel));
  peer.addEventListener('connectionstatechange', () => {
    if (!signal.aborted) onStatus(peer.connectionState);
  });
  const close = () => {controller.abort(); channels.control?.close(); channels.inputs?.close(); peer.close();};
  async function host(showInvite) {
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer,signal);
    const result = await rpc('',{method:'POST',body:peer.localDescription,signal});
    showInvite({url:result.invite,qr:'/api/rooms/'+result.room+'/qr'});
    const endpoint='/'+result.room+'/answer';
    while (!signal.aborted) {
      const answer=await rpc(endpoint,{host:result.host,signal});
      if (answer) {
        await peer.setRemoteDescription(answer);
        return connected();
      }
      await new Promise(resolve => setTimeout(resolve,550));
    }
  }
  // Waits for the peers to connect. If they cannot, closes this peer (leaving
  // `signal` alone, so the caller still reports the reason) and rejects.
  async function connected() {
    try { await connection(peer,signal,CONNECT_MS); }
    catch (error) { if (!signal.aborted) peer.close(); throw error; }
  }
  async function join(room) {
    if (!valid(room)) throw new Error('Enter an invite link or room code');
    const path='/'+room;
    await peer.setRemoteDescription(await rpc(path+'/offer',{signal}));
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer,signal);
    await rpc(path+'/answer',{method:'POST',body:peer.localDescription,signal});
    return connected();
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
