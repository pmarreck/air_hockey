// Pairing codes. With no server, two players pair by passing each other one
// code each: the host's offer and the guest's answer. A code carries only what
// a data-channel connection needs from a WebRTC session description: the ICE
// login (ufrag and password), the DTLS certificate's SHA-256 fingerprint, the
// DTLS role, and the UDP address candidates. The receiver rebuilds a minimal
// standard description from it. Codes are base64url, about 150 characters for
// two candidates, so they fit a small QR code or a link.
//
// Bytes: version, flags (bit 0: answer; bits 1-2: DTLS setup), ufrag and
// password (each a length byte and ASCII), the 32-byte fingerprint, a
// candidate count, then per candidate a kind byte (low nibble: address form;
// high nibble: candidate type), the address and a 16-bit port.
const VERSION = 1;
const SETUPS = ['actpass', 'active', 'passive'];
const TYPES = ['host', 'srflx', 'prflx', 'relay'];
const IPV4 = 0, IPV6 = 1, MDNS = 2, NAME = 3;
const UUID = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i;

export class CodeError extends Error {}

function attribute(sdp, name) {
  const line = sdp.split(/\r?\n/).find(text => text.startsWith('a=' + name + ':'));
  return line?.slice(name.length + 3).trim();
}

function base64url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unbase64url(code) {
  if (!/^[A-Za-z0-9_-]+$/.test(code)) throw new CodeError('A pairing code uses only letters, digits, - and _.');
  const text = atob(code.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((code.length + 3) % 4));
  return Uint8Array.from(text, character => character.charCodeAt(0));
}

