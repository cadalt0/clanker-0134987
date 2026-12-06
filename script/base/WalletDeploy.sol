// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-hooks-public/utils/HookMiner.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {QuantumSwapGuardHook} from "../../src/QuantumSwapGuardHook.sol";

/// @notice Deployment helpers for the ERC-4337 wallet + swap-guard extension (shared by tests and scripts).
library WalletDeploy {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    /// @dev Built by script/build-entrypoint.sh from the pinned v0.7.0 source with upstream settings;
    ///      executable bytecode equals the canonical 0x0000000071727De22E5E9d8BAf0edAc6f37da032.
    string internal constant ENTRYPOINT_ARTIFACT = "artifacts/entrypoint/EntryPoint.sol/EntryPoint.json";
    uint160 internal constant SWAP_GUARD_FLAGS = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_SWAP_FLAG);

    function deployEntryPoint() internal returns (IEntryPoint ep) {
        bytes memory init = vm.getCode(ENTRYPOINT_ARTIFACT);
        address a;
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        require(a != address(0), "EntryPoint deploy failed");
        ep = IEntryPoint(a);
    }

    /// @notice Mines a CREATE2 salt (BEFORE_INITIALIZE | AFTER_SWAP exactly) and deploys through the proxy.
    function deploySwapGuardHook(QuantumSwapGuardHook.Config memory cfg)
        internal
        returns (QuantumSwapGuardHook hook, bytes32 salt)
    {
        bytes memory args = abi.encode(cfg);
        bytes memory creation = type(QuantumSwapGuardHook).creationCode;
        address expected;
        (expected, salt) = HookMiner.find(CREATE2_DEPLOYER, SWAP_GUARD_FLAGS, creation, args);
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, creation, args));
        require(ok && ret.length == 20 && address(bytes20(ret)) == expected, "swap guard hook deploy failed");
        hook = QuantumSwapGuardHook(expected);
    }
}
