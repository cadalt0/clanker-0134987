// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {HookMiner} from "@uniswap/v4-hooks-public/utils/HookMiner.sol";
import {QuantumGuardHook} from "../src/QuantumGuardHook.sol";
import {QuantumGuardDeploy} from "../script/base/QuantumGuardDeploy.sol";
import {SignerFFI} from "./utils/SignerFFI.sol";

/// @notice M2/M3 — QuantumGuardHook on the official Uniswap v4 PoolManager (v4-core, pinned), using
///         the official v4-core test harness (Deployers: PoolManager + PoolModifyLiquidityTest + PoolSwapTest).
contract QuantumGuardHookTest is Test, Deployers, SignerFFI {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    bytes32 internal constant SEED = keccak256("clanker-0134987 disposable hook test key");
    bytes32 internal constant OTHER_SEED = keccak256("clanker-0134987 disposable OTHER key");

    uint24 internal constant INITIAL_FEE = 3000; // 0.30%
    uint24 internal constant MIN_FEE = 500; // 0.05%
    uint24 internal constant MAX_FEE = 10000; // 1.00%
    uint24 internal constant MAX_STEP = 2000; // 0.20% per update
    uint32 internal constant INTERVAL = 1 hours;
    int24 internal constant TICK_SPACING = 60;

    QuantumGuardHook internal hook;
    IMLDSAVerifier internal verifier;
    address internal helper;
    address internal blob;
    bytes internal pk;

    function setUp() public {
        deployFreshManagerAndRouters();
        (currency0, currency1) = deployMintAndApprove2Currencies();
        helper = QuantumGuardDeploy.deployKeccakHelper();
        verifier = QuantumGuardDeploy.deployVerifier(helper);
        pk = ffiPublicKey(SEED);
        blob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(pk));
        (hook,) = QuantumGuardDeploy.deployHook(_cfg());
        key = hook.poolKey();
        modifyLiquidityRouter.modifyLiquidity(key, LIQUIDITY_PARAMS, ZERO_BYTES);
    }

    // ------------------------------------------------------------------ helpers

    function _cfg() internal view returns (QuantumGuardHook.Config memory c) {
        c = QuantumGuardHook.Config({
            poolManager: manager,
            verifier: verifier,
            keccakHelper: helper,
            pkBlob: blob,
            publicKey: pk,
            currency0: currency0,
            currency1: currency1,
            tickSpacing: TICK_SPACING,
            sqrtPriceX96: SQRT_PRICE_1_1,
            initialFee: INITIAL_FEE,
            minFee: MIN_FEE,
            maxFee: MAX_FEE,
            maxFeeStep: MAX_STEP,
            minUpdateInterval: INTERVAL
        });
    }

    function _fields(uint24 fee, uint256 n, uint256 deadline) internal view returns (FeeFields memory) {
        return FeeFields({
            chainId: block.chainid,
            hook: address(hook),
            poolId: PoolId.unwrap(hook.poolId()),
            fee: fee,
            nonce: n,
            deadline: deadline
        });
    }

    function _sign(uint24 fee, uint256 n, uint256 deadline) internal returns (bytes memory) {
        return ffiSignFee(SEED, _fields(fee, n, deadline));
    }

    function _lpFee() internal view returns (uint24 fee) {
        (,,, fee) = manager.getSlot0(key.toId());
    }

    /// @dev Read time through the cheatcode: with via-IR, `block.timestamp` may be cached across vm.warp.
    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _ready() internal {
        vm.warp(_now() + INTERVAL);
    }

    function _swapExactIn(int256 amountIn) internal returns (int128 out) {
        BalanceDelta d = swap(key, true, -amountIn, ZERO_BYTES);
        out = d.amount1();
    }

    // ------------------------------------------------------------------ deployment / integration facts

    function test_hookAddressEncodesExactlyBeforeInitialize() public view {
        assertEq(uint160(address(hook)) & Hooks.ALL_HOOK_MASK, Hooks.BEFORE_INITIALIZE_FLAG);
    }

    function test_poolCreatedOnOfficialPoolManagerWithInitialFee() public view {
        (uint160 sqrtPriceX96,,, uint24 lpFee) = manager.getSlot0(key.toId());
        assertEq(sqrtPriceX96, SQRT_PRICE_1_1);
        assertEq(lpFee, INITIAL_FEE, "no 0%-fee window: initial fee set in constructor");
        assertEq(key.fee, LPFeeLibrary.DYNAMIC_FEE_FLAG);
        assertEq(address(key.hooks), address(hook));
        assertEq(hook.publicKeyHash(), keccak256(pk));
        assertEq(hook.pkBlob(), blob);
        assertEq(hook.pkBlobCodehash(), blob.codehash);
    }

    function test_signerAndContractEncodeIdenticalMessage() public {
        FeeFields memory f = _fields(4321, 7, 1_900_000_000);
        assertEq(ffiFeeMessage(f, keccak256(pk)), hook.feeUpdateMessage(4321, 7, 1_900_000_000));
        assertEq(hook.feeUpdateMessage(4321, 7, 1_900_000_000).length, 288);
    }

    // ------------------------------------------------------------------ 1. valid update

    function test_01_validSignatureUpdatesFee() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = _sign(4000, 0, deadline);
        vm.expectEmit(true, true, false, true, address(hook));
        emit QuantumGuardHook.DynamicFeeUpdated(hook.poolId(), 0, INITIAL_FEE, 4000);
        uint256 g = gasleft();
        hook.updateFee(4000, 0, deadline, sig);
        g -= gasleft();
        console2.log("updateFee() gas (incl. ML-DSA-44 verification):", g);
        assertEq(_lpFee(), 4000);
        assertEq(hook.currentFee(), 4000);
        assertEq(hook.nonce(), 1);
        assertEq(hook.lastFeeUpdate(), _now());
    }

    // ------------------------------------------------------------------ 2-9. rejected signatures

    function test_02_invalidSignatureRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = _sign(4000, 0, deadline);
        sig[500] = bytes1(uint8(sig[500]) ^ 0x01);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, sig);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, new bytes(2420));
        assertEq(_lpFee(), INITIAL_FEE);
    }

    function test_03_modifiedFeeRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = _sign(4000, 0, deadline);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4500, 0, deadline, sig);
    }

    function test_04_modifiedNonceRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sigForNonce1 = _sign(4000, 1, deadline);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector); // submitted as nonce 0
        hook.updateFee(4000, 0, deadline, sigForNonce1);
        vm.expectRevert(QuantumGuardHook.InvalidNonce.selector); // submitted honestly as nonce 1
        hook.updateFee(4000, 1, deadline, sigForNonce1);
    }

    function test_05_expiredSignatureRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = _sign(4000, 0, deadline);
        vm.warp(deadline + 1);
        vm.expectRevert(QuantumGuardHook.SignatureExpired.selector);
        hook.updateFee(4000, 0, deadline, sig);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector); // cannot extend the deadline
        hook.updateFee(4000, 0, deadline + 1 hours, sig);
    }

    function test_06_replayedSignatureRejected() public {
        _ready();
        uint256 deadline = _now() + 1 days;
        bytes memory sig = _sign(4000, 0, deadline);
        hook.updateFee(4000, 0, deadline, sig);
        _ready();
        vm.expectRevert(QuantumGuardHook.InvalidNonce.selector);
        hook.updateFee(4000, 0, deadline, sig);
    }

    function test_07_wrongChainIdRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        FeeFields memory f = _fields(4000, 0, deadline);
        f.chainId = 84532; // Base Sepolia
        bytes memory sigOtherChain = ffiSignFee(SEED, f);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, sigOtherChain);

        bytes memory sigHere = _sign(4000, 0, deadline);
        vm.chainId(84532); // same signature replayed on another chain
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, sigHere);
    }

    function test_08_wrongHookAddressRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        FeeFields memory f = _fields(4000, 0, deadline);
        f.hook = address(0x1234);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, ffiSignFee(SEED, f));
    }

    function test_09_wrongPoolIdRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        FeeFields memory f = _fields(4000, 0, deadline);
        f.poolId = keccak256("another pool");
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, ffiSignFee(SEED, f));
    }

    function test_09b_otherMlDsaKeyRejected() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = ffiSignFee(OTHER_SEED, _fields(4000, 0, deadline));
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, sig);
    }

    // ------------------------------------------------------------------ 10. no ECDSA authority

    function test_10_ecdsaOnlyAuthorizationFails() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        address deployerEoa = makeAddr("pool deployer / any ECDSA account");
        // An ECDSA-authenticated sender with no valid ML-DSA signature gets nothing.
        vm.prank(deployerEoa);
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, "");
        vm.prank(address(this)); // the account that deployed and funded everything
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, new bytes(2420));
        // Nobody but the hook can call the official PoolManager fee setter.
        vm.prank(deployerEoa);
        vm.expectRevert(IPoolManager.UnauthorizedDynamicLPFeeUpdate.selector);
        manager.updateDynamicLPFee(key, 4000);
        assertEq(_lpFee(), INITIAL_FEE);
    }

    // ------------------------------------------------------------------ 11. key cannot be replaced

    function test_11_publicKeyCannotBeReplaced() public {
        // (a) no dangerous opcodes in the deployed hook (PUSH immediates skipped)
        bytes memory code = address(hook).code;
        for (uint256 i; i < code.length; ++i) {
            uint8 op = uint8(code[i]);
            if (op >= 0x60 && op <= 0x7f) {
                i += op - 0x5f;
                continue;
            }
            assertTrue(op != 0xf4, "DELEGATECALL present");
            assertTrue(op != 0xff, "SELFDESTRUCT present");
            assertTrue(op != 0xf2, "CALLCODE present");
            assertTrue(op != 0xf0 && op != 0xf5, "CREATE present");
        }
        // (b) key material lives in immutables (code); storage holds only nonce and lastFeeUpdate
        _ready();
        uint256 deadline = _now() + 10 minutes;
        hook.updateFee(4000, 0, deadline, _sign(4000, 0, deadline));
        assertEq(uint256(vm.load(address(hook), bytes32(uint256(0)))), 1, "slot0 = nonce");
        assertEq(uint256(vm.load(address(hook), bytes32(uint256(1)))), _now(), "slot1 = lastFeeUpdate");
        for (uint256 s = 2; s < 16; ++s) {
            assertEq(vm.load(address(hook), bytes32(s)), bytes32(0), "unexpected storage");
        }
        assertEq(hook.pkBlob(), blob);
        assertEq(hook.publicKeyHash(), keccak256(pk));
        // (c) no fallback / unknown selectors (e.g. a would-be setPublicKey)
        (bool ok,) = address(hook).call(abi.encodeWithSignature("setPublicKey(bytes)", ffiPublicKey(OTHER_SEED)));
        assertFalse(ok, "unknown selector must revert");
        (ok,) = address(hook).call{value: 1}("");
        assertFalse(ok, "no receive/fallback");
    }

    function test_11b_tamperedBlobDetected() public {
        // Not achievable on a real chain (data contract, no selfdestruct, EIP-6780); simulated with
        // vm.etch to exercise the defence-in-depth EXTCODEHASH re-check.
        bytes memory otherBlob = QuantumGuardDeploy.prepareBlob(ffiPublicKey(OTHER_SEED));
        vm.etch(blob, otherBlob);
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = ffiSignFee(OTHER_SEED, _fields(4000, 0, deadline));
        vm.expectRevert(QuantumGuardHook.PkBlobTampered.selector);
        hook.updateFee(4000, 0, deadline, sig);
    }

    // ------------------------------------------------------------------ 12. malformed keys / blobs

    function _deployExpectRevert(QuantumGuardHook.Config memory c, bytes memory err) internal {
        (address expected, bytes32 salt) = HookMiner.find(
            address(this), QuantumGuardDeploy.HOOK_FLAGS, type(QuantumGuardHook).creationCode, abi.encode(c)
        );
        expected;
        vm.expectRevert(err);
        new QuantumGuardHook{salt: salt}(c);
    }

    function _freshCurrencies(QuantumGuardHook.Config memory c) internal {
        (Currency a, Currency b) = deployMintAndApprove2Currencies();
        c.currency0 = a;
        c.currency1 = b;
    }

    function test_12_malformedKeysAndBlobsRejected() public {
        QuantumGuardHook.Config memory c = _cfg();
        _freshCurrencies(c);

        // wrong public key length
        c.publicKey = bytes.concat(pk, hex"00");
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidPublicKeyLength.selector));
        c.publicKey = pk;

        // degenerate key (t1 = 0 everywhere): rejected by the floor even with a correct blob
        bytes memory degenerate = new bytes(1312);
        c.publicKey = degenerate;
        c.pkBlob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(degenerate));
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.DegeneratePublicKey.selector, 0));
        c.publicKey = pk;

        bytes memory good = QuantumGuardDeploy.prepareBlob(pk);
        // truncated blob
        bytes memory t = new bytes(good.length - 1);
        for (uint256 i; i < t.length; ++i) t[i] = good[i];
        c.pkBlob = QuantumGuardDeploy.deployRaw(t);
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidPkBlob.selector));
        // non-zero prefix
        bytes memory p = bytes.concat(good);
        p[0] = 0x01;
        c.pkBlob = QuantumGuardDeploy.deployRaw(p);
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidPkBlob.selector));
        // blob of a different key (tr mismatch)
        c.pkBlob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(ffiPublicKey(OTHER_SEED)));
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.PkBlobDoesNotMatchPublicKey.selector));
        // non-canonical coefficient: last coefficient of the first t1hat word set to q (keeps tr)
        bytes memory nc = bytes.concat(good);
        // word 0 starts at blob offset 65; coefficient s=7 occupies the top 4 bytes of the word
        nc[65] = 0x00;
        nc[66] = 0x7f;
        nc[67] = 0xe0;
        nc[68] = 0x01; // 0x007fe001 = 8380417 = q
        c.pkBlob = QuantumGuardDeploy.deployRaw(nc);
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.NonCanonicalPkBlob.selector));
        c.pkBlob = blob;

        // wrong Keccak helper / missing verifier
        c.keccakHelper = address(verifier);
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidKeccakHelper.selector));
        c.keccakHelper = helper;
        c.verifier = IMLDSAVerifier(address(0xdead));
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidVerifier.selector));
        c.verifier = verifier;

        // bad fee configuration
        c.maxFee = 1_000_001;
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidFeeConfig.selector));
        c.maxFee = MAX_FEE;
        c.initialFee = MAX_FEE + 1;
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidFeeConfig.selector));
        c.initialFee = INITIAL_FEE;
        c.maxFeeStep = 0;
        _deployExpectRevert(c, abi.encodeWithSelector(QuantumGuardHook.InvalidFeeConfig.selector));
    }

    function test_12b_noOtherPoolCanUseThisHook() public {
        (Currency a, Currency b) = deployMintAndApprove2Currencies();
        PoolKey memory k = PoolKey(a, b, LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(address(hook)));
        vm.expectRevert(); // beforeInitialize reverts (wrapped by PoolManager)
        manager.initialize(k, SQRT_PRICE_1_1);
        k.fee = 3000; // static-fee variant too
        vm.expectRevert();
        manager.initialize(k, SQRT_PRICE_1_1);
    }

    // ------------------------------------------------------------------ 13-15. bounds

    function test_13_feeLimitsEnforced() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        bytes memory sigLow = _sign(MIN_FEE - 1, 0, deadline);
        bytes memory sigHigh = _sign(MAX_FEE + 1, 0, deadline);
        vm.expectRevert(QuantumGuardHook.FeeOutOfBounds.selector);
        hook.updateFee(MIN_FEE - 1, 0, deadline, sigLow);
        vm.expectRevert(QuantumGuardHook.FeeOutOfBounds.selector);
        hook.updateFee(MAX_FEE + 1, 0, deadline, sigHigh);
    }

    function test_14_maxFeeStepEnforced() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        uint24 tooFar = INITIAL_FEE + MAX_STEP + 1;
        bytes memory sigFar = _sign(tooFar, 0, deadline);
        vm.expectRevert(QuantumGuardHook.FeeStepTooLarge.selector);
        hook.updateFee(tooFar, 0, deadline, sigFar);
        uint24 edge = INITIAL_FEE + MAX_STEP;
        bytes memory sigEdge = _sign(edge, 0, deadline);
        hook.updateFee(edge, 0, deadline, sigEdge);
        assertEq(_lpFee(), edge);
    }

    function test_15_minUpdateIntervalEnforced() public {
        uint256 deadline = _now() + 1 days;
        bytes memory sig = _sign(4000, 0, deadline);
        vm.expectRevert(QuantumGuardHook.UpdateTooSoon.selector); // initial fee counts as an update
        hook.updateFee(4000, 0, deadline, sig);
        vm.warp(_now() + INTERVAL - 1);
        vm.expectRevert(QuantumGuardHook.UpdateTooSoon.selector);
        hook.updateFee(4000, 0, deadline, sig);
        vm.warp(_now() + 1);
        hook.updateFee(4000, 0, deadline, sig);
        bytes memory sig2 = _sign(4500, 1, deadline);
        vm.expectRevert(QuantumGuardHook.UpdateTooSoon.selector);
        hook.updateFee(4500, 1, deadline, sig2);
    }

    // ------------------------------------------------------------------ 16. key loss

    function test_16_keyLossLeavesNoRecoveryPath() public {
        _ready();
        uint256 deadline = _now() + 10 minutes;
        // Without the ML-DSA key nobody can change the fee: no signature, wrong key, ECDSA, or any other entry point.
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, "");
        bytes memory wrongKeySig = ffiSignFee(OTHER_SEED, _fields(4000, 0, deadline));
        vm.expectRevert(QuantumGuardHook.InvalidSignature.selector);
        hook.updateFee(4000, 0, deadline, wrongKeySig);
        string[5] memory guesses =
            ["setPublicKey(bytes)", "transferOwnership(address)", "recover(bytes)", "rotateKey(bytes)", "setFee(uint24)"];
        for (uint256 i; i < guesses.length; ++i) {
            (bool ok,) = address(hook).call(abi.encodeWithSignature(guesses[i], hex"01"));
            assertFalse(ok, guesses[i]);
        }
        vm.expectRevert(IPoolManager.UnauthorizedDynamicLPFeeUpdate.selector);
        manager.updateDynamicLPFee(key, 4000);
        // The pool keeps working at the last fee: liquidity and swaps are unaffected.
        assertGt(_swapExactIn(1e14), 0);
        assertEq(_lpFee(), INITIAL_FEE);
    }

    // ------------------------------------------------------------------ 17. key compromise is bounded

    function test_17_compromisedKeyIsBoundedByLimits() public {
        // An attacker holding the key can only walk the fee within [MIN_FEE, MAX_FEE], at most
        // MAX_STEP per update and at most once per INTERVAL.
        uint24 fee = INITIAL_FEE;
        uint256 n;
        uint256 updates;
        while (fee < MAX_FEE) {
            _ready();
            uint256 deadline = _now() + 10 minutes;
            uint24 jump = MAX_FEE; // attacker wants the maximum immediately
            if (jump - fee > MAX_STEP) {
                bytes memory greedy = _sign(jump, n, deadline);
                vm.expectRevert(QuantumGuardHook.FeeStepTooLarge.selector);
                hook.updateFee(jump, n, deadline, greedy);
                jump = fee + MAX_STEP;
            }
            hook.updateFee(jump, n, deadline, _sign(jump, n, deadline));
            // a second update in the same interval is refused
            bytes memory again = _sign(jump, n + 1, deadline);
            vm.expectRevert(QuantumGuardHook.UpdateTooSoon.selector);
            hook.updateFee(jump, n + 1, deadline, again);
            fee = jump;
            ++n;
            ++updates;
        }
        assertEq(_lpFee(), MAX_FEE);
        assertEq(updates, 4, "3000 -> 10000 needs ceil(7000/2000) = 4 updates over >= 4 intervals");
        _ready();
        uint256 d = _now() + 10 minutes;
        bytes memory over = _sign(MAX_FEE + 1, n, d);
        vm.expectRevert(QuantumGuardHook.FeeOutOfBounds.selector);
        hook.updateFee(MAX_FEE + 1, n, d, over);
    }

    // ------------------------------------------------------------------ 18. real swaps

    function test_18_realSwapsWorkAndRespondToFee() public {
        uint256 snap = vm.snapshotState();
        int128 outAtInitial = _swapExactIn(1e14);
        assertGt(outAtInitial, 0);
        vm.revertToState(snap);

        _ready();
        uint256 deadline = _now() + 10 minutes;
        uint24 higher = INITIAL_FEE + MAX_STEP; // 0.30% -> 0.50%
        hook.updateFee(higher, 0, deadline, _sign(higher, 0, deadline));
        int128 outAtHigher = _swapExactIn(1e14);
        assertGt(outAtHigher, 0);
        assertLt(outAtHigher, outAtInitial, "higher LP fee must reduce swap output");
        console2.log("swap 1e14 token0 -> token1 at 0.30%:", uint256(int256(outAtInitial)));
        console2.log("swap 1e14 token0 -> token1 at 0.50%:", uint256(int256(outAtHigher)));

        // liquidity can still be removed (exits are never gated by the hook)
        modifyLiquidityRouter.modifyLiquidity(key, REMOVE_LIQUIDITY_PARAMS, ZERO_BYTES);
    }
}
