## The match controls beside the table: the brand, which links to its maker,
## the menu button that shows the controls on a narrow screen, and the
## controls themselves.
import Events
import Opponent
import Updates
import html.Html exposing [button, div, element, nav, span, text]
import html.Attribute exposing [aria, attribute, class, disabled, hidden, id, on_click, role, type]

Controls :: [].{

	## What the controls show.
	Shown : {
		idle : Bool,
		menu_open : Bool,
		practice : Bool,
		playing : Bool,

		## Whether a game is under way: past a practice match's first tap, or
		## a friend's match connected, and not over. Pause takes Practice's
		## place then, so the controls fit a short screen.
		begun : Bool,
		paused : Bool,

		## Whether the puck is in play, the only time the air can change.
		in_play : Bool,

		## Whether this player may reset the tally of games won.
		reset_tally : Bool,
		air : Bool,
		level : Opponent.Level,
		sound : Bool,
		swapped : Bool,
		install : Bool,
		update : Events.UpdateState,
		build : Str,
	}

	## The messages the controls send.
	Messages(msg) : {
		menu : msg,
		pause : msg,
		reset_tally : msg,
		air : msg,
		practice : msg,
		level : Opponent.Level -> msg,
		sound : msg,
		swap : msg,
		host : msg,
		join : msg,
		install : msg,
		help : msg,
		inside : msg,
		check : msg,
		reload : msg,
	}

	view : Shown, Messages(msg) -> Html(msg)
	view = |shown, on| {
		pressed = |set| aria("pressed", if (set) "true" else "false")
		wordmark = element(
			"a",
			[class("wordmark"), attribute("href", "https://mecha.llc/"), attribute("target", "_blank"), attribute("rel", "noopener"), aria("label", "Mecha Air Hockey: opens mecha.llc")],
			[span([class("maker")], [text("MECHA")]), span([class("product")], [text("AIR"), span([], [text("HOCKEY")])])],
		)
		# A function in a record field is called through a name: on.level(x)
		# would call a method named level.
		choose = on.level
		levels = Opponent.levels.map(|(level, name)| button([id("level-${name}"), type("button"), pressed(level == shown.level), on_click(choose(level))], [text(name)]))
		element(
			"aside",
			[class("controls")],
			[
				div([class("brand")], [wordmark]),
				button([id("menu"), type("button"), aria("expanded", if (shown.menu_open) "true" else "false"), aria("controls", "match-controls"), on_click(on.menu)], [text("Menu")]),
				nav(
					[id("match-controls"), class(if (shown.menu_open) "open" else "closed"), aria("label", "Match controls")],
					[
						button([id("pause"), type("button"), pressed(shown.paused), hidden(!shown.begun), on_click(on.pause)], [text(if (shown.paused) "Play" else "Pause")]),
						button([id("practice"), type("button"), disabled(shown.idle), hidden(shown.begun), on_click(on.practice)], [text("Practice")]),
						# Either player can turn the table's air off, or back on, while the puck
						# is in play. A flip while paused would only land later, by surprise.
						button([id("air"), type("button"), role("switch"), aria("checked", if (shown.air) "true" else "false"), hidden(!shown.playing), disabled(!shown.in_play), on_click(on.air)], [span([class("switch"), aria("hidden", "true")], []), text("Air")]),
						# The table turns over to show its settings, and to end a game;
						# a game in play pauses.
						button([id("look-inside"), type("button"), disabled(shown.idle), on_click(on.inside)], [text("Look inside")]),
						# The host's, or practice's: it asks first, in a dialog.
						button([id("reset-tally"), type("button"), aria("haspopup", "dialog"), hidden(!shown.reset_tally), on_click(on.reset_tally)], [text("Reset game tally")]),
						div([class("levels"), role("group"), aria("label", "“HI” level"), hidden(!shown.practice)], [span([class("levels-title")], [text("“HI” level")])].concat(levels)),
						button([id("sound"), type("button"), role("switch"), aria("checked", if (shown.sound) "true" else "false"), on_click(on.sound)], [span([class("switch"), aria("hidden", "true")], []), text("Sound")]),
						button([id("swap"), type("button"), pressed(shown.swapped), on_click(on.swap)], [text("Swap sides")]),
						button([id("host"), type("button"), disabled(shown.idle), on_click(on.host)], [text("Host")]),
						button([id("join"), type("button"), disabled(shown.idle), on_click(on.join)], [text("Join")]),
						button([id("help"), type("button"), aria("haspopup", "dialog"), on_click(on.help)], [text("Help")]),
						button([id("install"), type("button"), hidden(!shown.install), on_click(on.install)], [text("Install")]),
						Updates.control(shown.update, { check: on.check, reload: on.reload }),
						span([id("build")], [text(if (shown.build == "") "" else "Build ${shown.build}")]),
					],
				),
			],
		)
	}
}
