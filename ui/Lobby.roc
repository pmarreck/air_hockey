## What the pairing lobby shows at each step. Pairing needs no server: the
## host shows its invite as a QR code and a link, the guest scans or pastes it
## and shows a reply, and the host scans or pastes that reply.
import html.Html exposing [button, dialog, div, element, h1, img, input, label, p, text]
import html.Attribute exposing [alt, aria, attribute, autocapitalize, autocomplete, class, for_, height, hidden, id, on, on_click, on_input, placeholder, src, type, value, width]

Lobby :: [].{

	## The lobby's parts besides its title and note: the QR code, the code
	## this device shows (`Shown`) with a copy button, the camera scanner, a
	## field for pasting the other device's code with its button (`Submit`),
	## and the install offer for a guest opening an invite in a browser.
	Part : [Qr, Shown, Copy, Scan, Paste, Submit, InstallInvite, InstallNote]

	State : { open : Bool, title : Str, note : Str, parts : List(Part) }

	closed : State
	closed = { open: Bool.False, title: "Pair a game", note: "", parts: [] }

	## The host is making its invite.
	hosting : State
	hosting = { open: Bool.True, title: "Host a game", note: "Preparing an invite…", parts: [] }

	## The host's invite is ready; the host waits for the guest's reply.
	invite_ready : State
	invite_ready = {
		open: Bool.True,
		title: "Invite a player",
		note: "On the same Wi-Fi, have the other player scan this with their camera or with Join. Then scan the reply they show you.",
		parts: [Qr, Shown, Copy, Scan, Paste, Submit],
	}

	## A guest chose Join.
	join_form : State
	join_form = {
		open: Bool.True,
		title: "Join a game",
		note: "Scan the code the hosting player shows, or paste their invite.",
		parts: [Scan, Paste, Submit],
	}

	## A guest opened an invite link in a browser rather than the installed app.
	invited : State
	invited = {
		open: Bool.True,
		title: "You’re invited",
		note: "Join now, or install Air Hockey and keep this invite.",
		parts: [Paste, Submit, Copy, InstallInvite],
	}

	## The guest is making its reply.
	joining : State
	joining = { open: Bool.True, title: "Joining the game", note: "Preparing your reply…", parts: [] }

	## The guest's reply is ready; the guest waits for the host to take it.
	reply_ready : State
	reply_ready = {
		open: Bool.True,
		title: "Show your reply",
		note: "Have the host scan this in Air Hockey, or send it to them. You connect as soon as they take it.",
		parts: [Qr, Shown, Copy],
	}

	## A reply link opened on its own, as when the host scanned the guest's
	## reply with the camera app instead of the game.
	reply_landing : State
	reply_landing = {
		open: Bool.True,
		title: "A reply to an invite",
		note: "The game hosting in this browser has it now. Otherwise, copy it and paste it into the game that is hosting.",
		parts: [Shown, Copy],
	}

	install_help : State
	install_help = {
		open: Bool.True,
		title: "Install Air Hockey",
		note: "Add the game to your Home Screen for offline practice.",
		parts: [InstallNote],
	}

	## What the lobby shows: its state, the codes, and the label of the button
	## that takes a pasted code.
	Shown : {
		state : State,
		hosting : Bool,
		guest : Bool,
		invite : Str,
		qr : Str,
		pasted : Str,
		scanning : Bool,
		submit : Str,
	}

	## The messages the lobby's controls send.
	Controls(msg) : { closed : msg, scan : msg, copy : msg, connect : msg, install : msg, typed : Str -> msg }

	## The lobby dialog.
	view : Shown, Controls(msg) -> Html(msg)
	view = |shown, controls| {
		shows = |part| shown.state.parts.contains(part)
		qr_attributes = [id("qr"), width(212), height(212), alt("A pairing code to scan"), hidden(!shows(Qr))]
			.concat(if (shown.qr == "") [] else [src(shown.qr)])
		dialog(
			[id("lobby"), on("cancel", controls.closed)],
			[
				button([class("close"), type("button"), aria("label", "Close pairing"), on_click(controls.closed)], [text("×")]),
				h1([id("lobby-title")], [text(shown.state.title)]),
				p([id("lobby-note")], [text(shown.state.note)]),
				img(qr_attributes),
				element("video", [id("scanner"), attribute("playsinline", "true"), aria("label", "Camera view"), hidden(!shown.scanning)], []),
				label([id("invite-label"), for_("invite"), hidden(!shows(Shown))], [text(if (shown.hosting) "Invite link" else "Your reply")]),
				input([id("invite"), type("text"), attribute("readonly", "true"), value(shown.invite), hidden(!shows(Shown))]),
				label([id("code-label"), for_("code"), hidden(!shows(Paste))], [text(if (shown.hosting) "Their reply" else "Invite link or code")]),
				input([
					id("code"),
					type("text"),
					placeholder(if (shown.hosting) "Paste the reply" else "Paste the invite"),
					autocomplete("off"),
					autocapitalize("off"),
					attribute("spellcheck", "false"),
					value(shown.pasted),
					on_input(controls.typed),
					hidden(!shows(Paste)),
				]),
				div(
					[class("lobby-actions")],
					[
						button([id("scan"), type("button"), hidden(!shows(Scan)), on_click(controls.scan)], [text(if (shown.scanning) "Stop the camera" else "Scan with camera")]),
						button([id("copy"), type("button"), hidden(!shows(Copy)), on_click(controls.copy)], [text(if (shown.guest) "Copy reply" else "Copy invite")]),
						button([id("connect"), type("button"), hidden(!shows(Submit)), on_click(controls.connect)], [text(shown.submit)]),
						button([id("install-invite"), type("button"), hidden(!shows(InstallInvite)), on_click(controls.install)], [text("Install app")]),
					],
				),
				p(
					[id("install-note"), hidden(!shows(InstallNote))],
					[text("On iPhone, open this page in Safari and choose Share → Add to Home Screen. On Android, open the browser's menu and choose Install app or Add to Home screen. Then open Air Hockey and paste this invite under Join if it opens in the browser again.")],
				),
			],
		)
	}
}
