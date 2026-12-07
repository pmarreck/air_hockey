app [Model, Msg, init, subscriptions, update, view] {
	html: "https://github.com/niclas-ahden/joy-html/releases/download/0.18.0/6XAQypURmG12GNMHHZmjcXVGtctYy52mmPZoaUMWejRK.tar.zst",
	pf: platform "https://github.com/niclas-ahden/joy/releases/download/0.35.0/FtRCTy7CSPSdS2vLzGJPwYfcGurQfoaADXPNT8aJBBCr.tar.zst",
}

## The game's interface on Joy: the mode, scores, status line and pairing
## lobby. The JavaScript in web/app.mjs keeps the table, the frame loop,
## touch input, WebRTC and pairing. It reports what happens as events on the
## `air/events` subscription, and this app answers with the `air/play`,
## `air/lobby`, `air/copy` and `air/install` effects. Every value crosses as
## Wire bytes; web/ui.mjs has the JavaScript side.

import html.Html exposing [button, dialog, div, element, footer, h1, img, input, label, nav, p, span, text]
import html.Attribute exposing [alt, aria, attribute, autocapitalize, autocomplete, class, data, disabled, for_, height, hidden, id, on, on_click, on_input, placeholder, role, src, type, value, width]
import pf.Effect
import pf.Sub
import pf.Wire
import Invite

Mode : [Practice, Hosting, Guest]

## What the lobby shows besides its title and note.
Part : [Qr, InviteField, Copy, Connect, InstallInvite, InstallNote]

Lobby : { open : Bool, title : Str, note : Str, parts : List(Part) }

## Where a check for a newer build stands. `Ready` means a new build has
## installed and runs from the next load.
UpdateState : [Idle, Checking, Latest, Ready, Failed, Unavailable]

Model : {
	mode : Mode,
	red : U64,
	blue : U64,
	status : Str,
	route : Str,
	lobby : Lobby,
	invite : Str,
	qr : Str,
	standalone : Bool,
	origin : Str,
	room : Str,
	loaded : Bool,
	failed : Bool,
	can_prompt : Bool,
	install_button : Bool,
	connected : Bool,

	## Whether the match controls are open on a narrow screen, where they
	## hide behind a menu button. Wider screens always show them.
	menu_open : Bool,

	## The build this page runs, such as r29-39e22c.
	build : Str,
	update : UpdateState,
}

Msg : [
	MenuClicked,
	UpdateClicked,
	ReloadClicked,
	PracticeClicked,
	HostClicked,
	JoinClicked,
	InstallClicked,
	ConnectClicked,
	CopyClicked,
	Copied(List(U8)),
	InviteTyped(Str),
	LobbyClosed,
	Event(List(U8)),
]

## What web/app.mjs reports, decoded from the `air/events` bytes.
Event : [
	Ready,
	Failed(Str),
	Score(U64, U64, Bool),
	Invited(Str, Str),
	Started,
	Route(Str, Str),
	Waiting(Bool),
	Problem(Str),
	Status(Str),
	Connection(Str),
	Disconnected,
	InstallOffer(Bool),
	Closed,
	Update(UpdateState),
]

helps : Str
helps = "Drag on your half to move your paddle."

## Flags are four lines: "1" when running as an installed app, the page's
## origin, its URL, which may carry an invite, and the build's revision.
init : Str -> (Model, List(Effect(Msg)))
init = |flags| {
	lines = flags.split_on("\n")
	standalone = lines.first() == Ok("1")
	(
		{
			mode: Practice,
			red: 0,
			blue: 0,
			status: "Loading the table…",
			route: "",
			lobby: { open: Bool.False, title: "Pair a game", note: "", parts: [] },
			invite: "",
			qr: "",
			standalone,
			origin: lines.get(1) ?? "",
			room: Invite.room(lines.get(2) ?? "") ?? "",
			loaded: Bool.False,
			failed: Bool.False,
			can_prompt: Bool.False,
			install_button: !standalone,
			connected: Bool.False,
			menu_open: Bool.False,
			build: lines.get(3) ?? "",
			update: Idle,
		},
		[],
	)
}

