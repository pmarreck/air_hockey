// The table's sounds, synthesized in Web Audio from noise and tones, with no
// recordings: a hard plastic clack for the paddle, a duller knock for the
// rails, a ringing post, the puck dropping into a goal and rattling down the
// return, and the hum of the blower under the table. Each sound comes from
// where it happened, left to right across the table.

// How loud the blower hums under the other sounds, out of 1.
export const HUM = .045;
// The shortest gap, in seconds, between two sounds of one kind; a puck
// trapped and rattling makes one sound each time, not a buzz.
const GAP = .035;
// Filtered noise keeps little of its energy, so hits are made this much
// louder: the rally is the loudest part of the game, as on a real table.
const HIT = 8;

// One second of white noise from a fixed seed, so a sound renders the same
// every time.
function noise(context) {
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 0x2545f491;
  for (let i = 0; i < samples.length; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    samples[i] = (seed >>> 0) / 0x80000000 - 1;
  }
  return buffer;
}

// The sounds, played into `context` (an AudioContext or an
// OfflineAudioContext): play(sound, time) for a sound from web/sounds.mjs,
// and hum(level, air) to set the blower's level, spun up to `air` (0 to 1).
export function voices(context) {
  const master = context.createDynamicsCompressor();
  master.threshold.value = -8;
  master.ratio.value = 3;
  // A soft limit last: sounds that overlap, a hit on a hit with the hum
  // beneath, round off below full scale instead of clipping into crackle.
  // Quiet sounds pass almost unchanged.
  const headroom = context.createGain(), limit = context.createWaveShaper();
  headroom.gain.value = .6;
  limit.curve = Float32Array.from({length: 2049}, (_, i) => .95 * Math.tanh(2.2 * (i / 1024 - 1)) / Math.tanh(2.2));
  // No oversampling: its filter can overshoot the curve, and the curve's
  // ceiling is the guarantee.
  master.connect(headroom).connect(limit).connect(context.destination);
  const white = noise(context);
  // Each burst starts somewhere else in the noise, in a fixed rotation.
  let bursts = 0;
  // A sound `across` the table, from 0 at the listener's left to 1 at their right.
  const placed = across => {
    if (!context.createStereoPanner) return master;
    const pan = context.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, (across * 2 - 1) * .7));
    pan.connect(master);
    return pan;
  };
  // A gain that rises at once to `level` at `time` and dies away over `decay` seconds.
  const envelope = (out, time, level, decay) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level, time + .002);
    gain.gain.exponentialRampToValueAtTime(.0001, time + decay);
    gain.connect(out);
    return gain;
  };
  // A burst of noise through a filter.
  const burst = (out, time, {type = 'bandpass', frequency, q = 1, level, decay}) => {
    const source = context.createBufferSource();
    source.buffer = white;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    source.connect(filter).connect(envelope(out, time, level, decay));
    source.start(time, (bursts++ * .137) % .5, decay + .05);
  };
  // A tone that may slide from `frequency` toward `to`.
  const tone = (out, time, {type = 'sine', frequency, to = frequency, level, decay}) => {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + decay);
    oscillator.connect(envelope(out, time, level, decay));
    oscillator.start(time);
    oscillator.stop(time + decay + .05);
  };
  const notes = (out, time, pitches, {step, type, level, decay}) =>
    pitches.forEach((frequency, n) => tone(out, time + n * step, {type, frequency, level, decay: n === pitches.length - 1 ? decay * 2.5 : decay}));
  // How loud a hit of `strength` m/s sounds: soft taps stay audible, hard
  // shots reach full level.
  const loudness = strength => Math.max(.12, Math.min(1, (strength / 8) ** .6));

  const SOUNDS = {
    paddle(out, time, level) {
      burst(out, time, {frequency: 2600, q: 1.4, level: .9 * level, decay: .035});
      tone(out, time, {type: 'triangle', frequency: 950, to: 720, level: .5 * level, decay: .06});
    },
    // A lifted paddle set down on the table: a soft, low thud.
    land(out, time, level) {
      burst(out, time, {type: 'lowpass', frequency: 420, level: 1.6 * level, decay: .05});
      tone(out, time, {frequency: 95, to: 60, level: .8 * level, decay: .09});
    },
    rail(out, time, level) {
      burst(out, time, {frequency: 750, q: .9, level: .8 * level, decay: .07});
      tone(out, time, {frequency: 170, to: 110, level: .6 * level, decay: .1});
    },
    post(out, time, level) {
      burst(out, time, {frequency: 3600, q: 3, level: .5 * level, decay: .02});
      tone(out, time, {frequency: 1480, level: .35 * level, decay: .28});
      tone(out, time, {frequency: 2215, level: .2 * level, decay: .18});
    },
    goal(out, time, whose) {
      // The puck drops into the goal and rattles down the return.
      tone(out, time, {frequency: 120, to: 55, level: 1.4, decay: .22});
      burst(out, time, {type: 'lowpass', frequency: 600, level: 1.2, decay: .12});
      [.08, .14, .19, .23, .26].forEach((delay, n) =>
        burst(out, time + delay, {frequency: 1900 - n * 150, q: 1.6, level: 3 / (n + 1) ** .5, decay: .025}));
      // Then the table tells whose goal it was.
      if (whose > 0) notes(master, time + .3, [659.3, 987.8], {step: .12, type: 'triangle', level: .5, decay: .12});
      else notes(master, time + .3, [196, 146.8], {step: .16, type: 'sawtooth', level: .2, decay: .16});
    },
    won(out, time) { notes(master, time + .75, [523.3, 659.3, 784, 1046.5], {step: .11, type: 'triangle', level: .5, decay: .12}); },
    lost(out, time) { notes(master, time + .75, [392, 311.1, 261.6], {step: .2, type: 'triangle', level: .45, decay: .18}); },
  };

  const last = {};
  let blower = null;
  return {
    play(sound, time = context.currentTime) {
      const make = SOUNDS[sound.kind];
      if (!make || time - (last[sound.kind] ?? -1) < GAP) return false;
      last[sound.kind] = time;
      const hit = sound.kind === 'paddle' || sound.kind === 'rail' || sound.kind === 'post';
      make(placed(sound.across), time, hit ? HIT * loudness(sound.strength) : sound.strength);
      return true;
    },
    // The blower spins down with the air: quieter, and lower as the fan slows.
    hum(level, air = 1) {
      if (!blower && level > 0) {
        const source = context.createBufferSource();
        source.buffer = white;
        source.loop = true;
        const low = context.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = 340;
        const high = context.createBiquadFilter();
        high.type = 'highpass';
        high.frequency.value = 70;
        const gain = context.createGain();
        gain.gain.value = 0;
        source.connect(low).connect(high).connect(gain).connect(master);
        source.start();
        blower = {gain, source, low};
      }
      if (!blower) return;
      const now = context.currentTime;
      blower.gain.gain.setTargetAtTime(level * air, now, .15);
      blower.source.playbackRate.setTargetAtTime(.3 + .7 * air, now, .1);
      blower.low.frequency.setTargetAtTime(340 * (.35 + .65 * air), now, .1);
    },
  };
}

