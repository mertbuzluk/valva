// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";
import {ValvaBase, TestFeed} from "./utils/ValvaBase.sol";
import {Valva} from "../src/Valva.sol";
import {MonadAddresses as M} from "../src/Addresses.sol";
import {IPool} from "../src/interfaces/IPool.sol";
import {IAaveOracle} from "../src/interfaces/IAaveOracle.sol";

/// @notice A participant whose fallback reverts (T29).
contract RevertingUser {
    receive() external payable {
        revert("no MON please");
    }

    function call(address to, uint256 value, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = to.call{value: value}(data);
        require(ok, "call failed");
        return ret;
    }

    function fund() external payable {}
}

/// @notice Exposes test-only knobs on top of the real contract (T24, T32). Never deployed outside tests.
contract ValvaHarness is Valva {
    constructor(Config memory c) Valva(c) {}

    function setLimit(uint256 id, uint16 bps) external {
        orders[id].limitBps = bps;
    }

    function matchPublic(Cand[] memory asks, Cand[] memory bids)
        external
        pure
        returns (uint256 price, Pair[] memory pairs, uint256 volume)
    {
        return _match(asks, bids);
    }
}

/// @notice Fork tests against the real Monad mainnet state (spec §12, §22).
///         Run: forge test --fork-url https://rpc.monad.xyz   (or MONAD_RPC=... forge test)
contract ValvaForkTest is ValvaBase {
    /// Aave rounds variable debt up, so a borrower who borrowed exactly X owes X + 1–2 wei. A bid of exactly X
    /// therefore leaves at most 2 wei (0.000002 USDC). A bid at or above the current debt closes it fully (T35).
    // Aave rounds variable debt up (up to 2 wei) and an exact approval trades 1 wei less (T42).
    uint256 internal constant DEBT_DUST = 4;
    // =========================================================================================
    // Core (T1–T12)
    // =========================================================================================

    /// T1: one Ayşe, one Burak, compatible prices.
    function test_T1_singleSwap() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 askId = _ask(ayse, 1000e6, 9850);
        uint256 bidId = _bid(burak, 1000e6, 9950);

        uint256 cashBefore = _cash();
        uint256 aSyrupBefore = aSyrup.balanceOf(burak);
        uint256 roundId = _settle();

        assertGt(roundId, 0);
        (, uint256 price,,) = valva.getRound(roundId);
        assertLe(debtUsdc.balanceOf(burak), DEBT_DUST, "burak debt");
        assertLe(aUsdc.balanceOf(ayse), 3, "ayse aUSDC");
        uint256 got = syrup.balanceOf(ayse) + aSyrup.balanceOf(ayse);
        assertGe(got, valva.toCollateral(M.SYRUP_USDC, 1000e6, 9850), "ayse min");
        assertLe(aSyrupBefore - aSyrup.balanceOf(burak), valva.toCollateral(M.SYRUP_USDC, 1000e6, 9950) + 1, "burak max");
        assertEq(_cash(), cashBefore, "vault cash unchanged");
        assertGe(price, 9860);
        assertLe(price, 9950);
        assertFalse(_active(askId));
        assertFalse(_active(bidId));
        _assertValvaEmpty();
    }

    /// T2: same as T1 with the USDC reserve at ~100% utilisation.
    function test_T2_worksAtFullUtilisation() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _squeeze();
        assertLe(_cash(), 1e6 + 1000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        uint256 cashBefore = _cash();
        _settle();
        assertLe(debtUsdc.balanceOf(burak), DEBT_DUST);
        assertGt(syrup.balanceOf(ayse) + aSyrup.balanceOf(ayse), 0);
        assertEq(_cash(), cashBefore);
    }

    /// T3: without Valva, Ayşe cannot withdraw when the vault is full (proof of the problem).
    function test_T3_normalWithdrawFailsWhenFull() public {
        address ayse = _ayse("ayse", 50_000e6);
        _squeeze();
        vm.prank(ayse);
        vm.expectRevert();
        pool.withdraw(M.USDC, 50_000e6, ayse);
    }

    /// T4: Burak revokes his approval before settle -> removed, deposit goes to the injured counterparty.
    function test_T4_revokeBeforeSettle() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9850);
        uint256 bidId = _bid(burak, 1000e6, 9950);
        vm.prank(burak);
        aSyrup.approve(address(valva), 0);

        uint256 roundId = _settle();
        assertEq(roundId, 0);
        assertFalse(_active(bidId));
        assertEq(valva.credits(ayse), DEP, "slashed deposit to ayse");
        assertEq(valva.credits(keeper), 0, "keeper gets no slash");
        assertEq(debtUsdc.balanceOf(burak) > 0, true);
    }

    /// T5: Burak pulls collateral between settle and execute (large round) -> pair skipped, Burak slashed,
    ///     Ayşe's order stays open.
    function test_T5_backOutBetweenSettleAndExecute() public {
        (address[] memory ayses, address[] memory buraks) = _crowd(21, 21, 1000e6);
        uint256 roundId = _settle();
        assertGt(roundId, 0);
        (,,, Valva.Pair[] memory pairs) = valva.getRound(roundId);
        assertEq(pairs.length, 21);

        // The first pair's Burak takes his approval back.
        Valva.Pair memory p0 = pairs[0];
        (address burak0,,,,,,,,,,) = valva.orders(p0.bidId);
        (address ayse0,,,,,,,,,,) = valva.orders(p0.askId);
        vm.prank(burak0);
        aSyrup.approve(address(valva), 0);

        vm.prank(keeper);
        valva.execute(roundId, 20);
        vm.prank(keeper);
        valva.execute(roundId, 20);

        assertFalse(_active(p0.bidId), "burak slashed");
        assertTrue(_active(p0.askId), "ayse stays open");
        assertEq(valva.credits(ayse0), DEP, "deposit to ayse");
        assertGt(debtUsdc.balanceOf(burak0), 0);
        ayses;
        buraks;
    }

    /// T6: a bid without debt never enters pricing and is slashed.
    function test_T6_fakeBid() public {
        address ayse = _ayse("ayse", 1000e6);
        address faker = makeAddr("faker");
        vm.deal(faker, 10 ether);
        _ask(ayse, 1000e6, 9850);
        uint256 bidId = _bid(faker, 1000e6, 10_500);
        uint256 roundId = _settle();
        assertEq(roundId, 0);
        assertFalse(_active(bidId));
        assertEq(valva.credits(ayse), DEP);
    }

    /// T7: prices don't cross.
    function test_T7_noCross() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9950);
        _bid(burak, 1000e6, 9955); // < 9950 grossed up by the fee
        vm.roll(block.number + 1);
        vm.expectRevert(Valva.NothingToMatch.selector);
        valva.settle(M.SYRUP_USDC);
    }

    /// T8: 3 asks, 3 bids, different prices and sizes -> one price, correct partial fills, limits held.
    function test_T8_threeByThree() public {
        address a1 = _ayse("a1", 1000e6);
        address a2 = _ayse("a2", 2000e6);
        address a3 = _ayse("a3", 1500e6);
        address b1 = _burak("b1", 1500e6);
        address b2 = _burak("b2", 1000e6);
        address b3 = _burak("b3", 3000e6);
        uint256 k1 = _ask(a1, 1000e6, 9800);
        uint256 k2 = _ask(a2, 2000e6, 9880);
        uint256 k3 = _ask(a3, 1500e6, 9990); // too expensive
        uint256 d1 = _bid(b1, 1500e6, 10_050);
        uint256 d2 = _bid(b2, 1000e6, 9950);
        uint256 d3 = _bid(b3, 3000e6, 9850); // too cheap

        vm.roll(block.number + 1); // orders must be minOrderAge blocks old before they count
        (uint256 qp, uint256 qv,) = valva.quote(M.SYRUP_USDC);
        uint256 roundId = _settle();
        (, uint256 price,, Valva.Pair[] memory pairs) = valva.getRound(roundId);
        assertEq(price, qp, "quote == price");
        uint256 vol;
        for (uint256 i; i < pairs.length; ++i) vol += pairs[i].amount;
        assertEq(vol, 2500e6);
        assertEq(qv, vol);
        // Marginal: ask2 gross 9890, bid2 9950 -> 9920
        assertEq(price, 9920);
        assertFalse(_active(k1));
        assertTrue(_active(k2));
        assertEq(_remaining(k2), 500e6, "partial ask");
        assertTrue(_active(k3));
        assertFalse(_active(d1));
        assertFalse(_active(d2));
        assertTrue(_active(d3));
        a3;
        b3;
    }

    /// T9: 50 + 50 orders, executed in batches of 20.
    function test_T9_fiftyByFifty() public {
        _crowd(50, 50, 500e6);
        uint256 roundId = _settle();
        (,,, Valva.Pair[] memory pairs) = valva.getRound(roundId);
        uint256 n = pairs.length;
        assertGt(n, 20);
        uint256 cashBefore = _cash();
        uint256 batches;
        while (true) {
            (,, uint256 next,) = valva.getRound(roundId);
            if (next >= n) break;
            vm.prank(keeper);
            valva.execute(roundId, 20);
            batches++;
        }
        assertEq(batches, (n + 19) / 20);
        uint256 vol;
        for (uint256 i; i < n; ++i) vol += pairs[i].amount;
        assertEq(vol, 50 * 500e6);
        assertEq(_cash(), cashBefore);
        assertEq(valva.activeRound(M.SYRUP_USDC), 0);
        _assertValvaEmpty();
    }

    /// T10: keeper gets 20% of the fee, protocol 80%.
    function test_T10_feeSplit() public {
        address ayse = _ayse("ayse", 10_000e6);
        address burak = _burak("burak", 10_000e6);
        _ask(ayse, 10_000e6, 9850);
        _bid(burak, 10_000e6, 9950);
        _settle();
        uint256 kf = valva.keeperFees(M.SYRUP_USDC, keeper);
        uint256 total = aSyrup.balanceOf(address(valva));
        assertGt(kf, 0);
        assertApproxEqAbs(kf * 5, total, 5, "keeper = 20%");
        vm.prank(keeper);
        valva.claimFee(M.SYRUP_USDC);
        assertApproxEqAbs(aSyrup.balanceOf(keeper), kf, 1);
        valva.claimProtocolFee(M.SYRUP_USDC);
        assertApproxEqAbs(aSyrup.balanceOf(treasury), kf * 4, 6);
    }

    /// T11: onMorphoFlashLoan from anyone but Morpho.
    function test_T11_notMorpho() public {
        vm.expectRevert(Valva.NotMorpho.selector);
        valva.onMorphoFlashLoan(1e6, abi.encode(uint256(1), uint256(0), uint256(1e6)));
    }

    /// T12 / T38: Aave rejects the collateral transfer inside the swap (health factor) -> that pair is
    ///            skipped without any penalty, the others go through.
    function test_T12_T38_aaveFailureNoPenalty() public {
        address a1 = _ayse("a1", 1000e6);
        address a2 = _ayse("a2", 1000e6);
        address b1 = _burak("b1", 1000e6);
        address b2 = _burak("b2", 1000e6);
        _ask(a1, 1000e6, 9850);
        _ask(a2, 1000e6, 9850);
        uint256 d1 = _bid(b1, 1000e6, 9950);
        _bid(b2, 1000e6, 9950);
        // Simulate Aave's HealthFactorLowerThanLiquidationThreshold on b1's aToken transfer.
        vm.mockCallRevert(M.A_SYRUP_USDC, abi.encodeWithSelector(IERC20.transferFrom.selector, b1), bytes("HF"));
        _settle();
        assertTrue(_active(d1), "b1 not punished, order open");
        uint256 filled = (aUsdc.balanceOf(a1) <= 3 ? 1 : 0) + (aUsdc.balanceOf(a2) <= 3 ? 1 : 0);
        assertEq(filled, 1, "exactly one ask filled");
        assertGt(debtUsdc.balanceOf(b1), 0);
        assertLe(debtUsdc.balanceOf(b2), DEBT_DUST);
        assertEq(valva.credits(b1), 0, "no slash");
    }

    // =========================================================================================
    // 22.1 extra rules (T13–T17)
    // =========================================================================================

    /// T13: book full -> a better-priced order still gets in; the worst moves to the waitlist.
    function test_T13_fullBookPricePriority() public {
        for (uint256 i; i < 50; ++i) {
            address a = makeAddr(string.concat("spam", vm.toString(i)));
            vm.deal(a, 10 ether);
            _ask(a, 100e6, 9900);
        }
        assertEq(valva.bookIds(M.SYRUP_USDC, true).length, 50);
        address good = makeAddr("good");
        vm.deal(good, 10 ether);
        uint256 id = _ask(good, 100e6, 9850);
        (,,,,,,, Valva.Loc loc,,,) = valva.orders(id);
        assertEq(uint256(loc), uint256(Valva.Loc.BOOK));
        assertEq(valva.waitIds(M.SYRUP_USDC, true).length, 1);
    }

    /// T14: an order younger than minOrderAge does not join the round.
    function test_T14_minOrderAge() public {
        valva = _deploy(20);
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        vm.roll(block.number + 5);
        vm.expectRevert(Valva.NothingToMatch.selector);
        valva.settle(M.SYRUP_USDC);
        vm.roll(block.number + 20);
        assertGt(valva.settle(M.SYRUP_USDC), 0);
    }

    /// T15: oracle vs reference deviation above 1% for 10+ blocks halts the market (no penalties).
    function test_T15_circuitBreaker() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 askId = _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        syrupFeed.set(int256(oracle.getAssetPrice(M.SYRUP_USDC) * 97 / 100));
        vm.roll(block.number + 1);
        valva.pokeBreaker(M.SYRUP_USDC);
        vm.roll(block.number + 10);
        assertEq(valva.settle(M.SYRUP_USDC), 0, "deferred");
        assertTrue(_active(askId));
        assertEq(valva.credits(ayse) + valva.credits(burak), 0, "nobody slashed");
        // Recovery
        syrupFeed.set(int256(oracle.getAssetPrice(M.SYRUP_USDC)));
        assertGt(valva.settle(M.SYRUP_USDC), 0);
    }

    /// T16: forged callback is rejected.
    function test_T16_fakeCallback() public {
        vm.prank(M.MORPHO);
        vm.expectRevert(Valva.BadCallback.selector);
        valva.onMorphoFlashLoan(1e6, abi.encode(uint256(1), uint256(0), uint256(1e6)));
    }

    /// T17: Aave reserve paused -> round deferred, nobody punished.
    function test_T17_reservePaused() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 askId = _ask(ayse, 1000e6, 9850);
        uint256 bidId = _bid(burak, 1000e6, 9950);
        uint256 cfg = pool.getConfiguration(M.SYRUP_USDC).data | (uint256(1) << 60);
        vm.mockCall(M.POOL, abi.encodeWithSelector(IPool.getConfiguration.selector, M.SYRUP_USDC), abi.encode(cfg));
        assertEq(_settle(), 0);
        assertTrue(_active(askId));
        assertTrue(_active(bidId));
        assertEq(valva.credits(ayse) + valva.credits(burak), 0);
    }

    // =========================================================================================
    // 22.0 receipt hand-over (T18–T24) — critical
    // =========================================================================================

    /// T18: withdrawing before the receipt is in the contract's pocket fails (Aave NotEnoughAvailableUserBalance).
    function test_T18_withdrawWithoutReceipt() public {
        _ayse("ayse", 1000e6);
        vm.prank(address(valva));
        vm.expectRevert();
        pool.withdraw(M.USDC, 1000e6, address(valva));
    }

    /// T19: an attacker cannot move an approver's funds through any entry point.
    function test_T19_attackerCannotPull() public {
        address victim = _ayse("victim", 5000e6);
        vm.prank(victim);
        aUsdc.approve(address(valva), type(uint256).max);
        uint256 before = aUsdc.balanceOf(victim);
        address attacker = makeAddr("attacker");

        vm.startPrank(attacker);
        vm.expectRevert(Valva.NotSelf.selector);
        valva.executePair(1, 0, 1000e6);
        vm.expectRevert(Valva.NotMorpho.selector);
        valva.onMorphoFlashLoan(1000e6, abi.encode(uint256(1), uint256(0), uint256(1000e6)));
        vm.expectRevert(Valva.RoundDone.selector);
        valva.execute(1, 1);
        vm.expectRevert(Valva.NothingToMatch.selector);
        valva.settle(M.SYRUP_USDC);
        vm.stopPrank();
        vm.prank(M.MORPHO);
        vm.expectRevert(Valva.BadCallback.selector);
        valva.onMorphoFlashLoan(1000e6, abi.encode(uint256(1), uint256(0), uint256(1000e6)));

        assertEq(aUsdc.balanceOf(victim), before);
    }

    /// T20: approval of 1,000,000 but an order of 1,000 -> only 1,000 is pulled.
    function test_T20_onlyMatchedAmount() public {
        address ayse = _ayse("ayse", 1_000_000e6);
        address burak = _burak("burak", 5000e6);
        vm.prank(ayse);
        aUsdc.approve(address(valva), 1_000_000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 5000e6, 9950);
        uint256 before = aUsdc.balanceOf(ayse);
        _settle();
        assertApproxEqAbs(before - aUsdc.balanceOf(ayse), 1000e6, 1);
    }

    /// T21: taking the collateral receipt before the debt is repaid fails; the right order works.
    function test_T21_collateralBeforeRepayFails() public {
        address burak = _burak("burak", 100_000e6);
        uint256 all = aSyrup.balanceOf(burak);
        vm.prank(address(valva));
        vm.expectRevert(); // HealthFactorLowerThanLiquidationThreshold
        aSyrup.transferFrom(burak, address(valva), all * 9 / 10);
        address ayse = _ayse("ayse", 100_000e6);
        _ask(ayse, 100_000e6, 9850);
        _bid(burak, 100_000e6, 9950);
        _settle();
        assertLe(debtUsdc.balanceOf(burak), DEBT_DUST);
    }

    /// T22: interest accrues for a while, swap still works with ±1 wei rounding.
    function test_T22_afterInterest() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 2000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        vm.roll(block.number + 5000);
        vm.warp(block.timestamp + 3 hours);
        _settle();
        assertGt(syrup.balanceOf(ayse) + aSyrup.balanceOf(ayse), 0);
        _assertValvaEmpty();
    }

    /// T23: after each round the contract holds nothing but the fee account.
    function test_T23_emptyAfterRounds() public {
        for (uint256 r; r < 3; ++r) {
            address a = _ayse(string.concat("a", vm.toString(r)), 1000e6 * (r + 1));
            address b = _burak(string.concat("b", vm.toString(r)), 1000e6 * (r + 1));
            _ask(a, 1000e6 * (r + 1), 9850);
            _bid(b, 1000e6 * (r + 1), 9950);
            _settle();
            _assertValvaEmpty();
        }
    }

    /// T24: a pair whose Ayşe floor would be breached reverts alone; other pairs are unaffected.
    function test_T24_floorBreachRevertsOnlyThatPair() public {
        ValvaHarness h = new ValvaHarness(
            Valva.Config(M.POOL, M.AAVE_ORACLE, M.MORPHO, M.USDC, treasury, admin, 100e6, type(uint128).max, 1, DEP)
        );
        vm.prank(admin);
        h.addMarket(M.SYRUP_USDC, address(0));
        valva = h;
        (address[] memory ayses,) = _crowd(21, 21, 500e6);
        uint256 roundId = _settle();
        (, uint256 price,, Valva.Pair[] memory pairs) = valva.getRound(roundId);
        // Ayşe of pair 0 now demands more than the round price can pay after fees.
        h.setLimit(pairs[0].askId, uint16(price));
        vm.prank(keeper);
        valva.execute(roundId, 25);
        assertTrue(_active(pairs[0].askId), "breached pair rolled back");
        assertEq(_remaining(pairs[0].askId), 500e6);
        assertGt(syrup.balanceOf(ayses[1]) + aSyrup.balanceOf(ayses[1]) + syrup.balanceOf(ayses[2]), 0);
        _assertValvaEmpty();
    }

    // =========================================================================================
    // 22.2 (T25–T32)
    // =========================================================================================

    /// T25: a filled order can never be drawn again.
    function test_T25_noDoubleFill() public {
        address ayse = _ayse("ayse", 2000e6);
        address burak = _burak("burak", 3000e6);
        uint256 askId = _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        _settle();
        assertFalse(_active(askId));
        vm.prank(ayse);
        aUsdc.approve(address(valva), 1000e6);
        _bid(burak, 1000e6, 9950);
        vm.roll(block.number + 1);
        vm.expectRevert(Valva.NothingToMatch.selector);
        valva.settle(M.SYRUP_USDC);
    }

    /// T26: expired orders don't join rounds and are refunded (not slashed).
    function test_T26_expired() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 askId = _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        vm.warp(deadline + 1);
        assertEq(_settle(), 0);
        assertFalse(_active(askId));
        assertEq(valva.credits(ayse), DEP, "refund");
    }

    /// T27: Burak repays half himself -> swap shrinks, no penalty, contract stays empty.
    function test_T27_debtShrinks() public {
        address ayse = _ayse("ayse", 2000e6);
        address burak = _burak("burak", 2000e6);
        _fund(M.USDC, burak, 1000e6);
        vm.startPrank(burak);
        usdc.approve(M.POOL, 1000e6);
        pool.repay(M.USDC, 1000e6, 2, burak);
        vm.stopPrank();
        uint256 debt = debtUsdc.balanceOf(burak);
        uint256 askId = _ask(ayse, 2000e6, 9850);
        _bid(burak, 2000e6, 9950);
        _settle();
        assertEq(debtUsdc.balanceOf(burak), 0);
        assertEq(_remaining(askId), 2000e6 - debt);
        assertEq(valva.credits(ayse), 0, "no slash");
        _assertValvaEmpty();
    }

    /// T28: the same address on both sides never matches itself.
    function test_T28_noSelfMatch() public {
        address both = _burak("both", 1000e6);
        _fund(M.USDC, both, 1000e6 + 2);
        vm.startPrank(both);
        usdc.approve(M.POOL, 1000e6 + 2);
        pool.supply(M.USDC, 1000e6 + 2, both, 0);
        aUsdc.approve(address(valva), 1000e6);
        vm.stopPrank();
        _ask(both, 1000e6, 9850);
        _bid(both, 1000e6, 9950);
        vm.roll(block.number + 1);
        vm.expectRevert(Valva.NothingToMatch.selector);
        valva.settle(M.SYRUP_USDC);
    }

    /// T29: a participant contract that reverts on receive cannot block the round.
    function test_T29_revertingReceiver() public {
        RevertingUser ru = new RevertingUser();
        vm.deal(address(ru), 10 ether);
        _fund(M.USDC, address(ru), 1000e6 + 2);
        vm.startPrank(address(ru));
        usdc.approve(M.POOL, 1000e6 + 2);
        pool.supply(M.USDC, 1000e6 + 2, address(ru), 0);
        aUsdc.approve(address(valva), 1000e6);
        valva.postAsk{value: DEP}(M.SYRUP_USDC, 1000e6, 9850, deadline);
        vm.stopPrank();
        address ayse = _ayse("ayse", 1000e6);
        _ask(ayse, 1000e6, 9860);
        address burak = _burak("burak", 2000e6);
        _bid(burak, 2000e6, 9950);
        _settle();
        assertGt(syrup.balanceOf(address(ru)) + aSyrup.balanceOf(address(ru)), 0);
        assertGt(syrup.balanceOf(ayse) + aSyrup.balanceOf(ayse), 0);
        // Its MON refund waits in credits; pulling it fails only for itself.
        assertEq(valva.credits(address(ru)), DEP);
    }

    /// T30: after pause, users can still cancel and withdraw their deposit.
    function test_T30_pauseDoesNotLock() public {
        address ayse = _ayse("ayse", 1000e6);
        uint256 id = _ask(ayse, 1000e6, 9850);
        vm.prank(admin);
        valva.setPaused(true);
        vm.prank(ayse);
        vm.expectRevert(Valva.IsPaused.selector);
        valva.postAsk{value: DEP}(M.SYRUP_USDC, 1000e6, 9850, deadline);
        uint256 bal = ayse.balance;
        vm.startPrank(ayse);
        valva.cancelAsk(id);
        valva.withdrawDeposit();
        vm.stopPrank();
        assertEq(ayse.balance, bal + DEP);
    }

    /// T31: callback with altered data is rejected.
    function test_T31_tamperedCallback() public {
        vm.prank(M.MORPHO);
        vm.expectRevert(Valva.BadCallback.selector);
        valva.onMorphoFlashLoan(999e6, abi.encode(uint256(1), uint256(0), uint256(1e6)));
    }

    /// T32 (fuzz): the clearing price never violates anyone's limit.
    function testFuzz_T32_priceWithinLimits(uint256 seed) public {
        ValvaHarness h = new ValvaHarness(
            Valva.Config(M.POOL, M.AAVE_ORACLE, M.MORPHO, M.USDC, treasury, admin, 100e6, type(uint128).max, 1, DEP)
        );
        uint256 na = seed % 12 + 1;
        uint256 nb = (seed >> 8) % 12 + 1;
        Valva.Cand[] memory asks = new Valva.Cand[](na);
        Valva.Cand[] memory bids = new Valva.Cand[](nb);
        for (uint256 i; i < na; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, "a", i)));
            asks[i] = Valva.Cand(uint32(i + 1), address(uint160(1000 + i)), 9500 + r % 1000, 100e6 + (r >> 32) % 10_000e6);
        }
        for (uint256 i; i < nb; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, "b", i)));
            bids[i] = Valva.Cand(uint32(100 + i), address(uint160(2000 + i)), 9500 + r % 1001, 100e6 + (r >> 32) % 10_000e6);
        }
        Valva.Cand[] memory a2 = _copy(asks);
        Valva.Cand[] memory b2 = _copy(bids);
        (uint256 price, Valva.Pair[] memory pairs,) = h.matchPublic(asks, bids);
        for (uint256 i; i < pairs.length; ++i) {
            for (uint256 k; k < na; ++k) if (a2[k].id == pairs[i].askId) assertLe(a2[k].limit, price);
            for (uint256 k; k < nb; ++k) if (b2[k].id == pairs[i].bidId) assertGe(b2[k].limit, price);
        }
    }

    // =========================================================================================
    // 22.4 (T33–T41)
    // =========================================================================================

    /// T33: 6 vs 18 decimals (USDC -> USDe) handled in one place.
    function test_T33_decimals() public view {
        uint256 pU = oracle.getAssetPrice(M.USDC);
        uint256 pE = oracle.getAssetPrice(M.USDE);
        uint256 got = valva.toCollateral(M.USDE, 1000e6, 10_000);
        assertApproxEqRel(got, 1000e18 * pU / pE, 1e9);
        uint256 s = valva.toCollateral(M.SYRUP_USDC, 1000e6, 10_000);
        assertApproxEqRel(s, 1000e6 * pU / oracle.getAssetPrice(M.SYRUP_USDC), 1e12);
    }

    /// T33b: a full swap in the 18-decimal USDe market.
    function test_T33b_usdeMarketSwap() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burakFor("burakE", 1000e6, M.USDE, M.EMODE_USDE);
        vm.prank(burak);
        aUsde.approve(address(valva), type(uint256).max / 2);
        vm.prank(ayse);
        valva.postAsk{value: DEP}(M.USDE, 1000e6, 9850, deadline);
        vm.prank(burak);
        valva.postBid{value: DEP}(M.USDE, 1000e6, 9950, deadline);
        vm.roll(block.number + 1);
        valva.settle(M.USDE);
        assertLe(debtUsdc.balanceOf(burak), DEBT_DUST);
        uint256 got = usde.balanceOf(ayse) + aUsde.balanceOf(ayse);
        assertGe(got, valva.toCollateral(M.USDE, 1000e6, 9850));
        assertGt(got, 900e18);
    }

    /// T34: after the fee Ayşe still receives at least her minimum.
    function test_T34_feeKeepsAyseMin() public {
        address ayse = _ayse("ayse", 5000e6);
        address burak = _burak("burak", 5000e6);
        _ask(ayse, 5000e6, 9900);
        _bid(burak, 5000e6, 9910); // the tightest price that still crosses (gross ask = 9910)
        _settle();
        assertGe(syrup.balanceOf(ayse) + aSyrup.balanceOf(ayse), valva.toCollateral(M.SYRUP_USDC, 5000e6, 9900));
    }

    /// T35: debt that accrued interest is closed exactly.
    function test_T35_fullCloseAfterInterest() public {
        address burak = _burak("burak", 1000e6);
        address ayse = _ayse("ayse", 1100e6);
        vm.warp(block.timestamp + 30 days - 2 hours);
        vm.roll(block.number + 10_000);
        uint256 debt = debtUsdc.balanceOf(burak);
        assertGt(debt, 1000e6);
        deadline = uint40(block.timestamp + 1 days);
        _ask(ayse, 1100e6, 9850);
        _bid(burak, 1100e6, 9950); // more than the debt: swap uses min(order, current debt)
        _settle();
        assertEq(debtUsdc.balanceOf(burak), 0);
    }

    /// T36: an order without approval does not move the price.
    function test_T36_unapprovedDoesNotMovePrice() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        vm.roll(block.number + 1);
        (uint256 p0,,) = valva.quote(M.SYRUP_USDC);
        address ghost = makeAddr("ghost");
        vm.deal(ghost, 10 ether);
        _ask(ghost, 1000e6, 9500); // no aUSDC, no approval
        vm.roll(block.number + 1);
        (uint256 p1,,) = valva.quote(M.SYRUP_USDC);
        assertEq(p1, p0);
        uint256 roundId = _settle();
        (, uint256 price,,) = valva.getRound(roundId);
        assertEq(price, p0);
    }

    /// T37: an order pushed out by better prices comes back when the attacker cancels.
    function test_T37_pushedOutReturns() public {
        address honest = makeAddr("honest");
        vm.deal(honest, 10 ether);
        uint256 hid = _ask(honest, 100e6, 9900);
        address attacker = makeAddr("attacker");
        vm.deal(attacker, 100 ether);
        uint256[] memory ids = new uint256[](50);
        for (uint256 i; i < 50; ++i) ids[i] = _ask(attacker, 100e6, 9800);
        (,,,,,,, Valva.Loc loc,,,) = valva.orders(hid);
        assertEq(uint256(loc), uint256(Valva.Loc.WAIT));
        vm.prank(attacker);
        valva.cancelAsk(ids[0]);
        (,,,,,,, loc,,,) = valva.orders(hid);
        assertEq(uint256(loc), uint256(Valva.Loc.BOOK));
    }

    /// T39: a single-block price deviation does not halt the market.
    function test_T39_oneBlockSpike() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        syrupFeed.set(int256(oracle.getAssetPrice(M.SYRUP_USDC) * 95 / 100));
        vm.roll(block.number + 1);
        valva.pokeBreaker(M.SYRUP_USDC);
        syrupFeed.set(int256(oracle.getAssetPrice(M.SYRUP_USDC)));
        vm.roll(block.number + 1);
        assertGt(valva.settle(M.SYRUP_USDC), 0);
    }

    /// T40: a remainder below 100 USDC closes the order and frees the deposit.
    function test_T40_dustCloses() public {
        address ayse = _ayse("ayse", 1050e6);
        address burak = _burak("burak", 1000e6);
        uint256 askId = _ask(ayse, 1050e6, 9850);
        _bid(burak, 1000e6, 9950);
        _settle();
        assertFalse(_active(askId));
        assertEq(valva.credits(ayse), DEP);
    }

    /// T41: protocol fees can only go to the immutable treasury.
    function test_T41_feesOnlyToTreasury() public {
        address ayse = _ayse("ayse", 10_000e6);
        address burak = _burak("burak", 10_000e6);
        _ask(ayse, 10_000e6, 9850);
        _bid(burak, 10_000e6, 9950);
        _settle();
        address thief = makeAddr("thief");
        vm.prank(thief);
        vm.expectRevert(Valva.NothingToClaim.selector);
        valva.claimFee(M.SYRUP_USDC);
        vm.prank(thief);
        valva.claimProtocolFee(M.SYRUP_USDC);
        assertEq(aSyrup.balanceOf(thief), 0);
        assertGt(aSyrup.balanceOf(treasury), 0);
    }

    // =========================================================================================
    // Misc
    // =========================================================================================

    function test_depositRules() public {
        address a = makeAddr("dep");
        vm.deal(a, 100 ether);
        vm.startPrank(a);
        vm.expectRevert(Valva.WrongDeposit.selector);
        valva.postAsk{value: 0}(M.SYRUP_USDC, 1000e6, 9850, deadline);
        vm.expectRevert(Valva.BadAmount.selector);
        valva.postAsk{value: DEP}(M.SYRUP_USDC, 99e6, 9850, deadline);
        vm.expectRevert(Valva.BadPrice.selector);
        valva.postBid{value: DEP}(M.SYRUP_USDC, 1000e6, 9000, deadline);
        vm.expectRevert(Valva.UnknownMarket.selector);
        valva.postBid{value: DEP}(M.USDC, 1000e6, 9900, deadline);
        assertEq(valva.requiredDeposit(25_000e6), 3 * DEP);
        vm.stopPrank();
    }

    function test_cancelInRoundRejected() public {
        (address[] memory ayses,) = _crowd(21, 21, 500e6);
        uint256 roundId = _settle();
        (,,, Valva.Pair[] memory pairs) = valva.getRound(roundId);
        (address o,,,,,,,,,,) = valva.orders(pairs[0].askId);
        vm.prank(o);
        vm.expectRevert(Valva.OrderInRound.selector);
        valva.cancelAsk(pairs[0].askId);
        ayses;
    }

    function test_gas_onePair() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        _ask(ayse, 1000e6, 9850);
        _bid(burak, 1000e6, 9950);
        vm.roll(block.number + 1);
        uint256 g = gasleft();
        valva.settle(M.SYRUP_USDC);
        emit log_named_uint("settle+execute, 1 pair (gas)", g - gasleft());
    }

    // ---------------------------------------------------------------------------------------

    /// @dev n asks (9800–9950) and m bids (9900–10050) of `amount`, deterministic spread.
    function _crowd(uint256 n, uint256 m, uint256 amount)
        internal
        returns (address[] memory ayses, address[] memory buraks)
    {
        ayses = new address[](n);
        buraks = new address[](m);
        for (uint256 i; i < n; ++i) {
            ayses[i] = _ayse(string.concat("ayse", vm.toString(i)), amount);
            _ask(ayses[i], amount, uint16(9800 + (i * 7) % 90));
        }
        for (uint256 i; i < m; ++i) {
            buraks[i] = _burak(string.concat("burak", vm.toString(i)), amount);
            _bid(buraks[i], amount, uint16(9950 + (i * 11) % 100));
        }
    }

    function _copy(Valva.Cand[] memory c) internal pure returns (Valva.Cand[] memory d) {
        d = new Valva.Cand[](c.length);
        for (uint256 i; i < c.length; ++i) d[i] = Valva.Cand(c[i].id, c[i].owner, c[i].limit, c[i].amount);
    }

    // =========================================================================================
    // Collateral hardening (T42–T44)
    // =========================================================================================

    /// T42: Aave spends 1 wei more allowance than it moves on some aToken transfers. An honest Ayşe who
    ///      approved exactly her order is never slashed across partial fills; she trades a few wei less.
    function test_T42_exactApprovalPartialFillsNoSlash() public {
        address ayse = _ayse("ayse", 900e6); // approves exactly 900e6
        address b1 = _burak("b1", 700e6);
        address b2 = _burak("b2", 200e6);
        uint256 id = _ask(ayse, 900e6, 9850);
        _bid(b1, 700e6, 9950);
        _settle();
        _bid(b2, 200e6, 9950);
        vm.roll(block.number + 1);
        vm.prank(keeper);
        valva.settle(M.SYRUP_USDC);
        assertFalse(_active(id), "ask done");
        // Closed orders get their own deposit back; a slash would have paid someone else on top.
        assertEq(valva.credits(b1), valva.requiredDeposit(700e6), "b1 only own deposit");
        assertEq(valva.credits(b2), valva.requiredDeposit(200e6), "b2 only own deposit");
        assertGt(valva.credits(ayse), 0, "ayse deposit refunded, not slashed");
        assertLe(debtUsdc.balanceOf(b2), DEBT_DUST, "b2 closed");
        assertLe(aUsdc.balanceOf(ayse), 4, "ayse fully out");
    }

    /// T43: Ayşe always receives the collateral asset itself. If that reserve has no cash, the pair is
    ///      skipped without penalty and both orders stay for a later round.
    function test_T43_noCashNoReceiptSkipsPair() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 a = _ask(ayse, 1000e6, 9850);
        uint256 b = _bid(burak, 1000e6, 9950);
        vm.mockCall(M.SYRUP_USDC, abi.encodeWithSelector(IERC20.balanceOf.selector, M.A_SYRUP_USDC), abi.encode(uint256(0)));
        _settle();
        assertTrue(_active(a) && _active(b), "both orders stay");
        assertGt(debtUsdc.balanceOf(burak), 999e6, "nothing swapped");
        assertEq(aSyrup.balanceOf(ayse), 0, "no receipt handed out");
        assertEq(valva.credits(ayse) + valva.credits(burak) + valva.credits(treasury), 0, "no penalty");
        vm.clearMockedCalls();
        _settle();
        assertLe(debtUsdc.balanceOf(burak), DEBT_DUST, "swapped once cash is back");
        assertGt(syrup.balanceOf(ayse), 0, "ayse got syrupUSDC itself");
    }

    /// T44: a liquidatable Burak cannot release collateral on a partial fill. His bid leaves the book
    ///      without penalty instead of taking the best slot every round; Ayşe's order stays.
    function test_T44_liquidatableBidClosesNoPenalty() public {
        address ayse = _ayse("ayse", 500e6);
        address burak = _burak("burak", 1000e6);
        uint256 a = _ask(ayse, 500e6, 9850);
        uint256 b = _bid(burak, 1000e6, 9950);
        uint256 p = oracle.getAssetPrice(M.SYRUP_USDC);
        vm.mockCall(M.AAVE_ORACLE, abi.encodeWithSelector(IAaveOracle.getAssetPrice.selector, M.SYRUP_USDC), abi.encode(p * 78 / 100));
        (,,,,, uint256 hf) = pool.getUserAccountData(burak);
        assertLt(hf, 1e18, "setup: burak liquidatable");
        _settle();
        assertFalse(_active(b), "bid closed");
        assertTrue(_active(a), "ask stays");
        assertEq(valva.credits(ayse) + valva.credits(treasury), 0, "no slash");
        assertGt(valva.credits(burak), 0, "burak deposit refunded");
        assertGt(debtUsdc.balanceOf(burak), 999e6, "nothing swapped");
    }

    /// T45: one 1.000 aUSDC cannot back two asks in two markets. The pre-check compares the owner's
    ///      balance with all open asks, so the double-booked ask leaves before any price is computed.
    function test_T45_noDoubleBookingAcrossMarkets() public {
        address ayse = _ayse("ayse", 1000e6);
        vm.prank(ayse);
        aUsdc.approve(address(valva), 2000e6);
        uint256 s1 = _ask(ayse, 1000e6, 9850);
        uint256 dep = valva.requiredDeposit(1000e6);
        vm.prank(ayse);
        uint256 e1 = valva.postAsk{value: dep}(M.USDE, 1000e6, 9850, deadline);
        assertEq(valva.askOpen(ayse), 2000e6);
        address burak = _burak("burak", 1000e6);
        _bid(burak, 1000e6, 9950);
        _settle();
        assertFalse(_active(s1), "over-committed ask removed before pricing");
        assertGt(debtUsdc.balanceOf(burak), 999e6, "it never traded");
        assertEq(valva.credits(burak), dep, "the slashed deposit went to the injured bid");
        assertTrue(_active(e1), "the remaining ask is fully backed again");
        assertEq(valva.askOpen(ayse), 1000e6);
    }

    /// T46: Morpho holds less idle USDC than the pair needs. The pair fills up to that liquidity instead of
    ///      failing; the rest stays on the book and fills when liquidity is back.
    function test_T46_morphoLiquidityCapsPair() public {
        address ayse = _ayse("ayse", 1000e6);
        address burak = _burak("burak", 1000e6);
        uint256 a = _ask(ayse, 1000e6, 9850);
        uint256 b = _bid(burak, 1000e6, 9950);
        vm.mockCall(M.USDC, abi.encodeWithSelector(IERC20.balanceOf.selector, M.MORPHO), abi.encode(uint256(300e6)));
        _settle();
        assertApproxEqAbs(debtUsdc.balanceOf(burak), 700e6, DEBT_DUST, "300 USDC closed");
        assertTrue(_active(a) && _active(b), "rest waits");
        assertEq(valva.credits(ayse) + valva.credits(burak) + valva.credits(treasury), 0, "no penalty");
        vm.clearMockedCalls();
        _settle();
        // Interest accrued between the two rounds adds a few wei above the 700 left on the bid.
        assertLe(debtUsdc.balanceOf(burak), 10, "rest filled");
    }
}
