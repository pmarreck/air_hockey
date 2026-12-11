// How many fixed ticks each display frame runs (pace in web/match.mjs): the
// same every frame on a steady display, whatever rounding a browser applies
// to frame times, and on time over many frames.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {HZ, pace} from '../web/match.mjs';

const tick = 1000 / HZ;
// requestAnimationFrame times from Firefox 161 at 60 Hz, which it rounds to
// about a millisecond, with jitter, for privacy: frames read 16.1 or 17.1 ms.
const firefox = JSON.parse(readFileSync(new URL('./fixtures/firefox-frames.json', import.meta.url), 'utf8'));

// Each frame's ticks for frame times `times`, from `debt` carried in.
function run(times, debt, count = pace) {
  return times.slice(1).map((time, i) => {
    const [ticks, carried] = count(debt, time - times[i]);
    debt = carried;
    return ticks;
  });
}
// Every time a frame might start with carried over: up to a tick either way
// here, and up to a tick before.
const starts = Array.from({length: 100}, (_, i) => -tick + (i + .5) * tick / 50);
const edgeStarts = Array.from({length: 100}, (_, i) => (i + .5) * tick / 100);
// The count before: ticks due from a tick's edge.
const fromEdge = (debt, elapsed) => {
  const ticks = Math.floor((debt + elapsed) / tick);
  return [ticks, debt + elapsed - ticks * tick];
};

test('Firefox\'s rounded frame times run two ticks a frame at 60 Hz, whatever time is carried over', () => {
  // Frames other than two ticks, among those one display period long.
  const uneven = ticks => ticks.filter((n, i) => n !== 2 && firefox[i + 1] - firefox[i] < 20).length;
  const swung = edgeStarts.map(start => uneven(run(firefox, start, fromEdge)));
  // Rounding moves a frame's time by up to a millisecond, so near a tick's
  // edge, about one start in ten, most frames swung.
  assert.ok(swung.filter(n => n > 200).length >= 5, 'counted from a tick\'s edge, they swung between one tick and three near it: ' + swung);
  // Time carried within rounding of a whole tick makes one frame a tick
  // longer or shorter, once.
  for (const start of starts) assert.ok(uneven(run(firefox, start)) <= 1, `from ${start.toFixed(2)} ms carried over: ${uneven(run(firefox, start))}`);
});

// Frame times of a display at `hz`, rounded to whole milliseconds with a
// changing offset, as Firefox does, over `seconds`.
function display(hz, seconds) {
  let seed = 7;
  const jitter = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  return Array.from({length: Math.round(hz * seconds)}, (_, i) => Math.floor(i * 1000 / hz + jitter()));
}

test('a display a little slow, or faster than the ticks, keeps the table on time', () => {
  for (const [hz, each] of [[59.94, [2, 3]], [144, [0, 1]], [75, [1, 2]]]) {
    const times = display(hz, 60), ticks = run(times, 0);
    const total = ticks.reduce((a, b) => a + b), due = (times.at(-1) - times[0]) / tick;
    assert.ok(Math.abs(total - due) <= 1, `${hz} Hz: ${total} ticks for ${due.toFixed(1)} due`);
    assert.ok(ticks.every(n => each.includes(n)), `${hz} Hz: ${[...new Set(ticks)]} ticks a frame`);
  }
});

test('a long frame runs the ticks it lasted, and carries the rest', () => {
  const [ticks, carried] = pace(0, 50);
  assert.equal(ticks, 6);
  assert.ok(Math.abs(6 * tick + carried - 50) < 1e-9, `${carried} carried`);
});
