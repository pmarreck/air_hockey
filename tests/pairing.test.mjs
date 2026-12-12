// Pairing by codes, against a fake RTCPeerConnection that hands out real
// descriptions (a Firefox offer and a Safari answer). A pair that never
// connects must fail with a reason instead of waiting forever, as it once
// did between an iPhone and a Windows PC whose browsers could not resolve
// each other's mDNS addresses.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {encodeDescription} from '../web/codes.mjs';
import {CONNECT_MS, newPair, REPLY_MS, unreachable} from '../web/pairing.mjs';

const fixtures = JSON.parse(await readFile(new URL('fixtures/descriptions.json', import.meta.url), 'utf8'));
const OFFER = fixtures['firefox-164-windows-offer'], ANSWER = fixtures['safari-ios-18-answer'];
const NOT_FOUND = /^Could not find the other device on this network\./;
const BLOCKED = /^Found the other device but could not connect to it\./;

test('the reason names whether any address pair was found', () => {
  assert.match(unreachable([]), NOT_FOUND);
  assert.match(unreachable([{type: 'local-candidate'}, {type: 'remote-candidate'}]), NOT_FOUND);
  assert.match(unreachable([{type: 'candidate-pair', state: 'failed'}]), BLOCKED);
});

class FakePeer extends EventTarget {
  connectionState = 'new';
  iceGatheringState = 'complete';
  signalingState = 'stable';
  closed = false;
  reports = [];
  constructor() { super(); FakePeer.last = this; }
  createDataChannel(label) { return {label, close() {}}; }
  async createOffer() { return OFFER; }
  async createAnswer() { return ANSWER; }
  async setLocalDescription(description) {
    this.localDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(description) {
    this.remoteDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
  }
  async getStats() { return new Map(this.reports.map((report, i) => [String(i), report])); }
  close() { this.closed = true; }
  become(state) { this.connectionState = state; this.dispatchEvent(new Event('connectionstatechange')); }
}

// Lets pending promise chains run; setImmediate is not among the mocked timers.
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

function setup(t, role) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const saved = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = FakePeer;
  t.after(() => { globalThis.RTCPeerConnection = saved; });
  return newPair(role, () => {}, () => {});
}

// The outcome of `promise` so far: pending, or how it settled.
function watch(promise) {
  const outcome = {settled: false};
  promise.then(value => Object.assign(outcome, {settled: true, value}),
    error => Object.assign(outcome, {settled: true, error}));
  return outcome;
}

test('a host shows its offer as a code and connects once it takes the guest\'s reply', async t => {
  const pair = setup(t, 'host');
  let offer = null;
  await pair.host(code => { offer = code; });
  assert.equal(offer, encodeDescription(OFFER));
  const outcome = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  // The answer is rebuilt for the offer's media section.
  assert.equal(FakePeer.last.remoteDescription.type, 'answer');
  assert.match(FakePeer.last.remoteDescription.sdp, /a=ice-ufrag:THs5\r\n/);
  FakePeer.last.become('connected');
  await settle();
  assert.deepEqual(outcome, {settled: true, value: undefined});
});

test('a host that is handed the wrong code keeps its offer open for the right one', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  await assert.rejects(pair.accept(encodeDescription(OFFER)), /invite code/);
  await assert.rejects(pair.accept('garbled!'), /letters, digits/);
  assert.equal(FakePeer.last.signalingState, 'have-local-offer');
  const outcome = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  FakePeer.last.become('connected');
  await settle();
  assert.equal(outcome.settled && !outcome.error, true);
});

test('a guest shows its reply and gives up only after the host had time to scan it', async t => {
  const pair = setup(t, 'guest');
  let reply = null;
  const outcome = watch(pair.join(encodeDescription(OFFER), code => { reply = code; }));
  await settle();
  assert.equal(reply, encodeDescription(ANSWER));
  assert.equal(FakePeer.last.remoteDescription.type, 'offer');
  t.mock.timers.tick(REPLY_MS - 1);
  await settle();
  assert.equal(outcome.settled, false, 'still waiting just before the deadline');
  t.mock.timers.tick(1);
  await settle();
  assert.match(outcome.error?.message ?? '', NOT_FOUND);
  assert.equal(FakePeer.last.closed, true, 'the abandoned peer is closed');
  assert.equal(pair.signal.aborted, false, 'the caller still reports the reason');
});

test('a host that took a reply gives up after the connection deadline', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  const outcome = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  t.mock.timers.tick(CONNECT_MS);
  await settle();
  assert.match(outcome.error?.message ?? '', NOT_FOUND);
});

test('a failed connection reports the reason without waiting for the deadline', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  const outcome = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  FakePeer.last.reports = [{type: 'candidate-pair', state: 'failed'}];
  FakePeer.last.become('failed');
  await settle();
  assert.match(outcome.error?.message ?? '', BLOCKED);
});

test('a guest refuses a reply code in place of an invite', async t => {
  const pair = setup(t, 'guest');
  await assert.rejects(pair.join(encodeDescription(ANSWER), () => {}), /reply code/);
});

test('closing the pair while it connects stops waiting quietly', async t => {
  const pair = setup(t, 'guest');
  const outcome = watch(pair.join(encodeDescription(OFFER), () => {}));
  await settle();
  pair.close();
  await settle();
  assert.equal(outcome.settled, true);
  assert.equal(pair.signal.aborted, true, 'the caller ignores an aborted attempt');
});

// One invite pairs one guest. A host scanning the reply again, or tapping
// Connect twice, while the first connects or once it has, must not see an
// error that reads as if hosting failed.
test('a reply taken again while the host connects, or once it has, waits on the first', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  const first = watch(pair.accept(encodeDescription(ANSWER)));
  const again = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  const late = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  assert.deepEqual([again.settled, late.settled], [false, false], 'still connecting');
  FakePeer.last.become('connected');
  await settle();
  for (const outcome of [first, again, late]) assert.deepEqual(outcome, {settled: true, value: undefined});
  assert.equal(await pair.accept(encodeDescription(ANSWER)), undefined, 'and once connected');
});

test('a reply taken again after the connection failed gives the reason it failed', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  const first = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  t.mock.timers.tick(CONNECT_MS);
  await settle();
  assert.match(first.error?.message ?? '', NOT_FOUND);
  await assert.rejects(pair.accept(encodeDescription(ANSWER)), error => NOT_FOUND.test(error.message));
});

test('a reply the browser refuses leaves the offer open for another', async t => {
  const pair = setup(t, 'host');
  await pair.host(() => {});
  const peer = FakePeer.last;
  peer.setRemoteDescription = async () => { delete peer.setRemoteDescription; throw new Error('Failed to set remote answer sdp'); };
  await assert.rejects(pair.accept(encodeDescription(ANSWER)), /remote answer/);
  const outcome = watch(pair.accept(encodeDescription(ANSWER)));
  await settle();
  peer.become('connected');
  await settle();
  assert.deepEqual(outcome, {settled: true, value: undefined});
});
