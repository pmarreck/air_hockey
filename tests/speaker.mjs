// Sound reaching a speaker. A private PulseAudio server with a virtual
// speaker (a null sink) takes Chromium's audio output, and parec records
// what arrives there: silence before the player's first click, the table's
// sounds after it, and silence again once sound is turned off. Needs
// pulseaudio and parec on the PATH.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium, until} from './chromium.mjs';

const product = resolve(process.env.AIR_HOCKEY_PRODUCT), root = join(product, 'share', 'air-hockey');
const {makeServer} = await import(pathToFileURL(join(root, 'server.mjs')));
// PulseAudio's default rate, which Chromium plays at: a speaker at any other
// rate would resample, and resampling overshoots a limited waveform.
const RATE = 44100;
// Full scale is 32767. The blower's hum alone peaks near 300; a hit near
// 20000. Silence from a null sink is exactly zero, and the limiter keeps the
// loudest moments below full scale.
const HEARD = 1000, SILENT = 10, CLIPPED = 32700;

const scratch = await mkdtemp(join(tmpdir(), 'air-hockey-speaker-'));
const socket = join(scratch, 'native');
// The server needs no D-Bus session, and must not meet the desktop's own.
const env = {...process.env, XDG_RUNTIME_DIR: scratch, HOME: scratch, PULSE_SERVER: 'unix:' + socket};
delete env.DBUS_SESSION_BUS_ADDRESS;
const pulse = spawn('pulseaudio', ['-n', '--daemonize=no', '--use-pid-file=no', '--system=no', '--exit-idle-time=-1',
  '--disable-shm=yes', '--log-target=stderr', '--log-level=error',
  '-L', `module-native-protocol-unix socket=${socket} auth-anonymous=1`,
  '-L', `module-null-sink sink_name=speaker rate=${RATE}`], {env, stdio: ['ignore', 'ignore', 'inherit']});
let recorder = null, chromium = null, server = null;
try {
  await until(() => spawnSync('pactl', ['info'], {env}).status === 0, Boolean, 'the audio server', 10000);
  // Everything that reaches the speaker, each piece stamped when it arrived.
  const heard = [];
  recorder = spawn('parec', ['--device=speaker.monitor', '--format=s16le', `--rate=${RATE}`, '--channels=2', '--raw'],
    {env, stdio: ['ignore', 'pipe', 'inherit']});
  recorder.stdout.on('data', data => heard.push({at: performance.now(), data}));
  const loudest = (from, to = performance.now()) => {
    let peak = 0;
    for (const {at, data} of heard) {
      if (at < from || at > to) continue;
      for (let i = 0; i + 1 < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
    }
    return peak;
  };
  const pause = ms => new Promise(done => setTimeout(done, ms));

  server = await makeServer({root: join(root, 'web')});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  Object.assign(process.env, {PULSE_SERVER: env.PULSE_SERVER});
  chromium = await launchChromium();
  const page = await chromium.page('', {width: 1440, height: 900, mobile: false});
  await page.navigate('http://127.0.0.1:' + server.address().port);
  await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled", 'startup');

  // Nothing may sound before the first click: not even the blower.
  const opened = performance.now();
  await pause(2000);
  const before = loudest(opened);
  assert.ok(before <= SILENT, `silent before the first click: peak ${before}`);

  const box = await page.evaluate("document.getElementById('table').getBoundingClientRect().toJSON()");
  // The click starts practice. Held down partway up the player's half, it
  // sends the paddle up the middle into the serve, a hard hit at once, and
  // keeps it there for the rally.
  const [x, y] = [box.x + box.width / 2, box.y + box.height * .62];
  const clicked = performance.now();
  await page.cdp('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'left', clickCount: 1});
  await until(() => loudest(clicked), peak => peak >= HEARD, 'the table heard at the speaker', 15000);

  // A rally, with hits overlapping, never clips.
  await pause(6000);
  const rally = loudest(clicked);
  assert.ok(rally < CLIPPED, `no clipping in play: peak ${rally}`);

  // Turned off, the speaker goes quiet and stays quiet.
  await page.evaluate("document.getElementById('sound').click()");
  await page.wait("document.getElementById('sound').getAttribute('aria-pressed')==='false'", 'sound off');
  await pause(700);
  const quiet = performance.now();
  await pause(2500);
  const after = loudest(quiet);
  assert.ok(after <= SILENT, `silent once sound is off: peak ${after}`);
  await page.cdp('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'left', clickCount: 1});
  assert.deepEqual(chromium.errors, []);
  console.log(`Chromium speaker: through a virtual speaker, the game is silent before the first click, heard after it without clipping (peak ${rally} of 32767), and silent once sound is off`);
} finally {
  await chromium?.close();
  if (server) await new Promise(done => server.close(done));
  for (const child of [recorder, pulse]) if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  await rm(scratch, {recursive: true, force: true});
}
