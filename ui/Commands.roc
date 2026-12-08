## The effects this interface asks web/app.mjs to carry out, each with its
## arguments as Wire bytes; web/ui.mjs has their JavaScript. Events has the
## other direction.
import pf.Effect
import pf.Wire
import Lobby
import State

Commands :: [].{

	## Start a match: practice, hosting, or joining the invite `code` as the
	## guest.
	play : State.Mode, Str -> Effect.Effect(msg)
	play = |mode, code| {
		role : U8
		role = match mode {
			Practice => 0
			Hosting => 1
			Guest => 2
		}
		Effect.send("air/play", Wire.writer({}).u8(role).str(code).done())
	}

	## The host takes the guest's reply `code`.
	accept : Str -> Effect.Effect(msg)
	accept = |code| Effect.send("air/accept", Wire.writer({}).str(code).done())

	## Start or stop reading QR codes with the camera.
	scan : Bool -> Effect.Effect(msg)
	scan = |on| Effect.send("air/scan", Wire.writer({}).bool(on).done())

	## Copy `content` to the clipboard, answering whether it got there.
	copy : Str -> Effect.Effect(State.Msg)
	copy = |content| Effect.call("air/copy", Wire.writer({}).str(content).done(), |reply| Copied(reply))

	## Ask the browser to offer installing the game.
	prompt_install : {} -> Effect.Effect(msg)
	prompt_install = |{}| Effect.send("air/install", [])

	## The lobby is a modal <dialog>, which only script can open or close, so
	## the page's dialog has to follow the lobby's `open`. These are the
	## effects that take it from `before` to `after`: open it, close it, or
	## nothing. app.roc applies them after every update, in one place, so no
	## message can change `open` and leave the dialog as it was.
	lobby : Lobby.State, Lobby.State -> List(Effect.Effect(msg))
	lobby = |before, after| if (before.open == after.open) [] else [Effect.send("air/lobby", Wire.writer({}).bool(after.open).done())]
}
