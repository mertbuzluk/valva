// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ValvaBase} from "./utils/ValvaBase.sol";
import {ValvaCash} from "../src/ValvaCash.sol";
import {MonadAddresses as M} from "../src/Addresses.sol";

/// @notice ValvaCash on a live Monad mainnet fork: real USDC and real Aave aUSDC, no mocks.
contract ValvaCashForkTest is ValvaBase {
    ValvaCash internal cash;
    uint40 internal until;

    function setUp() public override {
        super.setUp();
        cash = new ValvaCash(M.USDC, M.A_USDC, treasury, 100e6);
        until = uint40(block.timestamp + 1 days);
    }

    function _buyer(string memory name, uint256 usdcAmount, uint128 want, uint16 priceBps) internal returns (address b, uint256 id) {
        b = makeAddr(name);
        _fund(M.USDC, b, usdcAmount);
        vm.startPrank(b);
        usdc.approve(address(cash), usdcAmount);
        id = cash.postBid(want, priceBps, until);
        vm.stopPrank();
    }

    function _sellerFor(address a, uint256 amount) internal {
        vm.prank(a);
        aUsdc.approve(address(cash), amount + amount / 100_000 + 10);
    }

    /// C1: with the pool 100% utilised (normal withdraw impossible), Ayşe still gets USDC in one tx.
    function test_C1_cashExitAtFullUtilisation() public {
        address ayse = _ayse("ayse", 1000e6);
        _squeeze(); // after Ayşe's supply, so her own deposit is lent out too
        vm.prank(ayse);
        vm.expectRevert();
        pool.withdraw(M.USDC, 1000e6, ayse);

        (address buyer, uint256 id) = _buyer("buyer", 2000e6, 2000e6, 9920);
        _sellerFor(ayse, 1000e6);
        uint256 tBefore = usdc.balanceOf(treasury);
        vm.prank(ayse);
        uint256 got = cash.sell(id, 1000e6, 9900);

        (uint256 q, uint256 fee) = cash.quote(1000e6, 9920);
        assertEq(got, q);
        assertEq(usdc.balanceOf(ayse), q, "ayse has USDC now");
        assertEq(q, 992e6 - fee);
        assertEq(usdc.balanceOf(treasury) - tBefore, fee, "fee to treasury");
        assertApproxEqAbs(aUsdc.balanceOf(buyer), 1000e6, 1, "buyer holds the Aave claim");
        assertEq(usdc.balanceOf(address(cash)) + aUsdc.balanceOf(address(cash)), 0, "nothing stays");
        (, uint128 rem,,) = cash.bids(id);
        assertEq(rem, 1000e6);
    }

    /// C2: a bid can't be worse than the seller's own minimum.
    function test_C2_minPriceProtects() public {
        address ayse = _ayse("ayse", 1000e6);
        (, uint256 id) = _buyer("buyer", 1000e6, 1000e6, 9800);
        _sellerFor(ayse, 1000e6);
        vm.prank(ayse);
        vm.expectRevert(ValvaCash.PriceMoved.selector);
        cash.sell(id, 1000e6, 9900);
    }

    /// C3: a buyer who pulled his USDC approval shows 0 available; selling into it just reverts, nothing moves.
    function test_C3_revokedBuyerIsSkipped() public {
        address ayse = _ayse("ayse", 1000e6);
        (address bad, uint256 badId) = _buyer("bad", 1000e6, 1000e6, 9990);
        (, uint256 goodId) = _buyer("good", 1000e6, 1000e6, 9900);
        vm.prank(bad);
        usdc.approve(address(cash), 0);
        assertEq(cash.available(badId), 0);
        (uint256 best, uint256 p,) = cash.bestBid(1000e6, 50);
        assertEq(best, goodId);
        assertEq(p, 9900);
        _sellerFor(ayse, 1000e6);
        uint256 aBefore = aUsdc.balanceOf(ayse);
        vm.prank(ayse);
        vm.expectRevert();
        cash.sell(badId, 1000e6, 9000);
        assertEq(aUsdc.balanceOf(ayse), aBefore, "nothing moved");
    }

    /// C4: partial sells, over-size, cancel, expiry, self-sale.
    function test_C4_bidLifecycle() public {
        address ayse = _ayse("ayse", 1000e6);
        (address buyer, uint256 id) = _buyer("buyer", 1000e6, 600e6, 9950);
        _sellerFor(ayse, 1000e6);
        vm.startPrank(ayse);
        vm.expectRevert(ValvaCash.BadAmount.selector);
        cash.sell(id, 700e6, 9900);
        cash.sell(id, 400e6, 9900);
        vm.stopPrank();
        (, uint128 rem,,) = cash.bids(id);
        assertEq(rem, 200e6);
        vm.prank(buyer);
        vm.expectRevert(ValvaCash.BadAmount.selector);
        cash.sell(id, 100e6, 9000); // buyer can't sell to himself
        vm.warp(block.timestamp + 2 days);
        vm.prank(ayse);
        vm.expectRevert(ValvaCash.BidClosed.selector);
        cash.sell(id, 100e6, 9000);
        assertEq(cash.available(id), 0);
        vm.prank(ayse);
        vm.expectRevert(ValvaCash.NotBuyer.selector);
        cash.cancelBid(id);
        vm.prank(buyer);
        cash.cancelBid(id);
        (, rem,,) = cash.bids(id);
        assertEq(rem, 0);
    }

    /// C5: bid bounds.
    function test_C5_bidBounds() public {
        address b = makeAddr("b");
        vm.startPrank(b);
        vm.expectRevert(ValvaCash.BadPrice.selector);
        cash.postBid(1000e6, 8999, until);
        vm.expectRevert(ValvaCash.BadPrice.selector);
        cash.postBid(1000e6, 10_001, until);
        vm.expectRevert(ValvaCash.BadAmount.selector);
        cash.postBid(99e6, 9900, until);
        vm.expectRevert(ValvaCash.BadDeadline.selector);
        cash.postBid(1000e6, 9900, uint40(block.timestamp + 31 days));
        vm.stopPrank();
    }

    /// C6 (fuzz): the seller always gets exactly price * amount minus a 0.1% fee, never more than the buyer's price.
    function testFuzz_C6_payout(uint256 amount, uint16 priceBps) public view {
        amount = bound(amount, 1, 1e15);
        priceBps = uint16(bound(priceBps, 9000, 10_000));
        (uint256 toSeller, uint256 fee) = cash.quote(amount, priceBps);
        uint256 gross = amount * priceBps / 10_000;
        assertEq(toSeller + fee, gross);
        assertLe(gross, amount);
        assertGe(fee * 1000, gross); // fee >= 0.1% (rounded up)
    }
}
