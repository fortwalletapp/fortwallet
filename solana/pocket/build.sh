#!/usr/bin/env bash
# The Solana program of the shared pockets.
#   bash solana/pocket/build.sh          builds it, puts it where the installation takes it (web/lib/xpay/fortpocket.so), and writes build.txt
#   bash solana/pocket/build.sh check    says whether that file is the one built from this source (and builds it again to compare, when the tools are here)
# Needs Rust and Solana's tools (Agave 4.4.2, cargo-build-sbf). Nothing here touches a network with real money.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; SO="$HERE/../../web/lib/xpay/fortpocket.so"; NOTE="$HERE/build.txt"
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
source_sum() { (cd "$HERE" && cat Cargo.toml Cargo.lock src/*.rs) | sha256sum | cut -d' ' -f1; }
file_sum() { sha256sum "$1" | cut -d' ' -f1; }
build() { local out; out="$(mktemp -d)"; (cd "$HERE" && cargo-build-sbf --sbf-out-dir "$out" >"$out/log" 2>&1) || { tail -20 "$out/log" >&2; return 1; }; echo "$out/fortpocket.so"; }
if [ "${1:-}" = check ]; then
  [ "$(sed -n 's/^source: //p' "$NOTE")" = "$(source_sum)" ] || { echo "The source changed since the program was built: bash solana/pocket/build.sh"; exit 1; }
  [ "$(sed -n 's/^program: //p' "$NOTE")" = "$(file_sum "$SO")" ] || { echo "web/lib/xpay/fortpocket.so is not the program written in build.txt"; exit 1; }
  if command -v cargo-build-sbf >/dev/null; then new="$(build)"; cmp -s "$new" "$SO" || { echo "Built again, the program is not the same: $(file_sum "$new")"; exit 1; }; rm -rf "$(dirname "$new")"; echo "built again: the same program, byte for byte ($(stat -c %s "$SO") bytes)"; else echo "same source and same program as in build.txt (Solana's tools are not here: not built again)"; fi
  exit 0
fi
new="$(build)"; cp "$new" "$SO"; rm -rf "$(dirname "$new")"
printf 'source: %s\nprogram: %s\nbytes: %s\ntools: %s\n' "$(source_sum)" "$(file_sum "$SO")" "$(stat -c %s "$SO")" "$(cargo-build-sbf --version | tr '\n' ' ' | sed 's/ $//')" > "$NOTE"; cat "$NOTE"