update : Model, Msg -> (Model, List(Effect(Msg)))
update = |model, msg|
	match msg {
		MenuClicked => ({ ..model, menu_open: !model.menu_open }, [])
		UpdateClicked => ({ ..menu_closed(model), update: Checking }, [check_update])
		ReloadClicked => (model, [reload])
		PracticeClicked => practice(menu_closed(model))
		HostClicked => start(menu_closed(model), Hosting, "")
		JoinClicked => (prepare_join(menu_closed(model), ""), [show_lobby(Bool.True)])
		InstallClicked => install(menu_closed(model))
		ConnectClicked =>
			match Invite.room(model.invite) {
				Ok(room) => start(model, Guest, room)
				Err(_) => (with_note(model, "Enter a valid invite link or room code."), [])
			}

		CopyClicked => (model, [copy(model.invite)])
		Copied(reply) => (if (copied(reply)) with_note(model, "Invite copied.") else model, [])

		InviteTyped(invite) => ({ ..model, invite }, [])
		LobbyClosed => lobby_closed(model)
		Event(bytes) =>
			match decode(bytes) {
				Ok(event) => apply(model, event)
				Err(_) => (model, [])
			}
	}

apply : Model, Event -> (Model, List(Effect(Msg)))
apply = |model, event|
	match event {
		Ready => {
			loaded = { ..model, loaded: Bool.True, status: helps }
			if model.room == "" {
				(loaded, [])
			} else if model.standalone {
				start(loaded, Guest, model.room)
			} else {
				(prepare_join(loaded, model.room), [show_lobby(Bool.True)])
			}
		}

		Failed(message) => ({ ..model, failed: Bool.True, status: message }, [])
		Score(red, blue, finished) => {
			scored = { ..model, red, blue }
			if finished {
				(own, other) = if (model.mode == Guest) (red, blue) else (blue, red)
				({ ..scored, status: if (own > other) "You won." else "The other player won." }, [])
			} else {
				(scored, [])
			}
		}

		Invited(url, qr) =>
			if model.mode == Hosting and !model.connected {
				lobby = {
					open: Bool.True,
					title: "Invite a player",
					note: "Have the other player scan this code on the same Wi-Fi.",
					parts: [Qr, InviteField, Copy],
				}
				({ ..model, invite: url, qr, lobby, status: "Waiting for the other player…" }, [show_lobby(Bool.True)])
			} else {
				(model, [])
			}

		Started => ({ ..model, connected: Bool.True, status: "Connected · ${helps}", lobby: { ..model.lobby, open: Bool.False } }, [show_lobby(Bool.False)])
		Route(local, remote) =>
			if model.connected {
				routed = { ..model, route: "${local}/${remote}" }
				if local == "host" and remote == "host" {
					({ ..routed, status: "Connected directly · ${helps}" }, [])
				} else {
					(routed, [])
				}
			} else {
				(model, [])
			}

		Waiting(waiting) => ({ ..model, status: if (waiting) "Waiting for the other player…" else "Connected · ${helps}" }, [])
		Problem(message) => ({ ..with_note(model, message), status: message }, [])
		Status(message) => ({ ..model, status: message }, [])
		Connection(state) => {
			message = "Connection ${state}. Check shared Wi-Fi or make a new invite."
			next = { ..model, status: message, connected: model.connected and state != "failed" }
			(if (model.lobby.open) with_note(next, message) else next, [])
		}

		Disconnected =>
			if model.connected {
				({ ..model, connected: Bool.False, status: "Match disconnected. Host a new game or return to Practice." }, [])
			} else {
				(model, [])
			}

		InstallOffer(available) => ({ ..model, can_prompt: available, install_button: available }, [])
		Closed => lobby_closed(model)
		Update(state) => {
			updated = { ..model, update: state }
			match state {
				Idle => (updated, [])
				Checking => (updated, [])
				Latest => ({ ..updated, status: "You have the latest build." }, [])
				Ready => ({ ..updated, status: "A new build is ready. Reload to play it." }, [])
				Failed => ({ ..updated, status: "Couldn’t check for an update. Reconnect and try again." }, [])
				Unavailable => ({ ..updated, status: "This browser loads the latest build each time. Reload the page to get it." }, [])
			}
		}
	}

DecodeProblem : [BadWire(Wire.Problem), UnknownEvent]

