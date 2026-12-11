## The controls that act on a match: pausing, the air switch, ending it,
## the rematch, the help card and the scoreboard's note. app.roc routes
## their messages and events here; web/app.mjs carries out the effects.
import pf.Effect
import pf.Wire
import State

Play :: [].{

	## Whether a match is being played right now: running, not paused, not
	## over.
	in_play : State.Model -> Bool
	in_play = |model| !model.paused and !model.over and (if (model.mode == Practice) model.loaded and !model.failed else model.connected)

	## Whether no game is under way, the only time the table's settings can
	## change: in practice before the tap starts the match, or once it is
	## over; with a friend, once the match is over or before one connects.
	between_games : State.Model -> Bool
	between_games = |model| model.over or (if (model.mode == Practice) model.fresh else !model.connected)

	## Whether this player may change the settings now: between games, unless
	## the table is the host's, which a guest plays and sees until they go
	## back to Practice.
	can_edit : State.Model -> Bool
	can_edit = |model| between_games(model) and model.table == Own

	## Pause or resume, showing `message` while paused and the status from
	## before the pause once it resumes.
	pausing : State.Model, Bool, Str -> State.Model
	pausing = |model, on, message| {
		before = if (model.paused) model.resume_status else model.status
		if (on) { ..model, paused: on, resume_status: before, status: message } else { ..model, paused: on, status: before, note: Bool.False, fresh: Bool.False }
	}

	## This player pauses the match, or plays on.
	pause : State.Model -> (State.Model, List(Effect.Effect(msg)))
	pause = |model| (pausing(model, !model.paused, paused_note), [paused(!model.paused)])

	## A paused game plays on, for both players, as Play does, when it could:
	## a press on the table took this player's mouse.
	play_on : State.Model -> (State.Model, List(Effect.Effect(msg)))
	play_on = |model| if (model.paused and in_play({ ..model, paused: Bool.False })) pause(model) else (model, [])

	## Something this player opened over the table pauses a game in play, for
	## both players, as Pause does; so does this player's mouse letting go of
	## the table.
	hold : State.Model -> (State.Model, List(Effect.Effect(msg)))
	hold = |model| if (in_play(model)) (pausing(model, Bool.True, paused_note), [paused(Bool.True)]) else (model, [])

	## The help card opens or closes. Reading it pauses practice, so “HI”
	## does not score meanwhile.
	help : State.Model, Bool -> (State.Model, List(Effect.Effect(msg)))
	help = |model, open|
		if open and model.mode == Practice {
			(held, effects) = hold(model)
			({ ..held, help: Bool.True }, effects)
		} else {
			({ ..model, help: open }, [])
		}

	## This player ends a game with a friend under way, for both of them.
	## Practice ends through app.roc's `practice`.
	end : State.Model -> (State.Model, List(Effect.Effect(msg)))
	end = |model| if (between_games(model)) (model, []) else (ended(model, "You"), [Effect.send("air/end", [])])

	## A game with a friend ended early, by `who`: 0 to 0, between games, the
	## air on, until either player asks for a rematch.
	ended : State.Model, Str -> State.Model
	ended = |model, who| { ..model, red: 0, blue: 0, over: Bool.True, paused: Bool.False, note: Bool.False, air: Bool.True, air_flipped: Bool.False, status: "${who} ended the game." }

	## Whether this player can start the next game, with Rematch: once a game
	## is over, in practice or with a friend still connected.
	can_rematch : State.Model -> Bool
	can_rematch = |model| model.over and (model.mode == Practice or model.connected)

	## Either player starts the next game with a friend, on the same link: the
	## host's page starts it, on the host's table as it is now, and a guest's
	## asks the host's. A practice rematch goes through app.roc's `practice`.
	again : State.Model -> (State.Model, List(Effect.Effect(msg)))
	again = |model| if (can_rematch(model) and model.mode != Practice) ({ ..model, status: "Starting the next game…" }, [Effect.send("air/again", [])]) else (model, [])

	## The scoreboard's note opens only outside of play.
	note : State.Model, Bool -> State.Model
	note = |model, open| { ..model, note: open and !in_play(model) }

	## This player flips their air switch. The air changes, for both players,
	## when the match reaches the flip.
	flip_air : State.Model -> (State.Model, List(Effect.Effect(msg)))
	flip_air = |model| ({ ..model, air_flipped: Bool.True }, [Effect.send("air/air", [])])

	## The table's air went on or off. A change this player did not make is
	## the other player's, who hears about it.
	aired : State.Model, Bool -> State.Model
	aired = |model, on| {
		changed = { ..model, air: on, air_flipped: Bool.False }
		if model.air_flipped {
			changed
		} else {
			{ ..changed, status: if (on) "The other player turned the air back on." else "The other player turned the air off!" }
		}
	}
}

