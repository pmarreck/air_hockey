## The scoreboard beside the table. Each player sees their own end of the
## table at the bottom, so for the guest it is turned around, with the
## opponent's score at the far end.
import html.Html exposing [div, element, span, text]
import html.Attribute exposing [aria, class, id]

Scoreboard :: [].{

	## The red (north) and blue (south) players' labels and scores, and
	## whether this is the guest's view.
	Shown : { red_label : Str, blue_label : Str, red : U64, blue : U64, guest : Bool }

	view : Shown -> Html(msg)
	view = |shown| {
		red = div([class("player red")], [span([id("red-label")], [text(shown.red_label)]), element("output", [id("red-score")], [text(shown.red.to_str())])])
		blue = div([class("player blue")], [span([id("blue-label")], [text(shown.blue_label)]), element("output", [id("blue-score")], [text(shown.blue.to_str())])])
		(far, near) = if (shown.guest) (blue, red) else (red, blue)
		div(
			[class("scoreboard"), aria("label", "Score")],
			[div([class("far")], [far]), div([class("score-title")], [text("SCORE")]), div([class("near")], [near])],
		)
	}
}