decode : List(U8) -> Try(Event, DecodeProblem)
decode = |bytes| {
	(kind, rest) = wire(Wire.reader(bytes).u8())?
	match kind {
		1 => Ok(Ready)
		2 => one_str(rest).map_ok(|message| Failed(message))
		3 => {
			(red, after_red) = wire(rest.u64())?
			(blue, after_blue) = wire(after_red.u64())?
			(finished, _) = wire(after_blue.bool())?
			Ok(Score(red, blue, finished))
		}

		4 => {
			(url, after_url) = wire(rest.str())?
			one_str(after_url).map_ok(|qr| Invited(url, qr))
		}

		5 => Ok(Started)
		6 => {
			(local, after_local) = wire(rest.str())?
			one_str(after_local).map_ok(|remote| Route(local, remote))
		}

		7 => one_bool(rest).map_ok(|waiting| Waiting(waiting))
		8 => one_str(rest).map_ok(|message| Problem(message))
		9 => one_str(rest).map_ok(|message| Status(message))
		10 => one_str(rest).map_ok(|state| Connection(state))
		11 => Ok(Disconnected)
		12 => one_bool(rest).map_ok(|available| InstallOffer(available))
		13 => Ok(Closed)
		14 => {
			(state, _) = wire(rest.u8())?
			update_state(state).map_ok(|known| Update(known))
		}

		_ => Err(UnknownEvent)
	}
}

## The update states in the order of UPDATE in web/ui.mjs.
update_state : U8 -> Try(UpdateState, DecodeProblem)
update_state = |number|
	match number {
		0 => Ok(Checking)
		1 => Ok(Latest)
		2 => Ok(Ready)
		3 => Ok(Failed)
		4 => Ok(Unavailable)
		_ => Err(UnknownEvent)
	}

wire : Try((a, Wire.Reader), Wire.Problem) -> Try((a, Wire.Reader), DecodeProblem)
wire = |result| result.map_err(|problem| BadWire(problem))

one_str : Wire.Reader -> Try(Str, DecodeProblem)
one_str = |reader| {
	(value, _) = wire(reader.str())?
	Ok(value)
}

## Whether the `air/copy` effect answered that the invite reached the clipboard.
copied : List(U8) -> Bool
copied = |reply|
	match Effect.reply(reply) {
		Ok(bytes) =>
			match one_bool(Wire.reader(bytes)) {
				Ok(value) => value
				Err(_) => Bool.False
			}

		Err(_) => Bool.False
	}

one_bool : Wire.Reader -> Try(Bool, DecodeProblem)
one_bool = |reader| {
	(value, _) = wire(reader.bool())?
	Ok(value)
}

## A new mode starts from a fresh match.
reset : Model, Mode -> Model
reset = |model, mode| { ..model, mode, red: 0, blue: 0, route: "", connected: Bool.False }

practice : Model -> (Model, List(Effect(Msg)))
practice = |model| ({ ..reset(model, Practice), status: helps, lobby: { ..model.lobby, open: Bool.False } }, [play(Practice, ""), show_lobby(Bool.False)])

## Host, or join `room` as the guest.
start : Model, Mode, Str -> (Model, List(Effect(Msg)))
start = |model, mode, room| {
	hosting = mode == Hosting
	lobby = {
		open: Bool.True,
		title: if (hosting) "Host a game" else "Joining the game",
		note: "Connecting over shared Wi-Fi…",
		parts: [],
	}
	({ ..reset(model, mode), lobby, status: if (hosting) "Opening a table…" else "Joining the table…" }, [play(mode, room), show_lobby(Bool.True)])
}

## The join form, filled in when the page was opened from an invite.
prepare_join : Model, Str -> Model
prepare_join = |model, room| {
	invited = room != ""
	extra = if (invited and !model.standalone) [Copy, InstallInvite] else []
	lobby = {
		open: Bool.True,
		title: if (invited) "You’re invited" else "Join a game",
		note: if (invited) "Join now, or install Air Hockey and keep this invite." else "Paste the invite from the player hosting the game.",
		parts: [InviteField, Connect].concat(extra),
	}
	{ ..model, lobby, invite: if (invited) "${model.origin}/?join=${room}" else "" }
}

install : Model -> (Model, List(Effect(Msg)))
install = |model|
	if model.can_prompt {
		({ ..model, can_prompt: Bool.False }, [prompt_install])
	} else if model.lobby.open {
		({ ..model, lobby: { ..model.lobby, parts: model.lobby.parts.append(InstallNote) } }, [])
	} else {
		lobby = {
			open: Bool.True,
			title: "Install Air Hockey",
			note: "Add the game to your Home Screen for offline practice.",
			parts: [InstallNote],
		}
		({ ..model, lobby }, [show_lobby(Bool.True)])
	}

