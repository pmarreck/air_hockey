// Pairing's connection deadline, against a fake RTCPeerConnection and pairing
// service. A pair that never connects must fail with a reason instead of
// waiting forever (as it did between an iPhone and a Windows PC whose browsers
// could not resolve each other's mDNS addresses).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CONNECT_MS,newPair,unreachable} from '../web/pairing.mjs';

const NOT_FOUND = /^Could not find the other device on this network\./;
const BLOCKED = /^Found the other device but could not connect to it\./;

test('the reason names whether any address pair was found', () => {
  assert.match(unreachable([]), NOT_FOUND);
  assert.match(unreachable([{type: 'local-candidate'}, {type: 'remote-candidate'}]), NOT_FOUND);
  assert.match(unreachable([{type: 'candidate-pair', state: 'failed'}]), BLOCKED);
});

const ROOM = 'abcdefghijklmnopqrstuv';

class FakePeer extends EventTarget {
  connectionState = 'new';
  iceGatheringState = 'complete';
  closed = false;
  reports = [];
  constructor() { super(); FakePeer.last = this; }
  createDataChannel(label) { return {label, close() {}}; }
  async createOffer() { return {type: 'offer', sdp: 'offer'}; }
  async createAnswer() { return {type: 'answer', sdp: 'answer'}; }
  async setLocalDescription(description) { this.localDescription = description; }
  async setRemoteDescription(description) { this.remoteDescription = description; }
  async getStats() { return new Map(this.reports.map((report, i) => [String(i), report])); }
  close() { this.closed = true; }
  become(state) { this.connectionState = state; this.dispatchEvent(new Event('connectionstatechange')); }
}

// A pairing service with one room whose guest has already answered.
function service() {
  const json = data => ({ok: true, json: async () => data});
  return async (url, {method = 'GET'} = {}) => {
    if (method === 'POST' && url === '/api/rooms') return json({room: ROOM, host: ROOM, invite: 'https://table.example/?join=' + ROOM});
    if (url.endsWith('/offer')) return json({type: 'offer', sdp: 'offer'});
    if (url.endsWith('/answer')) return json(method === 'POST' ? {} : {type: 'answer', sdp: 'answer'});
    throw new Error('unexpected request ' + method + ' ' + url);
  };
}

// Lets pending promise chains run; setImmediate is not among the mocked timers.
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

function setup(t) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const saved = {peer: globalThis.RTCPeerConnection, fetch: globalThis.fetch};
  globalThis.RTCPeerConnection = FakePeer;
  globalThis.fetch = service();
  t.after(() => { globalThis.RTCPeerConnection = saved.peer; globalThis.fetch = saved.fetch; });
  return newPair('guest', () => {}, () => {});
}

// The outcome of `promise` so far: pending, or how it settled.
function watch(promise) {
  const outcome = {settled: false};
  promise.then(value => Object.assign(outcome, {settled: true, value}),
    error => Object.assign(outcome, {settled: true, error}));
  return outcome;
}

test('a guest that never connects gives up after the deadline with the reason', async t => {
  const pair = setup(t);
  const outcome = watch(pair.join(ROOM));
  await settle();
  t.mock.timers.tick(CONNECT_MS - 1);
  await settle();
  assert.equal(outcome.settled, false, 'still waiting just before the deadline');
  t.mock.timers.tick(1);
  await settle();
  assert.match(outcome.error?.message ?? '', NOT_FOUND);
  assert.equal(FakePeer.last.closed, true, 'the abandoned peer is closed');
  assert.equal(pair.signal.aborted, false, 'the caller still reports the reason');
});

test('a host that connects in time resolves', async t => {
  const pair = setup(t);
  const outcome = watch(pair.host(() => {}));
  await settle();
  FakePeer.last.become('connecting');
  FakePeer.last.become('connected');
  await settle();
  assert.deepEqual(outcome, {settled: true, value: undefined});
  assert.equal(FakePeer.last.closed, false);
});

test('a failed connection reports the reason without waiting for the deadline', async t => {
  const pair = setup(t);
  const outcome = watch(pair.host(() => {}));
  await settle();
  FakePeer.last.reports = [{type: 'candidate-pair', state: 'failed'}];
  FakePeer.last.become('failed');
  await settle();
  assert.match(outcome.error?.message ?? '', BLOCKED);
});

test('closing the pair while it connects stops waiting quietly', async t => {
  const pair = setup(t);
  const outcome = watch(pair.join(ROOM));
  await settle();
  pair.close();
  await settle();
  assert.equal(outcome.settled, true);
  assert.equal(pair.signal.aborted, true, 'the caller ignores an aborted attempt');
});
