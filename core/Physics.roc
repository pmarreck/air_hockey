## The fixed-step air hockey simulation in SI units: 120 ticks per second,
## four substeps each. It is the game's only simulation: both players run it
## and must produce the same bits, which the recorded replays in tests/ pin
## down. Every rounding operation at run time is a CoreMath call: add!, sub!,
## mul!, div!, hypot! and exp!. Negation, comparisons and conversions of small
## integers are exact and stay native. Constants derived from literals at the
## top level are evaluated when the core is compiled and ship as bytes.

import pf.CoreMath

Physics :: [].{
	Point : { x : F64, y : F64 }
	Puck : { x : F64, y : F64, vx : F64, vy : F64, spin : F64 }

	## A paddle: lifted while it is in the air, and carrying while the puck is
	## caught under its rim.
	Mallet : { x : F64, y : F64, lifted : Bool, carrying : Bool }

	## Where a player's finger puts their paddle, or lifted when no finger is
	## on the table, and which way the player's air switch is set: the air is
	## on while the two players' switches agree, so either can turn it off.
	Target : { x : F64, y : F64, lifted : Bool, air_switch : Bool }

	## `air` is how hard the blower runs, from 0 (off) to 1 (full).
	State : {
		tick : U64,
		north_score : U64,
		south_score : U64,
		puck : Puck,
		north : Mallet,
		south : Mallet,
		air : F64,
	}

	new_match : () -> State
	new_match = || {
		tick: 0,
		north_score: 0,
		south_score: 0,
		puck: { x: 0.61, y: 1.17, vx: 0.0, vy: 0.55, spin: 0.0 },
		north: { x: 0.61, y: 0.34, lifted: Bool.False, carrying: Bool.False },
		south: { x: 0.61, y: 2.0, lifted: Bool.False, carrying: Bool.False },
		air: 1.0,
	}

	finished : State -> Bool
	finished = |state| state.north_score >= won_at or state.south_score >= won_at

	## Advance one tick with the two mallet targets.
	step! : State, Target, Target => State
	step! = |state, north_target, south_target| {
		if finished(state) {
			return state
		}
		# The blower spins up while the switches agree and down while they
		# do not, taking a second either way.
		air =
			if north_target.air_switch == south_target.air_switch {
				if (state.air < 1.0) clamp(add!(state.air, air_ramp), 0.0, 1.0) else 1.0
			} else if state.air > 0.0 {
				clamp(sub!(state.air, air_ramp), 0.0, 1.0)
			} else {
				0.0
			}
		slide_decay = CoreMath.exp!(F64.negate(0.00075))
		spin_decay = CoreMath.exp!(F64.negate(0.001))
		# Below full air the puck drags on the table, harder as the air fails.
		off = if (air < 1.0) sub!(1.0, air) else 0.0
		decay = { slide: slide_decay, spin: spin_decay, brake: mul!(off, drag_brake), spin_brake: mul!(off, drag_spin_brake) }
		substep!({ ..state, air }, north_target, south_target, decay, 0)
	}

	## The practice opponent's target for the north mallet.
	bot! : State => Point
	bot! = |state| {
		puck = state.puck
		if puck.y < middle_y {
			if CoreMath.hypot!(puck.vx, puck.vy) < 1.0 {
				# A slow puck on this half would otherwise come to rest out of reach.
				return shoot!(puck, { x: state.north.x, y: state.north.y })
			}
			if puck.vy < 0.0 {
				return { x: puck.x, y: clamp(sub!(puck.y, 0.095), 0.13, 0.8) }
			}
		}
		{ x: clamp(add!(puck.x, mul!(puck.vx, 0.17)), 0.25, 0.97), y: 0.34 }
	}
}

add! : F64, F64 => F64
add! = |a, b| CoreMath.add!(a, b)

sub! : F64, F64 => F64
sub! = |a, b| CoreMath.sub!(a, b)

mul! : F64, F64 => F64
mul! = |a, b| CoreMath.mul!(a, b)

div! : F64, F64 => F64
div! = |a, b| CoreMath.div!(a, b)

## A mallet's move in one substep, and whether it landed in it.
Motion : { x : F64, y : F64, vx : F64, vy : F64, lifted : Bool, carrying : Bool, landed : Bool }

## The puck's slowing in one substep: by the factors `slide` and `spin` on
## the air, and by the amounts `brake` (m/s) and `spin_brake` (rad/s) where
## it drags on the table without it.
Decay : { slide : F64, spin : F64, brake : F64, spin_brake : F64 }

won_at : U64
won_at = 7

width : F64
width = 1.22

height : F64
height = 2.34

