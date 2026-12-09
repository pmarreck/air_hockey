// Where on the table a press points. A finger's paddle sits up the screen
// from it, toward the other player, so it shows past the fingertip.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {onTable, pointOn} from '../web/table.mjs';

// The rink drawn at one CSS pixel per drawing unit: its 430 by 780 units,
// with the playing surface 31 units in from the left and top, 368 by 718.
const rect = {left: 0, top: 0, width: 430, height: 780}, world = {width: 1.22, height: 2.34};
const metersY = drawn => (drawn - 31) / 718 * 2.34;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} against ${b}`);

test('a mouse or pen points where it is', () => {
  const [x, y] = pointOn(rect, 215, 600, 1, world);
  near(x, .61, 'x');
  near(y, metersY(600), 'y');
});

test('a finger\'s paddle sits above it on the screen, toward the other player, from either end', () => {
  near(pointOn(rect, 215, 600, 1, world, 36)[1], metersY(564), 'the host, at the bottom of the table');
  // The guest's screen shows the table turned around: up its screen is
  // toward the host, at the far end of the table's own coordinates.
  near(pointOn(rect, 215, 600, 0, world, 36)[1], metersY(780 - 564), 'the guest');
  // On a bigger screen the same 36 CSS pixels are fewer drawing units.
  near(pointOn({...rect, width: 860, height: 1560}, 430, 1200, 1, world, 36)[1], metersY(582), 'twice the size');
});

test('near the player\'s own end the paddle comes back under the finger, so that end stays in reach', () => {
  near(pointOn(rect, 215, 749, 1, world, 36)[1], 2.34, 'at the end of the surface');
  near(pointOn(rect, 215, 713, 1, world, 36)[1], metersY(695), 'halfway through the band');
  // Moving the finger toward the player's end always moves the paddle there too.
  let last = -1;
  for (let y = 600; y <= 760; y++) {
    const [, at] = pointOn(rect, 215, y, 1, world, 36);
    assert.ok(at > last || at === 2.34, `finger at ${y}`);
    last = at;
  }
});

test('a pointer is over the table on the rink as drawn, rails and all, and not beside it', () => {
  const wide = {left: 0, top: 0, width: 1000, height: 780};
  assert.equal(onTable(wide, 500, 400), true, 'the middle');
  assert.equal(onTable(wide, 285, 400), true, 'the west rail');
  assert.equal(onTable(wide, 284, 400), false, 'beside it, where the rink is letterboxed');
  assert.equal(onTable(wide, 716, 0), false, 'beside the east rail');
  assert.equal(onTable(rect, 215, 780), true, 'the near end');
  assert.equal(onTable(rect, 215, 781), false, 'past it');
});
