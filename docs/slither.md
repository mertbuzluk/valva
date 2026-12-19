# Slither report — triage

Command: `cd contracts && slither . --filter-paths "lib|test|script"` (slither-analyzer, solc 0.8.28).
Raw output: [`slither.txt`](slither.txt), [`slither.json`](slither.json).

Fixed after the first run: ignored return values of `pool.repay` / `pool.withdraw` (now checked),
uninitialised local `pRef`, unused constant, redundant expression in `_extreme`, and the round cursor
(`nextPair`, `activeRound`) is now written before any external call (checks-effects-interactions).

Remaining findings, all reviewed — no critical or high issue left:

| Detector | Count | Verdict |
|---|---|---|
| reentrancy-balance (High) | 5 | **False positive / by design.** These are the balance-difference checks required by spec 22.0 rule 4 (measure before and after every transfer). Every external entry point is `nonReentrant` (transient lock), `executePair` only accepts `address(this)`, and the only callback (`onMorphoFlashLoan`) requires `msg.sender == morpho` plus a one-time transient hash of the exact `(roundId, pairIndex, amount)`. The tokens involved are Aave aTokens, Aave debt tokens and USDC. |
| uninitialized-state (High) | 2 | False positive: `_book` / `_wait` are mappings of dynamic arrays, written through storage pointers. |
| boolean-cst (Medium) | 4 | False positive: `true`/`false` are mapping keys (ask/bid side). |
| incorrect-equality (Medium) | 2 | Intended: `debt == 0` means the borrower has no debt (fake bid T6 / fully repaid 22.2 #3). |
| reentrancy-no-eth (Medium) | 1 | `credits` is updated after the self-call; `credits` can only be read by `withdrawDeposit`, which is `nonReentrant`. |
| reentrancy-benign, calls-loop, timestamp (Low) | 27 | Expected: settle pre-checks up to 50+50 orders (bounded loop, 22.4 S5); deadlines are timestamps by design. |
| assembly, low-level-calls, naming, complexity (Info) | 7 | Transient storage helpers and array length trimming; MON refunds use a pull-based `call`. |