// The page's sound: off until the first touch, click or key press (browsers
// let a page make sound only after one), and switched on or off by the player.
// heard() counts the sounds played.
//
// With sound on, the game plays even when an iPhone's ring switch is set to
// silent, as a music player does: Safari's audio session type `playback`
// asks for that, where the default would mute the page. Turning sound off
// gives the session back.
export function tableAudio(on) {
  // `asked`: when the page asked to play while the browser held sound back.
  let context = null, sound = null, enabled = on, heard = 0, air = 1, asked = null;
  const running = () => context?.state === 'running';
  const session = type => { if (typeof navigator !== 'undefined' && navigator.audioSession) navigator.audioSession.type = type; };
  const ask = () => { if (!running()) { asked ??= performance.now(); context.resume().catch(() => {}); } };
  function start() {
    if (!enabled || typeof AudioContext !== 'function') return;
    session('playback');
    if (!context) {
      context = new AudioContext({latencyHint: 'interactive'});
      sound = voices(context);
    }
    ask();
    sound.hum(HUM, air);
  }
  return {
    gesture: start,
    play(list) {
      if (!enabled || !running()) return;
      for (const each of list) if (sound.play(each)) heard++;
    },
    set(on) {
      enabled = on;
      if (on) start();
      else { sound?.hum(0); context?.suspend().catch(() => {}); session('auto'); }
    },
    // The page left the screen, or came back.
    shown(visible) {
      if (!context) return;
      if (visible && enabled) ask();
      else { asked = null; context.suspend().catch(() => {}); }
    },
    heard: () => heard,
    // Whether sound is on but the browser has not let it play yet, as before
    // the first touch or after the page was away.
    held: () => enabled && typeof AudioContext === 'function' && !running(),
    // Whether the browser has held sound back for half a second since the
    // page asked for it. An iPhone lets sound start only from a quick tap,
    // never from a drag on the table, so the page then offers one to tap.
    stuck() {
      if (!enabled || running()) asked = null;
      return asked !== null && performance.now() - asked >= 500;
    },
    // How hard the table's blower runs, from 0 to 1, as the state has it.
    air(level) {
      if (level === air) return;
      air = level;
      if (enabled && running()) sound.hum(HUM, air);
    },
  };
}
