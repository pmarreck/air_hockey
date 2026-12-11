// Which press steers the paddle. A press whose end the browser never reported
// (iOS can swallow it when a long press starts selecting text) must not lock
// out the next press.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {steering} from '../web/steer.mjs';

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
