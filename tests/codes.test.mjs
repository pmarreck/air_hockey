// Pairing codes, from real descriptions: an offer from Firefox on Windows and
// an answer from Safari on an iPhone, as each browser produced them.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {CodeError, decodeDescription, encodeDescription, midOf} from '../web/codes.mjs';

const fixtures = JSON.parse(await readFile(new URL('fixtures/descriptions.json', import.meta.url), 'utf8'));
const firefox = fixtures['firefox-164-windows-offer'], safari = fixtures['safari-ios-18-answer'];
const lines = sdp => sdp.split('\r\n');
const attribute = (sdp, name) => lines(sdp).find(line => line.startsWith('a=' + name + ':'));
const candidates = sdp => lines(sdp).filter(line => line.startsWith('a=candidate:'))
  .map(line => line.split(' ')).map(parts => [parts[2].toLowerCase(), parts[4], parts[5], parts[7]]);

test('an offer keeps its ICE login, fingerprint, DTLS role and UDP candidates', () => {
  const code = encodeDescription(firefox);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  assert.ok(code.length < 200, 'short enough for a small QR code: ' + code.length);
  const {type, sdp} = decodeDescription(code, {expect: 'offer'});
  assert.equal(type, 'offer');
  for (const name of ['ice-ufrag', 'ice-pwd', 'fingerprint', 'setup']) {
    assert.equal(attribute(sdp, name), attribute(firefox.sdp, name), name);
  }
  // Firefox's TCP candidates are left out; a data channel uses UDP.
  assert.deepEqual(candidates(sdp), candidates(firefox.sdp).filter(([protocol]) => protocol === 'udp'));
  assert.equal(attribute(sdp, 'mid'), 'a=mid:0');
  assert.ok(lines(sdp).includes('m=application 9 UDP/DTLS/SCTP webrtc-datachannel'));
});

test('an answer is rebuilt with the mid of the offer it answers', () => {
  const code = encodeDescription(safari);
  const {type, sdp} = decodeDescription(code, {expect: 'answer', mid: 'sdparta_0'});
  assert.equal(type, 'answer');
  assert.equal(attribute(sdp, 'setup'), 'a=setup:active');
  assert.equal(attribute(sdp, 'mid'), 'a=mid:sdparta_0');
  assert.ok(lines(sdp).includes('a=group:BUNDLE sdparta_0'));
  assert.deepEqual(candidates(sdp), candidates(safari.sdp));
  assert.equal(midOf(firefox.sdp), '0');
});

test('addresses shown directly, IPv4 and IPv6, survive the trip', () => {
  const sdp = safari.sdp.replace(/a=candidate:.*\r\n/, [
    'a=candidate:1 1 udp 2113937151 192.0.2.24 54304 typ host',
    'a=candidate:2 1 udp 2113937150 fd00::1:2 54305 typ host',
    'a=candidate:3 1 udp 1677729535 203.0.113.9 61000 typ srflx raddr 0.0.0.0 rport 0',
  ].join('\r\n') + '\r\n');
  const decoded = decodeDescription(encodeDescription({type: 'answer', sdp}), {expect: 'answer'}).sdp;
  assert.deepEqual(candidates(decoded), [
    ['udp', '192.0.2.24', '54304', 'host'],
    ['udp', 'fd00:0:0:0:0:0:1:2', '54305', 'host'],
    ['udp', '203.0.113.9', '61000', 'srflx'],
  ]);
});

test('a code of the wrong kind, a damaged code and a cut-short code are refused with a reason', () => {
  const offer = encodeDescription(firefox), answer = encodeDescription(safari);
  assert.throws(() => decodeDescription(offer, {expect: 'answer'}), {message: /invite code/});
  assert.throws(() => decodeDescription(answer, {expect: 'offer'}), {message: /reply code/});
  assert.throws(() => decodeDescription(offer.slice(0, -6), {expect: 'offer'}), {message: /cut short/});
  assert.throws(() => decodeDescription(offer + 'AAAA', {expect: 'offer'}), {message: /damaged/});
  assert.throws(() => decodeDescription('not a code!', {expect: 'offer'}), CodeError);
  assert.throws(() => decodeDescription('Ag' + offer.slice(2), {expect: 'offer'}), {message: /another version/});
  assert.throws(() => encodeDescription({type: 'offer', sdp: firefox.sdp.replace(/a=candidate:.*\r\n/g, '')}), {message: /no address/});
});
