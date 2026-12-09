## Deterministic lockstep with bounded rollback, as designed in
## docs/plan_context/lockstep.md. Both peers run the same ticks from the same
## ordered input pairs. An input sampled at timeline tick `n` is the local
## player's input for tick `n + delay`. When the other player's input for the
## next tick is late, the session first freezes, then predicts by repeating
## that player's last input, and always recomputes the prediction from the
## confirmed state, which is the rollback. Prediction never touches the
## confirmed state, the input logs or the checksums.

import Physics
import pf.CoreMath

Lockstep :: [].{

	## A mallet target in integer tenths of a millimeter, held in an F64, or
	## lifted while no finger is on the table.
	Input : { x : F64, y : F64, lifted : Bool, air_switch : Bool }
	Check : { tick : U64, digest : U64 }
	Session : {
		side : U64,
		delay : U64,
		freeze : U64,
		window : U64,
		confirmed : Physics.State,
		local : List(Input),
		local_base : U64,
		last_local : Input,
		remote : List(Input),
		remote_base : U64,
		last_remote : Input,
		remote_ack : U64,
		checks : List(Check),
		remote_checks : List(Check),
		desync : Bool,
		trust_after : U64,
	}
	Packet : { ack : U64, first : U64, inputs : List(Input), check : Check }
	Snapshot : { state : Physics.State, host_first : U64, host : List(Input), guest_first : U64, guest : List(Input) }

	## What to draw: the state, and 0 live, 1 frozen, 2 predicting or 3 stalled.
	Shown : { state : Physics.State, status : U64 }

	## A session from the match `start` for `side` 0 (north, the guest) or 1
	## (south, the host). Ticks 1 through `delay` use the starting mallet
	## positions, scheduled as ordinary inputs so both peers send and confirm
	## them the same way.
	new : Physics.State, U64, U64, U64, U64 -> Session
	new = |start, side, delay, freeze, window| {
		own = if (side == 0) start_north else start_south
		other = if (side == 0) start_south else start_north
		{
			side,
			delay,
			freeze,
			window,
			confirmed: start,
			local: repeat(own, delay),
			local_base: 1,
			last_local: own,
			remote: [],
			remote_base: 1,
			last_remote: other,
			remote_ack: 0,
			checks: [],
			remote_checks: [],
			desync: Bool.False,
			trust_after: 0,
		}
	}

	## Schedule a local touch sampled at timeline tick `now`. The schedule never
	## moves backward: a sample landing on a scheduled tick is dropped, and
	## skipped ticks repeat the previous input.
	schedule : Session, U64, Input -> Session
	schedule = |session, now, input| {
		target = now + session.delay
		end = local_end(session)
		if target <= end {
			return session
		}
		filled = session.local.concat(repeat(session.last_local, target - end - 1))
		{ ..session, local: filled.append(input), last_local: input }
	}

	## Change the input delay for samples from now on. The peers need not agree:
	## every input names its tick. A shorter delay drops samples that would
	## land on scheduled ticks; a longer one repeats the last input.
	set_delay : Session, U64 -> Session
	set_delay = |session, delay| { ..session, delay }

	## Take in the other peer's packet: its acknowledgment, the inputs that
	## extend the contiguous remote log, and its latest checksum.
	receive : Session, Packet -> Session
	receive = |session, packet| {
		known = remote_known(session)
		added =
			if packet.first > known + 1 {
				[]
			} else {
				packet.inputs.drop_first(known + 1 - packet.first)
			}
		# Checksums at or before a repair describe the state the repair replaced.
		check = if (packet.check.tick <= session.trust_after) { tick: 0, digest: 0 } else packet.check
		with_checks =
			if check.tick == 0 {
				session.remote_checks
			} else {
				recent(session.remote_checks.keep_if(|c| c.tick != check.tick).append(check))
			}
		mismatched = disagrees(session.checks, check)
		received = {
			..session,
			remote: session.remote.concat(added),
			last_remote: added.last() ?? session.last_remote,
			remote_ack: if (packet.ack > session.remote_ack) packet.ack else session.remote_ack,
			remote_checks: with_checks,
			desync: session.desync or mismatched,
		}
		prune(received)
	}

	## Confirm every tick both inputs allow up to timeline tick `now`, then
	## choose what to show: confirmed, frozen, predicted or stalled.
	frame! : Session, U64 => (Session, Shown)
	frame! = |session, now| {
		advanced = prune(advance!(session, now))
		at = advanced.confirmed.tick
		behind = if (now > at) now - at else 0
		if behind == 0 {
			return (advanced, { state: advanced.confirmed, status: 0 })
		}
		if behind <= advanced.freeze {
			return (advanced, { state: advanced.confirmed, status: 1 })
		}
		if behind <= advanced.window {
			return (advanced, { state: predict!(advanced, advanced.confirmed, now), status: 2 })
		}
		(advanced, { state: predict!(advanced, advanced.confirmed, at + advanced.window), status: 3 })
	}

	## The packet to send now: acknowledgment, unacknowledged inputs (at most 64)
	## and the latest checksum.
	outgoing : Session -> Packet
	outgoing = |session| {
		first = if (session.remote_ack + 1 > session.local_base) session.remote_ack + 1 else session.local_base
		inputs = session.local.drop_first(first - session.local_base).take_first(64)
		{ ack: remote_known(session), first, inputs, check: session.checks.last() ?? { tick: 0, digest: 0 } }
	}

	## The host's repair snapshot: its confirmed state and both players' inputs
	## after it, as far as the host holds them.
	snapshot : Session -> Snapshot
	snapshot = |session| {
		after = session.confirmed.tick + 1
		host_side = log_from(session.local, session.local_base, after)
		guest_side = log_from(session.remote, session.remote_base, after)
		{ state: session.confirmed, host_first: after, host: host_side, guest_first: after, guest: guest_side }
	}

	## The host after sending a repair snapshot: the mismatch is resolved, and
	## checksums at or before the snapshot no longer count.
	repaired : Session -> Session
	repaired = |session| { ..session, desync: Bool.False, remote_checks: [], trust_after: session.confirmed.tick }

	## The guest takes the host's snapshot: its state replaces the confirmed
	## state, the host's inputs replace the remote log, and the guest keeps its
	## own inputs beyond the ones the host already held.
	restore : Session, Snapshot -> Session
	restore = |session, snap| {
		held_through = snap.guest_first + snap.guest.len()
		own_after = log_from(session.local, session.local_base, held_through)
		{
			..session,
			confirmed: snap.state,
			local: snap.guest.concat(own_after),
			local_base: snap.guest_first,
			remote: snap.host,
			remote_base: snap.host_first,
			last_remote: snap.host.last() ?? session.last_remote,
			checks: [],
			remote_checks: [],
			desync: Bool.False,
			trust_after: snap.state.tick,
		}
	}

	## The FNV-1a digest of the canonical state, the same as `digest` in
	## web/protocol.mjs: binary64 fields in order, big-endian bytes, zeros
	## normalized.
	digest : Physics.State -> U64
	digest = |state| {
		fields = [
			state.tick.to_f64(),
			state.north_score.to_f64(),
			state.south_score.to_f64(),
			state.puck.x,
			state.puck.y,
			state.puck.vx,
			state.puck.vy,
			state.puck.spin,
			state.north.x,
			state.north.y,
			state.south.x,
			state.south.y,
		]
		# Each paddle's lifted and carrying flags count only when one is set,
		# so a match in which no paddle ever lifts hashes as it did before
		# paddles could lift.
		flag = |set| if (set) 1.0 else 0.0
		flags = [state.north.lifted, state.north.carrying, state.south.lifted, state.south.carrying]
		flagged = if (flags.any(|set| set)) fields.concat(flags.map(flag)) else fields
		# The air counts only below full, so a match with the air on throughout
		# hashes as it did before the table had a switch.
		all = if (state.air < 1.0) flagged.append(state.air) else flagged
		hash = all.fold(2166136261.U32, |h, field| fold_bytes(h, if (field == 0.0) 0 else field.to_bits(), 8))
		hash.to_u64()
	}

	## Meters for the simulation, divided in CoreMath. Inputs are integer
	## tenths of a millimeter, quantized where they are sampled.
	meters! : Input => Physics.Target
	meters! = |q| { x: CoreMath.div!(q.x, 10000.0), y: CoreMath.div!(q.y, 10000.0), lifted: q.lifted, air_switch: q.air_switch }
}

