platform ""
	requires {
		bot! : () => {},
		step! : () => {}
	}
	exposes [CoreMath, Io]
	packages {}
	provides { "roc_bot": bot_for_host!, "roc_step": step_for_host! }
	hosted {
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
			exports: ["roc_step", "roc_bot", "air_io_ptr", "air_io_len"],
		},
	}

import CoreMath
import Io

step_for_host! : () => {}
step_for_host! = || step!()

bot_for_host! : () => {}
bot_for_host! = || bot!()
