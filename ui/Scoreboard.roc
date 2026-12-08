## The scoreboard beside the table. Each player sees their own end of the
## table at the bottom, so for the guest it is turned around, with the
## opponent's score at the far end.
import html.Html exposing [button, div, element, p, span, text]
import html.Attribute exposing [aria, attribute, class, hidden, id, on_click, role, type]

Scoreboard :: [].{

	## The red (north) and blue (south) players' labels and scores, whether
	## this is the guest's view, and whether a tap opens the note: only
	## outside of play.
	Shown : { red_label : Str, blue_label : Str, red : U64, blue : U64, guest : Bool, opens : Bool }

	## The scoreboard, which sends `open` when tapped outside of play.
	view : Shown, msg -> Html(msg)
	view = |shown, open| {
		tappable = if (shown.opens) [role("button"), attribute("tabindex", "0"), aria("haspopup", "dialog"), on_click(open)] else []
		red = div([class("player red")], [span([id("red-label")], [text(shown.red_label)]), element("output", [id("red-score")], [text(shown.red.to_str())])])
		blue = div([class("player blue")], [span([id("blue-label")], [text(shown.blue_label)]), element("output", [id("blue-score")], [text(shown.blue.to_str())])])
		(far, near) = if (shown.guest) (blue, red) else (red, blue)
		div(
			[class("scoreboard"), aria("label", "Score")].concat(tappable),
			[div([class("far")], [far]), div([class("score-title")], [text("SCORE")]), div([class("near")], [near])],
		)
	}

	## The note the scoreboard opens, over the page, and the button that
	## sends `dismiss`.
	note : Bool, msg -> Html(msg)
	note = |open, dismiss|
		div(
			[class("note"), hidden(!open)],
			[
				div(
					[class("note-card"), role("dialog"), aria("modal", "true"), aria("labelledby", "note-text")],
					[
						p([id("note-text")], [text("For Stephanie, my favorite air hockey opponent, so we can play anywhere.")]),
						button([id("note-close"), type("button"), on_click(dismiss)], [text("Merry Xmas! 🎄")]),
					],
				),
			],
		)
}
