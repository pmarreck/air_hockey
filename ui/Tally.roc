## The tally of games won by each side, shown by the score. The host's page
## keeps it, and practice keeps its own against “HI”: a won game counts once,
## for its winner, and a game ended early counts for nobody. The host's page
## sends every change to the guest's, which shows what the host last sent
## (the Tallied event). Only the host, or a player practicing, resets it, after
## a yes in a dialog.
import html.Html exposing [button, div, p, text]
import html.Attribute exposing [aria, class, hidden, id, on_click, role, type]
import pf.Effect
import pf.Wire
import Play
import State

Tally :: [].{

	## The score reached `red` to `blue`, `finished` once a side has won. A
	## won game's status says who won, and its first report counts it.
	scored : State.Model, U64, U64, Bool -> (State.Model, List(Effect.Effect(msg)))
	scored = |model, red, blue, finished| {
		next = { ..model, red, blue, over: finished }
		if !finished {
			return (next, [])
		}
		(own, other) = if (model.mode == Guest) (red, blue) else (blue, red)
		status = if (own > other) "You won." else "The other player won."
		if model.over or model.mode == Guest {
			return ({ ..next, status }, [])
		}
		wins = if (red > blue) { ..model.wins, red: model.wins.red + 1 } else { ..model.wins, blue: model.wins.blue + 1 }
		({ ..next, status, wins }, if (model.mode == Hosting) [sent(wins)] else [])
	}

	## Once play goes on, as when the other player resumes or a rematch
	## starts, the dialog closes, and it closes for a player who may no longer
	## reset the tally.
	follow : State.Model -> State.Model
	follow = |model| { ..model, confirm_reset: model.confirm_reset and can_reset(model) and !Play.in_play(model) }

	## Whether this player may reset the tally: anyone but a guest.
	can_reset : State.Model -> Bool
	can_reset = |model| model.mode != Guest

	## Reset game tally asks first, in a dialog, which pauses a game in play
	## as anything opened over the table does.
	ask : State.Model -> (State.Model, List(Effect.Effect(msg)))
	ask = |model|
		if can_reset(model) {
			(held, effects) = Play.hold(model)
			({ ..held, confirm_reset: Bool.True }, effects)
		} else {
			(model, [])
		}

	## The dialog's answer: a yes sets both counts to 0, for both players.
	answer : State.Model, Bool -> (State.Model, List(Effect.Effect(msg)))
	answer = |model, yes| {
		closed = { ..model, confirm_reset: Bool.False }
		if yes and model.confirm_reset {
			zero = { red: 0, blue: 0 }
			({ ..closed, wins: zero }, if (model.mode == Hosting) [sent(zero)] else [])
		} else {
			(closed, [])
		}
	}

	## The dialog, over the page, with its two answers.
	dialog : Bool, msg, msg -> Html(msg)
	dialog = |open, cancel, reset|
		div(
			[class("confirm"), hidden(!open)],
			[
				div(
					[class("note-card"), role("dialog"), aria("modal", "true"), aria("labelledby", "reset-text")],
					[
						p([id("reset-text")], [text("Reset the game tally?")]),
						div(
							[class("lobby-actions")],
							[
								button([id("reset-cancel"), type("button"), on_click(cancel)], [text("Cancel")]),
								button([id("reset-confirm"), type("button"), on_click(reset)], [text("Reset")]),
							],
						),
					],
				),
			],
		)
}

## The host's page sends its tally, red then blue, to the guest's.
sent : { red : U64, blue : U64 } -> Effect.Effect(msg)
sent = |wins| Effect.send("air/tally", Wire.writer({}).u64(wins.red).u64(wins.blue).done())

friend : State.Model
friend = { ..State.initial("0\no\nu"), mode: Hosting, loaded: Bool.True, connected: Bool.True, paused: Bool.False }

ids : List(Effect.Effect(State.Msg)) -> List(Str)
ids = |effects| effects.map(|effect| Effect.identity(effect).id)

args : List(Effect.Effect(State.Msg)) -> List(U8)
args = |effects| effects.first().map_ok(|effect| Effect.identity(effect).args) ?? []

expect {
	# The host's page counts a won game once, for its winner, and sends the
	# tally to the guest's.
	(won, effects) = Tally.scored(friend, 3, 7, Bool.True)
	(again, more) = Tally.scored(won, 3, 7, Bool.True)
	won.wins == { red: 0, blue: 1 } and won.over and won.status == "You won." and ids(effects) == ["air/tally"] and args(effects) == Wire.writer({}).u64(0).u64(1).done() and again.wins == won.wins and more.len() == 0
}

expect {
	# A guest's page counts nothing itself, practice counts with nothing to
	# send, and a goal that does not finish the game counts nothing.
	(guest, none) = Tally.scored({ ..friend, mode: Guest }, 7, 3, Bool.True)
	(practice, quiet) = Tally.scored({ ..friend, mode: Practice }, 7, 3, Bool.True)
	(goal, _) = Tally.scored(friend, 1, 0, Bool.False)
	guest.wins == { red: 0, blue: 0 } and guest.status == "You won." and none.len() == 0 and practice.wins == { red: 1, blue: 0 } and practice.status == "The other player won." and quiet.len() == 0 and goal.wins == { red: 0, blue: 0 } and !goal.over and goal.red == 1
}

expect {
	# The dialog closes once play goes on, as when the other player resumes
	# or asks for a rematch, and when this player may no longer reset.
	asking = { ..friend, paused: Bool.True, confirm_reset: Bool.True }
	Tally.follow(asking).confirm_reset and !Tally.follow({ ..asking, paused: Bool.False }).confirm_reset and !Tally.follow({ ..asking, mode: Guest }).confirm_reset
}

expect {
	# Only the host, or a player practicing, resets the tally, after a yes.
	# Asking pauses a game in play.
	tallied = { ..friend, wins: { red: 2, blue: 3 } }
	(asked, paused) = Tally.ask(tallied)
	(kept, none) = Tally.answer(asked, Bool.False)
	(reset, sent_zero) = Tally.answer(asked, Bool.True)
	(practice, quiet) = Tally.answer({ ..asked, mode: Practice }, Bool.True)
	(guest, nothing) = Tally.ask({ ..tallied, mode: Guest })
	asked.confirm_reset and asked.paused and ids(paused) == ["air/pause"] and !kept.confirm_reset and kept.wins == tallied.wins and none.len() == 0 and reset.wins == { red: 0, blue: 0 } and !reset.confirm_reset and ids(sent_zero) == ["air/tally"] and args(sent_zero) == Wire.writer({}).u64(0).u64(0).done() and practice.wins == { red: 0, blue: 0 } and quiet.len() == 0 and !guest.confirm_reset and nothing.len() == 0
}