paused_note : Str
paused_note = "Paused. Tap the table to play on."

paused : Bool -> Effect.Effect(msg)
paused = |on| Effect.send("air/pause", Wire.writer({}).bool(on).done())

friend : State.Model
friend = { ..State.initial("0\no\nu"), mode: Hosting, loaded: Bool.True, connected: Bool.True, paused: Bool.False, red: 3, blue: 2 }

args : List(Effect.Effect(msg)) -> List(List(U8))
args = |effects| effects.map(|effect| Effect.identity(effect).args)

expect {
	# The mouse letting go of the table pauses a game in play, for both, as
	# Pause does, and a press on the table plays on. Neither does anything
	# to a game paused already, one in play, or one over.
	(held, effects) = Play.hold(friend)
	(again, more) = Play.play_on(held)
	pausing = held.paused and held.status == paused_note and ids(effects) == ["air/pause"] and args(effects) == [Wire.writer({}).bool(Bool.True).done()]
	playing_on = !again.paused and again.status == friend.status and ids(more) == ["air/pause"] and args(more) == [Wire.writer({}).bool(Bool.False).done()]
	quiet = Play.hold(held).1.len() == 0 and Play.play_on(friend).1.len() == 0 and Play.play_on({ ..held, over: Bool.True }).1.len() == 0
	pausing and playing_on and quiet
}

ids : List(Effect.Effect(State.Msg)) -> List(Str)
ids = |effects| effects.map(|effect| Effect.identity(effect).id)

expect {
	# Either player ends a game with a friend under way, for both: 0 to 0,
	# between games, with the air on, and either can ask for a rematch.
	(ended, effects) = Play.end({ ..friend, air: Bool.False })
	guest = Play.ended({ ..friend, mode: Guest }, "The other player")
	ended.over and ended.red == 0 and ended.blue == 0 and ended.air and !ended.paused and Play.between_games(ended) and Play.can_rematch(ended) and ids(effects) == ["air/end"] and ended.status == "You ended the game." and guest.status == "The other player ended the game." and Play.can_rematch(guest)
}

expect {
	# Between games there is nothing to end.
	over = { ..friend, over: Bool.True }
	left = { ..friend, connected: Bool.False }
	(same, none) = Play.end(over)
	(gone, nothing) = Play.end(left)
	same == over and none.len() == 0 and gone == left and nothing.len() == 0
}

expect {
	# Either player starts the next game, once a game with a friend still
	# connected is over. Practice has its rematch too, through app.roc.
	(starting, again) = Play.again({ ..friend, over: Bool.True })
	(asking, guest) = Play.again({ ..friend, mode: Guest, over: Bool.True })
	(_, playing) = Play.again(friend)
	(_, left) = Play.again({ ..friend, over: Bool.True, connected: Bool.False })
	(_, practice) = Play.again({ ..friend, mode: Practice, over: Bool.True })
	ids(again) == ["air/again"] and starting.status == "Starting the next game…" and ids(guest) == ["air/again"] and asking.status == "Starting the next game…" and playing.len() == 0 and left.len() == 0 and practice.len() == 0 and Play.can_rematch({ ..friend, mode: Practice, over: Bool.True, connected: Bool.False }) and !Play.can_rematch({ ..friend, over: Bool.True, connected: Bool.False }) and !Play.can_rematch(friend)
}
