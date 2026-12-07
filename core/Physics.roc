## The fixed-step air hockey simulation in SI units: 120 ticks per second,
## four substeps each. Every floating-point operation follows the JavaScript
## reference in web/physics.mjs in the same order, so both produce the same
## bits. Every rounding operation at run time is a CoreMath call: add!, sub!,
## mul!, div!, hypot! and exp!. Negation, comparisons and conversions of small
## integers are exact and stay native. Constants derived from literals at the
## top level are evaluated when the core is compiled and ship as bytes.

import pf.CoreMath

Physics :: [].{
	Point : { x : F64, y : F64 }
	Puck : { x : F64, y : F64, vx : F64, vy : F64, spin : F64 }
	State : {
		tick : U64,
		north_score : U64,
		south_score : U64,
		puck : Puck,
		north : Point,
		south : Point,
	}

	new_match : () -> State
	new_match = || {
		tick: 0,
		north_score: 0,
		south_score: 0,
		puck: { x: 0.61, y: 1.17, vx: 0.0, vy: 0.55, spin: 0.0 },
		north: { x: 0.61, y: 0.34 },
		south: { x: 0.61, y: 2.0 },
	}

	finished : State -> Bool
	finished = |state| state.north_score >= won_at or state.south_score >= won_at

	## Advance one tick with the two mallet targets.
	step! : State, Point, Point => State
	step! = |state, north_target, south_target| {
		if finished(state) {
			return state
		}
		slide_decay = CoreMath.exp!(F64.negate(0.00075))
		spin_decay = CoreMath.exp!(F64.negate(0.001))
		substep!(state, north_target, south_target, { slide: slide_decay, spin: spin_decay }, 0)
	}

	## The practice opponent's target for the north mallet.
	bot! : State => Point
	bot! = |state| {
		puck = state.puck
		if puck.y < middle_y {
			if CoreMath.hypot!(puck.vx, puck.vy) < 1.0 {
				# A slow puck on this half would otherwise come to rest out of reach.
				return shoot!(puck, state.north)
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

Motion : { x : F64, y : F64, vx : F64, vy : F64 }

Decay : { slide : F64, spin : F64 }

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

## Physics version 2: the goal mouths and the mallets are twice regulation
## size, as in web/physics.mjs.
left_post : F64
left_post = 0.30

right_post : F64
right_post = 0.92

r : F64
r = 0.037

mr : F64
mr = 0.101

post : F64
post = 0.012

h : F64
h = 0.0020833333333333333

## Air drag per substep for each meter per second of speed: MOTION.air in
## web/physics.mjs times h.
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
## the time left in the tick so it meets the puck at its actual speed.
striker! : Physics.Point, Physics.Point, Bool, F64 => Motion
striker! = |pos, target, north, time_left| {
	x = clamp(target.x, mr, outer_mallet)
	y = if (north) clamp(target.y, mr, max_north) else clamp(target.y, min_south, south_limit)
	dx = sub!(x, pos.x)
	dy = sub!(y, pos.y)
	distance = CoreMath.hypot!(dx, dy)
	if distance.is_zero() {
		return { x: pos.x, y: pos.y, vx: 0.0, vy: 0.0 }
	}
	speed = clamp(div!(distance, time_left), 0.0, 6.4)
	vx = mul!(div!(dx, distance), speed)
	vy = mul!(div!(dy, distance), speed)
	{ x: add!(pos.x, mul!(vx, h)), y: add!(pos.y, mul!(vy, h)), vx, vy }
}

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
	# Table friction and air drag, which grows with the speed.
	slowed = div!(decay.slide, add!(1.0, mul!(air_drag, CoreMath.hypot!(puck.vx, puck.vy))))
	moved = {
		x: add!(puck.x, mul!(puck.vx, h)),
		y: add!(puck.y, mul!(puck.vy, h)),
		vx: mul!(puck.vx, slowed),
		vy: mul!(puck.vy, slowed),
		spin: mul!(puck.spin, decay.spin),
	}
	by_north = hit!(moved, north.x, north.y, north.vx, north.vy, mallet_overlap, 0.91, mallet_grip)
	by_south = hit!(by_north, south.x, south.y, south.vx, south.vy, mallet_overlap, 0.91, mallet_grip)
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

substep! : Physics.State, Physics.Point, Physics.Point, Decay, U64 => Physics.State
substep! = |state, north_target, south_target, decay, slice| {
	if slice == 4 {
		return { ..state, tick: state.tick + 1 }
	}
	time_left = mul!(h, (4 - slice).to_f64())
	north = striker!(state.north, north_target, Bool.True, time_left)
	south = striker!(state.south, south_target, Bool.False, time_left)
	puck = slide!(state.puck, north, south, decay)
	moved = { ..state, puck, north: { x: north.x, y: north.y }, south: { x: south.x, y: south.y } }
	if puck.y < near_goal or puck.y > far_goal {
		# The side that conceded serves.
		scored =
			if puck.y < near_goal {
				{ ..moved, south_score: moved.south_score + 1, puck: serve(Bool.True) }
			} else {
				{ ..moved, north_score: moved.north_score + 1, puck: serve(Bool.False) }
			}
		return { ..scored, tick: scored.tick + 1 }
	}
	# A puck at rest against an end wall, where no mallet can get behind it,
	# would stall the game. That half's player serves it again.
	if (puck.y < mallet_overlap or puck.y > dead_south) and CoreMath.hypot!(puck.vx, puck.vy) < 0.01 {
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

## Shoot a slow puck toward the far goal. See `shoot` in web/physics.mjs for
## the geometry: line up behind the puck on the line to the goal, circle
## around a puck the mallet is beside or ahead of, go around the open side of
## a puck on a rail, and shoot from the best reachable spot when the ideal one
## lies past a rail or the goal line.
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
