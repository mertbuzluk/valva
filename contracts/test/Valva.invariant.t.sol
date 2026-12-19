// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ValvaBase} from "./utils/ValvaBase.sol";
import {Valva} from "../src/Valva.sol";
import {MonadAddresses as M} from "../src/Addresses.sol";
import {IAToken} from "../src/interfaces/IAToken.sol";

/// @notice Random sequences of user / keeper actions against the real Aave on the fork.
contract Handler is Test {
    Valva public valva;
    address[] public ayses;
    address[] public buraks;
    address public keeper = makeAddr("inv-keeper");

    uint256[] public ids;
    // ghosts
    bool public limitViolated; // I2
    bool public overFilled; // I3
    bool public valueBroken; // I4
    bool public cancelBlocked; // I5
    mapping(uint256 => uint256) public filled;
    uint256 public pairsExecuted;

    bytes32 constant PAIR_EXECUTED = keccak256("PairExecuted(uint256,uint256,uint256,uint256,uint256)");

    constructor(Valva v, address[] memory a, address[] memory b) {
        valva = v;
        ayses = a;
        buraks = b;
        vm.deal(keeper, 10 ether);
    }

    function postAsk(uint256 who, uint256 amt, uint256 bps) external {
        address a = ayses[who % ayses.length];
        amt = bound(amt, 100e6, 2000e6);
        bps = bound(bps, 9490, 10_000);
        uint256 dep = valva.requiredDeposit(amt);
        vm.prank(a);
        try valva.postAsk{value: dep}(M.SYRUP_USDC, uint128(amt), uint16(bps), uint40(block.timestamp + 1 days)) returns (
            uint256 id
        ) {
            ids.push(id);
        } catch {}
    }

    function postBid(uint256 who, uint256 amt, uint256 bps) external {
        address b = buraks[who % buraks.length];
        amt = bound(amt, 100e6, 2000e6);
        bps = bound(bps, 9500, 10_500);
        uint256 dep = valva.requiredDeposit(amt);
        vm.prank(b);
        try valva.postBid{value: dep}(M.SYRUP_USDC, uint128(amt), uint16(bps), uint40(block.timestamp + 1 days)) returns (
            uint256 id
        ) {
            ids.push(id);
        } catch {}
    }

    function cancel(uint256 k) external {
        if (ids.length == 0) return;
        uint256 id = ids[k % ids.length];
        (address owner,,,,, bool isAsk, bool active,, uint16 pending,,) = valva.orders(id);
        if (!active || pending != 0) return;
        try this.doCancel(owner, id, isAsk) {}
        catch {
            cancelBlocked = true;
        }
        uint256 c = valva.credits(owner);
        if (c > 0) {
            vm.prank(owner);
            try valva.withdrawDeposit() {} catch { cancelBlocked = true; }
        }
    }

    function doCancel(address owner, uint256 id, bool isAsk) external {
        vm.prank(owner);
        if (isAsk) valva.cancelAsk(id);
        else valva.cancelBid(id);
    }

    function toggleApproval(uint256 who, bool ask) external {
        address u = ask ? ayses[who % ayses.length] : buraks[who % buraks.length];
        IERC20 t = IERC20(ask ? M.A_USDC : M.A_SYRUP_USDC);
        uint256 cur = t.allowance(u, address(valva));
        vm.prank(u);
        t.approve(address(valva), cur == 0 ? type(uint256).max / 2 : 0);
    }

    function settle() external {
        vm.roll(block.number + 1);
        uint256 feeBefore = IERC20(M.A_SYRUP_USDC).balanceOf(address(valva));
        vm.recordLogs();
        vm.prank(keeper);
        try valva.settle(M.SYRUP_USDC) returns (uint256 roundId) {
            if (roundId != 0) {
                (,, uint256 next, Valva.Pair[] memory pairs) = valva.getRound(roundId);
                while (next < pairs.length) {
                    vm.prank(keeper);
                    valva.execute(roundId, 20);
                    (,, next,) = valva.getRound(roundId);
                }
                _audit(roundId);
            }
        } catch {}
        uint256 feeAfter = IERC20(M.A_SYRUP_USDC).balanceOf(address(valva));
        if (feeAfter + 2 < feeBefore) valueBroken = true;
    }

    function _audit(uint256 roundId) internal {
        (, uint256 price,,) = valva.getRound(roundId);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(valva) || logs[i].topics[0] != PAIR_EXECUTED) continue;
            (uint256 askId, uint256 bidId, uint256 amount, uint256 toAyse) =
                abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
            pairsExecuted++;
            (,, uint128 askAmt,, uint16 minBps,,,,,,) = valva.orders(askId);
            (,, uint128 bidAmt,, uint16 maxBps,,,,,,) = valva.orders(bidId);
            // I2: Ayşe net >= her floor; Burak's price <= his cap.
            if (toAyse < valva.toCollateral(M.SYRUP_USDC, amount, minBps)) limitViolated = true;
            if (price > maxBps) limitViolated = true;
            // I4: collateral out of Burak = toAyse + fee, fee <= 0.1% (+1 wei rounding).
            uint256 col = valva.toCollateral(M.SYRUP_USDC, amount, price);
            if (toAyse > col || col - toAyse > col * 10 / 10_000 + 2) valueBroken = true;
            filled[askId] += amount;
            filled[bidId] += amount;
            if (filled[askId] > askAmt || filled[bidId] > bidAmt) overFilled = true; // I3
        }
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }
}

