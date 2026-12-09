## Look inside: the table flipped over, its underside holding the table's
## settings as sliders. In practice the player changes them, and in a match
## with a friend the host does, only between games; a connected guest sees
## the host's and cannot change them. A change goes to web/app.mjs, which
## keeps it on the device and uses it for the next match. Opened mid-game,
## the table pauses, and either player can end the game there.
import pf.Effect
import pf.Wire
import html.Html exposing [button, div, element, header, input, label, p, section, span, text]
import html.Attribute exposing [aria, attribute, class, disabled, for_, hidden, id, max, min, on_click, on_input, step, type, value]
import Commands
import Play
import Settings
import State

Inside :: [].{

	## What the back of the table sends.
	Messages(msg) : { close : msg, reset : msg, end : msg, changed : U64, Str -> msg }

	## Look inside opens, pausing a game in play for both players, or closes.
	## The page follows `inside` from app.roc's update (see Commands.inside).
	toggle : State.Model, Bool -> (State.Model, List(Effect.Effect(msg)))
	toggle = |model, open|
		if open {
			(held, effects) = Play.hold(model)
			({ ..held, inside: Bool.True }, effects)
		} else {
			({ ..model, inside: Bool.False }, [])
		}

	## Once play goes on the back of the table closes.
	follow : State.Model -> State.Model
	follow = |model| { ..model, inside: model.inside and !Play.in_play(model) }

	## The slider for the field at `index` moved to `entry`.
	change : State.Model, U64, Str -> (State.Model, List(Effect.Effect(msg)))
	change = |model, index, entry|
		match (Settings.fields.get(index), I64.from_str(entry)) {
			(Ok(field), Ok(number)) => {
				set = field.set
				chosen(model, set(model.settings, if (held_at_top(field) and number > field.high) Settings.held else number))
			}

			_ => (model, [])
		}

	reset : State.Model -> (State.Model, List(Effect.Effect(msg)))
	reset = |model| chosen(model, Settings.defaults)

	## The settings the table on screen has.
	shown : State.Model -> Settings.Values
	shown = |model|
		match model.table {
			Own => model.settings
			Host(values) => values
		}

	## The line above the sliders: whose table it is, that it changes once the
	## game under way ends, or, for a host who can change it, that a change
	## waits for their next game.
	note : State.Model -> Str
	note = |model|
		if model.table != Own {
			"The host set up this table."
		} else if !Play.between_games(model) {
			"End this game to change the table."
		} else if model.mode == Hosting and Play.can_edit(model) {
			"Changes apply to your next game."
		} else {
			""
		}

	## How a field's value reads: in its unit, with as many decimals as its
	## scale has zeros, Held for a held paddle, and the slope's direction.
	reading : Settings.Field, I64 -> Str
	reading = |field, number|
		if held_at_top(field) and number == Settings.held {
			"Held"
		} else if field.key == "slope" {
			if (number == 0) "Level" else "${decimal(if (number < 0) 0 - number else number, field.scale)} ${field.unit} toward ${if (number < 0) "red" else "blue"}"
		} else if field.unit == "" {
			decimal(number, field.scale)
		} else {
			"${decimal(number, field.scale)} ${field.unit}"
		}

	## The underside of the table: a slider for each setting, grouped, and
	## buttons back to the table, to the defaults and, mid-game, to end the
	## game. The page lays it over the table and turns the two over together.
	view : State.Model, Messages(msg) -> Html(msg)
	view = |model, on| {
		values = shown(model)
		editable = Play.can_edit(model)
		changed = on.changed
		usual = Settings.to_list(Settings.defaults)
		slider = |index, field| {
			get = field.get
			now = get(values)
			top = if (held_at_top(field)) field.high + field.step else field.high
			place = |number| if (held_at_top(field) and number == Settings.held) top else number
			at = place(now)
			name = "setting-${field.key}"
			div(
				[class("setting")],
				[
					label([for_(name)], [span([], [text(field.label)]), element("output", [for_(name)], [text(reading(field, now))])]),
					input([id(name), type("range"), min(field.low.to_str()), max(top.to_str()), step(field.step.to_str()), value(at.to_str()), attribute("list", "${name}-usual"), disabled(!editable), on_input(|entry| changed(index, entry))]),
					element("datalist", [id("${name}-usual")], [element("option", [value(place(usual.get(index) ?? field.low).to_str())], [])]),
				],
			)
		}
		var $rows = []
		var $group = ""
		var $index = 0
		for field in Settings.fields {
			if field.group != $group {
				$rows = $rows.append(element("h3", [], [text(field.group)]))
				$group = field.group
			}
			$rows = $rows.append(slider($index, field))
			$index = $index + 1
		}
		line = note(model)
		noted = if (line == "") [] else [p([class("inside-note")], [text(line)])]
		section(
			[id("inside"), class("inside"), aria("label", "Under the table"), aria("hidden", if (model.inside) "false" else "true")].concat(if (model.inside) [] else [attribute("inert", "")]),
			[
				header(
					[],
					[
						element("h2", [], [text("Under the table")]),
						button([id("inside-back"), type("button"), on_click(on.close)], [text("Back to the table")]),
						button([id("inside-reset"), type("button"), disabled(!editable), on_click(on.reset)], [text("Reset to defaults")]),
						button([id("inside-end"), type("button"), hidden(Play.between_games(model)), on_click(on.end)], [text("End this game")]),
					],
				),
			].concat(noted).concat($rows),
		)
	}
}