function ipv6Bytes(address) {
  const [head, tail = ''] = address.split('::');
  const parts = head ? head.split(':') : [], rest = tail ? tail.split(':') : [];
  const groups = address.includes('::') ? [...parts, ...Array(8 - parts.length - rest.length).fill('0'), ...rest] : parts;
  if (groups.length !== 8 || !groups.every(group => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.flatMap(group => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]);
}

function addressBytes(address) {
  const uuid = UUID.exec(address);
  if (uuid) return [MDNS, uuid.slice(1).join('').match(/../g).map(pair => parseInt(pair, 16))];
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (ipv4 && ipv4.slice(1).every(part => Number(part) < 256)) return [IPV4, ipv4.slice(1).map(Number)];
  const ipv6 = address.includes(':') ? ipv6Bytes(address) : null;
  if (ipv6) return [IPV6, ipv6];
  const name = [...new TextEncoder().encode(address)];
  if (name.length > 255) throw new CodeError('A candidate address is too long for a pairing code.');
  return [NAME, [name.length, ...name]];
}

// The code for a local session description (an RTCSessionDescription or its
// JSON form) once ICE gathering is complete.
export function encodeDescription({type, sdp}) {
  if (type !== 'offer' && type !== 'answer') throw new CodeError('Only offers and answers have pairing codes.');
  const ufrag = attribute(sdp, 'ice-ufrag'), pwd = attribute(sdp, 'ice-pwd');
  const fingerprint = attribute(sdp, 'fingerprint'), setup = SETUPS.indexOf(attribute(sdp, 'setup'));
  if (!ufrag || !pwd || ufrag.length > 255 || pwd.length > 255) throw new CodeError('The description has no usable ICE login.');
  const [algorithm, hex = ''] = fingerprint?.split(' ') ?? [];
  const digest = hex.split(':').map(pair => parseInt(pair, 16));
  if (algorithm?.toLowerCase() !== 'sha-256' || digest.length !== 32 || digest.some(Number.isNaN)) {
    throw new CodeError('The description has no SHA-256 certificate fingerprint.');
  }
  if (setup < 0) throw new CodeError('The description has no DTLS role.');
  const candidates = [];
  let count = 0;
  for (const line of sdp.split(/\r?\n/).filter(text => text.startsWith('a=candidate:'))) {
    const [, , protocol, , address, port, , kind] = line.slice(12).split(' ');
    const type = TYPES.indexOf(kind);
    // Data channels need UDP; TCP candidates only cost space.
    if (protocol.toLowerCase() !== 'udp' || type < 0 || count === 255) continue;
    const [form, bytes] = addressBytes(address);
    candidates.push(form | type << 4, ...bytes, Number(port) >> 8, Number(port) & 255);
    count++;
  }
  if (!count) throw new CodeError('The description has no address to reach this device.');
  const ascii = text => [text.length, ...[...text].map(character => character.charCodeAt(0))];
  return base64url(Uint8Array.from([VERSION, (type === 'answer' ? 1 : 0) | setup << 1,
    ...ascii(ufrag), ...ascii(pwd), ...digest, count, ...candidates]));
}

// The session description in `code`, which must be an `expect` ('offer' or
// 'answer'). `mid` names the media section: an answer must use the mid of the
// offer it answers, which only the offerer knows.
export function decodeDescription(code, {expect, mid = '0'}) {
  const bytes = unbase64url(code.trim());
  let at = 0;
  const take = count => {
    if (at + count > bytes.length) throw new CodeError('This pairing code is cut short. Copy or scan all of it.');
    const part = bytes.subarray(at, at + count);
    at += count;
    return part;
  };
  const text = () => String.fromCharCode(...take(take(1)[0]));
  const [version, flags] = take(2);
  if (version !== VERSION) throw new CodeError('This pairing code is from another version of Air Hockey. Both players need the same version.');
  const type = flags & 1 ? 'answer' : 'offer';
  if (type !== expect) {
    throw new CodeError(expect === 'offer' ? 'This is a reply code. Scan the code the hosting player shows.'
      : 'This is an invite code. Scan the reply the joining player shows.');
  }
  const setup = SETUPS[flags >> 1 & 3];
  if (!setup) throw new CodeError('This pairing code is damaged.');
  const ufrag = text(), pwd = text();
  if (!/^[A-Za-z0-9+/]{4,255}$/.test(ufrag) || !/^[A-Za-z0-9+/]{22,255}$/.test(pwd)) throw new CodeError('This pairing code is damaged.');
  const fingerprint = [...take(32)].map(byte => byte.toString(16).toUpperCase().padStart(2, '0')).join(':');
  const lines = [];
  for (let index = 0, count = take(1)[0]; index < count; index++) {
    const kind = take(1)[0], form = kind & 15, candidateType = TYPES[kind >> 4];
    let address;
    if (form === IPV4) address = [...take(4)].join('.');
    else if (form === IPV6) address = Array.from({length: 8}, (_, group) => ((bytes[at + group * 2] << 8) | bytes[at + group * 2 + 1]).toString(16)).join(':'), take(16);
    else if (form === MDNS) {
      const hex = [...take(16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      address = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
    } else if (form === NAME) address = new TextDecoder().decode(take(take(1)[0]));
    else throw new CodeError('This pairing code is damaged.');
    if (!candidateType) throw new CodeError('This pairing code is damaged.');
    const [high, low] = take(2), port = high << 8 | low;
    // Priorities follow RFC 8445's formula for the candidate's type, highest first.
    const preference = [126, 100, 110, 0][kind >> 4];
    lines.push(`a=candidate:${index + 1} 1 udp ${preference * 2 ** 24 + (65535 - index) * 2 ** 8 + 255} ${address} ${port} typ ${candidateType}`);
  }
  if (at !== bytes.length) throw new CodeError('This pairing code is damaged.');
  if (!lines.length) throw new CodeError('This pairing code has no address to reach the other device.');
  const sdp = ['v=0', `o=- ${Date.now()} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', `a=group:BUNDLE ${mid}`,
    'a=msid-semantic: WMS', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fingerprint}`, `a=setup:${setup}`,
    `a=mid:${mid}`, 'a=sctp-port:5000', 'a=max-message-size:262144', ...lines, 'a=end-of-candidates', ''].join('\r\n');
  return {type, sdp};
}

// The mid of the first media section of a description.
export const midOf = sdp => attribute(sdp, 'mid') ?? '0';
