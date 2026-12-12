// Pairing without a server. The host makes an offer and shows it as a code;
// the guest answers it and shows its answer as a code; the host takes that
// answer. web/codes.mjs packs each description into its code.
import {decodeDescription, encodeDescription, midOf} from './codes.mjs';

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
// How long a guest that has shown its reply waits for the host to take it
// and connect: long enough to scan a code across a table.
export const REPLY_MS = 120000;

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
  // The host's offer, as a code for `showOffer`.
  async function host(showOffer) {
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer,signal);
    if (!signal.aborted) showOffer(encodeDescription(peer.localDescription));
  }
  // The host takes the guest's reply code and connects. A code that cannot be
  // read, or that the browser refuses, leaves the offer standing, so the host
  // can scan again. One invite pairs one guest: a reply taken again, as when
  // the host scans twice, waits on the first and ends as it does.
  let taken = null;
  async function accept(code) {
    const answer = decodeDescription(code,{expect:'answer',mid:midOf(peer.localDescription?.sdp ?? '')});
    taken ??= peer.setRemoteDescription(answer).then(() => connected(CONNECT_MS), error => { taken = null; throw error; });
    return taken;
  }
  // Waits for the peers to connect. If they cannot, closes this peer (leaving
  // `signal` alone, so the caller still reports the reason) and rejects.
  async function connected(ms) {
    try { await connection(peer,signal,ms); }
    catch (error) { if (!signal.aborted) peer.close(); throw error; }
  }
  // The guest answers the host's offer code, shows its reply as a code for
  // `showReply`, and connects once the host takes it.
  async function join(code, showReply) {
    await peer.setRemoteDescription(decodeDescription(code,{expect:'offer'}));
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer,signal);
    if (signal.aborted) return;
    showReply(encodeDescription(peer.localDescription));
    return connected(REPLY_MS);
  }
  async function connectionPath() {
    const states=await peer.getStats();
    const transport=[...states.values()].find(report=>report.type==='transport'&&report.selectedCandidatePairId);
    const pair=transport ? states.get(transport.selectedCandidatePairId) :
      [...states.values()].find(report=>report.type==='candidate-pair'&&report.nominated&&report.state==='succeeded');
    if (!pair) return null;
    return [states.get(pair.localCandidateId)?.candidateType,states.get(pair.remoteCandidateId)?.candidateType];
  }
  return {host,accept,join,close,connectionPath,signal};
}
