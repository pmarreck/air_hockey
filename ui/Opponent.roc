## The practice opponent's levels. web/opponent.mjs plays them; this app
## offers the choice and sends it there.
import pf.Effect
import pf.Wire

Opponent :: [].{

	## How hard the practice opponent plays, easiest first, in the order of
	## LEVEL_NAMES in web/opponent.mjs.
	Level : [Easy, Medium, Hard, Pro]

	levels : List((Level, Str))
	levels = [(Easy, "Easy"), (Medium, "Medium"), (Hard, "Hard"), (Pro, "Pro")]

	## The level saved on this device, by its name in web/opponent.mjs, or
	## Medium for anything else.
	saved : Str -> Level
	saved = |name|
		match name {
			"easy" => Easy
			"hard" => Hard
			"pro" => Pro
			_ => Medium
		}

	## The `air/level` effect choosing `level`, by its position in `levels`.
	choose : Level -> Effect.Effect(msg)
	choose = |level| {
		number : U8
		number = match level {
			Easy => 0
			Medium => 1
			Hard => 2
			Pro => 3
		}
		Effect.send("air/level", Wire.writer({}).u8(number).done())
	}
}

expect Opponent.saved("hard") == Hard
expect Opponent.saved("unknown") == Medium
