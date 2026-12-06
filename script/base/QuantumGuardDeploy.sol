// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {HookMiner} from "@uniswap/v4-hooks-public/utils/HookMiner.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumGuardHook} from "../../src/QuantumGuardHook.sol";

/// @notice Deployment helpers shared by tests and scripts so that what is tested is what is deployed.
library QuantumGuardDeploy {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// @dev Deterministic CREATE2 deployer (Arachnid proxy), present on Anvil, in forge tests and on
    ///      Base Sepolia. Hook addresses are mined against it.
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    string internal constant HELPER_HEX = "lib/evm-ml-dsa-verifier/helpers/f1600_170.hex";
    string internal constant VERIFIER_ARTIFACT = "artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json";
    string internal constant PREPARE_PY = "lib/evm-ml-dsa-verifier/prepare/prepare.py";

    /// @dev Hook flags: exactly BEFORE_INITIALIZE.
    uint160 internal constant HOOK_FLAGS = uint160(Hooks.BEFORE_INITIALIZE_FLAG);

    /// @notice CREATE a contract whose runtime code is exactly `runtime` (no constructor logic).
    ///         initcode = PUSH2 len, DUP1, PUSH1 0x0c, PUSH1 0, CODECOPY, PUSH1 0, RETURN || runtime
    function deployRaw(bytes memory runtime) internal returns (address a) {
        require(runtime.length > 0 && runtime.length <= 0xffff, "runtime size");
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"80600c6000396000f3", runtime);
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        require(a != address(0) && a.code.length == runtime.length, "raw deploy failed");
    }

    function keccakHelperRuntime() internal view returns (bytes memory) {
        return vm.parseBytes(string.concat("0x", vm.trim(vm.readFile(HELPER_HEX))));
    }

    function deployKeccakHelper() internal returns (address helper) {
        helper = deployRaw(keccakHelperRuntime());
    }

    function deployVerifier(address helper) internal returns (IMLDSAVerifier v) {
        bytes memory init = abi.encodePacked(vm.getCode(VERIFIER_ARTIFACT), abi.encode(helper));
        address a;
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        require(a != address(0), "verifier deploy failed");
        v = IMLDSAVerifier(a);
    }

    /// @notice Runs the upstream prepare.py (pinned commit, Python stdlib only) on a FIPS 204 key.
    function prepareBlob(bytes memory publicKey) internal returns (bytes memory blob) {
        string[] memory cmd = new string[](4);
        cmd[0] = "python3";
        cmd[1] = "-I";
        cmd[2] = PREPARE_PY;
        cmd[3] = vm.toString(publicKey); // 0x-prefixed hex; prepare.py accepts it
        blob = vm.ffi(cmd);
        require(blob.length == 20545 && blob[0] == 0x00, "bad blob");
    }

    function deployBlob(bytes memory blob) internal returns (address) {
        return deployRaw(blob);
    }

    /// @notice Mines a CREATE2 salt for the hook against CREATE2_DEPLOYER and deploys it through it.
    function deployHook(QuantumGuardHook.Config memory cfg) internal returns (QuantumGuardHook hook, bytes32 salt) {
        bytes memory args = abi.encode(cfg);
        bytes memory creation = type(QuantumGuardHook).creationCode;
        address expected;
        (expected, salt) = HookMiner.find(CREATE2_DEPLOYER, HOOK_FLAGS, creation, args);
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, creation, args));
        require(ok && ret.length == 20 && address(bytes20(ret)) == expected, "hook CREATE2 deploy failed");
        hook = QuantumGuardHook(expected);
    }
}
