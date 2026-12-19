// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IPool} from "./interfaces/IPool.sol";
import {IAaveOracle, IPriceFeed} from "./interfaces/IAaveOracle.sol";
import {IMorpho, IMorphoFlashLoanCallback} from "./interfaces/IMorpho.sol";

/// @title Valva — exit market for locked Aave lending positions on Monad
/// @notice Matches suppliers who cannot withdraw (asks, "Ayşe") with borrowers who want to close their
///         USDC debt (bids, "Burak"). Every round clears at one price. Each matched pair is swapped
///         atomically inside a fee-free Morpho flash loan:
///           repay Burak's debt -> pull Burak's aCollateral -> collateral to Ayşe
///           -> pull Ayşe's aUSDC -> withdraw USDC -> repay flash loan.
///         The pool's idle cash is never touched. Nobody's funds are escrowed: participants only approve.
/// @dev    Security rules follow spec sections 22.0–22.4. `from` and `amount` of every transferFrom are
///         read from the order book, never from call arguments.
contract Valva is IMorphoFlashLoanCallback, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------------------------------

    uint256 public constant BPS = 10_000;
    /// @notice Protocol fee, taken from the collateral leg (0.1%).
    uint256 public constant FEE_BPS = 10;
    /// @notice Share of the fee paid to whoever runs the round (20%).
    uint256 public constant KEEPER_SHARE_BPS = 2_000;
    /// @notice Orders per side that take part in a round (book). 50 + 50 = MAX_ORDERS_PER_MARKET.
    uint256 public constant MAX_BOOK = 50;
    uint256 public constant MAX_ORDERS_PER_MARKET = 2 * MAX_BOOK;
    /// @notice Orders per side parked in the waitlist when pushed out by better prices (S5).
    uint256 public constant MAX_WAIT = 50;
    /// @notice Rounds with up to this many pairs are settled and executed in the same transaction (22.1).
    uint256 public constant INLINE_PAIRS = 20;
    /// @notice Upper bound for one execute() batch (gas, K8).
    uint256 public constant MAX_PAIRS_PER_CALL = 25;
    /// @notice Price can never be more than 5% below the oracle value (22.2 #4); upper sanity bound 5% above.
    uint256 public constant MIN_PRICE_BPS = 9_500;
    uint256 public constant MAX_PRICE_BPS = 10_500;
    /// @notice Circuit breaker: oracle vs reference deviation threshold and how long it must persist (S7).
    uint256 public constant BREAKER_DEVIATION_BPS = 100;
    uint256 public constant BREAKER_BLOCKS = 10;
    /// @notice Deposit tier table (S10): one extra base deposit for every full 10,000 USDC of order size.
    uint256 public constant DEPOSIT_TIER_USDC = 10_000e6;
    /// @notice Longest allowed order lifetime (22.2 #2).
    uint256 public constant MAX_ORDER_TTL = 30 days;

    // Aave reserve configuration bits.
    uint256 private constant ACTIVE_BIT = 56;
    uint256 private constant PAUSED_BIT = 60;

    uint256 private constant VARIABLE_RATE = 2;

    // Transient storage slots (EIP-1153, verified on Monad in K10).
    // keccak256("valva.flash.expected") - 1 etc.
    bytes32 private constant T_EXPECTED = 0x5d1c8b6d1b0e2b1f0b0b8d6c4f9b3a8e7f2c1d0a9b8c7d6e5f4a3b2c1d0e9f80;
    bytes32 private constant T_KEEPER = 0x5d1c8b6d1b0e2b1f0b0b8d6c4f9b3a8e7f2c1d0a9b8c7d6e5f4a3b2c1d0e9f81;
    bytes32 private constant T_TO_AYSE = 0x5d1c8b6d1b0e2b1f0b0b8d6c4f9b3a8e7f2c1d0a9b8c7d6e5f4a3b2c1d0e9f82;

    // ------------------------------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------------------------------

    enum Loc {
        NONE,
        BOOK,
        WAIT
    }

    /// @dev One struct for both sides. For asks `limitBps` is minBps (net to Ayşe), for bids maxBps.
    struct Order {
        address owner;
        address market;
        uint128 amount; // original USDC amount (6 decimals)
        uint128 remaining; // still to be filled
        uint16 limitBps;
        bool isAsk;
        bool active;
        Loc loc;
        uint16 pending; // pairs of an unfinished round that reference this order
        uint40 deadline;
        uint64 postBlock;
    }

    struct Pair {
        uint32 askId;
        uint32 bidId;
        uint128 amount;
    }

    struct Round {
        address market;
        uint16 priceBps; // what Burak pays; Ayşe receives price minus fee
        uint32 nextPair;
        Pair[] pairs;
    }

    struct Market {
        bool listed;
        uint8 decimals;
        address aToken;
        address refFeed; // optional second price source for the circuit breaker
        uint64 deviationSince; // block where the current deviation started (0 = none)
    }

    // Matching scratch space.
    struct Cand {
        uint32 id;
        address owner;
        uint256 limit; // gross bps limit (ask: minBps grossed up by the fee; bid: maxBps)
        uint256 amount; // eligible amount
    }

    // ------------------------------------------------------------------------------------------
    // Immutable configuration (22.1 "Yönetici yetkisi", S11)
    // ------------------------------------------------------------------------------------------

    IPool public immutable pool;
    IAaveOracle public immutable oracle;
    IMorpho public immutable morpho;
    IERC20 public immutable usdc;
    IERC20 public immutable aUsdc;
    IERC20 public immutable debtUsdc;
    address public immutable treasury;
    address public immutable owner;
    uint256 public immutable minOrder;
    uint256 public immutable maxOrder;
    uint256 public immutable minOrderAge;

    // ------------------------------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------------------------------

    uint256 public depositBase;
    bool public paused;

    uint256 public nextOrderId = 1;
    uint256 public nextRoundId = 1;

    mapping(uint256 => Order) public orders;
    /// @notice MON deposit locked per order id.
    mapping(uint256 => uint256) public deposits;
    /// @notice MON that an address can pull with withdrawDeposit() (refunds and slashes, 22.2 #6).
    mapping(address => uint256) public credits;
    /// @notice Sum of an address's active ask remainders across all markets. The pre-check compares the
    ///         owner's aUSDC balance and allowance against this total, so one 1.000 aUSDC cannot back two asks.
    mapping(address => uint256) public askOpen;

    mapping(address => Market) public markets;
    address[] public marketList;

    // market => isAsk => ids
    mapping(address => mapping(bool => uint256[])) internal _book;
    mapping(address => mapping(bool => uint256[])) internal _wait;
    mapping(uint256 => uint256) internal _pos; // index + 1 inside its current list

    mapping(uint256 => Round) internal _rounds;
    mapping(address => uint256) public activeRound;

    /// @notice Keeper fee balances in aCollateral, market => keeper => amount.
    mapping(address => mapping(address => uint256)) public keeperFees;
    mapping(address => uint256) public totalKeeperFees;

    // ------------------------------------------------------------------------------------------
    // Events (8.7)
    // ------------------------------------------------------------------------------------------

    event MarketAdded(address indexed market, address aToken, address refFeed);
    event AskPosted(uint256 indexed id, address indexed owner, address indexed market, uint256 amount, uint256 minBps, uint256 deadline);
    event BidPosted(uint256 indexed id, address indexed owner, address indexed market, uint256 amount, uint256 maxBps, uint256 deadline);
    event OrderCancelled(uint256 indexed id);
    event OrderClosed(uint256 indexed id, uint8 reason);
    event OrderInvalidated(uint256 indexed id, bool isAsk, uint8 reason, address slashedTo);
    event OrderMoved(uint256 indexed id, bool toBook);
    event RoundSettled(uint256 indexed roundId, address indexed market, uint256 priceBps, uint256 pairCount, uint256 volume);
    event RoundDeferred(address indexed market, uint8 reason);
    event PairExecuted(uint256 indexed roundId, uint256 askId, uint256 bidId, uint256 amount, uint256 toAyse);
    event PairFailed(uint256 indexed roundId, uint256 pairIndex, address blamed);
    event RoundFinished(uint256 indexed roundId);
    event DepositWithdrawn(address indexed user, uint256 amount);
    event FeeClaimed(address indexed market, address indexed to, uint256 amount);
    event Paused(bool paused);
    event DepositBaseSet(uint256 depositBase);

    // Invalidation / close reasons.
    uint8 public constant R_ALLOWANCE = 1;
    uint8 public constant R_BALANCE = 2;
    uint8 public constant R_NO_DEBT = 3;
    uint8 public constant R_EXPIRED = 4;
    uint8 public constant R_DUST = 5;
    uint8 public constant R_FILLED = 6;
    uint8 public constant R_DEBT_REPAID = 7;
    uint8 public constant R_UNHEALTHY = 8;
    /// @dev Aave rounds aToken transfers up and spends 1 wei more allowance than it moves on each fill, so an
    ///      exact approval can end a few wei short. Shortfalls up to this are rounding, not cheating.
    uint256 internal constant ROUNDING = 3;
    uint8 public constant D_RESERVE = 1;
    uint8 public constant D_BREAKER = 2;

    // ------------------------------------------------------------------------------------------
    // Errors (8.8)
    // ------------------------------------------------------------------------------------------

    error WrongDeposit();
    error UnknownMarket();
    error BadPrice();
    error BadAmount();
    error BadDeadline();
    error NotOwner();
    error OrderInRound();
    error OrderNotActive();
    error NotMorpho();
    error NotSelf();
    error BadCallback();
    error NothingToMatch();
    error RoundDone();
    error RoundPending();
    error BookFull();
    error IsPaused();
    error ShortReceived();
    error LimitBreached();
    error DustLeft();
    error NothingToClaim();
    error TransferFailed();

    // ------------------------------------------------------------------------------------------
    // Constructor / admin
    // ------------------------------------------------------------------------------------------

    struct Config {
        address pool;
        address oracle;
        address morpho;
        address usdc;
        address treasury;
        address owner;
        uint256 minOrder;
        uint256 maxOrder;
        uint256 minOrderAge;
        uint256 depositBase;
    }

    constructor(Config memory c) {
        require(c.pool != address(0) && c.oracle != address(0) && c.morpho != address(0), "zero addr");
        require(c.usdc != address(0) && c.treasury != address(0) && c.owner != address(0), "zero addr");
        require(c.minOrder > 0 && c.maxOrder >= c.minOrder, "order bounds");
        pool = IPool(c.pool);
        oracle = IAaveOracle(c.oracle);
        morpho = IMorpho(c.morpho);
        usdc = IERC20(c.usdc);
        IPool.ReserveDataLegacy memory d = IPool(c.pool).getReserveData(c.usdc);
        require(d.aTokenAddress != address(0), "usdc not listed");
        aUsdc = IERC20(d.aTokenAddress);
        debtUsdc = IERC20(d.variableDebtTokenAddress);
        treasury = c.treasury;
        owner = c.owner;
        minOrder = c.minOrder;
        maxOrder = c.maxOrder;
        minOrderAge = c.minOrderAge;
        depositBase = c.depositBase;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @notice Lists an Aave reserve as a collateral market. Only assets Aave already lists can be added.
    function addMarket(address asset, address refFeed) external onlyOwner {
        if (markets[asset].listed || asset == address(usdc)) revert UnknownMarket();
        IPool.ReserveDataLegacy memory d = pool.getReserveData(asset);
        if (d.aTokenAddress == address(0)) revert UnknownMarket();
        markets[asset] = Market({
            listed: true,
            decimals: IERC20Metadata(asset).decimals(),
            aToken: d.aTokenAddress,
            refFeed: refFeed,
            deviationSince: 0
        });
        marketList.push(asset);
        emit MarketAdded(asset, d.aTokenAddress, refFeed);
    }

    /// @notice Stops new orders only. Cancel, withdrawDeposit, settle and execute keep working (22.2 #7).
    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit Paused(p);
    }

    function setDepositBase(uint256 base) external onlyOwner {
        depositBase = base;
        emit DepositBaseSet(base);
    }

    // ------------------------------------------------------------------------------------------
    // Orders
    // ------------------------------------------------------------------------------------------

    /// @notice MON deposit required for an order of `amount` USDC (fixed tier table, S10).
    function requiredDeposit(uint256 amount) public view returns (uint256) {
        return depositBase * (1 + amount / DEPOSIT_TIER_USDC);
    }

    /// @notice Investor (Ayşe) offers `amount` of her aUSDC for collateral worth at least `minBps` (net).
    function postAsk(address market, uint128 amount, uint16 minBps, uint40 deadline)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        // Gross limit (what Burak must pay) must stay inside [MIN_PRICE_BPS, MAX_PRICE_BPS].
        uint256 gross = _askGross(minBps);
        if (gross < MIN_PRICE_BPS || gross > MAX_PRICE_BPS) revert BadPrice();
        id = _post(market, amount, minBps, deadline, true);
        emit AskPosted(id, msg.sender, market, amount, minBps, deadline);
    }

    /// @notice Borrower (Burak) offers to close `amount` USDC of debt paying collateral worth at most `maxBps`.
    function postBid(address market, uint128 amount, uint16 maxBps, uint40 deadline)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (maxBps < MIN_PRICE_BPS || maxBps > MAX_PRICE_BPS) revert BadPrice();
        id = _post(market, amount, maxBps, deadline, false);
        emit BidPosted(id, msg.sender, market, amount, maxBps, deadline);
    }

    function cancelAsk(uint256 id) external nonReentrant {
        _cancel(id, true);
    }

    function cancelBid(uint256 id) external nonReentrant {
        _cancel(id, false);
    }

    /// @notice Pull MON refunds and slashed deposits credited to the caller. Never blocked by pause.
    function withdrawDeposit() external nonReentrant {
        uint256 amt = credits[msg.sender];
        if (amt == 0) revert NothingToClaim();
        credits[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amt}("");
        if (!ok) revert TransferFailed();
        emit DepositWithdrawn(msg.sender, amt);
    }

    /// @notice Keeper pulls its share of fees (aCollateral).
    function claimFee(address market) external nonReentrant {
        uint256 amt = keeperFees[market][msg.sender];
        if (amt == 0) revert NothingToClaim();
        keeperFees[market][msg.sender] = 0;
        totalKeeperFees[market] -= amt;
        IERC20 aCol = IERC20(markets[market].aToken);
        uint256 bal = aCol.balanceOf(address(this));
        if (amt > bal) amt = bal; // aToken rounding
        aCol.safeTransfer(msg.sender, amt);
        emit FeeClaimed(market, msg.sender, amt);
    }

    /// @notice Sends the protocol share (everything that is not owed to keepers) to the immutable treasury.
    function claimProtocolFee(address market) external nonReentrant {
        if (!markets[market].listed) revert UnknownMarket();
        IERC20 aCol = IERC20(markets[market].aToken);
        uint256 bal = aCol.balanceOf(address(this));
        uint256 owed = totalKeeperFees[market];
        if (bal <= owed) revert NothingToClaim();
        uint256 amt = bal - owed;
        aCol.safeTransfer(treasury, amt);
        emit FeeClaimed(market, treasury, amt);
    }

    // ------------------------------------------------------------------------------------------
    // Rounds
    // ------------------------------------------------------------------------------------------

    /// @notice Pre-checks every order, slashes invalid ones, finds the single clearing price and records
    ///         the pairs. Rounds of up to INLINE_PAIRS pairs are executed right away (no window, 22.1).
    /// @return roundId 0 when the round was deferred or nothing matched after invalidations.
    function settle(address market) external nonReentrant returns (uint256 roundId) {
        Market storage m = markets[market];
        if (!m.listed) revert UnknownMarket();
        if (activeRound[market] != 0) revert RoundPending();

        // Aave paused/frozen reserve: defer without penalising anybody (22.1).
        if (!_reservesOk(market)) {
            emit RoundDeferred(market, D_RESERVE);
            return 0;
        }
        // Circuit breaker (22.1, S7).
        if (_breakerTripped(market)) {
            emit RoundDeferred(market, D_BREAKER);
            return 0;
        }

        (Cand[] memory asks, Cand[] memory bids, bool changed) = _collect(market);
        (uint256 price, Pair[] memory pairs, uint256 volume) = _match(asks, bids);
        if (pairs.length == 0) {
            if (changed) return 0;
            revert NothingToMatch();
        }

        roundId = nextRoundId++;
        Round storage r = _rounds[roundId];
        r.market = market;
        r.priceBps = uint16(price);
        for (uint256 i; i < pairs.length; ++i) {
            r.pairs.push(pairs[i]);
            orders[pairs[i].askId].pending++;
            orders[pairs[i].bidId].pending++;
        }
        activeRound[market] = roundId;
        emit RoundSettled(roundId, market, price, pairs.length, volume);

        if (pairs.length <= INLINE_PAIRS) _execute(roundId, pairs.length);
    }

    /// @notice Executes the next `maxPairs` pairs of a large round.
    function execute(uint256 roundId, uint256 maxPairs) external nonReentrant {
        Round storage r = _rounds[roundId];
        if (r.market == address(0) || r.nextPair >= r.pairs.length) revert RoundDone();
        if (maxPairs == 0 || maxPairs > MAX_PAIRS_PER_CALL) maxPairs = MAX_PAIRS_PER_CALL;
        _execute(roundId, maxPairs);
    }

    /// @notice Estimated clearing price and volume right now (no state change; used by UI and assistant).
    function quote(address market) external view returns (uint256 priceBps, uint256 volume, uint256 pairCount) {
        if (!markets[market].listed) revert UnknownMarket();
        (Cand[] memory asks,) = _scan(market, true);
        (Cand[] memory bids,) = _scan(market, false);
        Pair[] memory pairs;
        (priceBps, pairs, volume) = _match(asks, bids);
        pairCount = pairs.length;
    }

    /// @notice Lets anyone record a price deviation so the breaker's 10-block clock starts (S7).
    function pokeBreaker(address market) external nonReentrant returns (bool tripped) {
        if (!markets[market].listed) revert UnknownMarket();
        return _breakerTripped(market);
    }

    // ------------------------------------------------------------------------------------------
    // Pair execution
    // ------------------------------------------------------------------------------------------

    function _execute(uint256 roundId, uint256 maxPairs) internal {
        Round storage r = _rounds[roundId];
        _tstore(T_KEEPER, uint256(uint160(msg.sender)));
        uint256 start = r.nextPair;
        uint256 end = start + maxPairs;
        if (end > r.pairs.length) end = r.pairs.length;
        // Effects first: the cursor moves before any external call.
        r.nextPair = uint32(end);
        bool finished = end == r.pairs.length;
        if (finished) activeRound[r.market] = 0;
        for (uint256 i = start; i < end; ++i) {
            _executeOne(roundId, i);
        }
        if (finished) emit RoundFinished(roundId);
        _tstore(T_KEEPER, 0);
    }

    function _executeOne(uint256 roundId, uint256 idx) internal {
        Pair memory p = _rounds[roundId].pairs[idx];
        orders[p.askId].pending--;
        orders[p.bidId].pending--;
        _tryPair(roundId, idx, p);
        _tidy(p.askId);
        _tidy(p.bidId);
    }

    /// @dev Once no unfinished pair references an order, a remainder below minOrder closes it (S8).
    function _tidy(uint256 id) internal {
        Order storage o = orders[id];
        if (o.active && o.pending == 0 && o.remaining < minOrder) _close(id, o.remaining == 0 ? R_FILLED : R_DUST);
    }

    function _tryPair(uint256 roundId, uint256 idx, Pair memory p) internal {
        Round storage r = _rounds[roundId];
        Order storage a = orders[p.askId];
        Order storage b = orders[p.bidId];

        if (!a.active || !b.active) {
            emit PairFailed(roundId, idx, address(0));
            return;
        }

        uint256 amt = p.amount;
        if (amt > a.remaining) amt = a.remaining;
        if (amt > b.remaining) amt = b.remaining;

        // Burak's debt may have shrunk since the bid (he repaid or got liquidated): shrink, no penalty (22.2 #3).
        uint256 debt = debtUsdc.balanceOf(b.owner);
        if (debt == 0) {
            if (b.pending == 0) _close(p.bidId, R_DEBT_REPAID);
            emit PairFailed(roundId, idx, address(0));
            return;
        }
        if (amt > debt) amt = debt;

        // Re-check approvals and balances: a party that withdrew permission is blamed and slashed (T5).
        // A shortfall of a few wei is Aave rounding: trade slightly less instead of slashing.
        uint256 lim = Math.min(aUsdc.allowance(a.owner, address(this)), aUsdc.balanceOf(a.owner));
        if (lim + ROUNDING < amt) {
            _slash(p.askId, R_ALLOWANCE, b.owner);
            emit PairFailed(roundId, idx, a.owner);
            return;
        }
        if (lim <= amt) amt = lim > 1 ? lim - 1 : 0; // a fill may use 1 wei more allowance than it moves
        // The flash loan can't exceed Morpho's idle USDC. Each pair returns the loan in the same call, so the
        // same liquidity serves pair after pair; a pair bigger than it fills partly and the rest waits.
        uint256 fl = usdc.balanceOf(address(morpho));
        if (amt > fl) amt = fl;
        IERC20 aCol = IERC20(markets[r.market].aToken);
        uint256 colMax = _toCollateral(r.market, amt, r.priceBps);
        lim = Math.min(aCol.allowance(b.owner, address(this)), aCol.balanceOf(b.owner));
        if (lim + ROUNDING < colMax) {
            _slash(p.bidId, R_ALLOWANCE, a.owner);
            emit PairFailed(roundId, idx, b.owner);
            return;
        }
        if (lim <= colMax) {
            amt = lim > 2 ? amt * (lim - 2) / colMax : 0;
            colMax = _toCollateral(r.market, amt, r.priceBps);
        }
        // Ayşe receives the collateral itself, never another receipt stuck in a full reserve: if that reserve
        // has no cash right now, skip the pair without penalty (both orders stay for a later round).
        if (amt == 0 || IERC20(r.market).balanceOf(address(aCol)) < colMax) {
            emit PairFailed(roundId, idx, address(0));
            return;
        }

        // Unexpected failures inside the swap (Aave health factor, caps, ...) roll back only this pair, no penalty (S6).
        try this.executePair(roundId, idx, amt) returns (uint256 toAyse) {
            emit PairExecuted(roundId, p.askId, p.bidId, amt, toAyse);
            // Debt fully closed: the rest of the bid has nothing left to repay.
            if (debtUsdc.balanceOf(b.owner) == 0) b.remaining = 0;
        } catch {
            // Burak's position is liquidatable, so Aave won't release his collateral: his bid can't fill and
            // leaves the book without penalty instead of taking the best slot every round.
            (,,,,, uint256 hf) = pool.getUserAccountData(b.owner);
            if (hf < 1e18) _close(p.bidId, R_UNHEALTHY);
            emit PairFailed(roundId, idx, address(0));
        }
    }

    /// @notice Internal entry for one pair; external only so that a failure can be caught. Self-call only.
    function executePair(uint256 roundId, uint256 idx, uint256 amt) external returns (uint256 toAyse) {
        if (msg.sender != address(this)) revert NotSelf();
        Round storage r = _rounds[roundId];
        Pair memory p = r.pairs[idx];

        // Effects before interactions (22.2 #1): reduce remaining amounts first; a revert restores them.
        orders[p.askId].remaining -= uint128(amt);
        askOpen[orders[p.askId].owner] -= amt;
        orders[p.bidId].remaining -= uint128(amt);

        uint256 usdcBefore = usdc.balanceOf(address(this));
        bytes memory data = abi.encode(roundId, idx, amt);
        _tstore(T_EXPECTED, uint256(keccak256(data)));
        morpho.flashLoan(address(usdc), amt, data);
        _tstore(T_EXPECTED, 0);
        toAyse = _tload(T_TO_AYSE);
        _tstore(T_TO_AYSE, 0);

        // Nothing may stay behind (22.0 #6).
        if (usdc.balanceOf(address(this)) != usdcBefore) revert DustLeft();
        if (aUsdc.balanceOf(address(this)) > 1) revert DustLeft();
        if (IERC20(r.market).balanceOf(address(this)) != 0) revert DustLeft();
    }

    /// @inheritdoc IMorphoFlashLoanCallback
    function onMorphoFlashLoan(uint256 assets, bytes calldata data) external {
        if (msg.sender != address(morpho)) revert NotMorpho();
        // Only a flash loan this contract started for exactly this pair (22.1, 22.2 #8).
        uint256 expected = _tload(T_EXPECTED);
        if (expected == 0 || expected != uint256(keccak256(data))) revert BadCallback();
        _tstore(T_EXPECTED, 0); // single use
        (uint256 roundId, uint256 idx, uint256 amt) = abi.decode(data, (uint256, uint256, uint256));
        if (assets != amt) revert BadCallback();
        uint256 toAyse = _swap(roundId, idx, amt);
        _tstore(T_TO_AYSE, toAyse);
        // Morpho pulls the loan back right after this callback.
        usdc.forceApprove(address(morpho), amt);
    }

    /// @dev The fixed order of 22.0 rule 1.
    function _swap(uint256 roundId, uint256 idx, uint256 x) internal returns (uint256 toAyse) {
        Round storage r = _rounds[roundId];
        Pair memory p = r.pairs[idx];
        address market = r.market;
        address ayse = orders[p.askId].owner;
        address burak = orders[p.bidId].owner;
        IERC20 aCol = IERC20(markets[market].aToken);

        // 1. Repay Burak's debt with the flash-loaned USDC (exact amount, S3).
        {
            uint256 debtBefore = debtUsdc.balanceOf(burak);
            if (x > debtBefore) revert BadAmount();
            usdc.forceApprove(address(pool), x);
            if (pool.repay(address(usdc), x, VARIABLE_RATE, burak) != x) revert ShortReceived();
            usdc.forceApprove(address(pool), 0);
            if (debtBefore - debtUsdc.balanceOf(burak) + 1 < x) revert ShortReceived();
        }

        // 2. Pull Burak's collateral receipt; Aave checks his health factor here.
        uint256 colTotal = _toCollateral(market, x, r.priceBps);
        uint256 received;
        {
            uint256 before = aCol.balanceOf(address(this));
            aCol.safeTransferFrom(burak, address(this), colTotal);
            received = aCol.balanceOf(address(this)) - before;
            if (received + 1 < colTotal) revert ShortReceived(); // ±1 wei (22.0 rule 4)
            if (received > colTotal + 1) revert LimitBreached(); // never more than agreed (22.0 rule 5)
        }

        // 3. Split the collateral (all rounding in favour of the protocol, 22.2 #9).
        uint256 fee = Math.mulDiv(received, FEE_BPS, BPS, Math.Rounding.Ceil);
        toAyse = received - fee;
        // Ayşe's floor is checked on the net amount after fees (S2).
        if (toAyse < _toCollateral(market, x, orders[p.askId].limitBps)) revert LimitBreached();
        uint256 toKeeper = fee * KEEPER_SHARE_BPS / BPS;
        address keeper = address(uint160(_tload(T_KEEPER)));
        keeperFees[market][keeper] += toKeeper;
        totalKeeperFees[market] += toKeeper;

        // Always the asset itself (cash checked in _tryPair), never a receipt.
        {
            uint256 aBefore = aCol.balanceOf(address(this));
            if (pool.withdraw(market, toAyse, ayse) != toAyse) revert ShortReceived();
            if (aBefore - aCol.balanceOf(address(this)) > toAyse + 1) revert LimitBreached();
        }

        // 4. Pull Ayşe's aUSDC (exactly the matched amount) and withdraw it. Works at 100% utilisation
        //    because step 1 put exactly x into the reserve.
        {
            uint256 before = aUsdc.balanceOf(address(this));
            aUsdc.safeTransferFrom(ayse, address(this), x);
            uint256 got = aUsdc.balanceOf(address(this)) - before;
            if (got + 1 < x) revert ShortReceived();
            uint256 uBefore = usdc.balanceOf(address(this));
            uint256 withdrawn = pool.withdraw(address(usdc), type(uint256).max, address(this));
            uint256 out = usdc.balanceOf(address(this)) - uBefore;
            if (out < x || withdrawn != out) revert ShortReceived();
            // Rounding surplus (at most 1 wei) goes back to Ayşe so the contract keeps no USDC.
            if (out > x) usdc.safeTransfer(ayse, out - x);
        }
        // 5. Flash loan repayment approval is set by the caller.
    }

    // ------------------------------------------------------------------------------------------
    // Matching
    // ------------------------------------------------------------------------------------------

    /// @dev Pre-check (S4) — runs before any price is computed. Invalid orders are deactivated and
    ///      slashed, expired or dust orders refunded. Returns the eligible candidates.
    function _collect(address market) internal returns (Cand[] memory asks, Cand[] memory bids, bool changed) {
        uint256[] memory badA;
        uint256[] memory badB;
        (asks, badA) = _scan(market, true);
        (bids, badB) = _scan(market, false);
        // Slashed deposits go to the injured counterparty: the best-priced valid order on the other side.
        address bestBid = _bestCandOwner(bids, false);
        address bestAsk = _bestCandOwner(asks, true);
        for (uint256 i; i < badA.length; ++i) _drop(badA[i], bestBid);
        for (uint256 i; i < badB.length; ++i) _drop(badB[i], bestAsk);
        changed = badA.length + badB.length > 0;
    }

    function _drop(uint256 packed, address victim) internal {
        uint256 id = packed >> 8;
        uint8 status = uint8(packed);
        if (status == R_EXPIRED || status == R_DUST || status == R_DEBT_REPAID) _close(id, status);
        else _slash(id, status, victim == orders[id].owner ? address(0) : victim);
    }

    function _bestCandOwner(Cand[] memory c, bool isAsk) internal pure returns (address who) {
        uint256 best = isAsk ? type(uint256).max : 0;
        for (uint256 i; i < c.length; ++i) {
            if (isAsk ? c[i].limit < best : c[i].limit > best) {
                best = c[i].limit;
                who = c[i].owner;
            }
        }
    }

    /// @dev Read-only scan of one side of the book: eligible candidates plus (id << 8 | reason) of orders
    ///      that must leave the book.
    function _scan(address market, bool isAsk) internal view returns (Cand[] memory out, uint256[] memory bad) {
        uint256[] memory ids = _book[market][isAsk];
        out = new Cand[](ids.length);
        bad = new uint256[](ids.length);
        uint256 n;
        uint256 nb;
        for (uint256 i; i < ids.length; ++i) {
            (uint8 status, uint256 amt) = _check(ids[i]);
            if (status != 0) {
                bad[nb++] = (ids[i] << 8) | status;
            } else if (amt > 0) {
                Order storage o = orders[ids[i]];
                out[n++] = Cand(uint32(ids[i]), o.owner, _gross(o), amt);
            }
        }
        assembly {
            mstore(out, n)
            mstore(bad, nb)
        }
    }

    /// @dev Returns (0, eligibleAmount) for a valid order, (0, 0) for a valid but not yet eligible
    ///      (too young) order, or (reason, 0) for an order that must leave the book.
    function _check(uint256 id) internal view returns (uint8 status, uint256 amt) {
        Order storage o = orders[id];
        if (block.timestamp > o.deadline) return (R_EXPIRED, 0);
        amt = o.remaining;
        if (amt < minOrder) return (R_DUST, 0);
        if (o.isAsk) {
            // Against all of the owner's open asks, not just this one (no double-booking across markets).
            uint256 open = askOpen[o.owner];
            if (aUsdc.allowance(o.owner, address(this)) + ROUNDING < open) return (R_ALLOWANCE, 0);
            if (aUsdc.balanceOf(o.owner) + ROUNDING < open) return (R_BALANCE, 0);
        } else {
            uint256 debt = debtUsdc.balanceOf(o.owner);
            // No debt at all: a fake bid (T6) is slashed; a bid that already filled partly and whose debt is
            // now gone (repaid or filled elsewhere) just closes without penalty (22.2 #3).
            if (debt == 0) return (o.remaining < o.amount ? R_DEBT_REPAID : R_NO_DEBT, 0);
            if (debt < amt) amt = debt; // shrinks, no penalty (22.2 #3)
            if (amt < minOrder) return (R_DUST, 0);
            uint256 colMax = _toCollateral(o.market, amt, o.limitBps);
            IERC20 aCol = IERC20(markets[o.market].aToken);
            if (aCol.allowance(o.owner, address(this)) + ROUNDING < colMax) return (R_ALLOWANCE, 0);
            if (aCol.balanceOf(o.owner) + ROUNDING < colMax) return (R_BALANCE, 0);
        }
        // Orders must age before they can join a round (22.1 last-second sniping).
        if (block.number < o.postBlock + minOrderAge) return (0, 0);
    }

    /// @dev Uniform-price double auction. Asks ascending by gross limit, bids descending by max price,
    ///      two pointers, partial fills, no self-matching. Price = floor of the midpoint of the marginal
    ///      ask and bid, so every matched ask has limit <= price and every matched bid has max >= price.
    function _match(Cand[] memory asks, Cand[] memory bids)
        internal
        pure
        returns (uint256 price, Pair[] memory pairs, uint256 volume)
    {
        _sort(asks, true);
        _sort(bids, false);
        pairs = new Pair[](asks.length + bids.length);
        uint256 n;
        uint256 i;
        uint256 j;
        uint256 lastAsk;
        uint256 lastBid;
        while (i < asks.length && j < bids.length) {
            Cand memory a = asks[i];
            Cand memory b = bids[j];
            if (b.limit < a.limit) break;
            if (a.owner == b.owner) {
                // Never match an address with itself (22.2 #4): skip this bid for this round.
                j++;
                continue;
            }
            uint256 q = a.amount < b.amount ? a.amount : b.amount;
            pairs[n++] = Pair(a.id, b.id, uint128(q));
            volume += q;
            lastAsk = a.limit;
            lastBid = b.limit;
            a.amount -= q;
            b.amount -= q;
            if (a.amount == 0) i++;
            if (b.amount == 0) j++;
        }
        assembly {
            mstore(pairs, n)
        }
        if (n > 0) price = (lastAsk + lastBid) / 2;
    }

    function _sort(Cand[] memory c, bool asc) internal pure {
        // Insertion sort; at most MAX_BOOK elements. Stable, so ties keep book order.
        for (uint256 i = 1; i < c.length; ++i) {
            Cand memory k = c[i];
            uint256 j = i;
            while (j > 0 && (asc ? c[j - 1].limit > k.limit : c[j - 1].limit < k.limit)) {
                c[j] = c[j - 1];
                j--;
            }
            c[j] = k;
        }
    }

    // ------------------------------------------------------------------------------------------
    // Book management
    // ------------------------------------------------------------------------------------------

    function _post(address market, uint128 amount, uint16 limitBps, uint40 deadline, bool isAsk)
        internal
        returns (uint256 id)
    {
        if (paused) revert IsPaused();
        if (!markets[market].listed) revert UnknownMarket();
        if (amount < minOrder || amount > maxOrder) revert BadAmount();
        if (deadline <= block.timestamp || deadline > block.timestamp + MAX_ORDER_TTL) revert BadDeadline();
        if (msg.value != requiredDeposit(amount)) revert WrongDeposit();

        id = nextOrderId++;
        if (isAsk) askOpen[msg.sender] += amount;
        orders[id] = Order({
            owner: msg.sender,
            market: market,
            amount: amount,
            remaining: amount,
            limitBps: limitBps,
            isAsk: isAsk,
            active: true,
            loc: Loc.NONE,
            pending: 0,
            deadline: deadline,
            postBlock: uint64(block.number)
        });
        deposits[id] = msg.value;
        _place(market, isAsk, id);
    }

    /// @dev Price priority, not time priority (22.1). A better-priced order pushes the worst one from the
    ///      book into the waitlist; it comes back automatically when room frees up (S5).
    function _place(address market, bool isAsk, uint256 id) internal {
        uint256[] storage book = _book[market][isAsk];
        if (book.length < MAX_BOOK) {
            _push(book, id, Loc.BOOK);
            return;
        }
        uint256[] storage wait = _wait[market][isAsk];
        if (wait.length >= MAX_WAIT) revert BookFull();
        (uint256 worstIdx, uint256 worstId) = _extreme(book, isAsk, false);
        if (_better(id, worstId, isAsk)) {
            _removeAt(book, worstIdx);
            _push(wait, worstId, Loc.WAIT);
            emit OrderMoved(worstId, false);
            _push(book, id, Loc.BOOK);
        } else {
            _push(wait, id, Loc.WAIT);
        }
    }

    /// @dev Moves the best waitlisted orders into free book slots.
    function _refill(address market, bool isAsk) internal {
        uint256[] storage book = _book[market][isAsk];
        uint256[] storage wait = _wait[market][isAsk];
        while (book.length < MAX_BOOK && wait.length > 0) {
            (uint256 bestIdx, uint256 bestId) = _extreme(wait, isAsk, true);
            _removeAt(wait, bestIdx);
            _push(book, bestId, Loc.BOOK);
            emit OrderMoved(bestId, true);
        }
    }

    function _better(uint256 x, uint256 y, bool isAsk) internal view returns (bool) {
        return isAsk ? orders[x].limitBps < orders[y].limitBps : orders[x].limitBps > orders[y].limitBps;
    }

    /// @dev best=true: lowest ask / highest bid. best=false: the worst one.
    function _extreme(uint256[] storage list, bool isAsk, bool best) internal view returns (uint256 idx, uint256 id) {
        id = list[0];
        for (uint256 i = 1; i < list.length; ++i) {
            uint256 c = list[i];
            // best: strictly better than the current pick; worst: strictly better pick means c is worse
            bool take = best ? _better(c, id, isAsk) : _better(id, c, isAsk);
            if (take) {
                idx = i;
                id = c;
            }
        }
    }

    function _push(uint256[] storage list, uint256 id, Loc loc) internal {
        list.push(id);
        _pos[id] = list.length;
        orders[id].loc = loc;
    }

    function _removeAt(uint256[] storage list, uint256 idx) internal {
        uint256 id = list[idx];
        uint256 last = list[list.length - 1];
        list[idx] = last;
        _pos[last] = idx + 1;
        list.pop();
        _pos[id] = 0;
        orders[id].loc = Loc.NONE;
    }

    /// @dev Deactivates an order: off the books, out of the owner's open-ask total.
    function _unlist(uint256 id) internal {
        Order storage o = orders[id];
        o.active = false;
        if (o.isAsk) askOpen[o.owner] -= o.remaining;
        if (o.loc == Loc.NONE) return;
        uint256[] storage list = o.loc == Loc.BOOK ? _book[o.market][o.isAsk] : _wait[o.market][o.isAsk];
        bool wasBook = o.loc == Loc.BOOK;
        _removeAt(list, _pos[id] - 1);
        if (wasBook) _refill(o.market, o.isAsk);
    }

    function _cancel(uint256 id, bool isAsk) internal {
        Order storage o = orders[id];
        if (o.owner != msg.sender) revert NotOwner();
        if (o.isAsk != isAsk || !o.active) revert OrderNotActive();
        if (o.pending != 0) revert OrderInRound();
        _unlist(id);
        _release(id, o.owner);
        emit OrderCancelled(id);
    }

    /// @dev Closes an order without penalty (filled, dust, expired, debt repaid). Deposit is refundable.
    function _close(uint256 id, uint8 reason) internal {
        Order storage o = orders[id];
        if (!o.active) return;
        _unlist(id);
        _release(id, o.owner);
        emit OrderClosed(id, reason);
    }

    /// @dev Invalidates an order and gives its deposit to the injured counterparty (22.2 #5).
    function _slash(uint256 id, uint8 reason, address to) internal {
        Order storage o = orders[id];
        if (!o.active) return;
        _unlist(id);
        address recipient = to == address(0) ? treasury : to;
        _release(id, recipient);
        emit OrderInvalidated(id, o.isAsk, reason, recipient);
    }

    function _release(uint256 id, address to) internal {
        uint256 d = deposits[id];
        if (d == 0) return;
        deposits[id] = 0;
        credits[to] += d;
    }

    // ------------------------------------------------------------------------------------------
    // Prices, safety checks
    // ------------------------------------------------------------------------------------------

    /// @notice Collateral amount worth `usdcAmount` USDC at `priceBps` of the Aave oracle value.
    /// @dev Single place for decimal handling (S1). USDC 6 decimals, collateral 6 or 18, oracle 8.
    ///      Rounds down (in favour of the protocol / the payer).
    function toCollateral(address market, uint256 usdcAmount, uint256 priceBps) external view returns (uint256) {
        return _toCollateral(market, usdcAmount, priceBps);
    }

    function _toCollateral(address market, uint256 usdcAmount, uint256 priceBps) internal view returns (uint256) {
        uint256 pDebt = oracle.getAssetPrice(address(usdc));
        uint256 pCol = oracle.getAssetPrice(market);
        if (pDebt == 0 || pCol == 0) revert BadPrice();
        // value(USD, 8+6 dec) = usdcAmount * pDebt ; collateral = value * bps / BPS / pCol, rescaled
        uint256 colDec = markets[market].decimals;
        return Math.mulDiv(usdcAmount * pDebt, priceBps * (10 ** colDec), pCol * BPS * 1e6);
    }

    /// @dev Gross price an ask needs so that the net after the fee is still >= minBps (S2), rounded up.
    function _askGross(uint256 minBps) internal pure returns (uint256) {
        return Math.ceilDiv(minBps * BPS, BPS - FEE_BPS);
    }

    function _gross(Order storage o) internal view returns (uint256) {
        return o.isAsk ? _askGross(o.limitBps) : o.limitBps;
    }

    function _reservesOk(address market) internal view returns (bool) {
        return _reserveOk(address(usdc)) && _reserveOk(market);
    }

    function _reserveOk(address asset) internal view returns (bool) {
        uint256 cfg = pool.getConfiguration(asset).data;
        bool active = (cfg >> ACTIVE_BIT) & 1 == 1;
        bool isPaused = (cfg >> PAUSED_BIT) & 1 == 1;
        // Frozen reserves still allow repay and withdraw, which is all Valva needs.
        return active && !isPaused;
    }

    /// @dev Oracle vs reference feed. Trips only when the gap exceeds 1% for at least BREAKER_BLOCKS
    ///      blocks, so a one-block spike cannot halt a market (T39). Halting only defers; no penalties.
    function _breakerTripped(address market) internal returns (bool) {
        Market storage m = markets[market];
        if (m.refFeed == address(0)) return false;
        uint256 pOracle = oracle.getAssetPrice(market);
        uint256 pRef = 0;
        try IPriceFeed(m.refFeed).latestAnswer() returns (int256 ans) {
            pRef = ans > 0 ? uint256(ans) : 0;
        } catch {
            pRef = 0;
        }
        bool deviates = pRef == 0 || _diffBps(pOracle, pRef) > BREAKER_DEVIATION_BPS;
        if (!deviates) {
            if (m.deviationSince != 0) m.deviationSince = 0;
            return false;
        }
        if (m.deviationSince == 0) {
            m.deviationSince = uint64(block.number);
            return false;
        }
        return block.number >= m.deviationSince + BREAKER_BLOCKS;
    }

    function _diffBps(uint256 a, uint256 b) internal pure returns (uint256) {
        uint256 d = a > b ? a - b : b - a;
        return d * BPS / b;
    }

    function _tstore(bytes32 slot, uint256 v) internal {
        assembly {
            tstore(slot, v)
        }
    }

    function _tload(bytes32 slot) internal view returns (uint256 v) {
        assembly {
            v := tload(slot)
        }
    }

    // ------------------------------------------------------------------------------------------
    // Views for UI / keeper
    // ------------------------------------------------------------------------------------------

    function getRound(uint256 roundId)
        external
        view
        returns (address market, uint256 priceBps, uint256 nextPair, Pair[] memory pairs)
    {
        Round storage r = _rounds[roundId];
        return (r.market, r.priceBps, r.nextPair, r.pairs);
    }

    function bookIds(address market, bool isAsk) external view returns (uint256[] memory) {
        return _book[market][isAsk];
    }

    function waitIds(address market, bool isAsk) external view returns (uint256[] memory) {
        return _wait[market][isAsk];
    }

    function marketCount() external view returns (uint256) {
        return marketList.length;
    }
}
