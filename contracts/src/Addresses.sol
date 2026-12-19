// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Monad mainnet (chain 143) addresses. Aave from the official AaveV3Monad address book.
library MonadAddresses {
    uint256 internal constant CHAIN_ID = 143;
    address internal constant POOL_ADDRESSES_PROVIDER = 0x34793Fb9935F7bB5E5aE920fb963F39063E7A615;
    address internal constant POOL = 0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef;
    address internal constant AAVE_ORACLE = 0x0c02b2c2038066C10Eab8fe1D5Cdb73d5a78A1Bf;
    address internal constant PROTOCOL_DATA_PROVIDER = 0xB65A68B98274ef7D9a60E0C0747dD1BEc3D32fad;
    address internal constant UI_POOL_DATA_PROVIDER = 0xa7D38785be3422c25677A8aa4a44D3a0853A3a17;
    address internal constant USDC = 0x754704Bc059F8C67012fEd69BC8A327a5aafb603;
    address internal constant A_USDC = 0x35a73BAcb179d3740395A3ceCc87FF2e581d6042;
    address internal constant VAR_DEBT_USDC = 0x9F555aB84C4e0a531B50283f09Dba7A97134c4e4;
    address internal constant SYRUP_USDC = 0xaB6e5a0C3799d020c790D34F7B2C02639e238AF7;
    address internal constant A_SYRUP_USDC = 0xbc2A1FA0069e59e2552Ab40889520c7b0D413D9B;
    address internal constant SYRUP_USDC_PRICE_SOURCE = 0xB1f36c815761a3F77CE26c013F646cdCdCd06384;
    address internal constant USDE = 0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34;
    address internal constant A_USDE = 0x37cAbe3eDD86165886877Cc8b6Be10269f21893d;
    address internal constant USDE_PRICE_SOURCE = 0x3abA25B23378A84FD7638E20F9Af86A66000f090;
    address internal constant USDT0 = 0xe7cd86e13AC4309349F30B3435a9d337750fC82D;
    address internal constant MORPHO = 0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    uint8 internal constant EMODE_SYRUP = 1;
    uint8 internal constant EMODE_USDE = 2;
}
