#!/usr/bin/env bash
# Starts a local copy of Monad mainnet (chain 143) with the real Aave and Morpho contracts.
set -euo pipefail
RPC="${MONAD_RPC:-https://rpc.monad.xyz}"
PORT="${FORK_PORT:-8545}"
ARGS=(--fork-url "$RPC" --chain-id 143 --port "$PORT" --block-time "${BLOCK_TIME:-1}" --code-size-limit 131072 --silent)
if [[ -n "${FORK_BLOCK:-}" ]]; then ARGS+=(--fork-block-number "$FORK_BLOCK"); fi
echo "anvil fork of Monad mainnet on :$PORT (from $RPC)"
exec anvil "${ARGS[@]}"
