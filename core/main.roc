app [Session, bot!, session_event!, session_new!, step!] { pf: platform "platform/main.roc" }

import pf.Io
import Lockstep
import Physics

# Exchange buffer slots, shared with web/core-wasm.mjs:
#   0 tick, 1 north score, 2 south score,
#   3..7 puck x, y, vx, vy, spin,
#   8, 9 north mallet; 10, 11 south mallet,
#   12, 13 north target; 14, 15 south target,
#   16, 17 the opponent's target.

## Counts cross the buffer as whole numbers, so flooring converts them exactly
## without the float addition that rounding to nearest compiles to.
read_count! : U64 => U64
read_count! = |slot| Io.get!(slot).floor_to_u64_try() ?? 0

read_point! : U64 => Physics.Point
read_point! = |slot| { x: Io.get!(slot), y: Io.get!(slot + 1) }

write_point! : U64, Physics.Point => {}
write_point! = |slot, point| {
	Io.set!(slot, point.x)
	Io.set!(slot + 1, point.y)
}

## A state occupies twelve slots starting at `base`.
read_state_at! : U64 => Physics.State
read_state_at! = |base| {
	tick: read_count!(base),
	north_score: read_count!(base + 1),
	south_score: read_count!(base + 2),
	puck: { x: Io.get!(base + 3), y: Io.get!(base + 4), vx: Io.get!(base + 5), vy: Io.get!(base + 6), spin: Io.get!(base + 7) },
	north: read_point!(base + 8),
	south: read_point!(base + 10),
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
	write_point!(base + 8, state.north)
	write_point!(base + 10, state.south)
}

step! : () => {}
step! = || {
	state = read_state_at!(0)
	put_state!(0, Physics.step!(state, read_point!(12), read_point!(14)))
}

bot! : () => {}
bot! = || write_point!(16, Physics.bot!(read_state_at!(0)))

Session : Lockstep.Session

# Session buffer layouts, shared with web/core-wasm.mjs.
#   start: 0 side, 1 delay, 2 freeze, 3 window.
#   1 schedule: in 0 timeline tick, 1 x, 2 y (tenths of a millimeter).
#   2 receive: in a packet; out 0 desync.
#   3 frame: in 0 timeline tick; out 0..11 state, 12 status, 13 confirmed tick, 14 desync.
#   4 outgoing: out a packet.
#   5 snapshot: out a snapshot.  6 restore: in a snapshot.
#   7 delay: in 0 the new input delay in ticks.
# A packet is 0 ack, 1 first, 2 count, 3 check tick, 4 check digest, then
# count x, y pairs. A snapshot is 0..11 state, 12 host first, 13 host count,
# 14 guest first, 15 guest count, then the host's pairs and the guest's.

session_new! : () => Session
session_new! = || Lockstep.new(read_count!(0), read_count!(1), read_count!(2), read_count!(3))

session_event! : Session, U64 => Session
session_event! = |session, kind|
	match kind {
		1 => Lockstep.schedule(session, read_count!(0), { x: Io.get!(1), y: Io.get!(2) })
		2 => {
			next = Lockstep.receive(session, read_packet!())
			Io.set!(0, if (next.desync) 1.0 else 0.0)
			next
		}
		3 => {
			(next, shown) = Lockstep.frame!(session, read_count!(0))
			put_state!(0, shown.state)
			Io.set!(12, shown.status.to_f64())
			Io.set!(13, next.confirmed.tick.to_f64())
			Io.set!(14, if (next.desync) 1.0 else 0.0)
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
		$inputs = $inputs.append({ x: Io.get!(slot + 2 * i), y: Io.get!(slot + 2 * i + 1) })
	}
	$inputs
}

write_inputs! : U64, List(Lockstep.Input) => {}
write_inputs! = |slot, inputs| {
	var $i = 0
	for input in inputs {
		Io.set!(slot + 2 * $i, input.x)
		Io.set!(slot + 2 * $i + 1, input.y)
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
	host_count = read_count!(13)
	guest_count = read_count!(15)
	{
		state: read_state_at!(0),
		host_first: read_count!(12),
		host: read_inputs!(16, host_count),
		guest_first: read_count!(14),
		guest: read_inputs!(16 + 2 * host_count, guest_count),
	}
}

write_snapshot! : Lockstep.Snapshot => {}
write_snapshot! = |snap| {
	host = snap.host.take_first(snapshot_limit)
	guest = snap.guest.take_first(snapshot_limit)
	put_state!(0, snap.state)
	Io.set!(12, snap.host_first.to_f64())
	Io.set!(13, host.len().to_f64())
	Io.set!(14, snap.guest_first.to_f64())
	Io.set!(15, guest.len().to_f64())
	write_inputs!(16, host)
	write_inputs!(16 + 2 * host.len(), guest)
}
