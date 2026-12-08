## The interface's state and the messages that change it. app.roc names
## these for Joy and updates them; they live here so that other modules can
## take them too.
import Events
import Lobby
import Opponent

State :: [].{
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
	}

	Msg : [
		MenuClicked,
		UpdateClicked,
		LevelChosen(Opponent.Level),
		SoundClicked,
		SwapClicked,
		PauseClicked,
		NoteToggled(Bool),
		HelpToggled(Bool),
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