## The person closed the lobby: the close button, Escape (the dialog's
## `cancel` event), or a close web/app.mjs saw the browser make without one.
## The dialog's `close` event itself runs later, as its own task, and
## something may reopen the dialog before then, so this app never waits for
## it. Closing the lobby while still connecting abandons the connection for
## practice. A close this app asked for changes nothing.
lobby_closed : Model -> (Model, List(Effect(Msg)))
lobby_closed = |model| {
	if !model.lobby.open {
		return (model, [])
	}
	closed = { ..model, lobby: { ..model.lobby, open: Bool.False } }
	if (!model.connected and model.mode != Practice) practice(closed) else (closed, [])
}

## Choosing a control closes the menu it was in.
menu_closed : Model -> Model
menu_closed = |model| { ..model, menu_open: Bool.False }

with_note : Model, Str -> Model
with_note = |model, note| { ..model, lobby: { ..model.lobby, note } }

play : Mode, Str -> Effect(Msg)
play = |mode, room| {
	role : U8
	role = match mode {
		Practice => 0
		Hosting => 1
		Guest => 2
	}
	Effect.send("air/play", Wire.writer({}).u8(role).str(room).done())
}

show_lobby : Bool -> Effect(Msg)
show_lobby = |open| Effect.send("air/lobby", Wire.writer({}).bool(open).done())

copy : Str -> Effect(Msg)
copy = |invite| Effect.call("air/copy", Wire.writer({}).str(invite).done(), |reply| Copied(reply))

prompt_install : Effect(Msg)
prompt_install = Effect.send("air/install", [])

check_update : Effect(Msg)
check_update = Effect.send("air/check-update", [])

reload : Effect(Msg)
reload = Effect.send("air/reload", [])

subscriptions : Model -> List(Sub(Msg))
subscriptions = |_| [Sub.listen("air/events", [], |bytes| Event(bytes))]

## The controls, scoreboard, status line and lobby. The page's CSS lays these
## out around the table canvas, which stays outside this app: beside the
## table when the screen has room, and in a slim bar above it otherwise, with
## the match controls behind a menu button.
view : Model -> Html(Msg)
view = |model| {
	shows = |part| model.lobby.parts.contains(part)
	idle = !model.loaded or model.failed
	(red_label, blue_label) =
		match model.mode {
			Practice => ("CPU", "YOU")
			Hosting => ("GUEST", "YOU")
			Guest => ("YOU", "HOST")
		}
	mode_name =
		match model.mode {
			Practice => "Practice"
			Hosting => "Hosting"
			Guest => "Guest"
		}
	status_attributes = [id("status"), role("status")].concat(if (model.route == "") [] else [data("route", model.route)])
	qr_attributes = [id("qr"), width(212), height(212), alt("Scan to open this match invite"), hidden(!shows(Qr))]
		.concat(if (model.qr == "") [] else [src(model.qr)])
	red = div([class("player red")], [span([id("red-label")], [text(red_label)]), element("output", [id("red-score")], [text(model.red.to_str())])])
	blue = div([class("player blue")], [span([id("blue-label")], [text(blue_label)]), element("output", [id("blue-score")], [text(model.blue.to_str())])])
	# Each player sees their own end of the table at the bottom: the guest's
	# view is turned around. The scoreboard follows, with the opponent's
	# score at the far end.
	(far, near) = if (model.mode == Guest) (blue, red) else (red, blue)
	div(
		[class("ui")],
		[
			element(
				"aside",
				[class("controls")],
				[
					div([class("brand")], [span([class("wordmark")], [text("AIR"), span([], [text("HOCKEY")])]), span([id("mode")], [text(mode_name)])]),
					button(
						[id("menu"), type("button"), aria("expanded", if (model.menu_open) "true" else "false"), aria("controls", "match-controls"), on_click(MenuClicked)],
						[text("Menu")],
					),
					nav(
						[id("match-controls"), class(if (model.menu_open) "open" else "closed"), aria("label", "Match controls")],
						[
							button([id("practice"), type("button"), disabled(idle), on_click(PracticeClicked)], [text("Practice")]),
							button([id("host"), type("button"), disabled(idle), on_click(HostClicked)], [text("Host")]),
							button([id("join"), type("button"), disabled(idle), on_click(JoinClicked)], [text("Join")]),
							button([id("install"), type("button"), hidden(!model.install_button), on_click(InstallClicked)], [text("Install")]),
							update_button(model.update),
							span([id("build")], [text(if (model.build == "") "" else "Build ${model.build}")]),
						],
					),
				],
			),
			div(
				[class("scoreboard"), aria("label", "Score")],
				[
					div([class("far")], [far]),
					div([class("score-title")], [text("SCORE")]),
					div([class("near")], [near]),
				],
			),
			footer([], [span([class("indicator"), aria("hidden", "true")], []), span(status_attributes, [text(model.status)])]),
			dialog(
				[id("lobby"), on("cancel", LobbyClosed)],
				[
					button([class("close"), type("button"), aria("label", "Close pairing"), on_click(LobbyClosed)], [text("×")]),
					h1([id("lobby-title")], [text(model.lobby.title)]),
					p([id("lobby-note")], [text(model.lobby.note)]),
					img(qr_attributes),
					label([id("invite-label"), for_("invite"), hidden(!shows(InviteField))], [text("Invite link or room code")]),
					input([
						id("invite"),
						type("url"),
						placeholder("Paste an invite"),
						autocomplete("off"),
						autocapitalize("off"),
						attribute("spellcheck", "false"),
						value(model.invite),
						on_input(|typed| InviteTyped(typed)),
						hidden(!shows(InviteField)),
					]),
					div(
						[class("lobby-actions")],
						[
							button([id("copy"), type("button"), hidden(!shows(Copy)), on_click(CopyClicked)], [text("Copy invite")]),
							button([id("connect"), type("button"), hidden(!shows(Connect)), on_click(ConnectClicked)], [text(if (model.standalone) "Join match" else "Join in browser")]),
							button([id("install-invite"), type("button"), hidden(!shows(InstallInvite)), on_click(InstallClicked)], [text("Install app")]),
						],
					),
					p(
						[id("install-note"), hidden(!shows(InstallNote))],
						[text("On iPhone, open this page in Safari and choose Share → Add to Home Screen. Then open Air Hockey and paste this invite under Join if it opens in Safari again.")],
					),
				],
			),
		],
	)
}

