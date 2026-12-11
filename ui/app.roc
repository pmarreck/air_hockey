app [Model, Msg, init, subscriptions, update, view] {
	html: "https://github.com/niclas-ahden/joy-html/releases/download/0.18.0/6XAQypURmG12GNMHHZmjcXVGtctYy52mmPZoaUMWejRK.tar.zst",
	pf: platform "https://github.com/niclas-ahden/joy/releases/download/0.35.0/FtRCTy7CSPSdS2vLzGJPwYfcGurQfoaADXPNT8aJBBCr.tar.zst",
}

## The game's interface on Joy: the mode, scores, status line, controls and
## pairing lobby. The JavaScript in web/app.mjs keeps the table, the frame
## loop, touch input, WebRTC, pairing codes and the camera. It reports what
## happens as events on the `air/events` subscription (see Events), and this
## app answers with effects such as `air/play`, `air/accept` and `air/scan`.
## Every value crosses as Wire bytes; web/ui.mjs has the JavaScript side.

import html.Html exposing [button, div, footer, span, text]
import html.Attribute exposing [aria, class, data, hidden, id, on_click, role, type]
import pf.Effect
import pf.Sub
import pf.Wire
import Events
import Commands
import Invite
import Lobby
import Opponent
import Controls
import Scoreboard
import Tally
import Help
import Inside
import Settings
import Updates
import State
import Play

Mode : State.Mode

Model : State.Model

Msg : State.Msg

helps : Str
helps = State.helps

waiting_to_play : Str
waiting_to_play = State.waiting_to_play

## The game opens as State.initial describes, from the flags.
init : Str -> (Model, List(Effect(Msg)))
init = |flags| (State.initial(flags), [])

## Every message goes through `change`. The back of the table and the
## dialog asking to reset the tally then close if a game is under way, and the
## page's lobby dialog and flipped table follow the model, from here alone
## (see Commands.lobby and Commands.inside).
update : Model, Msg -> (Model, List(Effect(Msg)))
update = |model, msg| {
	(changed, effects) = change(model, msg)
	next = Tally.follow(Inside.follow(changed))
	(next, effects.concat(Commands.lobby(model.lobby, next.lobby)).concat(Commands.inside(model.inside, next.inside)))
}

change : Model, Msg -> (Model, List(Effect(Msg)))
change = |model, msg|
	match msg {
		MenuClicked => ({ ..model, menu_open: !model.menu_open }, [])
		UpdateClicked => ({ ..menu_closed(model), update: Checking }, [Updates.check({})])
		ReloadClicked => (model, [Updates.reload({})])
		PracticeClicked => practice(menu_closed(model))
		LevelChosen(level) => ({ ..menu_closed(model), level }, [Opponent.choose(level)])
		SoundClicked => ({ ..model, sound: !model.sound }, [Effect.send("air/sound", Wire.writer({}).bool(!model.sound).done())])
		SwapClicked => ({ ..model, swapped: !model.swapped }, [Effect.send("air/swap", Wire.writer({}).bool(!model.swapped).done())])
		NoteToggled(open) => (Play.note(model, open), [])
		AirClicked => Play.flip_air(model)
		HelpToggled(open) => Play.help(menu_closed(model), open)
		InsideToggled(open) => Inside.toggle(menu_closed(model), open)
		SettingChanged(index, entry) => Inside.change(model, index, entry)
		SettingsReset => Inside.reset(model)
		PauseClicked => Play.pause(menu_closed(model))
		EndClicked => if (model.mode == Practice and !Play.between_games(model)) practice(model) else Play.end(model)
		AgainClicked => if (model.mode == Practice and Play.can_rematch(model)) practice(model) else Play.again(model)
		ResetTallyClicked => Tally.ask(menu_closed(model))
		ResetTallyAnswered(yes) => Tally.answer(model, yes)
		HostClicked => start(menu_closed(model), Hosting, "")
		JoinClicked => ({ ..menu_closed(model), lobby: Lobby.join_form, pasted: "", scanning: Bool.False }, [])
		InstallClicked => install(menu_closed(model))
		ConnectClicked => submit(model, model.pasted)
		ScanClicked =>
			if model.scanning {
				({ ..model, scanning: Bool.False }, [Commands.scan(Bool.False)])
			} else {
				({ ..with_note(model, "Point the camera at the code."), scanning: Bool.True }, [Commands.scan(Bool.True)])
			}

		CopyClicked => (model, [Commands.copy(model.invite)])
		Copied(reply) => (if (Commands.copied(reply)) with_note(model, "Copied.") else model, [])
		CodeTyped(pasted) => ({ ..model, pasted }, [])
		LobbyClosed => lobby_closed(model)
		Event(bytes) =>
			match Events.decode(bytes) {
				Ok(event) => apply(model, event)
				Err(_) => (model, [])
			}
	}