repeat : Lockstep.Input, U64 -> List(Lockstep.Input)
repeat = |input, count| {
	var $list = []
	for _ in 0..<count {
		$list = $list.append(input)
	}
	$list
}

## Physics.start's mallet positions, (0.61, 0.34) and (0.61, 2.0), in
## tenths of a millimeter. tests/lockstep.test.mjs replays from the quantized
## new match, so a mismatch fails there as well as in the expect below.
start_north : Lockstep.Input
start_north = { x: 6100.0, y: 3400.0, lifted: Bool.False, air_switch: Bool.False }

start_south : Lockstep.Input
start_south = { x: 6100.0, y: 20000.0, lifted: Bool.False, air_switch: Bool.False }

local_end : Lockstep.Session -> U64
local_end = |s| s.local_base + s.local.len() - 1

remote_known : Lockstep.Session -> U64
remote_known = |s| s.remote_base + s.remote.len() - 1

input_at : List(Lockstep.Input), U64, U64, Lockstep.Input -> Lockstep.Input
input_at = |list, base, tick, fallback| if (tick < base) fallback else list.get(tick - base) ?? fallback

log_from : List(Lockstep.Input), U64, U64 -> List(Lockstep.Input)
log_from = |list, base, from| if (from <= base) list else list.drop_first(from - base)

