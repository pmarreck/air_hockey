## Floating-point operations from core_math_wasm. The host forwards each call
## to the CoreMath export of the same name (cm_add_f64, cr_hypot, ...), which
## the embedder binds as the `core_math` import module. The simulation sends
## every rounding binary64 operation through here: add, subtract, multiply
## and divide round to nearest even, and hypot and exp are correctly rounded.
CoreMath := [].{
	add! : F64, F64 => F64
	sub! : F64, F64 => F64
	mul! : F64, F64 => F64
	div! : F64, F64 => F64
	hypot! : F64, F64 => F64
	exp! : F64 => F64
}