## A pasted or scanned code: the host takes a guest's reply, and anyone else
## joins the invite.
submit : Model, Str -> (Model, List(Effect(Msg)))
submit = |model, pasted|
	if model.mode == Hosting {
		match Invite.reply(pasted) {
			Ok(code) => ({ ..with_note(model, "Connecting…"), pasted }, [Commands.accept(code)])
			Err(_) => ({ ..with_note(model, "Scan or paste the reply the joining player shows."), pasted }, [])
		}
	} else {
		match Invite.offer(pasted) {
			Ok(code) => start({ ..model, pasted }, Guest, code)
			Err(_) => ({ ..with_note(model, "Scan or paste the invite the hosting player shows."), pasted }, [])
		}
	}

apply : Model, Events.Event -> (Model, List(Effect(Msg)))
apply = |model, event|
	match event {
		# The page plays the settings as this app read them from the flags.
		Ready => {
			loaded = { ..model, loaded: Bool.True, status: waiting_to_play }
			(next, effects) =
				if model.opened_offer != "" and model.standalone {
					start(loaded, Guest, model.opened_offer)
				} else if model.opened_offer != "" {
					({ ..loaded, lobby: Lobby.invited, pasted: model.opened_link, invite: model.opened_link }, [])
				} else if model.opened_reply != "" {
					({ ..loaded, lobby: Lobby.reply_landing, invite: model.opened_link }, [])
				} else {
					(loaded, [])
				}
			(next, [Commands.settings(model.settings)].concat(effects))
		}

		Failed(message) => ({ ..model, failed: Bool.True, status: message }, [])
		Score(red, blue, finished) => Tally.scored(model, red, blue, finished)
		RematchAsked => if (model.mode == Hosting) Play.again(model) else (model, [])
		Tallied(red, blue) => (if (model.mode == Guest) { ..model, wins: { red, blue } } else model, [])

		Invited(url, qr) =>
			if model.mode == Hosting and !model.connected {
				({ ..model, invite: url, qr, pasted: "", lobby: Lobby.invite_ready, status: "Waiting for the other player…" }, [])
			} else {
				(model, [])
			}

		Paused(on) => (Play.pausing(model, on, "The other player paused the match."), [])
		Grabbed(on) => if (on) Play.play_on(model) else Play.hold(model)
		Ended => (if (model.connected) Play.ended(model, "The other player") else model, [])
		Air(on) => (Play.aired(model, on), [])
		Hosted(list) => ({ ..model, table: Host(Settings.from_list(list)) }, [])
		Replied(url, qr) =>
			if model.mode == Guest and !model.connected {
				({ ..model, invite: url, qr, lobby: Lobby.reply_ready, status: "Waiting for the host to take your reply…" }, [])
			} else {
				(model, [])
			}

		Scanned(code) => submit({ ..model, scanning: Bool.False }, code)
		# Each match with a friend, the first or the next, starts 0 to 0 and
		# in play.
		Started => ({ ..model, connected: Bool.True, scanning: Bool.False, note: Bool.False, red: 0, blue: 0, over: Bool.False, paused: Bool.False, air: Bool.True, air_flipped: Bool.False, status: "Connected · ${helps}", lobby: { ..model.lobby, open: Bool.False } }, [])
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
		Problem(message) => ({ ..with_note(model, message), status: message, scanning: Bool.False }, [])
		Status(message) => ({ ..model, status: message }, [])
		Connection(state) => {
			message = "Connection ${state}. Check shared Wi-Fi or pair again."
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

## A new mode starts from a fresh match, and a new tally unless it goes on
## practicing.
reset : Model, Mode -> Model
reset = |model, mode| { ..model, mode, wins: if (mode == Practice and model.mode == Practice) model.wins else { red: 0, blue: 0 }, red: 0, blue: 0, route: "", connected: Bool.False, scanning: Bool.False, paused: Bool.False, over: Bool.False, note: Bool.False, air: Bool.True, air_flipped: Bool.False, table: Own }

## A practice match waits for the tap, as the game opens.
practice : Model -> (Model, List(Effect(Msg)))
practice = |model| ({ ..reset(model, Practice), status: waiting_to_play, paused: Bool.True, fresh: Bool.True, lobby: { ..model.lobby, open: Bool.False } }, [Commands.play(Practice, "")])

## Host, or join the invite `code` as the guest.
start : Model, Mode, Str -> (Model, List(Effect(Msg)))
start = |model, mode, code| {
	hosting = mode == Hosting
	lobby = if (hosting) Lobby.hosting else Lobby.joining
	({ ..reset(model, mode), lobby, status: if (hosting) "Opening a table…" else "Joining the table…" }, [Commands.play(mode, code)])
}

install : Model -> (Model, List(Effect(Msg)))
install = |model|
	if model.can_prompt {
		({ ..model, can_prompt: Bool.False }, [Commands.prompt_install({})])
	} else if model.lobby.open {
		({ ..model, lobby: { ..model.lobby, parts: model.lobby.parts.append(InstallNote) } }, [])
	} else {
		({ ..model, lobby: Lobby.install_help }, [])
	}

## The person closed the lobby: the close button, Escape (the dialog's
## `cancel` event), or a close web/app.mjs saw the browser make without one.
## The dialog's `close` event itself runs later, as its own task, and
## something may reopen the dialog before then, so this app never waits for
## it. Closing the lobby while still connecting abandons the connection for
## practice, and closing it stops the camera. A close this app asked for
## changes nothing.
lobby_closed : Model -> (Model, List(Effect(Msg)))
lobby_closed = |model| {
	if !model.lobby.open {
		return (model, [])
	}
	closed = { ..model, lobby: { ..model.lobby, open: Bool.False }, scanning: Bool.False }
	stop = if (model.scanning) [Commands.scan(Bool.False)] else []
	if !model.connected and model.mode != Practice {
		(practiced, effects) = practice(closed)
		(practiced, stop.concat(effects))
	} else {
		(closed, stop)
	}
}

## Choosing a control closes the menu it was in.
menu_closed : Model -> Model
menu_closed = |model| { ..model, menu_open: Bool.False }

with_note : Model, Str -> Model
with_note = |model, note| { ..model, lobby: { ..model.lobby, note } }

subscriptions : Model -> List(Sub(Msg))
subscriptions = |_| [Sub.listen("air/events", [], |bytes| Event(bytes))]

## The controls, scoreboard, status line and lobby. The page's CSS lays these
## out around the table canvas, which stays outside this app: beside the
## table when the screen has room, and in a slim bar above it otherwise, with
## the match controls behind a menu button.
view : Model -> Html(Msg)
view = |model| {
	idle = !model.loaded or model.failed
	(red_label, blue_label) =
		match model.mode {
			Practice => ("“HI”", "YOU")
			Hosting => ("GUEST", "YOU")
			Guest => ("YOU", "HOST")
		}
	status_attributes = [id("status"), role("status")].concat(if (model.route == "") [] else [data("route", model.route)])
	div(
		[class("ui")],
		[
			Controls.view(
				{
					idle,
					menu_open: model.menu_open,
					practice: model.mode == Practice,
					playing: (if (model.mode == Practice) !idle else model.connected) and !model.over,
					begun: (if (model.mode == Practice) !idle and !model.fresh else model.connected) and !model.over,
					paused: model.paused,
					in_play: Play.in_play(model),
					reset_tally: Tally.can_reset(model),
					air: model.air,
					level: model.level,
					sound: model.sound,
					swapped: model.swapped,
					install: model.install_button,
					update: model.update,
					build: model.build,
				},
				{
					menu: MenuClicked,
					pause: PauseClicked,
					reset_tally: ResetTallyClicked,
					air: AirClicked,
					practice: PracticeClicked,
					level: |level| LevelChosen(level),
					sound: SoundClicked,
					swap: SwapClicked,
					host: HostClicked,
					join: JoinClicked,
					install: InstallClicked,
					help: HelpToggled(Bool.True),
					inside: InsideToggled(!model.inside),
					check: UpdateClicked,
					reload: ReloadClicked,
				},
			),
			Scoreboard.view({ red_label, blue_label, red: model.red, blue: model.blue, red_wins: model.wins.red, blue_wins: model.wins.blue, guest: model.mode == Guest, opens: !Play.in_play(model) }, NoteToggled(Bool.True)),
			# Over the middle of the table once a game is over (the page's CSS
			# puts it there), but not over the table turned over.
			button([id("rematch"), type("button"), hidden(!Play.can_rematch(model) or model.inside), on_click(AgainClicked)], [text("Rematch")]),
			Tally.dialog(model.confirm_reset, ResetTallyAnswered(Bool.False), ResetTallyAnswered(Bool.True)),
			Scoreboard.note(model.note, NoteToggled(Bool.False)),
			Help.view(model.help, HelpToggled(Bool.False)),
			Inside.view(model, { close: InsideToggled(Bool.False), reset: SettingsReset, end: EndClicked, changed: |index, entry| SettingChanged(index, entry) }),
			footer([], [span([class("indicator"), aria("hidden", "true")], []), span(status_attributes, [text(model.status)])]),
			lobby_view(model),
		],
	)
}

## The pairing lobby, drawn by Lobby.view with this app's messages.
lobby_view : Model -> Html(Msg)
lobby_view = |model|
	Lobby.view(
		{
			state: model.lobby,
			hosting: model.mode == Hosting,
			guest: model.mode == Guest,
			invite: model.invite,
			qr: model.qr,
			pasted: model.pasted,
			scanning: model.scanning,
			submit: if (model.mode == Hosting) "Connect" else if (model.lobby == Lobby.invited) "Join in browser" else "Join",
		},
		{ closed: LobbyClosed, scan: ScanClicked, copy: CopyClicked, connect: ConnectClicked, install: InstallClicked, typed: |text| CodeTyped(text) },
	)

# Tests drive update with messages and inspect the effects as data.
fresh : Str -> Model
fresh = |flags| init(flags).0

event : List(U8) -> Msg
event = |bytes| Event(bytes)

effect_ids : List(Effect(Msg)) -> List(Str)
effect_ids = |effects| effects.map(|effect| Effect.identity(effect).id)

first_args : List(Effect(Msg)) -> List(U8)
first_args = |effects| effects.first().map_ok(|e| Effect.identity(e).args) ?? []

## A real reply code, from an iPhone; it reads as an invite too, for the
## tests' purposes, since its kind is in its bytes, not its characters.
sample : Str
sample = "AQMEVEhzNRhDNXVDSG0vWjRVdlNXcEtkVGNLdEZWR2E9Q7NYwPm1DA9FfxUEiYZ-SgyTdVRFfFpCMWrp4lyXigEC7bgkjYUZRkm-QwM3Y1zam9Qg"

ready : List(U8)
ready = Wire.writer({}).u8(1).done()

hosting_with_invite : Model
hosting_with_invite = {
	hosting = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked).0
	update(hosting, event(Wire.writer({}).u8(4).str("https://t.example/#o=${sample}").str("data:image/svg+xml,x").done())).0
}

expect {
	(model, effects) = update(fresh("0\nhttps://t.example\nhttps://t.example/"), event(ready))
	# The page plays the settings as this app reads them from the flags.
	sent = Settings.to_list(Settings.defaults).fold(Wire.writer({}).u8(18), |w, n| w.i64(n)).done()
	model.loaded and model.status == waiting_to_play and !model.lobby.open and effect_ids(effects) == ["air/settings"] and first_args(effects) == sent
}

expect {
	# Opened by an installed app from an invite link: join at once.
	(model, effects) = update(fresh("1\nhttps://t.example\nhttps://t.example/#o=${sample}"), event(ready))
	model.mode == Guest and model.status == "Joining the table…" and effect_ids(effects) == ["air/settings", "air/play", "air/lobby"]
}

expect {
	# Opened in a browser from an invite link: offer joining or installing first.
	link = "https://t.example/#o=${sample}"
	(model, _) = update(fresh("0\nhttps://t.example\n${link}"), event(ready))
	(joining, effects) = update(model, ConnectClicked)
	model.mode == Practice and model.lobby == Lobby.invited and model.pasted == link and model.invite == link and joining.mode == Guest and first_args(effects) == Wire.writer({}).u8(2).str(sample).done()
}

expect {
	# A reply link opened on its own shows the reply to copy.
	(model, _) = update(fresh("0\nhttps://t.example\nhttps://t.example/#a=${sample}"), event(ready))
	model.lobby == Lobby.reply_landing and model.invite == "https://t.example/#a=${sample}" and model.mode == Practice
}

expect {
	# Closing the lobby while a table is opening goes back to practice.
	(hosting, _) = update(update(fresh("0\no\nu"), event(ready)).0, HostClicked)
	(closed, effects) = update(hosting, LobbyClosed)
	hosting.mode == Hosting and closed.mode == Practice and !closed.lobby.open and effect_ids(effects) == ["air/play", "air/lobby"]
}

expect {
	# In practice, closing the Join form or Install's help closes the dialog too.
	ready_model = update(fresh("0\no\nu"), event(ready)).0
	(_, joined) = update(update(ready_model, JoinClicked).0, LobbyClosed)
	(helped, installed) = update(update(ready_model, InstallClicked).0, LobbyClosed)
	!helped.lobby.open and [joined, installed].all(|effects| effect_ids(effects) == ["air/lobby"] and first_args(effects) == Wire.writer({}).bool(Bool.False).done())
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
	# The host's invite is ready; a pasted reply is taken, anything else is not.
	(rejected, none) = update(update(hosting_with_invite, CodeTyped("not a reply")).0, ConnectClicked)
	(taking, effects) = update(update(hosting_with_invite, CodeTyped("https://t.example/#a=${sample}")).0, ConnectClicked)
	hosting_with_invite.lobby == Lobby.invite_ready and hosting_with_invite.qr == "data:image/svg+xml,x" and hosting_with_invite.status == "Waiting for the other player…" and rejected.lobby.note == "Scan or paste the reply the joining player shows." and none.len() == 0 and effect_ids(effects) == ["air/accept"] and first_args(effects) == Wire.writer({}).str(sample).done() and taking.mode == Hosting
}

expect {
	# The camera reads the reply for the host, and an invite for a guest.
	(scanning, on) = update(hosting_with_invite, ScanClicked)
	(scanned, effects) = update(scanning, event(Wire.writer({}).u8(16).str(sample).done()))
	(form, _) = update(update(fresh("0\no\nu"), event(ready)).0, JoinClicked)
	(joined, joining) = update(form, event(Wire.writer({}).u8(16).str("https://t.example/#o=${sample}").done()))
	scanning.scanning and first_args(on) == Wire.writer({}).bool(Bool.True).done() and !scanned.scanning and effect_ids(effects) == ["air/accept"] and joined.mode == Guest and effect_ids(joining) == ["air/play"]
}

expect {
	# A camera problem stops scanning; closing the lobby stops the camera.
	(scanning, _) = update(hosting_with_invite, ScanClicked)
	(problem, _) = update(scanning, event(Wire.writer({}).u8(8).str("Camera access was declined.").done()))
	(closed, effects) = update(scanning, LobbyClosed)
	!problem.scanning and problem.lobby.note == "Camera access was declined." and !closed.scanning and effect_ids(effects) == ["air/scan", "air/play", "air/lobby"]
}

expect {
	# The guest's reply is ready to show the host.
	(form, _) = update(update(fresh("0\no\nu"), event(ready)).0, JoinClicked)
	(joining, _) = update(update(form, CodeTyped(sample)).0, ConnectClicked)
	(replied, _) = update(joining, event(Wire.writer({}).u8(15).str("https://t.example/#a=${sample}").str("data:image/svg+xml,y").done()))
	(rejected, _) = update(update(form, CodeTyped("nonsense")).0, ConnectClicked)
	joining.lobby == Lobby.joining and replied.lobby == Lobby.reply_ready and replied.invite == "https://t.example/#a=${sample}" and rejected.lobby.note == "Scan or paste the invite the hosting player shows." and rejected.mode == Practice
}

expect {
	# The guest plays red: a 7-3 finish is a win.
	guest = { ..fresh("0\no\nu"), mode: Guest, connected: Bool.True }
	(won, _) = update(guest, event(Wire.writer({}).u8(3).u64(7).u64(3).bool(Bool.True).done()))
	(lost, _) = update({ ..guest, mode: Hosting }, event(Wire.writer({}).u8(3).u64(7).u64(3).bool(Bool.True).done()))
	won.status == "You won." and lost.status == "The other player won." and won.red == 7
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

expect {
	# The saved level comes in the flags; choosing another one sends it on.
	model = update(fresh("0\no\nu\nr1-abcdef\nhard"), event(ready)).0
	(chosen, effects) = update(model, LevelChosen(Easy))
	model.level == Hard and chosen.level == Easy and effect_ids(effects) == ["air/level"] and first_args(effects) == Wire.writer({}).u8(0).done() and fresh("0\no\nu\nr\nunknown").level == Medium
}

expect {
	# Sound is on unless this device saved it off; the toggle sends the new setting.
	model = update(fresh("0\no\nu\nr1-abcdef\nhard\n1\n1"), event(ready)).0
	(quiet, effects) = update(model, SoundClicked)
	(back, swaps) = update(model, SwapClicked)
	model.swapped and !back.swapped and first_args(swaps) == Wire.writer({}).bool(Bool.False).done() and !fresh("0\no\nu\nr\nhard").swapped and model.sound and !quiet.sound and effect_ids(effects) == ["air/sound"] and first_args(effects) == Wire.writer({}).bool(Bool.False).done() and !fresh("0\no\nu\nr\nhard\n0").sound and fresh("0\no\nu\nr\nhard").sound
}

## The page reports the match going on: a tap on the waiting table, or the
## other player resuming.
played : List(U8)
played = Wire.writer({}).u8(17).bool(Bool.False).done()

expect {
	# The game opens waiting for a tap on the table, which starts practice with the usual help.
	opened = update(fresh("0\no\nu\nr\nhard"), event(ready)).0
	started = update(opened, event(played)).0
	opened.paused and opened.status == waiting_to_play and update(opened, NoteToggled(Bool.True)).0.note and !started.paused and started.status == helps
}

expect {
	# Pausing sends the choice on and says so; the other player's resume brings back the status.
	model = update(update(fresh("0\no\nu\nr\nhard"), event(ready)).0, event(played)).0
	(paused, effects) = update(model, PauseClicked)
	resumed = update(paused, event(played)).0
	paused.paused and paused.status != model.status and effect_ids(effects) == ["air/pause"] and first_args(effects) == Wire.writer({}).bool(Bool.True).done() and !resumed.paused and resumed.status == model.status
}

expect {
	# The scoreboard opens the note only outside of play, and the note's button closes it.
	model = update(update(fresh("0\no\nu\nr\nhard"), event(ready)).0, event(played)).0
	playing = update(model, NoteToggled(Bool.True)).0
	paused = update(update(model, PauseClicked).0, NoteToggled(Bool.True)).0
	!playing.note and paused.note and !update(paused, NoteToggled(Bool.False)).0.note and !update(paused, PauseClicked).0.note
}

expect {
	# Help opens from the menu; during practice it also pauses, so “HI” does not score meanwhile.
	opened = update(fresh("0\no\nu\nr\nhard"), event(ready)).0
	(waiting, quiet) = update(opened, HelpToggled(Bool.True))
	(reading, effects) = update(update(opened, event(played)).0, HelpToggled(Bool.True))
	waiting.help and quiet.len() == 0 and reading.help and reading.paused and effect_ids(effects) == ["air/pause"] and !update(reading, HelpToggled(Bool.False)).0.help
}

expect {
	# The air switch: this player's flip goes to the page quietly; the other player's is announced.
	model = update(update(fresh("0\no\nu\nr\nhard"), event(ready)).0, event(played)).0
	(flipped, effects) = update(model, AirClicked)
	mine = update(flipped, event(Wire.writer({}).u8(18).bool(Bool.False).done())).0
	theirs = update(model, event(Wire.writer({}).u8(18).bool(Bool.False).done())).0
	effect_ids(effects) == ["air/air"] and !mine.air and mine.status == model.status and !theirs.air and theirs.status == "The other player turned the air off!"
}

expect {
	# Play starting closes the back of the table, which the page follows.
	inside = update(update(fresh("0\no\nu"), event(ready)).0, InsideToggled(Bool.True)).0
	(playing, effects) = update(inside, event(played))
	inside.inside and !playing.inside and effect_ids(effects) == ["air/inside"] and first_args(effects) == Wire.writer({}).bool(Bool.False).done()
}

expect {
	# Practice sets up a fresh match that waits for the tap, as the game opens,
	# and the settings saved on this device come in the flags' eighth line.
	playing = update(update(fresh("0\no\nu\nr\nhard\n1\n0\n3,abc,250"), event(ready)).0, event(played)).0
	practiced = update(playing, PracticeClicked).0
	practiced.fresh and practiced.paused and practiced.status == waiting_to_play and practiced.settings.paddle_mm == 250
}

expect {
	# Ending practice mid-game sets up a fresh match waiting for the tap; the
	# back of the table stays open, now to change it.
	inside = update(update(update(fresh("0\no\nu"), event(ready)).0, event(played)).0, InsideToggled(Bool.True)).0
	(ended, effects) = update(inside, EndClicked)
	inside.paused and ended.inside and ended.fresh and ended.status == waiting_to_play and effect_ids(effects) == ["air/play"] and Play.can_edit(ended)
}

expect {
	# The other player ended the match; the host plays again, and the next
	# match, reported started, is 0 to 0 and in play with the air on.
	host = { ..fresh("0\no\nu"), mode: Hosting, loaded: Bool.True, connected: Bool.True, paused: Bool.False, red: 4 }
	ended = update(host, event(Wire.writer({}).u8(20).done())).0
	(_, effects) = update(ended, AgainClicked)
	next = update({ ..ended, red: 7, air: Bool.False }, event(Wire.writer({}).u8(5).done())).0
	ended.over and ended.red == 0 and ended.status == "The other player ended the game." and effect_ids(effects) == ["air/again"] and !next.over and !next.paused and next.air and next.red == 0 and Play.in_play(next)
}

expect {
	# The host's tally reaches a guest's page as an event; a host keeps its
	# own. A guest's request for a rematch starts one on the host's page,
	# once its game is over.
	tallied = Wire.writer({}).u8(22).u64(2).u64(1).done()
	asked = Wire.writer({}).u8(21).done()
	host = { ..fresh("0\no\nu"), mode: Hosting, loaded: Bool.True, connected: Bool.True, paused: Bool.False }
	guest = update({ ..host, mode: Guest }, event(tallied)).0
	(_, starting) = update({ ..host, over: Bool.True }, event(asked))
	(_, playing) = update(host, event(asked))
	asking = update(update({ ..host, over: Bool.True }, ResetTallyClicked).0, event(Wire.writer({}).u8(5).done())).0
	guest.wins == { red: 2, blue: 1 } and update(host, event(tallied)).0.wins == { red: 0, blue: 0 } and effect_ids(starting) == ["air/again"] and playing.len() == 0 and !asking.confirm_reset
}

expect {
	# Rematch in practice: a fresh game waiting for the tap, the tally kept,
	# as it is through Practice. Hosting starts a new tally.
	won = { ..update(fresh("0\no\nu"), event(ready)).0, over: Bool.True, red: 7, wins: { red: 1, blue: 0 } }
	(next, effects) = update(won, AgainClicked)
	again = update(won, PracticeClicked).0
	hosting = update(won, HostClicked).0
	next.wins == won.wins and !next.over and next.red == 0 and next.fresh and effect_ids(effects) == ["air/play"] and again.wins == won.wins and hosting.wins == { red: 0, blue: 0 }
}

expect {
	# The host's settings reach a guest's interface as an event.
	model = update(fresh("0\no\nu"), event(Wire.writer({}).u8(19).u8(2).i64(3).i64(250).done())).0
	model.table == Host({ ..Settings.defaults, winning_score: 3, puck_mm: 250 })
}
