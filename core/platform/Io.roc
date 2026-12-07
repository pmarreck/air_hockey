## The exchange buffer the embedder reads and writes around each call: a
## fixed array of binary64 values, so no Roc record or list layout crosses the
## boundary.
Io := [].{
	get! : U64 => F64
	set! : U64, F64 => {}
}
