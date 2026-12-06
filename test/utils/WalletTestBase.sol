// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {MLDSAAccount} from "../../src/wallet/MLDSAAccount.sol";
import {MLDSAAccountFactory} from "../../src/wallet/MLDSAAccountFactory.sol";
import {QuantumGuardDeploy} from "../../script/base/QuantumGuardDeploy.sol";
import {WalletDeploy} from "../../script/base/WalletDeploy.sol";
import {SignerFFI} from "./SignerFFI.sol";
import {WalletFFI} from "./WalletFFI.sol";

/// @notice Shared setup: canonical EntryPoint v0.7 (built from pinned source), ML-DSA verifier stack,
///         account factory, and helpers to build / sign / submit UserOperations like a bundler would.
abstract contract WalletTestBase is Test, Deployers, SignerFFI, WalletFFI {
    IEntryPoint internal entryPoint;
    address internal helper;
    IMLDSAVerifier internal verifier;
    MLDSAAccountFactory internal factory;
    address payable internal bundler;

    uint128 internal constant VERIFICATION_GAS = 3_000_000;
    uint128 internal constant CALL_GAS = 4_000_000;

    struct OpResult {
        bool success;
        bytes revertReason;
        uint256 actualGasCost;
    }

    function _deployWalletInfra() internal {
        bundler = payable(makeAddr("bundler (any EOA can call handleOps)"));
        entryPoint = WalletDeploy.deployEntryPoint();
        helper = QuantumGuardDeploy.deployKeccakHelper();
        verifier = QuantumGuardDeploy.deployVerifier(helper);
        factory = new MLDSAAccountFactory(entryPoint, verifier, helper);
    }

    function _newAccount(bytes32 seed) internal returns (MLDSAAccount account) {
        bytes memory pk = ffiPublicKey(seed);
        address blob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(pk));
        account = factory.createAccount(pk, blob);
        vm.deal(address(account), 100 ether);
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _op(address sender, bytes memory callData) internal view returns (PackedUserOperation memory op) {
        op.sender = sender;
        op.nonce = entryPoint.getNonce(sender, 0);
        op.initCode = "";
        op.callData = callData;
        op.accountGasLimits = bytes32((uint256(VERIFICATION_GAS) << 128) | CALL_GAS);
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | 2 gwei);
        op.paymasterAndData = "";
    }

    function _sign(PackedUserOperation memory op, bytes32 seed, uint48 validUntil, uint48 validAfter)
        internal
        returns (PackedUserOperation memory)
    {
        op.signature = ffiSignUserOp(seed, entryPoint.getUserOpHash(op), validUntil, validAfter);
        return op;
    }

    function _sign(PackedUserOperation memory op, bytes32 seed) internal returns (PackedUserOperation memory) {
        return _sign(op, seed, uint48(_now() + 1 hours), 0);
    }

    function _ops(PackedUserOperation memory op) internal pure returns (PackedUserOperation[] memory ops) {
        ops = new PackedUserOperation[](1);
        ops[0] = op;
    }

    /// @notice Submits like a bundler and returns the execution outcome from the EntryPoint's events.
    function _handle(PackedUserOperation memory op) internal returns (OpResult memory r) {
        bytes32 h = entryPoint.getUserOpHash(op);
        vm.recordLogs();
        vm.prank(bundler, bundler);
        entryPoint.handleOps(_ops(op), bundler);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(entryPoint) || logs[i].topics.length < 2 || logs[i].topics[1] != h) continue;
            if (logs[i].topics[0] == IEntryPoint.UserOperationEvent.selector) {
                (, r.success, r.actualGasCost,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                found = true;
            } else if (logs[i].topics[0] == IEntryPoint.UserOperationRevertReason.selector) {
                (, r.revertReason) = abi.decode(logs[i].data, (uint256, bytes));
            }
        }
        require(found, "no UserOperationEvent");
    }

    function _exec(address target, uint256 value, bytes memory data) internal pure returns (bytes memory) {
        return abi.encodeCall(MLDSAAccount.execute, (target, value, data));
    }

    function _batch(MLDSAAccount.Call[] memory calls) internal pure returns (bytes memory) {
        return abi.encodeCall(MLDSAAccount.executeBatch, (calls));
    }

    function _aa(string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, reason);
    }
}
