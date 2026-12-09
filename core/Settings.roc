## The table's adjustable settings, each a whole number counting its slider's
## steps in the unit shown: millimeters, grams, percent, or tenths and
## hundredths of a unit. The core turns them into the simulation's numbers
## (Physics.world!); the interface draws a slider for each field. This module
## imports nothing, so the interface compiles this same file.

Settings :: [].{

	## Every setting, in the order of `fields`.
	Values : {
		winning_score : I64,
		puck_mm : I64,
		paddle_mm : I64,
		goal_mm : I64,
		puck_g : I64,
		paddle_g : I64,
		paddle_bounce : I64,
		rail_bounce : I64,
		post_bounce : I64,
		paddle_grip : I64,
		rail_grip : I64,
		post_grip : I64,
		glide : I64,
		air_drag : I64,
		air_off : I64,
		paddle_top : I64,
		puck_top : I64,
		slope : I64,
	}

	## One slider: its value is shown divided by `scale` (10 shows 64 as 6.4)
	## and moves from `low` to `high` by `step`.
	Field : { key : Str, group : Str, label : Str, unit : Str, scale : I64, low : I64, high : I64, step : I64, get : Values -> I64, set : Values, I64 -> Values }

	## The paddle weight meaning a paddle held by a hand: as heavy as it needs
	## to be, today's model.
	held : I64
	held = 0

	## Physics version 2 made the goal mouths and the paddles twice regulation
	## size, so a paddle shows around a fingertip on a phone and still covers
	## the same share of the goal; version 3 made the puck half again as wide.
	defaults : Values
	defaults = {
		winning_score: 7,
		puck_mm: 111,
		paddle_mm: 202,
		goal_mm: 620,
		puck_g: 50,
		paddle_g: held,
		paddle_bounce: 91,
		rail_bounce: 88,
		post_bounce: 84,
		paddle_grip: 25,
		rail_grip: 15,
		post_grip: 10,
		glide: 36,
		air_drag: 60,
		air_off: 50,
		paddle_top: 64,
		puck_top: 160,
		slope: 0,
	}

	## The sliders, in the order settings are stored and sent. A new setting
	## goes at the end, so lists saved by earlier builds keep their meaning.
	fields : List(Field)
	fields = [
		{ key: "winning_score", group: "Game", label: "Winning score", unit: "", scale: 1, low: 1, high: 21, step: 1, get: |v| v.winning_score, set: |v, n| { ..v, winning_score: n } },
		{ key: "puck_mm", group: "Sizes", label: "Puck", unit: "mm", scale: 1, low: 40, high: 300, step: 1, get: |v| v.puck_mm, set: |v, n| { ..v, puck_mm: n } },
		{ key: "paddle_mm", group: "Sizes", label: "Paddle", unit: "mm", scale: 1, low: 60, high: 400, step: 1, get: |v| v.paddle_mm, set: |v, n| { ..v, paddle_mm: n } },
		{ key: "goal_mm", group: "Sizes", label: "Goal", unit: "mm", scale: 1, low: 150, high: 1190, step: 10, get: |v| v.goal_mm, set: |v, n| { ..v, goal_mm: n } },
		{ key: "puck_g", group: "Weights", label: "Puck", unit: "g", scale: 1, low: 10, high: 500, step: 5, get: |v| v.puck_g, set: |v, n| { ..v, puck_g: n } },
		{ key: "paddle_g", group: "Weights", label: "Paddle", unit: "g", scale: 1, low: 20, high: 2000, step: 10, get: |v| v.paddle_g, set: |v, n| { ..v, paddle_g: n } },
		{ key: "paddle_bounce", group: "Bounce", label: "Off a paddle", unit: "%", scale: 1, low: 0, high: 150, step: 1, get: |v| v.paddle_bounce, set: |v, n| { ..v, paddle_bounce: n } },
		{ key: "rail_bounce", group: "Bounce", label: "Off a rail", unit: "%", scale: 1, low: 0, high: 150, step: 1, get: |v| v.rail_bounce, set: |v, n| { ..v, rail_bounce: n } },
		{ key: "post_bounce", group: "Bounce", label: "Off a post", unit: "%", scale: 1, low: 0, high: 150, step: 1, get: |v| v.post_bounce, set: |v, n| { ..v, post_bounce: n } },
		{ key: "paddle_grip", group: "Grip", label: "Paddle", unit: "%", scale: 1, low: 0, high: 100, step: 1, get: |v| v.paddle_grip, set: |v, n| { ..v, paddle_grip: n } },
		{ key: "rail_grip", group: "Grip", label: "Rail", unit: "%", scale: 1, low: 0, high: 100, step: 1, get: |v| v.rail_grip, set: |v, n| { ..v, rail_grip: n } },
		{ key: "post_grip", group: "Grip", label: "Post", unit: "%", scale: 1, low: 0, high: 100, step: 1, get: |v| v.post_grip, set: |v, n| { ..v, post_grip: n } },
		{ key: "glide", group: "Table and air", label: "Glide with air on", unit: "/s", scale: 100, low: 0, high: 300, step: 1, get: |v| v.glide, set: |v, n| { ..v, glide: n } },
		{ key: "air_drag", group: "Table and air", label: "Air drag", unit: "/m", scale: 100, low: 0, high: 300, step: 1, get: |v| v.air_drag, set: |v, n| { ..v, air_drag: n } },
		{ key: "air_off", group: "Table and air", label: "Friction with air off", unit: "m/s²", scale: 10, low: 0, high: 200, step: 1, get: |v| v.air_off, set: |v, n| { ..v, air_off: n } },
		{ key: "paddle_top", group: "Speeds", label: "Paddle top speed", unit: "m/s", scale: 10, low: 10, high: 150, step: 1, get: |v| v.paddle_top, set: |v, n| { ..v, paddle_top: n } },
		{ key: "puck_top", group: "Speeds", label: "Puck top speed", unit: "m/s", scale: 10, low: 20, high: 300, step: 5, get: |v| v.puck_top, set: |v, n| { ..v, puck_top: n } },
		{ key: "slope", group: "Speeds", label: "Slope toward blue", unit: "m/s²", scale: 10, low: -30, high: 30, step: 1, get: |v| v.slope, set: |v, n| { ..v, slope: n } },
	]

	## Settings written as whole numbers separated by commas, in the order of
	## `fields`, as the page keeps them. An entry that is not a number takes
	## its field's default, in its place.
	parse : Str -> Values
	parse = |text| {
		usual = to_list(defaults)
		var $list = []
		var $index = 0
		for entry in text.split_on(",") {
			$list = $list.append(I64.from_str(entry) ?? (usual.get($index) ?? 0))
			$index = $index + 1
		}
		from_list($list)
	}

	to_list : Values -> List(I64)
	to_list = |values|
		fields.map(
			|field| {
				get = field.get
				get(values)
			},
		)

	## Settings from a stored or received list, in the order of `fields`. A
	## missing entry takes its default and every value is held to its range,
	## so no list can reach the simulation out of range. The paddle's weight
	## may also be Held (0), and a negative weight means Held too. A value
	## between its slider's steps goes down to a step. The goal is then
	## widened, if need be, to the step that lets the puck fit between the
	## posts, 12 mm in radius, with 10 mm to spare. And a paddle is at most three times as wide
	## as the puck: a paddle cannot come nearer a rail than its radius, nor
	## cross the middle line, so a puck at rest against a side rail on the
	## middle line is out of every paddle's reach once a paddle is four times
	## as wide as the puck.
	from_list : List(I64) -> Values
	from_list = |list| {
		var $values = defaults
		var $index = 0
		for field in fields {
			get = field.get
			set = field.set
			$values = set($values, limit(field, list.get($index) ?? get(defaults)))
			$index = $index + 1
		}
		# The goal's steps count by 10, from a multiple of 10 (an expect below).
		fitted = ($values.puck_mm + 34 + 9) // 10 * 10
		reaching = 3 * $values.puck_mm
		{
			..$values,
			goal_mm: if ($values.goal_mm < fitted) fitted else $values.goal_mm,
			paddle_mm: if ($values.paddle_mm > reaching) reaching else $values.paddle_mm,
		}
	}
}