middle_x : F64
middle_x = 0.61

middle_y : F64
middle_y = 1.17

## Physics version 2 made the goal mouths and the mallets twice regulation
## size; version 3 made the puck half again as wide, a 55.5 mm radius. They
## match TABLE in web/match.mjs, which the renderer draws from.
left_post : F64
left_post = 0.30

right_post : F64
right_post = 0.92

r : F64
r = 0.0555

mr : F64
mr = 0.101

post : F64
post = 0.012

h : F64
h = 0.0020833333333333333

## How much the blower's strength changes in a tick: it spins up or down in
## one second.
air_ramp : F64
air_ramp = 1.0 / 120.0

## With the air off the puck slides on the table itself, and friction brakes
## it by 5 m/s per second (a friction coefficient of about 0.5) and its spin
## by 100 rad/s per second: this much in a substep.
drag_brake : F64
drag_brake = 5.0 * h

drag_spin_brake : F64
drag_spin_brake = 100.0 * h

## Air drag per substep for each meter per second of speed: 0.6 per meter
## of travel, times h.
air_drag : F64
air_drag = 0.6 * h

## How much friction can act where the puck slides across a mallet, post or
## rail, as a share of the collision's normal impulse.
mallet_grip : F64
mallet_grip = 0.25

post_grip : F64
post_grip = 0.10

rail_grip : F64
rail_grip = 0.15

right : F64
right = width - r

bottom : F64
bottom = height - r

far_goal : F64
far_goal = height + r

near_goal : F64
near_goal = F64.negate(r)

outer_mallet : F64
outer_mallet = width - mr

max_north : F64
max_north = middle_y - mr

min_south : F64
min_south = middle_y + mr

south_limit : F64
south_limit = height - mr

mallet_overlap : F64
mallet_overlap = r + mr

post_overlap : F64
post_overlap = r + post

## Past this line a puck at rest against the south end wall is out of every
## mallet's reach from behind.
dead_south : F64
dead_south = height - mallet_overlap

## WebAssembly's f64.max and f64.min, which CoreMath's clamp uses: NaN wins,
## and +0 counts as larger than -0. F64.max and F64.min compare with `>` and
## `<` instead, which differs on signed zeros.
fmax : F64, F64 -> F64
fmax = |a, b|
	if (a.is_nan() or b.is_nan())
		F64.nan
	else if (a > b)
		a
	else if (b > a)
		b
	else if (a.to_bits() == 0)
		a
	else
		b

fmin : F64, F64 -> F64
fmin = |a, b|
	if (a.is_nan() or b.is_nan())
		F64.nan
	else if (a < b)
		a
	else if (b < a)
		b
	else if (a.to_bits() == negative_zero_bits)
		a
	else
		b

negative_zero_bits : U64
negative_zero_bits = 9223372036854775808

clamp : F64, F64, F64 -> F64
clamp = |value, low, high| fmin(fmax(value, low), high)

## Move a mallet toward its target, spreading the tick's move evenly over
## the time left in the tick so it meets the puck at its actual speed. With
## no finger on the table the paddle lifts where it is, letting go of any
## puck under its rim. A lifted paddle flies to the next place a finger goes
## down at its usual top speed, over the puck, and lands when it gets there:
## at once on the spot it hovers over, or at the end of the tick (`last`) in
## which it arrives.
striker! : Physics.Mallet, Physics.Target, Bool, F64, Bool => Motion
striker! = |pos, target, north, time_left, last| {
	if target.lifted {
		return { x: pos.x, y: pos.y, vx: 0.0, vy: 0.0, lifted: Bool.True, carrying: Bool.False, landed: Bool.False }
	}
	x = clamp(target.x, mr, outer_mallet)
	y = if (north) clamp(target.y, mr, max_north) else clamp(target.y, min_south, south_limit)
	dx = sub!(x, pos.x)
	dy = sub!(y, pos.y)
	distance = CoreMath.hypot!(dx, dy)
	if distance.is_zero() {
		return { x: pos.x, y: pos.y, vx: 0.0, vy: 0.0, lifted: Bool.False, carrying: pos.carrying, landed: pos.lifted }
	}
	needed = div!(distance, time_left)
	speed = clamp(needed, 0.0, 6.4)
	vx = mul!(div!(dx, distance), speed)
	vy = mul!(div!(dy, distance), speed)
	lands = pos.lifted and last and needed <= 6.4
	{ x: add!(pos.x, mul!(vx, h)), y: add!(pos.y, mul!(vy, h)), vx, vy, lifted: pos.lifted and !lands, carrying: pos.carrying, landed: lands }
}

