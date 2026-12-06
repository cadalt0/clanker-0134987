// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// @notice Bridge to the independent ML-DSA-44 signer (signer/cli.mjs, noble post-quantum) via ffi.
///         Test keys are DISPOSABLE seeds derived from public strings; they protect nothing.
abstract contract SignerFFI {
    Vm private constant vm_ = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function _node(string[] memory args) private returns (bytes memory) {
        string[] memory cmd = new string[](args.length + 2);
        cmd[0] = "node";
        cmd[1] = "signer/cli.mjs";
        for (uint256 i; i < args.length; ++i) {
            cmd[i + 2] = args[i];
        }
        return vm_.ffi(cmd);
    }

    function ffiPublicKey(bytes32 seed) internal returns (bytes memory) {
        string[] memory a = new string[](3);
        a[0] = "test-pk";
        a[1] = "--insecure-test-seed";
        a[2] = vm_.toString(seed);
        return _node(a);
    }

    /// @param mode hedged | deterministic | context:<hex> | prehash:sha256 | prehash:sha512
    function ffiSign(bytes32 seed, bytes memory message, string memory mode) internal returns (bytes memory) {
        string[] memory a = new string[](7);
        a[0] = "test-sign";
        a[1] = "--insecure-test-seed";
        a[2] = vm_.toString(seed);
        a[3] = "--msg";
        a[4] = message.length == 0 ? "0x" : vm_.toString(message);
        a[5] = "--mode";
        a[6] = mode;
        return _node(a);
    }

    struct FeeFields {
        uint256 chainId;
        address hook;
        bytes32 poolId;
        uint24 fee;
        uint256 nonce;
        uint256 deadline;
    }

    function _feeArgs(string memory cmd, FeeFields memory f, uint256 extra) private pure returns (string[] memory a) {
        a = new string[](13 + extra);
        a[0] = cmd;
        a[1] = "--chain-id";
        a[2] = vm_.toString(f.chainId);
        a[3] = "--hook";
        a[4] = vm_.toString(f.hook);
        a[5] = "--pool-id";
        a[6] = vm_.toString(f.poolId);
        a[7] = "--fee";
        a[8] = vm_.toString(uint256(f.fee));
        a[9] = "--nonce";
        a[10] = vm_.toString(f.nonce);
        a[11] = "--deadline";
        a[12] = vm_.toString(f.deadline);
    }

    /// @notice Signer computes the message itself (signer/src/message.mjs) and signs it (hedged).
    function ffiSignFee(bytes32 seed, FeeFields memory f) internal returns (bytes memory) {
        string[] memory a = _feeArgs("test-sign-fee", f, 2);
        a[13] = "--insecure-test-seed";
        a[14] = vm_.toString(seed);
        return _node(a);
    }

    /// @notice The signer's encoding of the fee message (to cross-check against the contract).
    function ffiFeeMessage(FeeFields memory f, bytes32 publicKeyHash) internal returns (bytes memory) {
        string[] memory a = _feeArgs("message", f, 2);
        a[13] = "--pk-hash";
        a[14] = vm_.toString(publicKeyHash);
        return _node(a);
    }
}
