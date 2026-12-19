# Slither report — triage

Command: `cd contracts && slither . --filter-paths "lib|test|script"` (slither-analyzer, solc 0.8.28).
Raw output: [`slither.txt`](slither.txt), [`slither.json`](slither.json).

Fixed after the first run: ignored return values of `pool.repay` / `pool.withdraw` (now checked),
uninitialised local `pRef`, unused constant, redundant expression in `_extreme`, and the round cursor
(`nextPair`, `activeRound`) is now written before any external call (checks-effects-interactions).

Re-run on 19 Dec 2026 after the collateral hardening (Valva) and the cash door (ValvaCash): 19 contracts,
102 detectors, 65 results. **No real critical or high issue.** New results compared to the first run are marked *new*.

| Detector | Count | Verdict |
|---|---|---|
| arbitrary-send-erc20 (High) | 2 | *new*, **by design.** `ValvaCash.sell` pulls USDC `from` the bid's buyer. That address is stored by the buyer's own `postBid` (msg.sender), never passed by the seller, and each pull is bounded by the bid's remaining amount at the bid's own price (C1–C4). |
| reentrancy-balance (High) | 5 | **False positive / by design.** These are the balance-difference checks required by spec 22.0 rule 4 (measure before and after every transfer). Every external entry point is `nonReentrant` (transient lock), `executePair` only accepts `address(this)`, and the only callback (`onMorphoFlashLoan`) requires `msg.sender == morpho` plus a one-time transient hash of the exact `(roundId, pairIndex, amount)`. The tokens involved are Aave aTokens, Aave debt tokens and USDC. |
| uninitialized-state (High) | 2 | False positive: `_book` / `_wait` are mappings of dynamic arrays, written through storage pointers. |
| incorrect-equality (Medium) | 5 | Intended: `debt == 0` means no debt (fake bid T6 / fully repaid 22.2 #3); `amt == 0` skips an empty pair; `a == 0` skips a dead cash bid. |
| reentrancy-no-eth (Medium) | 2 | State written after the self-call (`_tidy`, `R_UNHEALTHY` close, `askOpen`). Reachable only inside `settle`/`execute`, which hold the transient `nonReentrant` lock; the self-call target `executePair` rejects any caller but the contract. |
| unused-return (Medium) | 1 | *new*, intended: only the health factor of `getUserAccountData` is needed (T44). |
| reentrancy-benign, calls-loop, timestamp (Low) | 40 | Expected: settle pre-checks up to 50+50 orders (bounded loop, 22.4 S5); `bestBid` scans a caller-bounded window; deadlines are timestamps by design. |
| assembly, low-level-calls, naming, complexity (Info) | 8 | Transient storage helpers and array length trimming; MON refunds use a pull-based `call`. |
