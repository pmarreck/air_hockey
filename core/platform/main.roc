platform ""
	requires {
		[Session : session] for bot! : () => {},
		new_match! : () => {},
		session_event! : Session, U64 => Session,
		session_new! : () => Session,
		step! : () => {}
	}
	exposes [CoreMath, Io]
	packages {}
	provides {
		"roc_bot": bot_for_host!,
		"roc_new_match": new_match_for_host!,
		"roc_session_drop": session_drop_for_host,
		"roc_session_event": session_event_for_host!,
		"roc_session_new": session_new_for_host!,
		"roc_step": step_for_host!,
	}
	hosted {
		"air_cm_add_f64": CoreMath.add!,
		"air_cm_div_f64": CoreMath.div!,
		"air_cm_mul_f64": CoreMath.mul!,
		"air_cm_sub_f64": CoreMath.sub!,
		"air_cr_exp": CoreMath.exp!,
		"air_cr_hypot": CoreMath.hypot!,
		"air_io_get": Io.get!,
		"air_io_set": Io.set!,
	}
	targets: {
		inputs_dir: "targets/",
		wasm32: {
			inputs: ["host.wasm", app],
			output: Shared,
			exports: ["roc_step", "roc_bot", "roc_new_match", "air_io_ptr", "air_io_len", "air_session_start", "air_session_event"],
		},
	}

import CoreMath
import Io

step_for_host! : () => {}
step_for_host! = || step!()

bot_for_host! : () => {}
bot_for_host! = || bot!()

new_match_for_host! : () => {}
new_match_for_host! = || new_match!()

# The host holds the session as an opaque box between calls and hands it back
# with each event, so it never depends on the session's layout.
session_new_for_host! : () => Box(Session)
session_new_for_host! = || Box.box(session_new!())

session_event_for_host! : Box(Session), U64 => Box(Session)
session_event_for_host! = |boxed, kind| Box.box(session_event!(Box.unbox(boxed), kind))

session_drop_for_host : Box(Session) -> {}
session_drop_for_host = |_| {}

# The `[Session : session] for` clause sits on `bot!` because Roc 0.1.0's
# formatter sorts `requires` entries alphabetically, and the clause must stay
# on the first entry for the header to parse.