## Whether the puck overlaps a paddle, so a paddle set down there holds it.
under! : Physics.Puck, Motion => Bool
under! = |puck, paddle| CoreMath.hypot!(sub!(puck.x, paddle.x), sub!(puck.y, paddle.y)) < mallet_overlap

## Resolve the puck against a round body at (cx, cy) moving at (cvx, cvy).
hit! : Physics.Puck, F64, F64, F64, F64, F64, F64, F64 => Physics.Puck
hit! = |puck, cx, cy, cvx, cvy, clearance, restitution, grip| {
	dx = sub!(puck.x, cx)
	dy = sub!(puck.y, cy)
	distance = CoreMath.hypot!(dx, dy)
	if distance >= clearance {
		return puck
	}
	vx = sub!(puck.vx, cvx)
	vy = sub!(puck.vy, cvy)
	# Choose an outward normal even if a restored puck exactly overlaps a post.
	relative_speed = CoreMath.hypot!(vx, vy)
	nx =
		if (distance > 0.0)
			div!(dx, distance)
		else if (relative_speed > 0.0)
			div!(F64.negate(vx), relative_speed)
		else
			1.0
	ny =
		if (distance > 0.0)
			div!(dy, distance)
		else if (relative_speed > 0.0)
			div!(F64.negate(vy), relative_speed)
		else
			0.0
	x = add!(cx, mul!(nx, clearance))
	y = add!(cy, mul!(ny, clearance))
	incoming = add!(mul!(vx, nx), mul!(vy, ny))
	if incoming >= 0.0 {
		return { ..puck, x, y }
	}
	tx = F64.negate(ny)
	ty = nx
	normal_impulse = mul!(F64.negate(incoming), add!(1.0, restitution))
	slip = sub!(add!(mul!(vx, tx), mul!(vy, ty)), mul!(puck.spin, r))
	friction_limit = mul!(normal_impulse, grip)
	slip_impulse = clamp(mul!(slip, F64.negate(0.29)), F64.negate(friction_limit), friction_limit)
	{
		x,
		y,
		vx: add!(add!(puck.vx, mul!(nx, normal_impulse)), mul!(tx, slip_impulse)),
		vy: add!(add!(puck.vy, mul!(ny, normal_impulse)), mul!(ty, slip_impulse)),
		spin: sub!(puck.spin, div!(mul!(slip_impulse, 2.0), r)),
	}
}

## Bounce the puck off a rail with inward normal (nx, ny).
rail! : Physics.Puck, F64, F64 => Physics.Puck
rail! = |puck, nx, ny| {
	incoming = add!(mul!(puck.vx, nx), mul!(puck.vy, ny))
	if incoming >= 0.0 {
		return puck
	}
	tx = F64.negate(ny)
	ty = nx
	impulse = mul!(incoming, F64.negate(1.88))
	limit = mul!(impulse, rail_grip)
	slip = sub!(add!(mul!(puck.vx, tx), mul!(puck.vy, ty)), mul!(puck.spin, r))
	tangential = clamp(mul!(slip, F64.negate(0.25)), F64.negate(limit), limit)
	{
		..puck,
		vx: add!(add!(puck.vx, mul!(nx, impulse)), mul!(tx, tangential)),
		vy: add!(add!(puck.vy, mul!(ny, impulse)), mul!(ty, tangential)),
		spin: sub!(puck.spin, div!(mul!(tangential, 2.0), r)),
	}
}