## The paddle's weight slider ends in Held, one step past its heaviest.
held_at_top : Settings.Field -> Bool
held_at_top = |field| field.key == "paddle_g"

## New settings for this device, held to their rules. In practice they set
## up a fresh match, 0 to 0, the air on and waiting for the tap, since the
## page starts one with them.
chosen : State.Model, Settings.Values -> (State.Model, List(Effect.Effect(msg)))
chosen = |model, values| {
	if !Play.can_edit(model) {
		return (model, [])
	}
	held = Settings.from_list(Settings.to_list(values))
	next = { ..model, settings: held }
	ready = if (model.mode == Practice) { ..next, red: 0, blue: 0, over: Bool.False, fresh: Bool.True, paused: Bool.True, note: Bool.False, air: Bool.True, air_flipped: Bool.False, status: State.waiting_to_play } else next
	(ready, [Commands.settings(held)])
}

## A whole number of hundredths, tenths or ones as a decimal.
decimal : I64, I64 -> Str
decimal = |number, scale| {
	whole = (number // scale).to_str()
	part = number % scale
	if scale == 1 {
		whole
	} else if scale == 10 {
		"${whole}.${part.to_str()}"
	} else {
		"${whole}.${if (part < 10) "0" else ""}${part.to_str()}"
	}
}

## A practice match as the game opens, waiting for the tap.
opened : State.Model
opened = { ..State.initial("0\no\nu"), loaded: Bool.True, status: State.waiting_to_play }

playing : State.Model
playing = Play.pausing({ ..opened, fresh: Bool.False }, Bool.False, "")

over : State.Model
over = { ..playing, over: Bool.True, red: 7, blue: 2 }

ids : List(Effect.Effect(State.Msg)) -> List(Str)
ids = |effects| effects.map(|effect| Effect.identity(effect).id)

args : List(Effect.Effect(State.Msg)) -> List(U8)
args = |effects| effects.first().map_ok(|effect| Effect.identity(effect).args) ?? []

listed : Settings.Values -> List(U8)
listed = |values| {
	list = Settings.to_list(values)
	list.fold(Wire.writer({}).u8(list.len().to_u8_wrap()), |w, n| w.i64(n)).done()
}

expect {
	# It opens any time. Opened while a game is played, it pauses the game,
	# for both players, as Pause does, and the settings stay as they are.
	(inside, effects) = Inside.toggle(opened, Bool.True)
	(held, paused) = Inside.toggle(playing, Bool.True)
	inside.inside and effects.len() == 0 and held.inside and held.paused and ids(paused) == ["air/pause"] and !Play.can_edit(held) and Play.can_edit(over)
}

expect {
	# A slider's change in practice goes to the page and sets up a fresh
	# match, 0 to 0 and waiting for the tap.
	(changed, effects) = Inside.change(over, 0, "3")
	ready = changed.fresh and changed.paused and !changed.over and changed.red == 0 and changed.blue == 0 and changed.status == State.waiting_to_play
	changed.settings.winning_score == 3 and ready and ids(effects) == ["air/settings"] and args(effects) == listed({ ..Settings.defaults, winning_score: 3 })
}

expect {
	# A value that is not a number changes nothing, and the settings' own rules
	# hold: a 300 mm puck widens a 150 mm goal, to the goal slider's next step.
	(same, none) = Inside.change(opened, 0, "abc")
	(big, _) = Inside.change(Inside.change(opened, 3, "150").0, 1, "300")
	same == opened and none.len() == 0 and big.settings.goal_mm == 340
}

expect {
	# Reset to defaults restores them all.
	changed = Inside.change(opened, 1, "250").0
	(reset, effects) = Inside.reset(changed)
	changed.settings.puck_mm == 250 and reset.settings == Settings.defaults and args(effects) == listed(Settings.defaults)
}

expect {
	# A connected guest sees the host's settings and cannot change them, even
	# once the match is over.
	host = { ..Settings.defaults, winning_score: 3 }
	guest = { ..over, mode: Guest, connected: Bool.True, table: Host(host) }
	(tried, none) = Inside.change(guest, 0, "9")
	(cleared, nothing) = Inside.reset(guest)
	Play.between_games(guest) and !Play.can_edit(guest) and tried == guest and none.len() == 0 and cleared == guest and nothing.len() == 0 and Inside.shown(guest) == host
}

expect {
	# Once play goes on the back of the table closes; paused, it stays.
	Inside.follow({ ..opened, inside: Bool.True }).inside and !Inside.follow({ ..playing, inside: Bool.True }).inside and Inside.follow({ ..playing, paused: Bool.True, inside: Bool.True }).inside
}

expect {
	# How a value reads: whole numbers, decimals by the field's scale, Held for
	# a held paddle, and the slope's direction.
	read = |key, value| Settings.fields.keep_if(|f| f.key == key).first().map_ok(|f| Inside.reading(f, value)) ?? ""
	[read("puck_mm", 111), read("glide", 36), read("air_off", 50), read("paddle_g", 0), read("paddle_g", 300), read("slope", 0), read("slope", -15), read("slope", 6)]
		== ["111 mm", "0.36 /s", "5.0 m/s²", "Held", "300 g", "Level", "1.5 m/s² toward red", "0.6 m/s² toward blue"]
}

expect {
	# A guest whose friend left still sees the host's table, read-only, until
	# they go back to Practice: the sliders show only the table in play.
	host = { ..Settings.defaults, winning_score: 3 }
	left = { ..over, mode: Guest, connected: Bool.False, table: Host(host) }
	(tried, none) = Inside.change(left, 0, "9")
	!Play.can_edit(left) and tried == left and none.len() == 0
}

expect {
	# A change in practice sets up a fresh match with the air on, as the page
	# does, even if the last match ended with it off.
	changed = Inside.change({ ..over, air: Bool.False, air_flipped: Bool.True }, 0, "3").0
	changed.air and !changed.air_flipped
}

expect {
	# A host whose friend left mid-match, or whose game is over, changes the
	# table for their next game, and is told so; a guest sees whose it is;
	# and mid-game, the table changes once the game ends.
	hosting = { ..playing, mode: Hosting, connected: Bool.True }
	left = { ..hosting, connected: Bool.False }
	guest = { ..playing, mode: Guest, connected: Bool.False, table: Host(Settings.defaults) }
	Inside.note(hosting) == "End this game to change the table." and Inside.note(playing) == "End this game to change the table." and Inside.note(left) == "Changes apply to your next game." and Inside.note({ ..hosting, over: Bool.True }) == "Changes apply to your next game." and Inside.note(guest) == "The host set up this table." and Inside.note(opened) == ""
}
