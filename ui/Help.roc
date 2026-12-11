## The help card from the menu: how to play, how to pair two phones, and
## why the practice opponent is “HI”.
import html.Html exposing [button, div, element, p, text]
import html.Attribute exposing [aria, class, hidden, id, on_click, role, type]

Help :: [].{

	## The card, over the page while `open`, with a button that sends `close`.
	view : Bool, msg -> Html(msg)
	view = |open, close| {
		heading = |words| element("h2", [], [text(words)])
		step = |words| element("li", [], [text(words)])
		div(
			[class("sheet"), hidden(!open)],
			[
				div(
					[class("note-card help"), role("dialog"), aria("modal", "true"), aria("labelledby", "help-title")],
					[
						element("h2", [id("help-title")], [text("How to play")]),
						p([], [text("Drag anywhere on your half of the table to move your paddle. Lift your finger and the paddle lifts too, so you can hop it over the puck; set it down partly on a stuck puck to drag it out. With a mouse, the paddle follows it, and holding the button lifts it; a click on the table keeps the mouse there until you press Esc, which pauses. First to seven wins, unless you change that. Pause stops the table, a tap on the table plays on, and in a match with a friend either of you can pause or play on.")]),
						p([], [text("Look inside turns the table over, between games, to show its settings: the score that wins, the sizes of the puck, paddles and goals, how heavy, bouncy and grippy things are, the friction and the speeds, and even a slope. In a match with a friend the host sets them up.")]),
						p([], [text("The Air switch turns off the table's air, and the puck drags to a stop. Either player can flip it whenever the puck is in play, and the air stays off until one of you flips it back.")]),
						heading("Playing a friend"),
						element(
							"ol",
							[],
							[
								step("Join the same Wi-Fi."),
								step("One of you taps Host, and a QR code appears."),
								step("The other scans it, with the phone's camera or with Join."),
								step("Their phone shows a reply code. The host scans it in the game, and the match starts."),
							],
						),
						p([], [text("No server is involved: the two phones play each other directly.")]),
						heading("Why “HI”?"),
						p([], [text("Games have called their computer opponents “AI” for decades, and next to what AI means today, the name has worn thin. This opponent follows three rules of thumb: guard the goal where the puck is heading, meet a puck coming at it, and line up behind a slow puck to shoot. A rule of thumb is a heuristic, so it is “HI”: Heuristic Intelligence. Easier levels react later and move more slowly.")]),
						div([class("help-actions")], [button([id("help-close"), type("button"), on_click(close)], [text("Got it")])]),
					],
				),
			],
		)
	}
}