## The update control: it checks for a newer build, and once one has
## installed it reloads into it.
update_button : UpdateState -> Html(Msg)
update_button = |state|
	match state {
		Ready => button([id("update"), class("ready"), type("button"), on_click(ReloadClicked)], [text("Reload to update")])
		Checking => button([id("update"), type("button"), disabled(Bool.True)], [text("Checking…")])
		_ => button([id("update"), type("button"), on_click(UpdateClicked)], [text("Check for update")])
	}

# Tests drive update with messages and inspect the effects as data.
fresh : Str -> Model
fresh = |flags| init(flags).0

event : List(U8) -> Msg
event = |bytes| Event(bytes)

effect_ids : List(Effect(Msg)) -> List(Str)
effect_ids = |effects| effects.map(|effect| Effect.identity(effect).id)

room_code : Str
room_code = "abcdefghijklmnopqrstuv"

ready : List(U8)
ready = Wire.writer({}).u8(1).done()

expect {
	(model, effects) = update(fresh("0\nhttps://t.example\nhttps://t.example/"), event(ready))
	model.loaded and model.status == helps and !model.lobby.open and effects.len() == 0
}

expect {
	# Opened by an installed app from an invite: join at once.
	(model, effects) = update(fresh("1\nhttps://t.example\nhttps://t.example/?join=${room_code}"), event(ready))
	play_args = effects.first().map_ok(|e| Effect.identity(e).args) ?? []
	model.mode == Guest and model.status == "Joining the table…" and effect_ids(effects) == ["air/play", "air/lobby"] and play_args == Wire.writer({}).u8(2).str(room_code).done()
}

expect {
	# Opened in a browser from an invite: offer joining or installing first.
	(model, _) = update(fresh("0\nhttps://t.example\nhttps://t.example/?join=${room_code}"), event(ready))
	model.mode == Practice and model.lobby.open and model.invite == "https://t.example/?join=${room_code}" and model.lobby.parts == [InviteField, Connect, Copy, InstallInvite]
}

expect {
	# Closing the lobby while a table is opening goes back to practice.
	(hosting, _) = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked)
	(closed, effects) = update(hosting, LobbyClosed)
	hosting.mode == Hosting and closed.mode == Practice and !closed.lobby.open and effect_ids(effects) == ["air/play", "air/lobby"]
}

