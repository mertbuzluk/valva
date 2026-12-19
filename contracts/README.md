# Valva contracts

Foundry project. `src/Valva.sol` is the whole protocol; `test/` runs against a live copy of Monad mainnet.

```bash
forge build --sizes
MONAD_RPC=https://rpc.monad.xyz forge test -vv     # fork tests T1–T41 + invariants I1–I6
forge script script/Deploy.s.sol --rpc-url <rpc> --broadcast --private-key <key>
```

See the root README for the design, security rules and results.
