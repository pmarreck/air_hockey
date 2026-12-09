// Which press steers the paddle. A press whose end the browser never reported
// (iOS can swallow it when a long press starts selecting text) must not lock
// out the next press.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {hopping, steering, touches} from '../web/steer.mjs';
import {newCore} from './site.mjs';

test('a press on the player\'s half steers until it ends', () => {
  const pointer = steering();
  assert.equal(pointer.down(1, true), true);
  assert.equal(pointer.steers(1), true);
  assert.equal(pointer.up(1), true, 'its end lifts the paddle');
  assert.equal(pointer.steers(1), false);
  assert.equal(pointer.up(1), false, 'a second report of the same end changes nothing');
});

test('a press on the other half does not steer', () => {
  const pointer = steering();
  assert.equal(pointer.down(1, false), false);
  assert.equal(pointer.steers(1), false);
});

test('a new press takes over from one whose end never came', () => {
  const pointer = steering();
  pointer.down(1, true);
  assert.equal(pointer.down(2, true), true, 'the new press steers');
  assert.equal(pointer.steers(2), true);
  assert.equal(pointer.steers(1), false, 'the old press no longer steers');
  assert.equal(pointer.up(1), false, 'a late end of the old press does not lift the paddle');
  assert.equal(pointer.steers(2), true, 'a late end of the old press changes nothing');
});

// A mouse steers by hovering. A press or a release hops the paddle: it lifts
// at once and comes down 150 ms later. A press's landing may catch the puck;
// a release lets go, so its paddle comes down only clear of the puck.
test('a press hops the paddle: up for the hop, then down wherever the puck is', () => {
  const hops = hopping(150);
  assert.equal(hops.up(0, false), false, 'a hovering paddle is on the table');
  hops.press(1000);
  assert.equal(hops.up(1000, true), true, 'it lifts at once');
  assert.equal(hops.up(1149, false), true, 'and stays up for the hop');
  assert.equal(hops.up(1150, true), false, 'then comes down, over the puck too, to catch it');
});

test('a release hops the paddle and lets go: it comes down only clear of the puck', () => {
  const hops = hopping(150);
  hops.press(0);
  hops.release(500);
  assert.equal(hops.up(649, false), true, 'up for the hop');
  assert.equal(hops.up(650, true), true, 'and on, while it would land on the puck');
  assert.equal(hops.up(900, true), true);
  assert.equal(hops.up(901, false), false, 'down once clear');
  assert.equal(hops.up(902, true), false, 'and down for good: pushed into the puck, it hits it');
});

test('a press during a release\'s hop catches again', () => {
  const hops = hopping(150);
  hops.release(0);
  hops.press(100);
  assert.equal(hops.up(249, true), true, 'the hop starts over');
  assert.equal(hops.up(250, true), false, 'and lands on the puck');
});

// The default table from the shipped core: 1.22 by 2.34 m, a puck 111 mm
// and a paddle 202 mm across, so their rims meet 15.65 cm apart, center to
// center.
const {world} = newCore().newMatch();
test('the world gives the puck\'s and the paddle\'s radii in meters', () => {
  assert.ok(Math.abs(world.puck + world.mallet - .1565) < 1e-12, `${world.puck} + ${world.mallet}`);
});

test('a paddle coming down touches the puck where the rim would overlap it, with a margin', () => {
  assert.equal(touches([.61, 1.7], [.61, 1.6], world, 1, 0), true, '10 cm apart');
  assert.equal(touches([.61, 1.76], [.61, 1.6], world, 1, 0), false, '16 cm apart: clear by 3.5 mm');
  assert.equal(touches([.61, 1.76], [.61, 1.6], world, 1, .01), true, 'but not by a 1 cm margin');
});

test('a paddle comes down on its own half and inside the walls', () => {
  const m = world.mallet, half = 1.17;
  // The south paddle stops a paddle's radius past the middle; aimed beyond
  // it, it lands on the puck sitting there.
  assert.equal(touches([.61, .5], [.61, half + m - .1], world, 1, 0), true, 'the south paddle, aimed north');
  assert.equal(touches([.61, 2.2], [.61, half - m + .1], world, 0, 0), true, 'the north paddle, aimed south');
  assert.equal(touches([0, 2], [m + .12, 2], world, 1, 0), true, 'aimed into the west wall');
  assert.equal(touches([.61, half], [.61, 1.11], world, 1, 0), false, 'the puck across the middle, clear of the paddle stopped at its half');
});