## Step from `state` with the local and remote inputs for the next tick.
step_with! : Lockstep.Session, Physics.State, Lockstep.Input, Lockstep.Input => Physics.State
step_with! = |session, state, own, other|
	if session.side == 0 {
		Physics.step!(state, Lockstep.meters!(own), Lockstep.meters!(other))
	} else {
		Physics.step!(state, Lockstep.meters!(other), Lockstep.meters!(own))
	}

advance! : Lockstep.Session, U64 => Lockstep.Session
advance! = |session, now| {
	next = session.confirmed.tick + 1
	if next > now or next > remote_known(session) or next > local_end(session) {
		return session
	}
	own = input_at(session.local, session.local_base, next, session.last_local)
	other = input_at(session.remote, session.remote_base, next, session.last_remote)
	state = step_with!(session, session.confirmed, own, other)
	checked =
		if state.tick % 60 == 0 {
			check = { tick: state.tick, digest: Lockstep.digest(state) }
			{ ..session, checks: recent(session.checks.append(check)), desync: session.desync or disagrees(session.remote_checks, check) }
		} else {
			session
		}
	advance!({ ..checked, confirmed: state }, now)
}

predict! : Lockstep.Session, Physics.State, U64 => Physics.State
predict! = |session, state, target| {
	next = state.tick + 1
	if next > target {
		return state
	}
	own = input_at(session.local, session.local_base, next, session.last_local)
	other = input_at(session.remote, session.remote_base, next, session.last_remote)
	predict!(session, step_with!(session, state, own, other), target)
}

## Drop inputs nobody needs: remote inputs already confirmed, and local inputs
## both confirmed here and acknowledged by the other peer.
prune : Lockstep.Session -> Lockstep.Session
prune = |s| {
	at = s.confirmed.tick
	remote_drop = if (at + 1 > s.remote_base) at + 1 - s.remote_base else 0
	keep_through = if (s.remote_ack < at) s.remote_ack else at
	local_drop = if (keep_through + 1 > s.local_base) keep_through + 1 - s.local_base else 0
	{
		..s,
		remote: s.remote.drop_first(remote_drop),
		remote_base: s.remote_base + remote_drop,
		local: s.local.drop_first(local_drop),
		local_base: s.local_base + local_drop,
	}
}

recent : List(Lockstep.Check) -> List(Lockstep.Check)
recent = |checks| if (checks.len() > 8) checks.drop_first(checks.len() - 8) else checks

