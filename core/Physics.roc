## The fixed-step air hockey simulation in SI units: 120 ticks per second,
## four substeps each. It is the game's only simulation: both players run it
## and must produce the same bits, which the recorded replays in tests/ pin
## down. Every rounding operation at run time is a CoreMath call: add!, sub!,
## mul!, div!, hypot! and exp!. Negation, comparisons and conversions of small
## integers are exact and stay native. Constants derived from literals at the
## top level are evaluated when the core is compiled and ship as bytes.
##
## The table's adjustable numbers (sizes, bounce, grip, friction, speeds, the
## winning score) are not constants: each match carries them in its state as
## a World, converted once from the match's settings (core/Settings.roc).

import pf.CoreMath
import Settings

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

	## The table's numbers for one match, from its settings by `world!`:
	## the table's size and its posts' radius (fixed, carried so the page can
	## draw them), the winning
	## score, the puck's and paddles' radii `r` and `mr`, the goal posts'
	## centers, the share of a held paddle's push a paddle of the chosen
	## weight gives (`share`, 1 for a held paddle), how much the puck's weight
	## scales air drag, each surface's restitution and grip (the rail's as
	## its whole impulse factor, 1 plus its restitution), the glide's exponent
	## per substep, air drag per meter, friction with the air off in m/s², the
	## paddles' and puck's top speeds, and the slope's pull toward the south
	## goal in m/s².
	World : {
		width : F64,
		height : F64,
		won_at : U64,
		r : F64,
		mr : F64,
		left_post : F64,
		right_post : F64,
		share : F64,
		drag_weight : F64,
		paddle_bounce : F64,
		rail_impulse : F64,
		post_bounce : F64,
		paddle_grip : F64,
		rail_grip : F64,
		post_grip : F64,
		glide : F64,
		air_drag : F64,
		air_off : F64,
		paddle_top : F64,
		puck_top : F64,
		slope : F64,
		post : F64,
	}

	## `air` is how hard the blower runs, from 0 (off) to 1 (full).
	State : {
		tick : U64,
		north_score : U64,
		south_score : U64,
		puck : Puck,
		north : Mallet,
		south : Mallet,
		air : F64,
		world : World,
	}

	## The numbers for a match with these settings. Each is one correctly
	## rounded division of two whole numbers, which lands on the same double
	## as the decimal it spells, so the default settings give exactly the
	## constants the physics used before it had settings.
	world! : Settings.Values => World
	world! = |s| {
		over! : I64, I64 => F64
		over! = |n, d| div!(n.to_f64(), d.to_f64())
		{
			width,
			height,
			won_at: s.winning_score.to_u64_wrap(),
			r: over!(s.puck_mm, 2000),
			mr: over!(s.paddle_mm, 2000),
			left_post: over!(1220 - s.goal_mm, 2000),
			right_post: over!(1220 + s.goal_mm, 2000),
			share: if (s.paddle_g == Settings.held) 1.0 else over!(s.paddle_g, s.puck_g + s.paddle_g),
			drag_weight: over!(50, s.puck_g),
			paddle_bounce: over!(s.paddle_bounce, 100),
			rail_impulse: over!(100 + s.rail_bounce, 100),
			post_bounce: over!(s.post_bounce, 100),
			paddle_grip: over!(s.paddle_grip, 100),
			rail_grip: over!(s.rail_grip, 100),
			post_grip: over!(s.post_grip, 100),
			glide: over!(s.glide, 48000),
			air_drag: over!(s.air_drag, 100),
			air_off: over!(s.air_off, 10),
			paddle_top: over!(s.paddle_top, 10),
			puck_top: over!(s.puck_top, 10),
			slope: over!(s.slope, 10),
			post,
		}
	}

	## A new match on a table with these numbers.
	start : World -> State
	start = |world| {
		tick: 0,
		north_score: 0,
		south_score: 0,
		puck: { x: 0.61, y: 1.17, vx: 0.0, vy: 0.55, spin: 0.0 },
		north: { x: 0.61, y: 0.34, lifted: Bool.False, carrying: Bool.False },
		south: { x: 0.61, y: 2.0, lifted: Bool.False, carrying: Bool.False },
		air: 1.0,
		world,
	}

	new_match! : Settings.Values => State
	new_match! = |settings| start(world!(settings))

	finished : State -> Bool
	finished = |state| state.north_score >= state.world.won_at or state.south_score >= state.world.won_at

	## Advance one tick with the two mallet targets. A finished match stands
	## still, but its clock runs on, so a lockstep session can confirm the
	## ticks after it.
	step! : State, Target, Target => State
	step! = |state, north_target, south_target| {
		if finished(state) {
			return { ..state, tick: state.tick + 1 }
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
		table = derive!(state.world)
		slide_decay = CoreMath.exp!(F64.negate(state.world.glide))
		spin_decay = CoreMath.exp!(F64.negate(0.001))
		# Below full air the puck drags on the table, harder as the air fails.
		off = if (air < 1.0) sub!(1.0, air) else 0.0
		decay = { slide: slide_decay, spin: spin_decay, brake: mul!(off, table.brake), spin_brake: mul!(off, drag_spin_brake) }
		substep!({ ..state, air }, north_target, south_target, decay, table, 0)
	}

	## The practice opponent's target for the north mallet.
	bot! : State => Point
	bot! = |state| {
		puck = state.puck
		world = state.world
		table = derive!(world)
		if puck.y < middle_y {
			if CoreMath.hypot!(puck.vx, puck.vy) < 1.0 {
				# A slow puck on this half would otherwise come to rest out of reach.
				return shoot!(puck, { x: state.north.x, y: state.north.y }, table)
			}
			if puck.vy < 0.0 {
				# Strike from just behind the puck, within reach of it.
				behind = fmin(0.095, mul!(table.mallet_overlap, 0.61))
				return { x: puck.x, y: clamp(sub!(puck.y, behind), 0.13, 0.8) }
			}
		}
		# Guard the goal, wider for a wide goal.
		low = fmin(0.25, fmax(world.left_post, world.mr))
		high = fmax(0.97, fmin(world.right_post, table.outer_mallet))
		{ x: clamp(add!(puck.x, mul!(puck.vx, 0.17)), low, high), y: 0.34 }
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

## What the puck meets at a paddle or a post: its restitution, how much
## friction can act as a share of the normal impulse, and the share of the
## impulse that reaches the puck.
Surface : { bounce : F64, grip : F64, share : F64 }

## Numbers the step derives from a world, once a tick: where the rails stop
## the puck's center, where the goal lines lie, the paddles' limits, contact
## distances, the air's drag and the air-off brake per substep, the slope's
## pull per substep, and where each half serves from.
Derived : {
	world : Physics.World,
	right : F64,
	bottom : F64,
	far_goal : F64,
	near_goal : F64,
	outer_mallet : F64,
	max_north : F64,
	min_south : F64,
	south_limit : F64,
	mallet_overlap : F64,
	post_overlap : F64,
	dead_south : F64,
	air_drag : F64,
	brake : F64,
	slope : F64,
	serve_north : F64,
	serve_south : F64,
}

## Past `dead_south` a puck at rest against the south end wall is out of
## every mallet's reach from behind. A serve clears a paddle at its home
## spot, 0.34 m from its end, by 2 cm; at the default sizes that leaves
## today's spots, 0.52 m from each end.
derive! : Physics.World => Derived
derive! = |world| {
	mallet_overlap = add!(world.r, world.mr)
	{
		world,
		right: sub!(width, world.r),
		bottom: sub!(height, world.r),
		far_goal: add!(height, world.r),
		near_goal: F64.negate(world.r),
		outer_mallet: sub!(width, world.mr),
		max_north: sub!(middle_y, world.mr),
		min_south: add!(middle_y, world.mr),
		south_limit: sub!(height, world.mr),
		mallet_overlap,
		post_overlap: add!(world.r, post),
		dead_south: sub!(height, mallet_overlap),
		air_drag: mul!(mul!(world.air_drag, world.drag_weight), h),
		brake: mul!(world.air_off, h),
		slope: mul!(world.slope, h),
		serve_north: fmax(0.52, add!(add!(0.34, mallet_overlap), 0.02)),
		serve_south: fmin(1.82, sub!(sub!(2.0, mallet_overlap), 0.02)),
	}
}

width : F64
width = 1.22

height : F64
height = 2.34

middle_x : F64
middle_x = 0.61

middle_y : F64
middle_y = 1.17

post : F64
post = 0.012

h : F64
h = 0.0020833333333333333

## How much the blower's strength changes in a tick: it spins up or down in
## one second.
air_ramp : F64
air_ramp = 1.0 / 120.0

## With the air off the puck's spin brakes by 100 rad/s per second: this much
## in a substep. (Its speed brakes by the world's `air_off`.)
drag_spin_brake : F64
drag_spin_brake = 100.0 * h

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
striker! : Physics.Mallet, Physics.Target, Bool, F64, Bool, Derived => Motion
striker! = |pos, target, north, time_left, last, table| {
	if target.lifted {
		return { x: pos.x, y: pos.y, vx: 0.0, vy: 0.0, lifted: Bool.True, carrying: Bool.False, landed: Bool.False }
	}
	top = table.world.paddle_top
	x = clamp(target.x, table.world.mr, table.outer_mallet)
	y = if (north) clamp(target.y, table.world.mr, table.max_north) else clamp(target.y, table.min_south, table.south_limit)
	dx = sub!(x, pos.x)
	dy = sub!(y, pos.y)
	distance = CoreMath.hypot!(dx, dy)
	if distance.is_zero() {
		return { x: pos.x, y: pos.y, vx: 0.0, vy: 0.0, lifted: Bool.False, carrying: pos.carrying, landed: pos.lifted }
	}
	needed = div!(distance, time_left)
	speed = clamp(needed, 0.0, top)
	vx = mul!(div!(dx, distance), speed)
	vy = mul!(div!(dy, distance), speed)
	lands = pos.lifted and last and needed <= top
	{ x: add!(pos.x, mul!(vx, h)), y: add!(pos.y, mul!(vy, h)), vx, vy, lifted: pos.lifted and !lands, carrying: pos.carrying, landed: lands }
}

## Whether the puck overlaps a paddle, so a paddle set down there holds it.
under! : Physics.Puck, Motion, Derived => Bool
under! = |puck, paddle, table| CoreMath.hypot!(sub!(puck.x, paddle.x), sub!(puck.y, paddle.y)) < table.mallet_overlap

## Resolve the puck, of radius `r`, against a round body at (cx, cy) moving
## at (cvx, cvy). A paddle lighter than a held one passes on only its
## surface's `share` of the bounce and of the friction; pushing the puck out
## of the body is the same either way, so it never passes through.
hit! : Physics.Puck, F64, F64, F64, F64, F64, Surface, F64 => Physics.Puck
hit! = |puck, cx, cy, cvx, cvy, clearance, surface, r| {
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
	normal_impulse = mul!(F64.negate(incoming), add!(1.0, surface.bounce))
	slip = sub!(add!(mul!(vx, tx), mul!(vy, ty)), mul!(puck.spin, r))
	friction_limit = mul!(normal_impulse, surface.grip)
	slip_impulse = clamp(mul!(slip, F64.negate(0.29)), F64.negate(friction_limit), friction_limit)
	# Multiplying by a share of 1 is exact, so a held paddle hits as before.
	pushed = mul!(normal_impulse, surface.share)
	slipped = mul!(slip_impulse, surface.share)
	{
		x,
		y,
		vx: add!(add!(puck.vx, mul!(nx, pushed)), mul!(tx, slipped)),
		vy: add!(add!(puck.vy, mul!(ny, pushed)), mul!(ty, slipped)),
		spin: sub!(puck.spin, div!(mul!(slipped, 2.0), r)),
	}
}

## Bounce the puck off a rail with inward normal (nx, ny).
rail! : Physics.Puck, F64, F64, Physics.World => Physics.Puck
rail! = |puck, nx, ny, world| {
	incoming = add!(mul!(puck.vx, nx), mul!(puck.vy, ny))
	if incoming >= 0.0 {
		return puck
	}
	tx = F64.negate(ny)
	ty = nx
	impulse = mul!(incoming, F64.negate(world.rail_impulse))
	limit = mul!(impulse, world.rail_grip)
	slip = sub!(add!(mul!(puck.vx, tx), mul!(puck.vy, ty)), mul!(puck.spin, world.r))
	tangential = clamp(mul!(slip, F64.negate(0.25)), F64.negate(limit), limit)
	{
		..puck,
		vx: add!(add!(puck.vx, mul!(nx, impulse)), mul!(tx, tangential)),
		vy: add!(add!(puck.vy, mul!(ny, impulse)), mul!(ty, tangential)),
		spin: sub!(puck.spin, div!(mul!(tangential, 2.0), world.r)),
	}
}

slide! : Physics.Puck, Motion, Motion, Decay, Derived => Physics.Puck
slide! = |puck, north, south, decay, table| {
	world = table.world
	r = world.r
	moved =
		if north.carrying or south.carrying {
			# Held under a paddle's rim, the puck moves with the paddle.
			carrier = if (north.carrying) north else south
			{ x: add!(puck.x, mul!(carrier.vx, h)), y: add!(puck.y, mul!(carrier.vy, h)), vx: carrier.vx, vy: carrier.vy, spin: 0.0 }
		} else {
			# A sloped table pulls the puck toward the south goal, or the north.
			tilted = if (table.slope == 0.0) puck else { ..puck, vy: add!(puck.vy, table.slope) }
			# Table friction and air drag, which grows with the speed.
			slowed = div!(decay.slide, add!(1.0, mul!(table.air_drag, CoreMath.hypot!(tilted.vx, tilted.vy))))
			slid = {
				x: add!(tilted.x, mul!(tilted.vx, h)),
				y: add!(tilted.y, mul!(tilted.vy, h)),
				vx: mul!(tilted.vx, slowed),
				vy: mul!(tilted.vy, slowed),
				spin: mul!(tilted.spin, decay.spin),
			}
			if (decay.brake > 0.0) drag!(slid, decay) else slid
		}
	paddle = { bounce: world.paddle_bounce, grip: world.paddle_grip, share: world.share }
	posts = { bounce: world.post_bounce, grip: world.post_grip, share: 1.0 }
	overlap = table.mallet_overlap
	# A lifted paddle passes over the puck; a carrying one holds it.
	by_north = if (north.lifted or north.carrying) moved else hit!(moved, north.x, north.y, north.vx, north.vy, overlap, paddle, r)
	by_south = if (south.lifted or south.carrying) by_north else hit!(by_north, south.x, south.y, south.vx, south.vy, overlap, paddle, r)
	post1 = hit!(by_south, world.left_post, 0.0, 0.0, 0.0, table.post_overlap, posts, r)
	post2 = hit!(post1, world.right_post, 0.0, 0.0, 0.0, table.post_overlap, posts, r)
	post3 = hit!(post2, world.left_post, height, 0.0, 0.0, table.post_overlap, posts, r)
	post4 = hit!(post3, world.right_post, height, 0.0, 0.0, table.post_overlap, posts, r)
	west = if (post4.x < r) rail!({ ..post4, x: r }, 1.0, 0.0, world) else post4
	east = if (west.x > table.right) rail!({ ..west, x: table.right }, F64.negate(1.0), 0.0, world) else west
	ends =
		if east.x <= world.left_post or east.x >= world.right_post {
			north_end = if (east.y < r) rail!({ ..east, y: r }, 0.0, 1.0, world) else east
			if (north_end.y > table.bottom) rail!({ ..north_end, y: table.bottom }, 0.0, F64.negate(1.0), world) else north_end
		} else {
			east
		}
	speed = CoreMath.hypot!(ends.vx, ends.vy)
	limited =
		if speed > world.puck_top {
			factor = div!(world.puck_top, speed)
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

substep! : Physics.State, Physics.Target, Physics.Target, Decay, Derived, U64 => Physics.State
substep! = |state, north_target, south_target, decay, table, slice| {
	if slice == 4 {
		return { ..state, tick: state.tick + 1 }
	}
	time_left = mul!(h, (4 - slice).to_f64())
	north_moved = striker!(state.north, north_target, Bool.True, time_left, slice == 3, table)
	south_moved = striker!(state.south, south_target, Bool.False, time_left, slice == 3, table)
	# A paddle set down partly over the puck catches it under its rim.
	north = if (north_moved.landed and !south_moved.carrying and under!(state.puck, north_moved, table)) { ..north_moved, carrying: Bool.True } else north_moved
	south = if (south_moved.landed and !north.carrying and under!(state.puck, south_moved, table)) { ..south_moved, carrying: Bool.True } else south_moved
	puck = slide!(state.puck, north, south, decay, table)
	# The rim lets go of a puck that a collision pushed out from under it.
	north_holds = north.carrying and under!(puck, north, table)
	south_holds = south.carrying and under!(puck, south, table)
	moved = {
		..state,
		puck,
		north: { x: north.x, y: north.y, lifted: north.lifted, carrying: north_holds },
		south: { x: south.x, y: south.y, lifted: south.lifted, carrying: south_holds },
	}
	if puck.y < table.near_goal or puck.y > table.far_goal {
		# The side that conceded serves.
		let_go = { ..moved, north: { ..moved.north, carrying: Bool.False }, south: { ..moved.south, carrying: Bool.False } }
		scored =
			if puck.y < table.near_goal {
				{ ..let_go, south_score: let_go.south_score + 1, puck: serve(Bool.True, table) }
			} else {
				{ ..let_go, north_score: let_go.north_score + 1, puck: serve(Bool.False, table) }
			}
		return { ..scored, tick: scored.tick + 1 }
	}
	# A puck at rest against an end wall, where no mallet can get behind it,
	# would stall the game. That half's player serves it again, unless a
	# paddle holds it.
	if !north_holds and !south_holds and (puck.y < table.mallet_overlap or puck.y > table.dead_south) and CoreMath.hypot!(puck.vx, puck.vy) < 0.01 {
		return substep!({ ..moved, puck: serve(puck.y < middle_y, table) }, north_target, south_target, decay, table, slice + 1)
	}
	substep!(moved, north_target, south_target, decay, table, slice + 1)
}

## A serve from one half toward the middle, clear of a mallet at its home spot.
serve : Bool, Derived -> Physics.Puck
serve = |north, table|
	if north {
		{ x: middle_x, y: table.serve_north, vx: 0.0, vy: 0.5, spin: 0.0 }
	} else {
		{ x: middle_x, y: table.serve_south, vx: 0.0, vy: F64.negate(0.5), spin: 0.0 }
	}

## Whether the north mallet can reach a point.
reachable : Physics.Point, Derived -> Bool
reachable = |p, table| p.x >= table.world.mr and p.x <= table.outer_mallet and p.y >= table.world.mr and p.y <= table.max_north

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
## Distances for lining up are multiples of mallet-to-puck contact.
shoot! : Physics.Puck, Physics.Point, Derived => Physics.Point
shoot! = |puck, mallet, table| {
	overlap = table.mallet_overlap
	behind = F64.negate(mul!(overlap, 0.5))
	touching = F64.negate(overlap)
	clear_side = mul!(overlap, 1.1)
	wide = mul!(overlap, 1.4)
	windup = F64.negate(mul!(overlap, 1.6))
	committed = mul!(overlap, 1.7)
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
		return if (reachable(spot, table) or !angled_in) spot else { x, y }
	}
	side = if (across < 0.0) F64.negate(wide) else wide
	if angled_in and !reachable(at!(windup, side), table) {
		return { x, y }
	}
	# No room beside the puck on this side: get clear ahead, then cross over.
	if !reachable(at!(0.0, side), table) and reachable(at!(0.0, F64.negate(side)), table) {
		return if (along < overlap) at!(wide, across) else at!(along, F64.negate(side))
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
