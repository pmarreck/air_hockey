// The JavaScript side of the Joy interface in ui/app.roc. It mounts the app,
// performs the effects the app asks for and reports what the game does as
// events on the app's `air/events` subscription. The event numbers and Wire
// fields match `decode` in ui/app.roc.
import {defineEffect, defineSubscription, mount, WireWriter} from './joy-runtime.js';
import {LEVEL_NAMES} from './opponent.mjs';

const ROLES = ['practice', 'host', 'guest'];
// The states of a check for a newer build, numbered as `update_state` in
// ui/app.roc decodes them.
export const UPDATE = ['checking', 'latest', 'ready', 'failed', 'unavailable'];

// `handlers` performs the app's effects: play(role, code), lobby(open),
// copy(text) resolving to whether it reached the clipboard, install(),
// checkForUpdate(), reload(), level(name) (one of LEVEL_NAMES), accept(code)
// for the host taking a reply, scan(on) to start or stop the camera,
// sound(on) to turn the table's sound on or off, swap(on) to trade the
// sides of the table and the controls, pause(on) to pause or resume, air()
// to flip this player's air switch, settings(list) for this device's new
// table settings (whole numbers in the order of core/Settings.roc),
// inside(open) to turn the table over to its settings or back, end() to end
// a match with a friend for both, again() to start the next one (a guest's
// page asks the host's), and tally(wins) for the host's page to send its
// tally of games won, [red, blue], to the guest's.
export async function mountInterface({wasm, root, flags, handlers}) {
  let emit = null;
  const waiting = [];
  defineSubscription('air/events', (args, host, emitter) => {
    emit = emitter;
    for (const event of waiting.splice(0)) emitter(event);
    return () => { if (emit === emitter) emit = null; };
  });
  defineEffect('air/play', args => handlers.play(ROLES[args.u8()], args.str()));
  defineEffect('air/lobby', args => handlers.lobby(args.bool()));
  defineEffect('air/copy', async args => new WireWriter().bool(await handlers.copy(args.str())));
  defineEffect('air/install', () => handlers.install());
  defineEffect('air/check-update', () => handlers.checkForUpdate());
  defineEffect('air/reload', () => handlers.reload());
  defineEffect('air/level', args => handlers.level(LEVEL_NAMES[args.u8()]));
  defineEffect('air/accept', args => handlers.accept(args.str()));
  defineEffect('air/scan', args => handlers.scan(args.bool()));
  defineEffect('air/sound', args => handlers.sound(args.bool()));
  defineEffect('air/swap', args => handlers.swap(args.bool()));
  defineEffect('air/pause', args => handlers.pause(args.bool()));
  defineEffect('air/air', () => handlers.air());
  defineEffect('air/settings', args => {
    const count = args.u8(), list = [];
    for (let i = 0; i < count; i++) list.push(args.i64());
    handlers.settings(list);
  });
  defineEffect('air/inside', args => handlers.inside(args.bool()));
  defineEffect('air/end', () => handlers.end());
  defineEffect('air/again', () => handlers.again());
  defineEffect('air/tally', args => handlers.tally([args.u64(), args.u64()]));
  await mount({wasm, root, flags});

  // Events sent before the subscription starts wait for it.
  const send = (kind, write = w => w) => {
    const event = write(new WireWriter().u8(kind));
    if (emit) emit(event);
    else waiting.push(event);
  };
  return Object.freeze({
    ready: () => send(1),
    failed: message => send(2, w => w.str(message)),
    score: ([red, blue], finished) => send(3, w => w.u64(red).u64(blue).bool(finished)),
    invited: (url, qr) => send(4, w => w.str(url).str(qr)),
    started: () => send(5),
    route: (local, remote) => send(6, w => w.str(local).str(remote)),
    waiting: stalled => send(7, w => w.bool(stalled)),
    problem: message => send(8, w => w.str(message)),
    status: message => send(9, w => w.str(message)),
    connection: state => send(10, w => w.str(state)),
    disconnected: () => send(11),
    installOffer: available => send(12, w => w.bool(available)),
    lobbyClosed: () => send(13),
    // How a check for a newer build went; `UPDATE` names the states.
    update: state => send(14, w => w.u8(UPDATE.indexOf(state))),
    replied: (url, qr) => send(15, w => w.str(url).str(qr)),
    scanned: text => send(16, w => w.str(text)),
    paused: on => send(17, w => w.bool(on)),
    air: on => send(18, w => w.bool(on)),
    // The host's table settings, which this guest plays.
    matchSettings: list => send(19, w => list.reduce((writer, n) => writer.i64(n), w.u8(list.length))),
    // The other player ended the match.
    ended: () => send(20),
    // The guest asked this host for a rematch.
    rematch: () => send(21),
    // The host's tally of games won, which this guest shows.
    tally: ([red, blue]) => send(22, w => w.u64(red).u64(blue)),
    // This player's mouse took the table, or let go of it.
    grabbed: on => send(23, w => w.bool(on)),
  });
}
