// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";

/// @title QuantumGuardHook
/// @notice A Uniswap v4 hook for exactly one dynamic-fee pool whose LP fee can only be changed by a
///         message signed with a single, permanent ML-DSA-44 (NIST FIPS 204) key and verified on-chain.
///
/// Security model (see docs/SECURITY.md):
///  - The ONLY authority is the ML-DSA-44 key fixed at construction. There is no owner, no ECDSA
///    authorisation, no proxy, no setter, no recovery, no key rotation, no delegatecall, no selfdestruct.
///  - The pool is created, and its first fee set, inside the constructor. `PoolManager.initialize`
///    skips hook callbacks when the hook itself is the caller (v4-core Hooks.noSelfCall), so this is the
///    only way a pool with this hook can exist: `beforeInitialize` reverts for every other caller.
///  - Uniswap v4 only lets `key.hooks` change a dynamic LP fee (PoolManager.updateDynamicLPFee). This
///    hook calls it from exactly one place, after ML-DSA verification and bound checks. `beforeSwap` is
///    not enabled, so there is no per-swap fee override path.
///  - Bounds (min/max fee, max step, min interval) are immutable and limit what a holder of the key
///    -- including an attacker who steals it -- can do.
///
/// This is research code for local networks and testnets. It is NOT audited, and neither is the
/// ML-DSA verifier it relies on (fireblocks-labs/evm-ml-dsa-verifier, commit cca262b, "research code").
contract QuantumGuardHook is IHooks {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    // ------------------------------------------------------------------ constants

    /// @dev Domain separation for every signed message (also hard-coded in signer/src/message.mjs).
    bytes32 public constant DOMAIN_TAG = keccak256("clanker-0134987/QuantumGuardHook/v1");
    bytes32 public constant OPERATION_SET_DYNAMIC_LP_FEE = keccak256("SET_DYNAMIC_LP_FEE");

    uint256 public constant PUBLIC_KEY_BYTES = 1312; // FIPS 204 ML-DSA-44 pkEncode
    uint256 public constant PK_BLOB_BYTES = 20545; // evm-ml-dsa-verifier prepare.py output
    /// @dev Keccak-f[1600] helper runtime pinned by the verifier (MLDSA44Verifier.F1600_CODEHASH).
    bytes32 public constant KECCAK_HELPER_CODEHASH = 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;
    /// @dev Degenerate-key floor; MUST equal MIN_LARGE_T1_COEFFS in signer/src/mldsa.mjs.
    uint256 public constant MIN_LARGE_T1_COEFFS = 960;

    uint256 private constant Q = 8380417;
    uint256 private constant GAMMA2 = 95232; // (q - 1) / 88
    uint256 private constant HALF_Q = 4190208; // (q - 1) / 2

    // ------------------------------------------------------------------ immutable configuration

    IPoolManager public immutable poolManager;
    IMLDSAVerifier public immutable verifier;
    /// @notice Data contract holding the prepared ML-DSA-44 public key (read by the verifier).
    address public immutable pkBlob;
    /// @notice EXTCODEHASH of `pkBlob` at construction; re-checked before every verification.
    bytes32 public immutable pkBlobCodehash;
    /// @notice keccak256 of the 1312-byte FIPS 204 public key. Bound into every signed message.
    bytes32 public immutable publicKeyHash;
    /// @notice EXTCODEHASH of the verifier at construction (for observers to compare with the build).
    bytes32 public immutable verifierCodehash;

    Currency public immutable currency0;
    Currency public immutable currency1;
    int24 public immutable tickSpacing;
    PoolId public immutable poolId;

    uint24 public immutable minFee;
    uint24 public immutable maxFee;
    uint24 public immutable maxFeeStep;
    uint32 public immutable minUpdateInterval;

    // ------------------------------------------------------------------ mutable state (only these two)

    /// @notice Next expected signature nonce (strictly sequential).
    uint256 public nonce;
    /// @notice Timestamp of the last successful fee change (initial fee counts).
    uint256 public lastFeeUpdate;

    // ------------------------------------------------------------------ types, events, errors

    struct Config {
        IPoolManager poolManager;
        IMLDSAVerifier verifier;
        address keccakHelper;
        address pkBlob;
        bytes publicKey; // 1312-byte FIPS 204 public key
        Currency currency0;
        Currency currency1;
        int24 tickSpacing;
        uint160 sqrtPriceX96;
        uint24 initialFee;
        uint24 minFee;
        uint24 maxFee;
        uint24 maxFeeStep;
        uint32 minUpdateInterval;
    }

    event QuantumGuardInitialized(
        PoolId indexed poolId,
        bytes32 indexed publicKeyHash,
        address pkBlob,
        bytes32 pkBlobCodehash,
        address verifier,
        uint24 initialFee
    );
    event DynamicFeeUpdated(PoolId indexed poolId, uint256 indexed nonce, uint24 oldFee, uint24 newFee);

    error InvalidPublicKeyLength();
    error DegeneratePublicKey(uint256 largeCoefficients);
    error InvalidKeccakHelper();
    error InvalidVerifier();
    error InvalidPkBlob();
    error PkBlobDoesNotMatchPublicKey();
    error NonCanonicalPkBlob();
    error InvalidFeeConfig();
    error SignatureExpired();
    error InvalidNonce();
    error FeeOutOfBounds();
    error FeeStepTooLarge();
    error UpdateTooSoon();
    error PkBlobTampered();
    error InvalidSignature();
    error PoolInitializationDisabled();
    error HookNotImplemented();

    // ------------------------------------------------------------------ construction

    constructor(Config memory cfg) {
        // 1. Hook address must encode exactly the permissions below (only BEFORE_INITIALIZE).
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());

        // 2. Public key: exact length (FIPS 204 §3.6.2) and the degenerate-key floor.
        if (cfg.publicKey.length != PUBLIC_KEY_BYTES) revert InvalidPublicKeyLength();
        uint256 large = _countLargeT1(cfg.publicKey);
        if (large < MIN_LARGE_T1_COEFFS) revert DegeneratePublicKey(large);

        // 3. Dependencies pinned by content.
        if (cfg.keccakHelper.codehash != KECCAK_HELPER_CODEHASH) revert InvalidKeccakHelper();
        if (address(cfg.verifier).code.length == 0) revert InvalidVerifier();

        // 4. Prepared blob: exact size, 0x00 prefix (never executable), tr == SHAKE256(pk, 64),
        //    every coefficient canonical (< q). Binding of the NTT-domain arrays to the key is NOT
        //    checked on-chain (it would need ExpandA + NTT); it is reproducible off-chain with the
        //    upstream prepare.py and is checked by the deployment script. See docs/SECURITY.md.
        bytes memory blob = cfg.pkBlob.code;
        if (blob.length != PK_BLOB_BYTES || blob[0] != 0x00) revert InvalidPkBlob();
        if (!_trMatches(cfg.keccakHelper, cfg.publicKey, blob)) revert PkBlobDoesNotMatchPublicKey();
        if (!_coefficientsCanonical(blob)) revert NonCanonicalPkBlob();

        // 5. Fee bounds.
        if (
            cfg.maxFee > LPFeeLibrary.MAX_LP_FEE || cfg.minFee > cfg.maxFee || cfg.initialFee < cfg.minFee
                || cfg.initialFee > cfg.maxFee || cfg.maxFeeStep == 0
        ) revert InvalidFeeConfig();

        poolManager = cfg.poolManager;
        verifier = cfg.verifier;
        pkBlob = cfg.pkBlob;
        pkBlobCodehash = cfg.pkBlob.codehash;
        publicKeyHash = keccak256(cfg.publicKey);
        verifierCodehash = address(cfg.verifier).codehash;
        currency0 = cfg.currency0;
        currency1 = cfg.currency1;
        tickSpacing = cfg.tickSpacing;
        minFee = cfg.minFee;
        maxFee = cfg.maxFee;
        maxFeeStep = cfg.maxFeeStep;
        minUpdateInterval = cfg.minUpdateInterval;

        // 6. Create the one pool this hook serves and set its first fee (no 0%-fee window).
        PoolKey memory key = PoolKey({
            currency0: cfg.currency0,
            currency1: cfg.currency1,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: cfg.tickSpacing,
            hooks: IHooks(address(this))
        });
        PoolId id = key.toId();
        poolId = id;
        cfg.poolManager.initialize(key, cfg.sqrtPriceX96);
        cfg.poolManager.updateDynamicLPFee(key, cfg.initialFee);
        lastFeeUpdate = block.timestamp;

        emit QuantumGuardInitialized(
            id, keccak256(cfg.publicKey), cfg.pkBlob, cfg.pkBlob.codehash, address(cfg.verifier), cfg.initialFee
        );
    }

    // ------------------------------------------------------------------ the one protected operation

    /// @notice Change the pool's dynamic LP fee. Callable by anyone; authorised only by `signature`,
    ///         an ML-DSA-44 signature (pure, empty context) over `feeUpdateMessage(newFee, nonce_, deadline)`.
    function updateFee(uint24 newFee, uint256 nonce_, uint256 deadline, bytes calldata signature) external {
        if (block.timestamp > deadline) revert SignatureExpired();
        if (nonce_ != nonce) revert InvalidNonce();
        if (newFee < minFee || newFee > maxFee) revert FeeOutOfBounds();
        uint24 oldFee = currentFee();
        uint24 step = newFee > oldFee ? newFee - oldFee : oldFee - newFee;
        if (step > maxFeeStep) revert FeeStepTooLarge();
        if (block.timestamp < lastFeeUpdate + minUpdateInterval) revert UpdateTooSoon();
        if (pkBlob.codehash != pkBlobCodehash) revert PkBlobTampered();

        bool ok;
        try verifier.verify(pkBlob, feeUpdateMessage(newFee, nonce_, deadline), signature) returns (bool accepted) {
            ok = accepted;
        } catch {
            ok = false; // a reverting verifier is "not accepted" (IMLDSAVerifier semantics)
        }
        if (!ok) revert InvalidSignature();

        // Effects before the (non-reentrant) PoolManager call; if it reverts, everything reverts.
        nonce = nonce_ + 1;
        lastFeeUpdate = block.timestamp;
        emit DynamicFeeUpdated(poolId, nonce_, oldFee, newFee);
        poolManager.updateDynamicLPFee(poolKey(), newFee);
    }

    // ------------------------------------------------------------------ views

    /// @notice Exact bytes that must be signed (288 bytes, fixed layout).
    function feeUpdateMessage(uint24 newFee, uint256 nonce_, uint256 deadline) public view returns (bytes memory) {
        return abi.encode(
            DOMAIN_TAG,
            block.chainid,
            address(this),
            PoolId.unwrap(poolId),
            publicKeyHash,
            OPERATION_SET_DYNAMIC_LP_FEE,
            uint256(newFee),
            nonce_,
            deadline
        );
    }

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey({
            currency0: currency0,
            currency1: currency1,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: tickSpacing,
            hooks: IHooks(address(this))
        });
    }

    /// @notice LP fee currently stored in the official PoolManager for this pool.
    function currentFee() public view returns (uint24 fee) {
        (,,, fee) = poolManager.getSlot0(poolId);
    }

    function getHookPermissions() public pure returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: false,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ------------------------------------------------------------------ key / blob checks

    /// @dev Number of t1 coefficients whose centred lift |(t1 << 13) mod± q| exceeds gamma2.
    ///      pk = rho (32 bytes) || SimpleBitPack(t1, 10 bits): 5 bytes -> 4 coefficients, little-endian.
    function _countLargeT1(bytes memory pk) private pure returns (uint256 count) {
        for (uint256 off = 32; off < PUBLIC_KEY_BYTES; off += 5) {
            uint256 v = uint256(uint8(pk[off])) | (uint256(uint8(pk[off + 1])) << 8)
                | (uint256(uint8(pk[off + 2])) << 16) | (uint256(uint8(pk[off + 3])) << 24)
                | (uint256(uint8(pk[off + 4])) << 32);
            for (uint256 j; j < 4; ++j) {
                uint256 t = (((v >> (10 * j)) & 0x3ff) << 13) % Q;
                uint256 mag = t > HALF_Q ? Q - t : t;
                if (mag > GAMMA2) ++count;
            }
        }
    }

    /// @dev Blob bytes [1, 65) must equal tr = SHAKE256(pk, 64). The pinned Keccak helper computes a
    ///      full SHAKE256 sponge for any input whose length is not 800 and returns the first 136-byte
    ///      squeeze block (evm-ml-dsa-verifier docs/EXPLAINER.md §2.5).
    function _trMatches(address helper, bytes memory pk, bytes memory blob) private view returns (bool) {
        (bool success, bytes memory out) = helper.staticcall(pk);
        if (!success || out.length != 136) return false;
        bytes32 a0;
        bytes32 a1;
        bytes32 b0;
        bytes32 b1;
        assembly ("memory-safe") {
            a0 := mload(add(out, 0x20))
            a1 := mload(add(out, 0x40))
            b0 := mload(add(blob, 0x21)) // blob data starts at +0x20; tr at offset 1
            b1 := mload(add(blob, 0x41))
        }
        return a0 == b0 && a1 == b1;
    }

    /// @dev After 0x00 || tr (65 bytes) the blob holds 640 words, each packing eight 32-bit
    ///      coefficients (t1hat: 4 polys, Ahat: 16 polys). Every coefficient must be < q
    ///      (evm-ml-dsa-verifier SAFETY.md §3.1(4)).
    function _coefficientsCanonical(bytes memory blob) private pure returns (bool ok) {
        assembly ("memory-safe") {
            ok := 1
            let p := add(blob, 0x61) // 0x20 length word + 65 bytes
            let end := add(p, mul(640, 0x20))
            for {} lt(p, end) { p := add(p, 0x20) } {
                let w := mload(p)
                for { let s := 0 } lt(s, 256) { s := add(s, 32) } {
                    if iszero(lt(and(shr(s, w), 0xffffffff), Q)) { ok := 0 }
                }
            }
        }
    }

    // ------------------------------------------------------------------ IHooks

    /// @dev Reached only when someone other than this hook initializes a pool that uses it.
    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert PoolInitializationDisabled();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
        external
        pure
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }
}
