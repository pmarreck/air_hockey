app [bot!, step!] { pf: platform "platform/main.roc" }

import pf.Io
import Physics

# Exchange buffer slots, shared with web/core-wasm.mjs:
#   0 tick, 1 north score, 2 south score,
#   3..7 puck x, y, vx, vy, spin,
#   8, 9 north mallet; 10, 11 south mallet,
#   12, 13 north target; 14, 15 south target,
#   16, 17 the opponent's target.

read_count! : U64 => U64
read_count! = |slot| Io.get!(slot).round_to_u64_try() ?? 0

read_point! : U64 => Physics.Point
read_point! = |slot| { x: Io.get!(slot), y: Io.get!(slot + 1) }

write_point! : U64, Physics.Point => {}
write_point! = |slot, point| {
	Io.set!(slot, point.x)
	Io.set!(slot + 1, point.y)
}

read_state! : () => Physics.State
read_state! = || {
	tick: read_count!(0),
	north_score: read_count!(1),
	south_score: read_count!(2),
	puck: { x: Io.get!(3), y: Io.get!(4), vx: Io.get!(5), vy: Io.get!(6), spin: Io.get!(7) },
	north: read_point!(8),
	south: read_point!(10),
}

write_state! : Physics.State => {}
write_state! = |state| {
	Io.set!(0, state.tick.to_f64())
	Io.set!(1, state.north_score.to_f64())
	Io.set!(2, state.south_score.to_f64())
	Io.set!(3, state.puck.x)
	Io.set!(4, state.puck.y)
	Io.set!(5, state.puck.vx)
	Io.set!(6, state.puck.vy)
	Io.set!(7, state.puck.spin)
	write_point!(8, state.north)
	write_point!(10, state.south)
}

step! : () => {}
step! = || {
	state = read_state!()
	write_state!(Physics.step!(state, read_point!(12), read_point!(14)))
}

bot! : () => {}
bot! = || write_point!(16, Physics.bot!(read_state!()))
