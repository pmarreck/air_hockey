## The events web/app.mjs reports to the interface on its `air/events`
## subscription, decoded from the Wire bytes web/ui.mjs writes. The event
## numbers match the `send` calls there.
import pf.Wire

Events :: [].{

	## What web/app.mjs reports.
	Event : [
		Ready,
		Failed(Str),
		Score(U64, U64, Bool),
		Invited(Str, Str),
		Started,
		Route(Str, Str),
		Waiting(Bool),
		Problem(Str),
		Status(Str),
		Connection(Str),
		Disconnected,
		InstallOffer(Bool),
		Closed,
		Update(UpdateState),

		## The guest's reply is ready: its link and the link's QR code image.
		Replied(Str, Str),

		## The camera read a QR code holding this text.
		Scanned(Str),

		## The other player paused (True) or resumed (False) the match.
		Paused(Bool),

		## The table's air went on (True) or off (False), from either
		## player's switch.
		Air(Bool),

		## The host's table settings, which this guest plays, in the order of
		## Settings.fields.
		Hosted(List(I64)),

		## The other player ended the match under way.
		Ended,

		## The guest asked the host for a rematch.
		RematchAsked,

		## The host's tally of games won, red then blue, which a guest shows.
		Tallied(U64, U64),

		## This player's mouse took the table (True), with a press on it, or
		## let go of it (False), as Esc makes it, while it held the table.
		Grabbed(Bool),
	]

	## Where a check for a newer build stands. `Ready` means a new build has
	## installed and runs from the next load.
	UpdateState : [Idle, Checking, Latest, Ready, Failed, Unavailable]

	DecodeProblem : [BadWire(Wire.Problem), UnknownEvent]

	decode : List(U8) -> Try(Event, DecodeProblem)
	decode = |bytes| {
		(kind, rest) = wire(Wire.reader(bytes).u8())?
		match kind {
			1 => Ok(Ready)
			2 => one_str(rest).map_ok(|message| Failed(message))
			3 => {
				(red, after_red) = wire(rest.u64())?
				(blue, after_blue) = wire(after_red.u64())?
				(finished, _) = wire(after_blue.bool())?
				Ok(Score(red, blue, finished))
			}

			4 => {
				(url, after_url) = wire(rest.str())?
				one_str(after_url).map_ok(|qr| Invited(url, qr))
			}

			5 => Ok(Started)
			6 => {
				(local, after_local) = wire(rest.str())?
				one_str(after_local).map_ok(|remote| Route(local, remote))
			}

			7 => one_bool(rest).map_ok(|waiting| Waiting(waiting))
			8 => one_str(rest).map_ok(|message| Problem(message))
			9 => one_str(rest).map_ok(|message| Status(message))
			10 => one_str(rest).map_ok(|state| Connection(state))
			11 => Ok(Disconnected)
			12 => one_bool(rest).map_ok(|available| InstallOffer(available))
			13 => Ok(Closed)
			14 => {
				(state, _) = wire(rest.u8())?
				update_state(state).map_ok(|known| Update(known))
			}

			15 => {
				(url, after_url) = wire(rest.str())?
				one_str(after_url).map_ok(|qr| Replied(url, qr))
			}

			16 => one_str(rest).map_ok(|text| Scanned(text))
			17 => one_bool(rest).map_ok(|on| Paused(on))
			18 => one_bool(rest).map_ok(|on| Air(on))
			19 => {
				(count, after_count) = wire(rest.u8())?
				var $reader = after_count
				var $list = []
				for _ in 0..<count.to_u64() {
					(number, next) = wire($reader.i64())?
					$list = $list.append(number)
					$reader = next
				}
				Ok(Hosted($list))
			}
			20 => Ok(Ended)
			21 => Ok(RematchAsked)
			22 => {
				(red, after_red) = wire(rest.u64())?
				(blue, _) = wire(after_red.u64())?
				Ok(Tallied(red, blue))
			}
			23 => one_bool(rest).map_ok(|on| Grabbed(on))

			_ => Err(UnknownEvent)
		}
	}

	## A reply holding one Bool, such as the `air/copy` effect's.
	flag : List(U8) -> Try(Bool, DecodeProblem)
	flag = |bytes| one_bool(Wire.reader(bytes))
}

## The update states in the order of UPDATE in web/ui.mjs.
update_state : U8 -> Try(Events.UpdateState, Events.DecodeProblem)
update_state = |number|
	match number {
		0 => Ok(Checking)
		1 => Ok(Latest)
		2 => Ok(Ready)
		3 => Ok(Failed)
		4 => Ok(Unavailable)
		_ => Err(UnknownEvent)
	}

wire : Try((a, Wire.Reader), Wire.Problem) -> Try((a, Wire.Reader), Events.DecodeProblem)
wire = |result| result.map_err(|problem| BadWire(problem))

one_str : Wire.Reader -> Try(Str, Events.DecodeProblem)
one_str = |reader| {
	(value, _) = wire(reader.str())?
	Ok(value)
}

one_bool : Wire.Reader -> Try(Bool, Events.DecodeProblem)
one_bool = |reader| {
	(value, _) = wire(reader.bool())?
	Ok(value)
}