/// @notice I1–I6 (spec 22.4). Run against the fork like the other tests.
contract ValvaInvariantTest is ValvaBase {
    Handler internal handler;
    address internal bystander;
    uint256 internal byScaledA;
    uint256 internal byScaledS;
    uint256 internal byScaledD;

    function setUp() public override {
        super.setUp();
        address[] memory a = new address[](4);
        address[] memory b = new address[](4);
        for (uint256 i; i < 4; ++i) {
            a[i] = _ayse(string.concat("ia", vm.toString(i)), 6000e6);
            b[i] = _burak(string.concat("ib", vm.toString(i)), 6000e6);
            vm.prank(a[i]);
            aUsdc.approve(address(valva), type(uint256).max / 2);
        }
        // I6: someone who approved everything but never posts.
        bystander = _burak("bystander", 3000e6);
        _fund(M.USDC, bystander, 3000e6);
        vm.startPrank(bystander);
        usdc.approve(M.POOL, 3000e6);
        pool.supply(M.USDC, 3000e6, bystander, 0);
        aUsdc.approve(address(valva), type(uint256).max);
        vm.stopPrank();
        byScaledA = IAToken(M.A_USDC).scaledBalanceOf(bystander);
        byScaledS = IAToken(M.A_SYRUP_USDC).scaledBalanceOf(bystander);
        byScaledD = IAToken(M.VAR_DEBT_USDC).scaledBalanceOf(bystander);

        handler = new Handler(valva, a, b);
        vm.deal(address(handler), 1000 ether);
        for (uint256 i; i < 4; ++i) {
            vm.deal(a[i], 1000 ether);
            vm.deal(b[i], 1000 ether);
        }
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](5);
        sel[0] = Handler.postAsk.selector;
        sel[1] = Handler.postBid.selector;
        sel[2] = Handler.cancel.selector;
        sel[3] = Handler.toggleApproval.selector;
        sel[4] = Handler.settle.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel}));
    }

    /// I1: the contract never keeps USDC, aUSDC or loose collateral (fee account aside).
    function invariant_I1_noFundsLeft() public view {
        assertEq(usdc.balanceOf(address(valva)), 0);
        assertLe(aUsdc.balanceOf(address(valva)), 1);
        assertEq(syrup.balanceOf(address(valva)), 0);
    }

    /// I2: nobody trades worse than their own limit.
    function invariant_I2_limits() public view {
        assertFalse(handler.limitViolated());
    }

    /// I3: no order is filled beyond its amount.
    function invariant_I3_noOverfill() public view {
        assertFalse(handler.overFilled());
    }

    /// I4: value is conserved: collateral in = to Ayşe + fee.
    function invariant_I4_conservation() public view {
        assertFalse(handler.valueBroken());
    }

    /// I5: users can always cancel and pull their deposit.
    function invariant_I5_alwaysExit() public view {
        assertFalse(handler.cancelBlocked());
    }

    /// I6: an unmatched user's balances never change.
    function invariant_I6_bystanderUntouched() public view {
        assertEq(IAToken(M.A_USDC).scaledBalanceOf(bystander), byScaledA);
        assertEq(IAToken(M.A_SYRUP_USDC).scaledBalanceOf(bystander), byScaledS);
        assertEq(IAToken(M.VAR_DEBT_USDC).scaledBalanceOf(bystander), byScaledD);
    }
}
