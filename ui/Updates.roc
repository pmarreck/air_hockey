## The update control: it checks for a newer build, and once one has
## installed it reloads into it. web/app.mjs carries out its effects.
import pf.Effect
import Events
import html.Html exposing [button, text]
import html.Attribute exposing [class, disabled, id, on_click, type]

Updates :: [].{

	## The control for `state`, sending `check` or `reload` when pressed.
	control : Events.UpdateState, { check : msg, reload : msg } -> Html(msg)
	control = |state, messages|
		match state {
			Ready => button([id("update"), class("ready"), type("button"), on_click(messages.reload)], [text("Reload to update")])
			Checking => button([id("update"), type("button"), disabled(Bool.True)], [text("Checking…")])
			_ => button([id("update"), type("button"), on_click(messages.check)], [text("Check for update")])
		}

	## Look for a newer build of the game.
	check : {} -> Effect.Effect(msg)
	check = |{}| Effect.send("air/check-update", [])

	## Reload into the newer build that has installed.
	reload : {} -> Effect.Effect(msg)
	reload = |{}| Effect.send("air/reload", [])
}