disagrees : List(Lockstep.Check), Lockstep.Check -> Bool
disagrees = |checks, other|
	other.tick != 0 and checks.keep_if(|c| c.tick == other.tick and c.digest != other.digest).len() > 0

fnv_prime : U32
fnv_prime = 16777619

## Fold the `count` low bytes of `bits` into the hash, most significant first.
fold_bytes : U32, U64, U64 -> U32
fold_bytes = |hash, bits, count|
	if count == 0 {
		hash
	} else {
		shift = power_of_256(count - 1)
		byte = (bits // shift).bitwise_and(255).to_u32_wrap()
		fold_bytes(hash.bitwise_xor(byte).times_wrap(fnv_prime), bits, count - 1)
	}

power_of_256 : U64 -> U64
power_of_256 = |n| if (n == 0) 1 else 256 * power_of_256(n - 1)

expect power_of_256(7) == 72057594037927936

## A world for the expectations below, which test scheduling and packets, not
## the physics.
test_world : Physics.World
test_world = { width: 1.22, height: 2.34, won_at: 7, r: 0.0555, mr: 0.101, left_post: 0.3, right_post: 0.92, share: 1.0, drag_weight: 1.0, paddle_bounce: 0.91, rail_impulse: 1.88, post_bounce: 0.84, paddle_grip: 0.25, rail_grip: 0.15, post_grip: 0.1, glide: 0.00075, air_drag: 0.6, air_off: 5.0, paddle_top: 6.4, puck_top: 16.0, slope: 0.0, post: 0.012 }

expect {
	start = Physics.start(test_world)
	decoded = |q| { x: q.x / 10000.0, y: q.y / 10000.0 }
	decoded(start_north) == { x: start.north.x, y: start.north.y } and decoded(start_south) == { x: start.south.x, y: start.south.y }
}
expect repeat({ x: 1.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False }, 3).len() == 3
expect {
	s = Lockstep.new(Physics.start(test_world), 1, 3, 4, 36)
	scheduled = Lockstep.schedule(s, 5, { x: 1.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False })
	# Ticks 1..3 are prefilled; tick 8 is the sample, 4..7 repeat the last input.
	scheduled.local.len() == 8 and local_end(scheduled) == 8
}
expect {
	s = Lockstep.new(Physics.start(test_world), 1, 3, 4, 36)
	longer = Lockstep.schedule(Lockstep.set_delay(Lockstep.schedule(s, 1, { x: 1.0, y: 1.0, lifted: Bool.False, air_switch: Bool.False }), 6), 2, { x: 2.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False })
	shorter = Lockstep.schedule(Lockstep.set_delay(longer, 2), 3, { x: 3.0, y: 3.0, lifted: Bool.False, air_switch: Bool.False })
	# Tick 4 is the first sample; 5..7 repeat it and tick 8 is the second. With
	# delay 2 the third sample would land on tick 5, which is already scheduled.
	local_end(longer) == 8 and longer.local.get(6) == Ok({ x: 1.0, y: 1.0, lifted: Bool.False, air_switch: Bool.False }) and local_end(shorter) == 8 and shorter.last_local == { x: 2.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False }
}
expect {
	s = Lockstep.new(Physics.start(test_world), 1, 3, 4, 36)
	packet = Lockstep.outgoing(s)
	packet.first == 1 and packet.inputs.len() == 3 and packet.ack == 0
}
expect {
	s = Lockstep.new(Physics.start(test_world), 0, 2, 4, 36)
	got = Lockstep.receive(s, { ack: 0, first: 1, inputs: [{ x: 1.0, y: 1.0, lifted: Bool.False, air_switch: Bool.False }, { x: 2.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False }], check: { tick: 0, digest: 0 } })
	again = Lockstep.receive(got, { ack: 1, first: 2, inputs: [{ x: 2.0, y: 2.0, lifted: Bool.False, air_switch: Bool.False }, { x: 3.0, y: 3.0, lifted: Bool.False, air_switch: Bool.False }], check: { tick: 0, digest: 0 } })
	remote_known(again) == 3 and again.remote_ack == 1
}
