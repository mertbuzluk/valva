import { parseAbi } from "viem";
export { valvaAbi } from "./valvaAbi";

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
]);

export const poolAbi = parseAbi([
  "function supply(address asset,uint256 amount,address onBehalfOf,uint16 referralCode)",
  "function withdraw(address asset,uint256 amount,address to) returns (uint256)",
  "function borrow(address asset,uint256 amount,uint256 interestRateMode,uint16 referralCode,address onBehalfOf)",
  "function repay(address asset,uint256 amount,uint256 interestRateMode,address onBehalfOf) returns (uint256)",
  "function setUserEMode(uint8 categoryId)",
  "function getUserEMode(address user) view returns (uint256)",
  "function setUserUseReserveAsCollateral(address asset,bool useAsCollateral)",
  "function getUserAccountData(address user) view returns (uint256 totalCollateralBase,uint256 totalDebtBase,uint256 availableBorrowsBase,uint256 currentLiquidationThreshold,uint256 ltv,uint256 healthFactor)",
  "struct ReserveConfigurationMap { uint256 data; }",
  "struct ReserveDataLegacy { ReserveConfigurationMap configuration; uint128 liquidityIndex; uint128 currentLiquidityRate; uint128 variableBorrowIndex; uint128 currentVariableBorrowRate; uint128 currentStableBorrowRate; uint40 lastUpdateTimestamp; uint16 id; address aTokenAddress; address stableDebtTokenAddress; address variableDebtTokenAddress; address interestRateStrategyAddress; uint128 accruedToTreasury; uint128 unbacked; uint128 isolationModeTotalDebt; }",
  "function getReserveData(address asset) view returns (ReserveDataLegacy)",
  "event Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint8 interestRateMode, uint256 borrowRate, uint16 indexed referralCode)",
]);

export const oracleAbi = parseAbi(["function getAssetPrice(address asset) view returns (uint256)"]);

/// ValvaCash: the USDC cash door (contracts/src/ValvaCash.sol).
export const cashAbi = parseAbi([
  "function postBid(uint128 amount, uint16 priceBps, uint40 deadline) returns (uint256)",
  "function cancelBid(uint256 id)",
  "function sell(uint256 id, uint256 amount, uint16 minPriceBps) returns (uint256)",
  "function available(uint256 id) view returns (uint256)",
  "function bestBid(uint256 amount, uint256 scan) view returns (uint256 id, uint256 priceBps, uint256 avail)",
  "function quote(uint256 amount, uint16 priceBps) pure returns (uint256 toSeller, uint256 fee)",
  "function bidCount() view returns (uint256)",
  "event Sold(uint256 indexed id, address indexed seller, address indexed buyer, uint256 amount, uint256 toSeller, uint256 fee)",
]);
