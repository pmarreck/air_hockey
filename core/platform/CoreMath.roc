## Correctly rounded functions from core_math_wasm. The host forwards each
## call to the CoreMath export of the same name, which the embedder binds as
## the `core_math` import module.
CoreMath := [].{
	hypot! : F64, F64 => F64
	exp! : F64 => F64
}