slide! : Physics.Puck, Motion, Motion, Decay => Physics.Puck
slide! = |puck, north, south, decay| {
	moved =
		if north.carrying or south.carrying {
			# Held under a paddle's rim, the puck moves with the paddle.
			carrier = if (north.carrying) north else south
			{ x: add!(puck.x, mul!(carrier.vx, h)), y: add!(puck.y, mul!(carrier.vy, h)), vx: carrier.vx, vy: carrier.vy, spin: 0.0 }
		} else {
			# Table friction and air drag, which grows with the speed.
			slowed = div!(decay.slide, add!(1.0, mul!(air_drag, CoreMath.hypot!(puck.vx, puck.vy))))
			slid = {
				x: add!(puck.x, mul!(puck.vx, h)),
				y: add!(puck.y, mul!(puck.vy, h)),
				vx: mul!(puck.vx, slowed),
				vy: mul!(puck.vy, slowed),
				spin: mul!(puck.spin, decay.spin),
			}
			if (decay.brake > 0.0) drag!(slid, decay) else slid
		}
	# A lifted paddle passes over the puck; a carrying one holds it.
	by_north = if (north.lifted or north.carrying) moved else hit!(moved, north.x, north.y, north.vx, north.vy, mallet_overlap, 0.91, mallet_grip)
	by_south = if (south.lifted or south.carrying) by_north else hit!(by_north, south.x, south.y, south.vx, south.vy, mallet_overlap, 0.91, mallet_grip)
	post1 = hit!(by_south, left_post, 0.0, 0.0, 0.0, post_overlap, 0.84, post_grip)
	post2 = hit!(post1, right_post, 0.0, 0.0, 0.0, post_overlap, 0.84, post_grip)
	post3 = hit!(post2, left_post, height, 0.0, 0.0, post_overlap, 0.84, post_grip)
	post4 = hit!(post3, right_post, height, 0.0, 0.0, post_overlap, 0.84, post_grip)
	west = if (post4.x < r) rail!({ ..post4, x: r }, 1.0, 0.0) else post4
	east = if (west.x > right) rail!({ ..west, x: right }, F64.negate(1.0), 0.0) else west
	ends =
		if east.x <= left_post or east.x >= right_post {
			north_end = if (east.y < r) rail!({ ..east, y: r }, 0.0, 1.0) else east
			if (north_end.y > bottom) rail!({ ..north_end, y: bottom }, 0.0, F64.negate(1.0)) else north_end
		} else {
			east
		}
	speed = CoreMath.hypot!(ends.vx, ends.vy)
	limited =
		if speed > 16.0 {
			factor = div!(16.0, speed)
			{ ..ends, vx: mul!(ends.vx, factor), vy: mul!(ends.vy, factor) }
		} else {
			ends
		}
	{ ..limited, spin: clamp(limited.spin, F64.negate(400.0), 400.0) }
}

## The puck dragging on the table without the air: friction takes the
## decay's `brake` off its speed and `spin_brake` off its spin, down to rest.
drag! : Physics.Puck, Decay => Physics.Puck
drag! = |puck, decay| {
	speed = CoreMath.hypot!(puck.vx, puck.vy)
	scale = if (speed > decay.brake) div!(sub!(speed, decay.brake), speed) else 0.0
	spin =
		if puck.spin > decay.spin_brake {
			sub!(puck.spin, decay.spin_brake)
		} else if puck.spin < F64.negate(decay.spin_brake) {
			add!(puck.spin, decay.spin_brake)
		} else {
			0.0
		}
	{ ..puck, vx: mul!(puck.vx, scale), vy: mul!(puck.vy, scale), spin }
}

substep! : Physics.State, Physics.Target, Physics.Target, Decay, U64 => Physics.State
substep! = |state, north_target, south_target, decay, slice| {
	if slice == 4 {
		return { ..state, tick: state.tick + 1 }
	}
	time_left = mul!(h, (4 - slice).to_f64())
	north_moved = striker!(state.north, north_target, Bool.True, time_left, slice == 3)
	south_moved = striker!(state.south, south_target, Bool.False, time_left, slice == 3)
	# A paddle set down partly over the puck catches it under its rim.
	north = if (north_moved.landed and !south_moved.carrying and under!(state.puck, north_moved)) { ..north_moved, carrying: Bool.True } else north_moved
	south = if (south_moved.landed and !north.carrying and under!(state.puck, south_moved)) { ..south_moved, carrying: Bool.True } else south_moved
	puck = slide!(state.puck, north, south, decay)
	# The rim lets go of a puck that a collision pushed out from under it.
	north_holds = north.carrying and under!(puck, north)
	south_holds = south.carrying and under!(puck, south)
	moved = {
		..state,
		puck,
		north: { x: north.x, y: north.y, lifted: north.lifted, carrying: north_holds },
		south: { x: south.x, y: south.y, lifted: south.lifted, carrying: south_holds },
	}
	if puck.y < near_goal or puck.y > far_goal {
		# The side that conceded serves.
		let_go = { ..moved, north: { ..moved.north, carrying: Bool.False }, south: { ..moved.south, carrying: Bool.False } }
		scored =
			if puck.y < near_goal {
				{ ..let_go, south_score: let_go.south_score + 1, puck: serve(Bool.True) }
			} else {
				{ ..let_go, north_score: let_go.north_score + 1, puck: serve(Bool.False) }
			}
		return { ..scored, tick: scored.tick + 1 }
	}
	# A puck at rest against an end wall, where no mallet can get behind it,
	# would stall the game. That half's player serves it again, unless a
	# paddle holds it.
	if !north_holds and !south_holds and (puck.y < mallet_overlap or puck.y > dead_south) and CoreMath.hypot!(puck.vx, puck.vy) < 0.01 {
		return substep!({ ..moved, puck: serve(puck.y < middle_y) }, north_target, south_target, decay, slice + 1)
	}
	substep!(moved, north_target, south_target, decay, slice + 1)
}

