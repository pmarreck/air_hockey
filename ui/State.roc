## The interface's state and the messages that change it. app.roc names
## these for Joy and updates them; they live here so that other modules can
## take them too.
import Events
import Invite
import Lobby
import Opponent
import Settings

State :: [].{

	## The status line while a match is in play.
	helps : Str
	helps = "Steer your paddle on your half; lift your finger, or hold the mouse button, to lift it over the puck."

	## A practice match waits at its first tick until a tap on the table
	## starts it. The practice opponent is “HI”, and not an AI.
	waiting_to_play : Str
	waiting_to_play = "Tap the table to play “HI” (Heuristic Intelligence), or Host or Join to play a friend."

	## The interface as the game opens. Flags are lines: "1" when running as
	## an installed app, the page's origin, its URL, which may carry an invite
	## or a reply, the build's revision, the practice opponent's level, "0"
	## when sound is off, "1" when the sides are swapped, and the table's
	## settings, as saved on this device.
	initial : Str -> Model
	initial = |flags| {
		lines = flags.split_on("\n")
		standalone = lines.first() == Ok("1")
		link = lines.get(2) ?? ""
		{
			mode: Practice,
			red: 0,
			blue: 0,
			status: "Loading the table…",
			route: "",
			lobby: Lobby.closed,
			invite: "",
			qr: "",
			pasted: "",
			scanning: Bool.False,
			standalone,
			opened_offer: Invite.offer(link) ?? "",
			opened_reply: Invite.reply(link) ?? "",
			opened_link: link,
			loaded: Bool.False,
			failed: Bool.False,
			can_prompt: Bool.False,
			install_button: !standalone,
			connected: Bool.False,
			menu_open: Bool.False,
			build: lines.get(3) ?? "",
			level: Opponent.saved(lines.get(4) ?? ""),
			sound: (lines.get(5) ?? "1") != "0",
			swapped: (lines.get(6) ?? "0") == "1",
			paused: Bool.True,
			resume_status: helps,
			over: Bool.False,
			note: Bool.False,
			help: Bool.False,
			air: Bool.True,
			air_flipped: Bool.False,
			update: Idle,
			settings: Settings.parse(lines.get(7) ?? ""),
			table: Own,
			inside: Bool.False,
			fresh: Bool.True,
			wins: { red: 0, blue: 0 },
			confirm_reset: Bool.False,
		}
	}

	Mode : [Practice, Hosting, Guest]

	Model : {
		mode : Mode,
		red : U64,
		blue : U64,
		status : Str,
		route : Str,
		lobby : Lobby.State,

		## The code link this device shows: the host's invite or the guest's reply.
		invite : Str,
		qr : Str,

		## What the player pasted or scanned: an invite for a guest, a reply for
		## the host.
		pasted : Str,
		scanning : Bool,
		standalone : Bool,

		## An invite or a reply the page was opened with.
		opened_offer : Str,
		opened_reply : Str,
		opened_link : Str,
		loaded : Bool,
		failed : Bool,
		can_prompt : Bool,
		install_button : Bool,
		connected : Bool,

		## Whether the match controls are open on a narrow screen, where they
		## hide behind a menu button. Wider screens always show them.
		menu_open : Bool,

		## The build this page runs, such as r29-39e22c.
		build : Str,
		update : Events.UpdateState,
		level : Opponent.Level,

		## Whether the table makes sound, kept on this device.
		sound : Bool,

		## Whether the table and the controls trade sides, for the other hand.
		swapped : Bool,

		## Whether the match is paused, and the status line to show on resuming.
		paused : Bool,
		resume_status : Str,

		## Whether the match is over, and whether the note from the scoreboard
		## is open.
		over : Bool,
		note : Bool,

		## Whether the help card is open.
		help : Bool,

		## Whether the table's air is on, and whether this player just flipped
		## the switch, so a change is theirs rather than the other player's.
		air : Bool,
		air_flipped : Bool,

		## This device's own table settings, kept on it.
		settings : Settings.Values,

		## Whose settings the table on screen has: this device's own, or, for
		## a connected guest, the host's.
		table : [Own, Host(Settings.Values)],

		## Whether the table is flipped over to show its settings.
		inside : Bool,

		## Whether a practice match is at its first tick, waiting for the tap.
		fresh : Bool,

		## Games won by each side, red (north) and blue (south): the host's
		## count, which a guest's page shows, or practice's own. See Tally.
		wins : { red : U64, blue : U64 },

		## Whether the dialog asking to reset the tally is open.
		confirm_reset : Bool,
	}

	Msg : [
		MenuClicked,
		UpdateClicked,
		LevelChosen(Opponent.Level),
		SoundClicked,
		SwapClicked,
		PauseClicked,

		## End the game under way, or start the next one: Rematch.
		EndClicked,
		AgainClicked,

		## Reset game tally, and the answer to the dialog it opens.
		ResetTallyClicked,
		ResetTallyAnswered(Bool),
		NoteToggled(Bool),
		HelpToggled(Bool),
		InsideToggled(Bool),

		## A settings slider moved: the field's place in Settings.fields and
		## the slider's value.
		SettingChanged(U64, Str),
		SettingsReset,
		AirClicked,
		ReloadClicked,
		PracticeClicked,
		HostClicked,
		JoinClicked,
		InstallClicked,
		ConnectClicked,
		ScanClicked,
		CopyClicked,
		Copied(List(U8)),
		CodeTyped(Str),
		LobbyClosed,
		Event(List(U8)),
	]
}
