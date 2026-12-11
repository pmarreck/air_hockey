app [Session, bot!, new_match!, session_event!, session_new!, step!] { pf: platform "platform/main.roc" }

import pf.Io
import Lockstep
import Opponent
import Physics
import Settings

# Exchange buffer slots, shared with web/core-wasm.mjs:
#   0 tick, 1 north score, 2 south score,
#   3..7 puck x, y, vx, vy, spin,
#   8, 9 north mallet; 10, 11 south mallet,
#   12, 13 north lifted and carrying; 14, 15 south lifted and carrying,
#   16 the air, from 0 to 1,
#   17..19 north target x, y, flags; 20..22 south target,
#   23, 24 the opponent's target, 25 whether it lifts its paddle.
# Every state's world sits apart, in slots 1900 through 1921 (`world_base`), in
# the order of Physics.World's fields; only one state is in the buffer at a
# time, so they never collide.
# Flags cross as 0 or 1. A target's or input's flags are 1 while the paddle
# is lifted, plus 2 while the player's air switch is set.

## Counts cross the buffer as whole numbers, so flooring converts them exactly
## without the float addition that rounding to nearest compiles to.
read_count! : U64 => U64
read_count! = |slot| Io.get!(slot).floor_to_u64_try() ?? 0

read_flag! : U64 => Bool
read_flag! = |slot| Io.get!(slot) == 1.0

write_flag! : U64, Bool => {}
write_flag! = |slot, set| Io.set!(slot, if (set) 1.0 else 0.0)

read_target! : U64 => Physics.Target
read_target! = |slot| {
	flags = Io.get!(slot + 2)
	{ x: Io.get!(slot), y: Io.get!(slot + 1), lifted: flags == 1.0 or flags == 3.0, air_switch: flags >= 2.0 }
}

target_flags : Physics.Target -> F64
target_flags = |target|
	# Chosen, not added: the core does no native floating-point arithmetic.
	if target.lifted {
		if (target.air_switch) 3.0 else 1.0
	} else if target.air_switch {
		2.0
	} else {
		0.0
	}

write_point! : U64, Physics.Point => {}
write_point! = |slot, point| {
	Io.set!(slot, point.x)
	Io.set!(slot + 1, point.y)
}

world_base : U64
world_base = 1900

read_world! : () => Physics.World
read_world! = || {
	at! = |i| Io.get!(world_base + i)
	{
		width: at!(0),
		height: at!(1),
		won_at: read_count!(world_base + 2),
		r: at!(3),
		mr: at!(4),
		left_post: at!(5),
		right_post: at!(6),
		share: at!(7),
		drag_weight: at!(8),
		paddle_bounce: at!(9),
		rail_impulse: at!(10),
		post_bounce: at!(11),
		paddle_grip: at!(12),
		rail_grip: at!(13),
		post_grip: at!(14),
		glide: at!(15),
		air_drag: at!(16),
		air_off: at!(17),
		paddle_top: at!(18),
		puck_top: at!(19),
		slope: at!(20),
		post: at!(21),
	}
}

write_world! : Physics.World => {}
write_world! = |w| {
	values = [w.width, w.height, w.won_at.to_f64(), w.r, w.mr, w.left_post, w.right_post, w.share, w.drag_weight, w.paddle_bounce, w.rail_impulse, w.post_bounce, w.paddle_grip, w.rail_grip, w.post_grip, w.glide, w.air_drag, w.air_off, w.paddle_top, w.puck_top, w.slope, w.post]
	var $i = 0
	for value in values {
		Io.set!(world_base + $i, value)
		$i = $i + 1
	}
}

## A state occupies seventeen slots starting at `base`, and its world the
## slots from `world_base`.
read_state_at! : U64 => Physics.State
read_state_at! = |base| {
	tick: read_count!(base),
	north_score: read_count!(base + 1),
	south_score: read_count!(base + 2),
	puck: { x: Io.get!(base + 3), y: Io.get!(base + 4), vx: Io.get!(base + 5), vy: Io.get!(base + 6), spin: Io.get!(base + 7) },
	north: { x: Io.get!(base + 8), y: Io.get!(base + 9), lifted: read_flag!(base + 12), carrying: read_flag!(base + 13) },
	south: { x: Io.get!(base + 10), y: Io.get!(base + 11), lifted: read_flag!(base + 14), carrying: read_flag!(base + 15) },
	air: Io.get!(base + 16),
	world: read_world!(),
}

put_state! : U64, Physics.State => {}
put_state! = |base, state| {
	Io.set!(base, state.tick.to_f64())
	Io.set!(base + 1, state.north_score.to_f64())
	Io.set!(base + 2, state.south_score.to_f64())
	Io.set!(base + 3, state.puck.x)
	Io.set!(base + 4, state.puck.y)
	Io.set!(base + 5, state.puck.vx)
	Io.set!(base + 6, state.puck.vy)
	Io.set!(base + 7, state.puck.spin)
	write_point!(base + 8, { x: state.north.x, y: state.north.y })
	write_point!(base + 10, { x: state.south.x, y: state.south.y })
	write_flag!(base + 12, state.north.lifted)
	write_flag!(base + 13, state.north.carrying)
	write_flag!(base + 14, state.south.lifted)
	write_flag!(base + 15, state.south.carrying)
	Io.set!(base + 16, state.air)
	write_world!(state.world)
}

