// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title ValvaCash — the cash door next to Valva.
/// @notice Valva swaps Ayşe's stuck aUSDC for a borrower's collateral (syrupUSDC / USDe). Some investors need
///         USDC now, not another asset. Here anyone holding USDC posts a standing bid ("I buy aUSDC at 99.2%"),
///         and Ayşe sells into the best bid instantly, in one transaction:
///           aUSDC  Ayşe  -> buyer      (the buyer now owns the Aave claim, earns the crisis rate, and is
///                                       paid at par once the pool has cash again)
///           USDC   buyer -> Ayşe       (minus 0.1% fee)
///           USDC   buyer -> treasury   (the fee)
///         No custody: both sides only approve; nothing stays in this contract. No oracle: aUSDC is 1:1 USDC
///         inside Aave, so the price is simply a share of face value. Bids are immutable except cancel, and
///         the seller passes her own minimum price, so a bid can't be changed under her.
contract ValvaCash is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint256 public constant FEE_BPS = 10; // 0.1%, same as Valva
    uint256 public constant MIN_PRICE_BPS = 9_000; // a fire sale below 90% is not what this door is for
    uint256 public constant MAX_TTL = 30 days;

    IERC20 public immutable usdc;
    IERC20 public immutable aUsdc;
    address public immutable treasury;
    uint256 public immutable minOrder;

    struct Bid {
        address buyer;
        uint128 remaining; // aUSDC (= USDC face value, 6 decimals) still wanted
        uint16 priceBps; // USDC paid per aUSDC, in bps of face value
        uint40 deadline;
    }

    Bid[] public bids;

    event BidPosted(uint256 indexed id, address indexed buyer, uint256 amount, uint256 priceBps, uint256 deadline);
    event BidCancelled(uint256 indexed id);
    event Sold(uint256 indexed id, address indexed seller, address indexed buyer, uint256 amount, uint256 toSeller, uint256 fee);

    error BadPrice();
    error BadAmount();
    error BadDeadline();
    error NotBuyer();
    error BidClosed();
    error PriceMoved();
    error ShortReceived();

    constructor(address usdc_, address aUsdc_, address treasury_, uint256 minOrder_) {
        if (usdc_ == address(0) || aUsdc_ == address(0) || treasury_ == address(0) || minOrder_ == 0) revert BadAmount();
        usdc = IERC20(usdc_);
        aUsdc = IERC20(aUsdc_);
        treasury = treasury_;
        minOrder = minOrder_;
    }

    /// @notice Buyer offers to buy up to `amount` aUSDC at `priceBps` of face value. The buyer keeps the USDC
    ///         and only approves this contract; a sale pulls exactly the sold share.
    function postBid(uint128 amount, uint16 priceBps, uint40 deadline) external returns (uint256 id) {
        if (priceBps < MIN_PRICE_BPS || priceBps > BPS) revert BadPrice();
        if (amount < minOrder) revert BadAmount();
        if (deadline <= block.timestamp || deadline > block.timestamp + MAX_TTL) revert BadDeadline();
        id = bids.length;
        bids.push(Bid(msg.sender, amount, priceBps, deadline));
        emit BidPosted(id, msg.sender, amount, priceBps, deadline);
    }

    function cancelBid(uint256 id) external {
        Bid storage b = bids[id];
        if (b.buyer != msg.sender) revert NotBuyer();
        b.remaining = 0;
        emit BidCancelled(id);
    }

    /// @notice Ayşe sells `amount` aUSDC into bid `id` and receives USDC in the same transaction.
    /// @param minPriceBps the lowest price she accepts (protects against picking a stale bid).
    function sell(uint256 id, uint256 amount, uint16 minPriceBps) external nonReentrant returns (uint256 toSeller) {
        Bid storage b = bids[id];
        if (b.remaining == 0 || block.timestamp > b.deadline) revert BidClosed();
        if (amount == 0 || amount > b.remaining) revert BadAmount();
        if (b.priceBps < minPriceBps) revert PriceMoved();
        address buyer = b.buyer;
        if (buyer == msg.sender) revert BadAmount();
        b.remaining -= uint128(amount); // effects first

        (uint256 gross, uint256 fee) = _quote(amount, b.priceBps);
        toSeller = gross - fee;

        // 1. The Aave claim moves to the buyer (Aave checks the seller's health factor if aUSDC backs a loan).
        uint256 before = aUsdc.balanceOf(buyer);
        aUsdc.safeTransferFrom(msg.sender, buyer, amount);
        if (aUsdc.balanceOf(buyer) - before + 1 < amount) revert ShortReceived(); // ±1 wei Aave rounding

        // 2. Cash from the buyer: to the seller and the fee straight to the immutable treasury.
        usdc.safeTransferFrom(buyer, msg.sender, toSeller);
        if (fee > 0) usdc.safeTransferFrom(buyer, treasury, fee);

        emit Sold(id, msg.sender, buyer, amount, toSeller, fee);
    }

    // ---------------------------------------------------------------------------------------------
    // Views for the interface
    // ---------------------------------------------------------------------------------------------

    function bidCount() external view returns (uint256) {
        return bids.length;
    }

    /// @notice USDC the seller receives for `amount` at `priceBps`, and the fee (rounded up, protocol side).
    function quote(uint256 amount, uint16 priceBps) external pure returns (uint256 toSeller, uint256 fee) {
        uint256 gross;
        (gross, fee) = _quote(amount, priceBps);
        toSeller = gross - fee;
    }

    /// @notice How much aUSDC bid `id` can really take right now: bounded by the buyer's live USDC
    ///         balance and allowance, so the interface never routes Ayşe into a bid that would revert.
    function available(uint256 id) public view returns (uint256) {
        Bid storage b = bids[id];
        if (b.remaining == 0 || block.timestamp > b.deadline) return 0;
        uint256 cash = Math.min(usdc.balanceOf(b.buyer), usdc.allowance(b.buyer, address(this)));
        // aUSDC that `cash` can pay for at this price (gross = amount * price / BPS).
        uint256 byCash = cash * BPS / b.priceBps;
        return Math.min(b.remaining, byCash);
    }

    /// @notice Best live bid for selling at least `amount` (0 = any size). Returns (id, priceBps, available);
    ///         priceBps == 0 means no bid. Scans the newest `scan` bids to stay bounded.
    function bestBid(uint256 amount, uint256 scan) external view returns (uint256 id, uint256 priceBps, uint256 avail) {
        uint256 n = bids.length;
        uint256 stop = n > scan ? n - scan : 0;
        for (uint256 i = n; i > stop; --i) {
            uint256 a = available(i - 1);
            if (a == 0 || a < amount) continue;
            uint256 p = bids[i - 1].priceBps;
            if (p > priceBps) (id, priceBps, avail) = (i - 1, p, a);
        }
    }

    function _quote(uint256 amount, uint256 priceBps) internal pure returns (uint256 gross, uint256 fee) {
        gross = amount * priceBps / BPS; // rounds down: the buyer never pays above his price
        fee = Math.mulDiv(gross, FEE_BPS, BPS, Math.Rounding.Ceil);
    }
}
