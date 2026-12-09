## The controls that act on a match in play: pausing, the air switch, the
## help card and the scoreboard's note. app.roc routes their messages and
## events here; web/app.mjs carries out the effects.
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

	## The help card opens or closes. Reading it pauses practice, so “HI”
	## does not score meanwhile.
	help : State.Model, Bool -> (State.Model, List(Effect.Effect(msg)))
	help = |model, open|
		if open and model.mode == Practice and in_play(model) {
			({ ..pausing(model, Bool.True, paused_note), help: Bool.True }, [paused(Bool.True)])
		} else {
			({ ..model, help: open }, [])
		}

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
paused_note = "Paused. Play on when you are ready."

paused : Bool -> Effect.Effect(msg)
paused = |on| Effect.send("air/pause", Wire.writer({}).bool(on).done())
