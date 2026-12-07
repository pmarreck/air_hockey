#!/usr/bin/env bash
# Fails unless a built core.wasm sends every rounding floating-point operation
# to core_math_wasm: it must import CoreMath's add, subtract, multiply, divide,
# hypot and exp, and contain no native add, subtract, multiply, divide or
# square root on f32, f64 or SIMD lanes. Exact instructions (comparisons,
# negation, abs, floor and integer conversions) are allowed. Needs wabt's
# wasm-objdump.
#
# Usage: check-core-arithmetic.bash CORE.wasm
set -euo pipefail
[ $# -eq 1 ] || { echo "usage: check-core-arithmetic.bash CORE.wasm" >&2; exit 2; }
wasm=$1

imports=$(wasm-objdump -x -j Import "$wasm")
for name in cm_add_f64 cm_sub_f64 cm_mul_f64 cm_div_f64 cr_hypot cr_exp; do
  if ! grep -q "<- core_math\.$name\$" <<<"$imports"; then
    echo "$wasm does not import core_math.$name" >&2
    exit 1
  fi
done

code=$(wasm-objdump -d "$wasm")
# Guard against a disassembly that shows no code, which would pass vacuously.
if ! grep -q 'f64\.load' <<<"$code"; then
  echo "The disassembly of $wasm shows no f64 loads, so this check cannot see its code." >&2
  exit 1
fi
native=$(grep -oE '\b(f32|f64|f32x4|f64x2)\.(add|sub|mul|div|sqrt)\b' <<<"$code" | sort | uniq -c || true)
if [ -n "$native" ]; then
  echo "$wasm computes with native floating-point arithmetic instead of core_math_wasm:" >&2
  echo "$native" >&2
  exit 1
fi
echo "$wasm: every rounding float operation goes to core_math_wasm."
