## The practice opponent, "HI", at full strength: where it aims the north
## paddle for a state. web/opponent.mjs makes the easier levels from it. It
## plays by the physics' own numbers (core/Physics.roc) and, like it, rounds
## through CoreMath, but it takes no part in the simulation itself: practice
## asks it for a target each tick, and a match with a friend never does.

import pf.CoreMath
import Physics

Opponent :: [].{

	## The practice opponent's target for the north mallet. A puck come to
	## rest against its end wall, where it cannot get behind it, it fetches:
	## it lifts its paddle, sets it down on the puck, drags the puck out to
	## where a serve would start and lets go there.
	bot! : Physics.State => Physics.Target
	bot! = |state| {
		puck = state.puck
		world = state.world
		table = Physics.table!(world)
		north = state.north
		up = { x: north.x, y: north.y, lifted: Bool.True, air_switch: Bool.False }
		if north.carrying {
			# Let go once the puck is out, else drag it there.
			return if (puck.y >= sub!(table.serve_north, 0.01)) up else down({ x: north.x, y: add!(north.y, sub!(table.serve_north, puck.y)) })
		}
		if puck.y < table.mallet_overlap and CoreMath.hypot!(puck.vx, puck.vy) < 0.05 {
			# The settings keep a paddle at most three pucks across, so one set
			# down at its closest to the wall overlaps the puck, in a corner too.
			return if (north.lifted) down({ x: Physics.bounded(puck.x, world.mr, table.outer_mallet), y: world.mr }) else up
		}
		if puck.y < Physics.middle.y {
			if CoreMath.hypot!(puck.vx, puck.vy) < 1.0 {
				# A slow puck on this half would otherwise come to rest out of reach.
				return down(shoot!(puck, { x: north.x, y: north.y }, table))
			}
			if puck.vy < 0.0 {
				# Strike from just behind the puck, within reach of it.
				behind = Physics.smaller(0.095, mul!(table.mallet_overlap, 0.61))
				return down({ x: puck.x, y: Physics.bounded(sub!(puck.y, behind), 0.13, 0.8) })
			}
		}
		# Guard the goal, wider for a wide goal.
		low = Physics.smaller(0.25, Physics.larger(world.left_post, world.mr))
		high = Physics.larger(0.97, Physics.smaller(world.right_post, table.outer_mallet))
		down({ x: Physics.bounded(add!(puck.x, mul!(puck.vx, 0.17)), low, high), y: 0.34 })
	}
}

## A target with the paddle on the table.
down : Physics.Point -> Physics.Target
down = |point| { x: point.x, y: point.y, lifted: Bool.False, air_switch: Bool.False }

## Whether the north mallet can reach a point.
reachable : Physics.Point, Physics.Table -> Bool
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
shoot! : Physics.Puck, Physics.Point, Physics.Table => Physics.Point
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
	gx = sub!(Physics.middle.x, x)
	gy = sub!(Physics.length, y)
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

add! : F64, F64 => F64
add! = |a, b| CoreMath.add!(a, b)

sub! : F64, F64 => F64
sub! = |a, b| CoreMath.sub!(a, b)

mul! : F64, F64 => F64
mul! = |a, b| CoreMath.mul!(a, b)

div! : F64, F64 => F64
div! = |a, b| CoreMath.div!(a, b)
