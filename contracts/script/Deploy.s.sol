// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {Valva} from "../src/Valva.sol";
import {ValvaCash} from "../src/ValvaCash.sol";
import {MonadAddresses as M} from "../src/Addresses.sol";

/// @notice Deploys Valva (lists the syrupUSDC and USDe markets) and ValvaCash (the USDC cash door).
/// Constructor parameters come from the environment (spec 8.1):
///   demo (fork / Tenderly):     MIN_ORDER=100e6  MAX_ORDER=max     MIN_ORDER_AGE=1
///   first mainnet opening:      MIN_ORDER=10e6   MAX_ORDER=1000e6  MIN_ORDER_AGE=20
/// Usage:
///   forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --private-key $PK
contract Deploy is Script {
    function run() external returns (Valva valva) {
        address deployer = msg.sender;
        uint256 minOrder = vm.envOr("MIN_ORDER", uint256(100e6));
        uint256 maxOrder = vm.envOr("MAX_ORDER", uint256(type(uint128).max));
        uint256 minOrderAge = vm.envOr("MIN_ORDER_AGE", uint256(1));
        uint256 depositBase = vm.envOr("DEPOSIT_BASE", uint256(1 ether));
        address treasury = vm.envOr("TREASURY", deployer);
        address owner = vm.envOr("OWNER", deployer);
        address syrupRef = vm.envOr("SYRUP_REF_FEED", address(0));
        address usdeRef = vm.envOr("USDE_REF_FEED", address(0));
        string memory outName = vm.envOr("DEPLOY_NAME", string("local"));

        vm.startBroadcast();
        valva = new Valva(
            Valva.Config({
                pool: M.POOL,
                oracle: M.AAVE_ORACLE,
                morpho: M.MORPHO,
                usdc: M.USDC,
                treasury: treasury,
                owner: owner,
                minOrder: minOrder,
                maxOrder: maxOrder,
                minOrderAge: minOrderAge,
                depositBase: depositBase
            })
        );
        ValvaCash cash = new ValvaCash(M.USDC, M.A_USDC, treasury, minOrder);
        if (owner == deployer) {
            valva.addMarket(M.SYRUP_USDC, syrupRef);
            valva.addMarket(M.USDE, usdeRef);
        }
        vm.stopBroadcast();

        console2.log("Valva deployed at", address(valva));
        console2.log("ValvaCash deployed at", address(cash));
        string memory j = "deploy";
        vm.serializeAddress(j, "valva", address(valva));
        vm.serializeAddress(j, "cash", address(cash));
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeUint(j, "block", block.number);
        vm.serializeUint(j, "minOrder", minOrder);
        vm.serializeUint(j, "maxOrder", maxOrder);
        string memory out = vm.serializeUint(j, "minOrderAge", minOrderAge);
        vm.writeJson(out, string.concat("../deployments/", outName, ".json"));
    }
}