expect {
	# Once connected, the app closes the lobby itself; the close event it then
	# hears changes nothing.
	(hosting, _) = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked)
	(connected, effects) = update(hosting, event(Wire.writer({}).u8(5).done()))
	(after, more) = update(connected, LobbyClosed)
	connected.connected and !connected.lobby.open and effect_ids(effects) == ["air/lobby"] and after.mode == Hosting and more.len() == 0
}

expect {
	(hosting, _) = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked)
	(invited, _) = update(hosting, event(Wire.writer({}).u8(4).str("https://t.example/?join=${room_code}").str("/api/rooms/x/qr").done()))
	invited.lobby.parts == [Qr, InviteField, Copy] and invited.qr == "/api/rooms/x/qr" and invited.status == "Waiting for the other player…"
}

expect {
	# The guest plays red: a 7-3 finish is a win.
	guest = { ..fresh("0\no\nu"), mode: Guest, connected: Bool.True }
	(won, _) = update(guest, event(Wire.writer({}).u8(3).u64(7).u64(3).bool(Bool.True).done()))
	(lost, _) = update({ ..guest, mode: Hosting }, event(Wire.writer({}).u8(3).u64(7).u64(3).bool(Bool.True).done()))
	won.status == "You won." and lost.status == "The other player won." and won.red == 7
}

expect {
	(form, _) = update(update(fresh("0\no\nu"), event(ready)).0, JoinClicked)
	(rejected, none) = update(update(form, InviteTyped("not an invite")).0, ConnectClicked)
	(joining, effects) = update(update(form, InviteTyped("https://t.example/?join=${room_code}")).0, ConnectClicked)
	rejected.lobby.note == "Enter a valid invite link or room code." and none.len() == 0 and joining.mode == Guest and effect_ids(effects) == ["air/play", "air/lobby"]
}

expect {
	connected = { ..fresh("0\no\nu"), mode: Hosting, connected: Bool.True }
	(routed, _) = update(connected, event(Wire.writer({}).u8(6).str("host").str("host").done()))
	(failed, _) = update(connected, event(Wire.writer({}).u8(10).str("failed").done()))
	routed.route == "host/host" and routed.status == "Connected directly · ${helps}" and !failed.connected
}

expect {
	# Unknown or truncated events are ignored.
	model = fresh("0\no\nu")
	(after_unknown, a) = update(model, event([3, 99]))
	(after_short, b) = update(model, event(Wire.writer({}).u8(3).u64(7).done()))
	after_unknown.status == model.status and after_short.red == 0 and a.len() == 0 and b.len() == 0
}

expect {
	# A close the browser made on its own, reported by web/app.mjs.
	(hosting, _) = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked)
	(closed, effects) = update(hosting, event(Wire.writer({}).u8(13).done()))
	closed.mode == Practice and !closed.lobby.open and effect_ids(effects) == ["air/play", "air/lobby"]
}

expect {
	# On a narrow screen the controls open from a menu, and choosing one closes it.
	(opened, none) = update(update(fresh("0\no\nu"), event(ready)).0, MenuClicked)
	(hosting, _) = update(opened, HostClicked)
	(closed, _) = update(opened, MenuClicked)
	opened.menu_open and none.len() == 0 and !hosting.menu_open and hosting.mode == Hosting and !closed.menu_open
}

expect {
	# A check asked for from the menu, then the worker reporting a new build.
	(opened, _) = update(update(fresh("0\no\nu\nr29-39e22c"), event(ready)).0, MenuClicked)
	(checking, effects) = update(opened, UpdateClicked)
	(ready_to_reload, _) = update(checking, event(Wire.writer({}).u8(14).u8(2).done()))
	(_, reloading) = update(ready_to_reload, ReloadClicked)
	checking.update == Checking and !checking.menu_open and effect_ids(effects) == ["air/check-update"] and ready_to_reload.update == Ready and effect_ids(reloading) == ["air/reload"] and opened.build == "r29-39e22c"
}

expect {
	# A check that finds nothing newer, one that fails, and an unknown state.
	model = update(fresh("0\no\nu\nr1-abcdef"), event(ready)).0
	(latest, _) = update(model, event(Wire.writer({}).u8(14).u8(1).done()))
	(failed, _) = update(model, event(Wire.writer({}).u8(14).u8(3).done()))
	(unknown, _) = update(model, event(Wire.writer({}).u8(14).u8(9).done()))
	latest.update == Latest and latest.status == "You have the latest build." and failed.update == Failed and unknown.update == Idle
}
