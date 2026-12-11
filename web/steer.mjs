// Which touch or pointer steers the player's paddle. A new press on the
// player's half always takes over, even while another is held: a browser does
// not always report the end of a press (iOS can swallow it when a long press
// starts selecting text), and a press whose end never came must not lock out
// the next one.
export function steering() {
  let held=null;
  return {
    // A press began. Returns whether it now steers.
    down(id,onOwnHalf) {
      if (!onOwnHalf) return false;
      held=id;
      return true;
    },
    // Whether a move of `id` steers the paddle.
    steers: id=>id===held,
    // A press ended, was canceled or lost its capture. Returns whether it was
    // the press steering, whose end lifts the paddle.
    up(id) {
      if (id!==held) return false;
      held=null;
      return true;
    },
  };
}