limit : Settings.Field, I64 -> I64
limit = |field, value|
	if field.key == "paddle_g" and value <= Settings.held {
		Settings.held
	} else if value < field.low {
		field.low
	} else if value > field.high {
		field.high
	} else {
		value - (value - field.low) % field.step
	}

expect Settings.from_list([]) == Settings.defaults
expect Settings.from_list(Settings.to_list(Settings.defaults)) == Settings.defaults
expect Settings.fields.len() == Settings.to_list(Settings.defaults).len()
expect Settings.fields.map(
	|field| {
		get = field.get
		get(Settings.defaults)
	},
) == Settings.to_list(Settings.defaults)

# Each default lies in its slider's range, except the paddle's Held, and each
# field's `set` and `get` agree.
expect Settings.fields.all(
	|field| {
		get = field.get
		set = field.set
		value = get(Settings.defaults)
		in_range = (value >= field.low and value <= field.high) or (field.key == "paddle_g" and value == Settings.held)
		in_range and get(set(Settings.defaults, field.high)) == field.high
	},
)
expect Settings.from_list([0]).winning_score == 1
expect Settings.from_list([99]).winning_score == 21
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, puck_mm: 300, goal_mm: 150 })).goal_mm == 340
expect Settings.fields.any(|field| field.key == "goal_mm" and field.step == 10 and field.low % 10 == 0)
# A value between its slider's steps, as only a hand-edited list holds, goes
# down to a step, so the slider shows where the table is.
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, goal_mm: 333, puck_g: 52, puck_top: 199 })) == { ..Settings.defaults, goal_mm: 330, puck_g: 50, puck_top: 195 }
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, paddle_g: 0 })).paddle_g == 0
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, paddle_g: 5 })).paddle_g == 20
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, paddle_g: -4 })).paddle_g == 0
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, puck_mm: 40, paddle_mm: 400 })).paddle_mm == 120
expect Settings.from_list(Settings.to_list({ ..Settings.defaults, puck_mm: 300, paddle_mm: 400 })).paddle_mm == 400
expect Settings.parse("3,abc,250") == { ..Settings.defaults, winning_score: 3, paddle_mm: 250 }
expect Settings.parse("") == Settings.defaults
