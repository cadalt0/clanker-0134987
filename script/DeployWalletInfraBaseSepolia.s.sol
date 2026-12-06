// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumSwapRouter} from "../src/swap/QuantumSwapRouter.sol";
import {MLDSAAccountFactory} from "../src/wallet/MLDSAAccountFactory.sol";

/// @notice BASE SEPOLIA ONLY. Stage 1 of the wallet deployment. Reuses (never redeploys) the official
///         PoolManager, the canonical ERC-4337 EntryPoint v0.7, and the existing MLDSA44Verifier and Keccak
///         helper recorded in deployments/base-sepolia.json (verified by script/preflight-base-sepolia.py).
///         Deploys: MLDSAAccountFactory, QuantumSwapRouter and two worthless test tokens.
///
///         NOTE: there is no "MLDSAAccount implementation" contract. By design accounts are not proxies:
///         the factory CREATE2-deploys a standalone, immutable MLDSAAccount per key (no upgrade path).
/// Env: DEPLOYER_PRIVATE_KEY. Output: deployments/base-sepolia-wallet-stage1.json
contract DeployWalletInfraBaseSepolia is Script {
    address internal constant ENTRYPOINT_V07 = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;

    function run() external {
        require(block.chainid == 84532, "Base Sepolia (84532) only");
        string memory old = vm.readFile("deployments/base-sepolia.json");
        IPoolManager manager = IPoolManager(vm.parseJsonAddress(old, ".poolManager"));
        IMLDSAVerifier verifier = IMLDSAVerifier(vm.parseJsonAddress(old, ".mldsaVerifier"));
        address helper = vm.parseJsonAddress(old, ".keccakHelper");
        require(address(manager) == 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408, "unexpected PoolManager");
        require(ENTRYPOINT_V07.code.length == 16035, "canonical EntryPoint v0.7 missing");
        require(helper.codehash == 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b, "bad helper");

        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        MLDSAAccountFactory factory = new MLDSAAccountFactory(IEntryPoint(ENTRYPOINT_V07), verifier, helper);
        QuantumSwapRouter router = new QuantumSwapRouter(manager);
        MockERC20 qUSD = new MockERC20("Quantum Test USD", "qUSD", 6);
        MockERC20 qETH = new MockERC20("Quantum Test ETH", "qETH", 18);
        vm.stopBroadcast();

        string memory j = "stage1";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "entryPoint", ENTRYPOINT_V07);
        vm.serializeAddress(j, "poolManager", address(manager));
        vm.serializeAddress(j, "mldsaVerifier", address(verifier));
        vm.serializeAddress(j, "keccakHelper", helper);
        vm.serializeAddress(j, "accountFactory", address(factory));
        vm.serializeAddress(j, "quantumSwapRouter", address(router));
        vm.serializeAddress(j, "qUSD", address(qUSD));
        string memory json = vm.serializeAddress(j, "qETH", address(qETH));
        vm.writeJson(json, "deployments/base-sepolia-wallet-stage1.json");
        console2.log("factory:", address(factory));
        console2.log("router :", address(router));
    }
}