step! : () => {}
step! = || {
	state = read_state_at!(0)
	put_state!(0, Physics.step!(state, read_target!(17), read_target!(20)))
}

bot! : () => {}
bot! = || {
	target = Opponent.bot!(read_state_at!(0))
	write_point!(23, { x: target.x, y: target.y })
	write_flag!(25, target.lifted)
}

## A new match from the settings in the buffer: slot 0 holds their count and
## the settings follow, in the order of Settings.fields. The match goes out as
## a state.
new_match! : () => {}
new_match! = || put_state!(0, Physics.new_match!(Settings.from_list(read_settings!(1, read_count!(0)))))

read_settings! : U64, U64 => List(I64)
read_settings! = |slot, count| {
	var $settings = []
	for i in 0..<(if (count > 64) 64 else count) {
		$settings = $settings.append(Io.get!(slot + i).floor_to_i64_try() ?? 0)
	}
	$settings
}

Session : Lockstep.Session

# Session buffer layouts, shared with web/core-wasm.mjs.
#   start: 0 side, 1 delay, 2 freeze, 3 window, 4 settings count, then the
#     settings in the order of Settings.fields.
#   1 schedule: in 0 timeline tick, 1 x, 2 y (tenths of a millimeter), 3 flags.
#   2 receive: in a packet; out 0 desync.
#   3 frame: in 0 timeline tick; out 0..16 state, 17 status, 18 confirmed tick, 19 desync.
#   4 outgoing: out a packet.
#   5 snapshot: out a snapshot.  6 restore: in a snapshot.
#   7 delay: in 0 the new input delay in ticks.
# A packet is 0 ack, 1 first, 2 count, 3 check tick, 4 check digest, then
# count x, y, flags triples. A snapshot is 0..16 state, 17 host first,
# 18 host count, 19 guest first, 20 guest count, then the host's triples and
# the guest's.

session_new! : () => Session
session_new! = || {
	start = Physics.new_match!(Settings.from_list(read_settings!(5, read_count!(4))))
	Lockstep.new(start, read_count!(0), read_count!(1), read_count!(2), read_count!(3))
}

session_event! : Session, U64 => Session
session_event! = |session, kind|
	match kind {
		1 => Lockstep.schedule(session, read_count!(0), read_target!(1))
		2 => {
			next = Lockstep.receive(session, read_packet!())
			Io.set!(0, if (next.desync) 1.0 else 0.0)
			next
		}
		3 => {
			(next, shown) = Lockstep.frame!(session, read_count!(0))
			put_state!(0, shown.state)
			Io.set!(17, shown.status.to_f64())
			Io.set!(18, next.confirmed.tick.to_f64())
			write_flag!(19, next.desync)
			next
		}
		4 => {
			write_packet!(Lockstep.outgoing(session))
			session
		}
		5 => {
			write_snapshot!(Lockstep.snapshot(session))
			Lockstep.repaired(session)
		}
		6 => Lockstep.restore(session, read_snapshot!())
		7 => Lockstep.set_delay(session, read_count!(0))
		_ => session
	}

read_inputs! : U64, U64 => List(Lockstep.Input)
read_inputs! = |slot, count| {
	var $inputs = []
	for i in 0..<count {
		$inputs = $inputs.append(read_target!(slot + 3 * i))
	}
	$inputs
}

write_inputs! : U64, List(Lockstep.Input) => {}
write_inputs! = |slot, inputs| {
	var $i = 0
	for input in inputs {
		Io.set!(slot + 3 * $i, input.x)
		Io.set!(slot + 3 * $i + 1, input.y)
		Io.set!(slot + 3 * $i + 2, target_flags(input))
		$i = $i + 1
	}
}

read_packet! : () => Lockstep.Packet
read_packet! = || {
	count = read_count!(2)
	{
		ack: read_count!(0),
		first: read_count!(1),
		inputs: read_inputs!(5, if (count > 64) 64 else count),
		check: { tick: read_count!(3), digest: read_count!(4) },
	}
}

write_packet! : Lockstep.Packet => {}
write_packet! = |packet| {
	Io.set!(0, packet.ack.to_f64())
	Io.set!(1, packet.first.to_f64())
	Io.set!(2, packet.inputs.len().to_f64())
	Io.set!(3, packet.check.tick.to_f64())
	Io.set!(4, packet.check.digest.to_f64())
	write_inputs!(5, packet.inputs)
}

snapshot_limit : U64
snapshot_limit = 250

read_snapshot! : () => Lockstep.Snapshot
read_snapshot! = || {
	host_count = read_count!(18)
	guest_count = read_count!(20)
	{
		state: read_state_at!(0),
		host_first: read_count!(17),
		host: read_inputs!(21, host_count),
		guest_first: read_count!(19),
		guest: read_inputs!(21 + 3 * host_count, guest_count),
	}
}

write_snapshot! : Lockstep.Snapshot => {}
write_snapshot! = |snap| {
	host = snap.host.take_first(snapshot_limit)
	guest = snap.guest.take_first(snapshot_limit)
	put_state!(0, snap.state)
	Io.set!(17, snap.host_first.to_f64())
	Io.set!(18, host.len().to_f64())
	Io.set!(19, snap.guest_first.to_f64())
	Io.set!(20, guest.len().to_f64())
	write_inputs!(21, host)
	write_inputs!(21 + 3 * host.len(), guest)
}