## A serve from one half toward the middle, clear of a mallet at its home spot.
serve : Bool -> Physics.Puck
serve = |north|
	if north {
		{ x: middle_x, y: 0.52, vx: 0.0, vy: 0.5, spin: 0.0 }
	} else {
		{ x: middle_x, y: 1.82, vx: 0.0, vy: F64.negate(0.5), spin: 0.0 }
	}

# Distances for lining up a shot, in multiples of mallet-to-puck contact.
behind : F64
behind = F64.negate(mallet_overlap * 0.5)

touching : F64
touching = F64.negate(mallet_overlap)

clear_side : F64
clear_side = mallet_overlap * 1.1

wide : F64
wide = mallet_overlap * 1.4

windup : F64
windup = F64.negate(mallet_overlap * 1.6)

committed : F64
committed = mallet_overlap * 1.7

reachable : Physics.Point -> Bool
reachable = |p| p.x >= mr and p.x <= outer_mallet and p.y >= mr and p.y <= max_north

## Shoot a slow puck toward the far goal. Work in a frame along the line from
## the puck to that goal: line up behind the puck, then drive at it. A mallet
## that is beside or ahead of the puck first steps out sideways and circles
## behind it, so it never knocks the puck toward its own goal. A puck on a
## rail leaves no room on that side, so the mallet circles the other way.
## Against a rail or the goal line the wind-up point can lie outside the
## mallet's half. Then any spot behind the puck within 75 degrees of the line
## will do, because the shot still carries the puck away from the goal. The
## shot aims at the puck's center, which the striker reaches at full speed. A
## mallet close behind the puck and within 60 degrees of the line stays
## committed, so a shot that drifts slightly as it closes still lands.
shoot! : Physics.Puck, Physics.Point => Physics.Point
shoot! = |puck, mallet| {
	x = puck.x
	y = puck.y
	gx = sub!(middle_x, x)
	gy = sub!(height, y)
	gl = CoreMath.hypot!(gx, gy)
	dx = div!(gx, gl)
	dy = div!(gy, gl)
	rx = sub!(mallet.x, x)
	ry = sub!(mallet.y, y)
	along = add!(mul!(rx, dx), mul!(ry, dy))
	across = add!(mul!(rx, F64.negate(dy)), mul!(ry, dx))
	at! = |a, c| { x: add!(add!(x, mul!(dx, a)), mul!(F64.negate(dy), c)), y: add!(add!(y, mul!(dy, a)), mul!(dx, c)) }
	# Cones behind the puck around the line to the goal: 45, 60 and 75 degrees.
	ahead = F64.negate(along)
	steep = mul!(ahead, 1.73)
	angled = mul!(ahead, 3.73)
	reach = CoreMath.hypot!(rx, ry)
	lined = along < behind and across < ahead and across > along
	holding = along < behind and across < steep and across > F64.negate(steep) and reach < committed
	angled_in = along < 0.0 and across < angled and across > F64.negate(angled)
	if lined or holding {
		return { x, y }
	}
	if along < touching {
		spot = at!(windup, 0.0)
		return if (reachable(spot) or !angled_in) spot else { x, y }
	}
	side = if (across < 0.0) F64.negate(wide) else wide
	if angled_in and !reachable(at!(windup, side)) {
		return { x, y }
	}
	# No room beside the puck on this side: get clear ahead, then cross over.
	if !reachable(at!(0.0, side)) and reachable(at!(0.0, F64.negate(side))) {
		return if (along < mallet_overlap) at!(wide, across) else at!(along, F64.negate(side))
	}
	if across >= clear_side or across <= F64.negate(clear_side) {
		return at!(windup, side)
	}
	at!(along, side)
}

# These follow WebAssembly's f64.max and f64.min, which CoreMath's clamp uses.
expect fmax(0.0, F64.negate(0.0)).to_bits() == 0
expect fmax(F64.negate(0.0), 0.0).to_bits() == 0
expect fmin(0.0, F64.negate(0.0)).to_bits() == negative_zero_bits
expect fmin(F64.negate(0.0), 0.0).to_bits() == negative_zero_bits
expect fmax(F64.nan, 1.0).is_nan()
expect fmin(1.0, F64.nan).is_nan()
expect clamp(2.0, 0.0, 1.0) == 1.0
expect clamp(F64.negate(2.0), 0.0, 1.0) == 0.0
expect clamp(0.5, 0.0, 1.0) == 0.5
