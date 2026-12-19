// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {Valva} from "../../src/Valva.sol";
import {MonadAddresses as M} from "../../src/Addresses.sol";
import {IPool} from "../../src/interfaces/IPool.sol";
import {IAaveOracle} from "../../src/interfaces/IAaveOracle.sol";

/// @notice Settable reference feed for circuit-breaker tests (stands in for a second oracle).
contract TestFeed {
    int256 public latestAnswer;

    function set(int256 v) external {
        latestAnswer = v;
    }
}

interface IPoolAddressesProvider {
    function getACLAdmin() external view returns (address);
    function getACLManager() external view returns (address);
    function getPoolConfigurator() external view returns (address);
}

interface IACLManager {
    function addRiskAdmin(address admin) external;
}

interface IPoolConfigurator {
    function setSupplyCap(address asset, uint256 newSupplyCap) external;
    function setBorrowCap(address asset, uint256 newBorrowCap) external;
}

/// @notice Shared fork set-up: real Aave V3.7 + Morpho Blue on a copy of Monad mainnet. No mocks of Aave.
abstract contract ValvaBase is Test {
    IPool internal pool = IPool(M.POOL);
    IAaveOracle internal oracle = IAaveOracle(M.AAVE_ORACLE);
    IERC20 internal usdc = IERC20(M.USDC);
    IERC20 internal aUsdc = IERC20(M.A_USDC);
    IERC20 internal debtUsdc = IERC20(M.VAR_DEBT_USDC);
    IERC20 internal syrup = IERC20(M.SYRUP_USDC);
    IERC20 internal aSyrup = IERC20(M.A_SYRUP_USDC);
    IERC20 internal usde = IERC20(M.USDE);
    IERC20 internal aUsde = IERC20(M.A_USDE);

    Valva internal valva;
    TestFeed internal syrupFeed;
    address internal treasury = makeAddr("treasury");
    address internal admin = makeAddr("admin");
    address internal keeper = makeAddr("keeper");

    uint256 internal constant DEP = 1 ether;
    uint40 internal deadline;

    function setUp() public virtual {
        string memory rpc = vm.envOr("MONAD_RPC", string("https://rpc.monad.xyz"));
        uint256 forkBlock = vm.envOr("FORK_BLOCK", uint256(0));
        // Newer forge refuses vm.createSelectFork for Monad from an Ethereum-configured EVM, so the
        // preferred way is `forge test --fork-url <monad rpc>`; createSelectFork is the fallback.
        if (block.chainid != M.CHAIN_ID) {
            if (forkBlock == 0) vm.createSelectFork(rpc);
            else vm.createSelectFork(rpc, forkBlock);
        }
        require(block.chainid == M.CHAIN_ID, "not Monad mainnet");
        _liftCaps();

        valva = _deploy(1);
        deadline = uint40(block.timestamp + 1 days);
        vm.deal(keeper, 100 ether);
    }

    /// @dev On 19 Dec 2026 the syrupUSDC supply cap (75M) is full, so new test borrowers could not supply
    ///      collateral. Tests lift the caps the way Aave's risk admin would (ACL admin grants the role).
    ///      This only changes caps on the local fork; Valva's logic is unaffected.
    function _liftCaps() internal {
        IPoolAddressesProvider ap = IPoolAddressesProvider(M.POOL_ADDRESSES_PROVIDER);
        IACLManager acl = IACLManager(ap.getACLManager());
        address aclAdmin = ap.getACLAdmin();
        vm.prank(aclAdmin); // prank must hit addRiskAdmin itself, so the getters run first
        acl.addRiskAdmin(address(this));
        IPoolConfigurator cfg = IPoolConfigurator(ap.getPoolConfigurator());
        cfg.setSupplyCap(M.SYRUP_USDC, 0);
        cfg.setSupplyCap(M.USDE, 0);
        cfg.setSupplyCap(M.USDC, 0);
        cfg.setBorrowCap(M.USDC, 0);
    }

    function _deploy(uint256 minAge) internal returns (Valva v) {
        v = new Valva(
            Valva.Config({
                pool: M.POOL,
                oracle: M.AAVE_ORACLE,
                morpho: M.MORPHO,
                usdc: M.USDC,
                treasury: treasury,
                owner: admin,
                minOrder: 100e6,
                maxOrder: type(uint128).max,
                minOrderAge: minAge,
                depositBase: DEP
            })
        );
        syrupFeed = new TestFeed();
        syrupFeed.set(int256(oracle.getAssetPrice(M.SYRUP_USDC)));
        vm.startPrank(admin);
        v.addMarket(M.SYRUP_USDC, address(syrupFeed));
        v.addMarket(M.USDE, address(0));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------------------------
    // Funding: deal() first; holders as fallback (Morpho holds USDC, aTokens hold underlying).
    // ---------------------------------------------------------------------------------------

    function dealExt(address token, address to, uint256 amt) external {
        deal(token, to, amt);
    }

    function _fund(address token, address to, uint256 amt) internal {
        try this.dealExt(token, to, IERC20(token).balanceOf(to) + amt) {}
        catch {
            address holder = token == M.USDC ? M.MORPHO : token == M.SYRUP_USDC ? M.A_SYRUP_USDC : M.A_USDE;
            vm.prank(holder);
            IERC20(token).transfer(to, amt);
        }
        require(IERC20(token).balanceOf(to) >= amt, "fund failed");
    }

    /// @dev Ayşe: supplies USDC to Aave, holds aUSDC, approves exactly the order amount (UI rule 22.1).
    function _ayse(string memory name, uint256 amount) internal returns (address a) {
        a = makeAddr(name);
        vm.deal(a, 1000 ether);
        // +2 wei: Aave's scaled-balance rounding can leave the aToken balance 1 wei below the supply.
        uint256 supplyAmt = amount + 2;
        _fund(M.USDC, a, supplyAmt);
        vm.startPrank(a);
        usdc.approve(M.POOL, supplyAmt);
        pool.supply(M.USDC, supplyAmt, a, 0);
        aUsdc.approve(address(valva), amount);
        vm.stopPrank();
    }

    /// @dev Burak: supplies syrupUSDC (eMode 1, collateral switched on explicitly — Aave 3.7 does not
    ///      enable LTV-0 collateral automatically, 22.6) and borrows `debt` USDC.
    function _burak(string memory name, uint256 debt) internal returns (address b) {
        b = _burakFor(name, debt, M.SYRUP_USDC, M.EMODE_SYRUP);
        vm.prank(b);
        aSyrup.approve(address(valva), type(uint256).max / 2);
    }

    function _burakFor(string memory name, uint256 debt, address col, uint8 emode) internal returns (address b) {
        b = makeAddr(name);
        vm.deal(b, 1000 ether);
        uint256 colAmt = valva.toCollateral(col, debt, 13_000); // ~1.3x the debt as collateral
        _fund(col, b, colAmt);
        vm.startPrank(b);
        IERC20(col).approve(M.POOL, colAmt);
        pool.supply(col, colAmt, b, 0);
        pool.setUserEMode(emode);
        pool.setUserUseReserveAsCollateral(col, true);
        pool.borrow(M.USDC, debt, 2, 0, b);
        vm.stopPrank();
    }

    /// @dev Borrows out (almost) all idle USDC so normal withdrawals fail (100% utilisation).
    function _squeeze() internal {
        address whale = makeAddr("squeezer");
        uint256 cash = usdc.balanceOf(M.A_USDC);
        if (cash < 2e6) return;
        uint256 want = cash - 1e6;
        uint256 colAmt = valva.toCollateral(M.SYRUP_USDC, want, 13_000);
        _fund(M.SYRUP_USDC, whale, colAmt);
        vm.startPrank(whale);
        syrup.approve(M.POOL, colAmt);
        pool.supply(M.SYRUP_USDC, colAmt, whale, 0);
        pool.setUserEMode(M.EMODE_SYRUP);
        pool.setUserUseReserveAsCollateral(M.SYRUP_USDC, true);
        pool.borrow(M.USDC, want, 2, 0, whale);
        vm.stopPrank();
    }

    // Deposit is read before vm.prank: the prank must apply to postAsk/postBid, not to requiredDeposit.
    function _ask(address a, uint256 amount, uint16 minBps) internal returns (uint256) {
        uint256 dep = valva.requiredDeposit(amount);
        vm.prank(a);
        return valva.postAsk{value: dep}(M.SYRUP_USDC, uint128(amount), minBps, deadline);
    }

    function _bid(address b, uint256 amount, uint16 maxBps) internal returns (uint256) {
        uint256 dep = valva.requiredDeposit(amount);
        vm.prank(b);
        return valva.postBid{value: dep}(M.SYRUP_USDC, uint128(amount), maxBps, deadline);
    }

    function _settle() internal returns (uint256 id) {
        vm.roll(block.number + 1);
        vm.prank(keeper);
        id = valva.settle(M.SYRUP_USDC);
    }

    function _cash() internal view returns (uint256) {
        return usdc.balanceOf(M.A_USDC);
    }

    function _active(uint256 id) internal view returns (bool active) {
        (,,,,,, active,,,,) = valva.orders(id);
    }

    function _remaining(uint256 id) internal view returns (uint128 rem) {
        (,,, rem,,,,,,,) = valva.orders(id);
    }

    function _assertValvaEmpty() internal view {
        assertEq(usdc.balanceOf(address(valva)), 0, "valva USDC");
        assertLe(aUsdc.balanceOf(address(valva)), 1, "valva aUSDC");
        assertEq(syrup.balanceOf(address(valva)), 0, "valva syrup");
        // aSyrup held only as fee account (keepers + protocol)
        uint256 fees = aSyrup.balanceOf(address(valva));
        assertLe(fees, valva.totalKeeperFees(M.SYRUP_USDC) * 6 + 10, "aSyrup above fee account");
    }
}
