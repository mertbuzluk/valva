// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Aave price oracle. Prices are in USD with 8 decimals.
interface IAaveOracle {
    function getAssetPrice(address asset) external view returns (uint256);
}

/// @notice Chainlink-style reference feed used by the circuit breaker (8 decimals, USD).
interface IPriceFeed {
    function latestAnswer() external view returns (int256);
}
