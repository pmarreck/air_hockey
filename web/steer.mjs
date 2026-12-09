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

// A mouse steers without a press: its paddle follows the pointer over the
// table, a trackpad's too. A press or a release hops the paddle: it lifts at
// once and comes down `hop` ms later where the pointer is then. Set down over
// the puck after a press, it catches the puck under its rim; a release lets
// go, so after one the paddle stays up until it would come down clear.
export function hopping(hop) {
  let until=-Infinity, letGo=false;
  return {
    press(now) { until=now+hop; letGo=false; },
    release(now) { until=now+hop; letGo=true; },
    // Whether the paddle is up at `now`, given whether coming down now would
    // touch the puck.
    up(now,onPuck) {
      if (now<until || letGo && onPuck) return true;
      letGo=false;
      return false;
    },
  };
}

// Whether a paddle coming down at `aim` would touch the puck, with `margin`
// meters to spare. The paddle stops at the walls and its own half's edge:
// side 1 plays the south half.
export function touches(aim,puck,world,side,margin) {
  const clamp=(v,low,high)=>Math.max(low,Math.min(v,high)), m=world.mallet, half=world.height/2;
  const x=clamp(aim[0],m,world.width-m), y=side?clamp(aim[1],half+m,world.height-m):clamp(aim[1],m,half-m);
  return Math.hypot(x-puck[0],y-puck[1])<world.puck+m+margin;
}
