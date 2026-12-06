// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Test.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MLDSAAccount} from "../src/wallet/MLDSAAccount.sol";
import {MLDSAKeyLib} from "../src/libraries/MLDSAKeyLib.sol";
import {QuantumGuardDeploy} from "../script/base/QuantumGuardDeploy.sol";
import {WalletTestBase} from "./utils/WalletTestBase.sol";

/// @notice ERC-4337 ML-DSA-44 smart account: authorisation, replay/expiry, direct-call protection,
///         permanent key / no recovery, ERC-1271, batching, initCode deployment.
contract MLDSAAccountTest is WalletTestBase {
    bytes32 internal constant SEED = keccak256("clanker-0134987 disposable wallet key A");
    bytes32 internal constant OTHER = keccak256("clanker-0134987 disposable wallet key B");

    MLDSAAccount internal account;
    MockERC20 internal token;
    address internal alice = makeAddr("alice");

    function setUp() public {
        _deployWalletInfra();
        account = _newAccount(SEED);
        token = new MockERC20("Test", "TST", 18);
        token.mint(address(account), 1_000 ether);
    }

    // ------------------------------------------------------------------ key generation / registration

    function test_keyGenerationAndPermanentRegistration() public {
        bytes memory pk = ffiPublicKey(SEED);
        assertEq(pk.length, 1312);
        assertEq(account.publicKeyHash(), keccak256(pk));
        assertEq(account.pkBlobCodehash(), account.pkBlob().codehash);
        assertEq(address(account.entryPoint()), address(entryPoint));
        assertTrue(factory.isAccount(address(account)));
        assertEq(factory.getAddress(pk, account.pkBlob()), address(account));
        // creating again returns the same account (no re-registration, no second key)
        assertEq(address(factory.createAccount(pk, account.pkBlob())), address(account));
    }

    function test_degenerateOrMismatchedKeysCannotBeRegistered() public {
        bytes memory degenerate = new bytes(1312);
        address dblob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(degenerate));
        vm.expectRevert(abi.encodeWithSelector(MLDSAKeyLib.DegeneratePublicKey.selector, 0));
        factory.createAccount(degenerate, dblob);
        // a blob that belongs to another key
        bytes memory otherPk = ffiPublicKey(OTHER);
        address wrongBlob = account.pkBlob();
        vm.expectRevert(MLDSAKeyLib.PkBlobDoesNotMatchPublicKey.selector);
        factory.createAccount(otherPk, wrongBlob);
    }

    function test_signerAndContractEncodeIdenticalMessages() public view {
        bytes32 h = keccak256("op");
        assertEq(account.userOpMessage(h, 7, 3), abi.encode(account.USEROP_DOMAIN_TAG(), h, uint256(7), uint256(3)));
        assertEq(account.userOpMessage(h, 7, 3).length, 128);
    }

    // ------------------------------------------------------------------ valid operations

    function test_validUserOp_nativeTransfer() public {
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        uint256 g = gasleft();
        OpResult memory r = _handle(op);
        g -= gasleft();
        assertTrue(r.success);
        assertEq(alice.balance, 1 ether);
        assertEq(entryPoint.getNonce(address(account), 0), 1);
        console2.log("handleOps gas, ML-DSA-44 UserOperation (native transfer):", g);
    }

    function test_validUserOp_erc20TransferApproveAndContractCall_batch() public {
        MLDSAAccount.Call[] memory calls = new MLDSAAccount.Call[](3);
        calls[0] = MLDSAAccount.Call(address(token), 0, abi.encodeCall(token.transfer, (alice, 10 ether)));
        calls[1] = MLDSAAccount.Call(address(token), 0, abi.encodeCall(token.approve, (alice, 5 ether)));
        calls[2] = MLDSAAccount.Call(address(token), 0, abi.encodeCall(token.mint, (address(account), 1 ether)));
        OpResult memory r = _handle(_sign(_op(address(account), _batch(calls)), SEED));
        assertTrue(r.success);
        assertEq(token.balanceOf(alice), 10 ether);
        assertEq(token.allowance(address(account), alice), 5 ether);
        assertEq(token.balanceOf(address(account)), 991 ether);
    }

    function test_batchIsAtomic() public {
        MLDSAAccount.Call[] memory calls = new MLDSAAccount.Call[](2);
        calls[0] = MLDSAAccount.Call(address(token), 0, abi.encodeCall(token.transfer, (alice, 10 ether)));
        calls[1] = MLDSAAccount.Call(address(token), 0, abi.encodeCall(token.transfer, (alice, 10_000 ether))); // fails
        OpResult memory r = _handle(_sign(_op(address(account), _batch(calls)), SEED));
        assertFalse(r.success);
        assertEq(token.balanceOf(alice), 0, "first call rolled back");
        assertEq(token.balanceOf(address(account)), 1_000 ether);
    }

    function test_accountDeployedThroughInitCode() public {
        bytes32 seedC = keccak256("clanker-0134987 disposable wallet key C");
        bytes memory pk = ffiPublicKey(seedC);
        address blob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(pk));
        address predicted = factory.getAddress(pk, blob);
        vm.deal(predicted, 1 ether);
        PackedUserOperation memory op = _op(predicted, _exec(alice, 0.1 ether, ""));
        op.initCode = abi.encodePacked(address(factory), abi.encodeCall(factory.createAccount, (pk, blob)));
        op.accountGasLimits = bytes32((uint256(8_000_000) << 128) | CALL_GAS);
        OpResult memory r = _handle(_sign(op, seedC));
        assertTrue(r.success);
        assertTrue(factory.isAccount(predicted));
        assertEq(alice.balance, 0.1 ether);
    }

    // ------------------------------------------------------------------ rejected operations

    function test_invalidSignatureRejected() public {
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        op.signature[1000] = bytes1(uint8(op.signature[1000]) ^ 0x01);
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        op.signature = new bytes(12 + 2420);
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        op.signature = hex"";
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        assertEq(alice.balance, 0);
    }

    function test_wrongPublicKeyRejected() public {
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), OTHER);
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
    }

    function test_modifiedOperationRejected() public {
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        op.callData = _exec(alice, 2 ether, ""); // change the call after signing
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        op.gasFees = bytes32((uint256(1 gwei) << 128) | 50 gwei); // change gas pricing after signing
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        op.signature[0] = 0xff; // extend validUntil after signing
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
    }

    function test_replayRejected() public {
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        assertTrue(_handle(op).success);
        vm.expectRevert(_aa("AA25 invalid account nonce"));
        entryPoint.handleOps(_ops(op), bundler);
        assertEq(alice.balance, 1 ether);
    }

    function test_expiredAndNotYetValidRejected() public {
        vm.warp(1_000_000);
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED, uint48(_now() - 1), 0);
        vm.expectRevert(_aa("AA22 expired or not due"));
        entryPoint.handleOps(_ops(op), bundler);
        op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED, 0, uint48(_now() + 1 hours));
        vm.expectRevert(_aa("AA22 expired or not due"));
        entryPoint.handleOps(_ops(op), bundler);
    }

    function test_unauthorizedDirectExecutionRejected() public {
        vm.prank(alice);
        vm.expectRevert("account: not from EntryPoint");
        account.execute(alice, 1 ether, "");
        vm.prank(alice);
        vm.expectRevert("account: not from EntryPoint");
        account.executeBatch(new MLDSAAccount.Call[](0));
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), SEED);
        bytes32 h = entryPoint.getUserOpHash(op);
        vm.prank(alice);
        vm.expectRevert("account: not from EntryPoint");
        account.validateUserOp(op, h, 0);
        assertEq(alice.balance, 0);
    }

    // ------------------------------------------------------------------ permanent key, no recovery

    function test_lostKeyHasNoRecoveryPath() public {
        // (a) the runtime has no SSTORE, DELEGATECALL, CALLCODE, CREATE/CREATE2 or SELFDESTRUCT:
        //     nothing can ever change the registered key or install another authority.
        bytes memory code = address(account).code;
        for (uint256 i; i < code.length; ++i) {
            uint8 op = uint8(code[i]);
            if (op >= 0x60 && op <= 0x7f) {
                i += op - 0x5f;
                continue;
            }
            assertTrue(op != 0x55, "SSTORE present");
            assertTrue(op != 0xf4 && op != 0xf2, "DELEGATECALL/CALLCODE present");
            assertTrue(op != 0xf0 && op != 0xf5, "CREATE present");
            assertTrue(op != 0xff, "SELFDESTRUCT present");
        }
        // (b) no recovery / owner / guardian entry points exist
        string[6] memory guesses = [
            "transferOwnership(address)",
            "setPublicKey(bytes)",
            "recover(address)",
            "addGuardian(address)",
            "rotateKey(bytes)",
            "upgradeTo(address)"
        ];
        for (uint256 i; i < guesses.length; ++i) {
            (bool ok,) = address(account).call(abi.encodeWithSignature(guesses[i], alice));
            assertFalse(ok, guesses[i]);
        }
        // (c) without the key, every possible signer fails (another ML-DSA key, empty, random)
        PackedUserOperation memory op = _sign(_op(address(account), _exec(alice, 1 ether, "")), OTHER);
        vm.expectRevert(_aa("AA24 signature error"));
        entryPoint.handleOps(_ops(op), bundler);
        assertEq(alice.balance, 0);
        assertEq(address(account).balance, 100 ether, "funds remain locked in the account forever");
    }

    // ------------------------------------------------------------------ ERC-1271

    function test_erc1271() public {
        bytes32 h = keccak256("an off-chain order");
        bytes memory sig = ffiSign1271(SEED, block.chainid, address(account), h);
        uint256 g = gasleft();
        assertEq(account.isValidSignature(h, sig), bytes4(0x1626ba7e));
        g -= gasleft();
        console2.log("isValidSignature gas:", g);
        assertEq(account.isValidSignature(keccak256("other"), sig), bytes4(0xffffffff));
        assertEq(account.isValidSignature(h, ffiSign1271(OTHER, block.chainid, address(account), h)), bytes4(0xffffffff));
        assertEq(account.isValidSignature(h, ffiSign1271(SEED, 1, address(account), h)), bytes4(0xffffffff), "chain bound");
        assertEq(account.isValidSignature(h, ""), bytes4(0xffffffff));
    }
}
