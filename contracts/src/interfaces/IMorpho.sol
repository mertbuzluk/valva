// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Morpho Blue flash loan entry point (fee-free).
interface IMorpho {
    function flashLoan(address token, uint256 assets, bytes calldata data) external;
}

/// @notice Callback Morpho Blue calls on the flash loan receiver.
interface IMorphoFlashLoanCallback {
    function onMorphoFlashLoan(uint256 assets, bytes calldata data) external;
}
