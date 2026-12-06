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
import {MLDSAKeyLib} from "./libraries/MLDSAKeyLib.sol";
import {ChainlinkUsdValuer} from "./oracle/ChainlinkUsdValuer.sol";
import {QuantumSwapRouter} from "./swap/QuantumSwapRouter.sol";
import {MLDSAAccount} from "./wallet/MLDSAAccount.sol";
import {MLDSAAccountFactory} from "./wallet/MLDSAAccountFactory.sol";

/// @title QuantumSwapGuardHook
/// @notice Uniswap v4 hook for one dynamic-fee pool combining:
///   1. QuantumGuard fee administration: the LP fee changes only with an ML-DSA-44 signature from the
///      permanent admin key fixed at construction (same mechanism and interface as QuantumGuardHook).
///   2. Large-swap authorisation: in afterSwap, using the ACTUAL swap BalanceDelta, the input amount is
///      valued in USD with Chainlink feeds (never the pool's own price). If the value is strictly above
///      $10,000, or cannot be established (oracle failure), the swap must carry a separate ML-DSA-44
///      trade signature from the swapping smart account, or the whole swap reverts atomically.
///
/// Identity: large swaps are only possible through the immutable trusted router (QuantumSwapRouter),
/// which writes msg.sender as the account. The account must be a genuine MLDSAAccount (registered by the
/// immutable factory), and the trade signature is verified against that account's permanent key.
/// Swaps through any other router are allowed up to $10,000 and rejected above it.
///
/// Permissions: BEFORE_INITIALIZE | AFTER_SWAP. No owner, proxy, setter, delegatecall or selfdestruct.
/// Research code, not audited; see docs/SECURITY.md.
contract QuantumSwapGuardHook is IHooks {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    // ------------------------------------------------------------------ constants

    /// @dev Same fee-message domain as QuantumGuardHook (the existing signer and demo work unchanged);
    ///      messages are still bound to this hook's address, chain id and pool id.
    bytes32 public constant DOMAIN_TAG = keccak256("clanker-0134987/QuantumGuardHook/v1");
    bytes32 public constant OPERATION_SET_DYNAMIC_LP_FEE = keccak256("SET_DYNAMIC_LP_FEE");
    bytes32 public constant TRADE_DOMAIN_TAG = keccak256("clanker-0134987/QuantumSwapGuardHook/v1/TradeAuthorization");
    /// @notice Swaps whose actual input is worth strictly more than this (18-decimal USD) need a trade signature.
    uint256 public constant TRADE_AUTH_THRESHOLD_USD = 10_000e18;

    // ------------------------------------------------------------------ immutable configuration

    IPoolManager public immutable poolManager;
    IMLDSAVerifier public immutable verifier;
    /// @notice Fee-administration key (permanent).
    address public immutable pkBlob;
    bytes32 public immutable pkBlobCodehash;
    bytes32 public immutable publicKeyHash;

    ChainlinkUsdValuer public immutable valuer;
    QuantumSwapRouter public immutable trustedRouter;
    MLDSAAccountFactory public immutable accountFactory;

    Currency public immutable currency0;
    Currency public immutable currency1;
    int24 public immutable tickSpacing;
    PoolId public immutable poolId;

    uint24 public immutable minFee;
    uint24 public immutable maxFee;
    uint24 public immutable maxFeeStep;
    uint32 public immutable minUpdateInterval;

    // ------------------------------------------------------------------ state

    uint256 public nonce; // fee-update nonce
    uint256 public lastFeeUpdate;
    mapping(address account => uint256) public tradeNonce;

    struct Config {
        IPoolManager poolManager;
        IMLDSAVerifier verifier;
        address keccakHelper;
        address pkBlob;
        bytes publicKey;
        ChainlinkUsdValuer valuer;
        QuantumSwapRouter trustedRouter;
        MLDSAAccountFactory accountFactory;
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

    /// @dev Carried in QuantumSwapRouter.HookData.tradeAuthorization as the FLAT encoding
    ///      abi.encode(uint256 nonce, uint256 deadline, bytes mlDsaSignature).
    struct TradeAuthorization {
        uint256 nonce;
        uint256 deadline;
        bytes signature;
    }

    struct Trade {
        address account;
        bool zeroForOne;
        bool exactInput;
        uint256 amountIn;
        uint256 amountOut;
        uint256 limit;
        address recipient;
    }

    event QuantumSwapGuardInitialized(PoolId indexed poolId, bytes32 indexed publicKeyHash, address valuer, address router);
    event DynamicFeeUpdated(PoolId indexed poolId, uint256 indexed nonce, uint24 oldFee, uint24 newFee);
    event TradeAuthorized(address indexed account, uint256 indexed nonce, uint256 amountIn, uint256 usdValue);

    error InvalidConfig();
    error SignatureExpired();
    error InvalidNonce();
    error FeeOutOfBounds();
    error FeeStepTooLarge();
    error UpdateTooSoon();
    error InvalidSignature();
    error PoolInitializationDisabled();
    error HookNotImplemented();
    error NotPoolManager();

    /// @notice Large (or unvaluable) swap through the trusted router without a trade signature.
    ///         Carries the actual input so the account can sign exactly that amount.
    error TradeAuthorizationRequired(address account, uint256 amountIn, uint256 usdValue, uint8 oracleStatus);
    /// @notice Large (or unvaluable) swap through a router that cannot attest the account identity.
    error LargeSwapRequiresTrustedRouter(address sender, uint256 amountIn, uint256 usdValue, uint8 oracleStatus);
    error UnknownAccount(address account);
    error TradeAuthorizationExpired();
    error InvalidTradeNonce(uint256 expected, uint256 provided);
    error InvalidTradeSignature();
    error TradeLimitViolated();

    constructor(Config memory cfg) {
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
        pkBlobCodehash = MLDSAKeyLib.validate(cfg.verifier, cfg.keccakHelper, cfg.publicKey, cfg.pkBlob);
        if (
            cfg.maxFee > LPFeeLibrary.MAX_LP_FEE || cfg.minFee > cfg.maxFee || cfg.initialFee < cfg.minFee
                || cfg.initialFee > cfg.maxFee || cfg.maxFeeStep == 0
        ) revert InvalidConfig();
        // The valuer must price exactly this pool's two currencies; router and factory must exist.
        if (
            Currency.unwrap(cfg.valuer.currency0()) != Currency.unwrap(cfg.currency0)
                || Currency.unwrap(cfg.valuer.currency1()) != Currency.unwrap(cfg.currency1)
                || address(cfg.trustedRouter.poolManager()) != address(cfg.poolManager)
                || address(cfg.accountFactory).code.length == 0
        ) revert InvalidConfig();

        poolManager = cfg.poolManager;
        verifier = cfg.verifier;
        pkBlob = cfg.pkBlob;
        publicKeyHash = keccak256(cfg.publicKey);
        valuer = cfg.valuer;
        trustedRouter = cfg.trustedRouter;
        accountFactory = cfg.accountFactory;
        currency0 = cfg.currency0;
        currency1 = cfg.currency1;
        tickSpacing = cfg.tickSpacing;
        minFee = cfg.minFee;
        maxFee = cfg.maxFee;
        maxFeeStep = cfg.maxFeeStep;
        minUpdateInterval = cfg.minUpdateInterval;

        PoolKey memory key = PoolKey({
            currency0: cfg.currency0,
            currency1: cfg.currency1,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: cfg.tickSpacing,
            hooks: IHooks(address(this))
        });
        PoolId id = key.toId();
        poolId = id;
        cfg.poolManager.initialize(key, cfg.sqrtPriceX96); // hook callbacks skipped on self-call
        cfg.poolManager.updateDynamicLPFee(key, cfg.initialFee);
        lastFeeUpdate = block.timestamp;
        emit QuantumSwapGuardInitialized(id, keccak256(cfg.publicKey), address(cfg.valuer), address(cfg.trustedRouter));
    }

    // ------------------------------------------------------------------ fee administration (unchanged mechanism)

    function updateFee(uint24 newFee, uint256 nonce_, uint256 deadline, bytes calldata signature) external {
        if (block.timestamp > deadline) revert SignatureExpired();
        if (nonce_ != nonce) revert InvalidNonce();
        if (newFee < minFee || newFee > maxFee) revert FeeOutOfBounds();
        uint24 oldFee = currentFee();
        uint24 step = newFee > oldFee ? newFee - oldFee : oldFee - newFee;
        if (step > maxFeeStep) revert FeeStepTooLarge();
        if (block.timestamp < lastFeeUpdate + minUpdateInterval) revert UpdateTooSoon();
        if (!MLDSAKeyLib.verify(verifier, pkBlob, pkBlobCodehash, feeUpdateMessage(newFee, nonce_, deadline), signature)) {
            revert InvalidSignature();
        }
        nonce = nonce_ + 1;
        lastFeeUpdate = block.timestamp;
        emit DynamicFeeUpdated(poolId, nonce_, oldFee, newFee);
        poolManager.updateDynamicLPFee(poolKey(), newFee);
    }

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

    // ------------------------------------------------------------------ large-swap authorisation

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external returns (bytes4, int128) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        // Actual amounts from the swap delta (caller perspective: negative = paid in, positive = received).
        (int128 dIn, int128 dOut) =
            params.zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        uint256 amountIn = dIn < 0 ? uint256(uint128(-dIn)) : 0;
        Currency cIn = params.zeroForOne ? key.currency0 : key.currency1;

        (ChainlinkUsdValuer.Status status, uint256 usd) = valuer.usdValue(cIn, amountIn);
        bool required = status != ChainlinkUsdValuer.Status.OK || usd > TRADE_AUTH_THRESHOLD_USD;
        if (!required) return (IHooks.afterSwap.selector, 0);

        if (sender != address(trustedRouter)) {
            revert LargeSwapRequiresTrustedRouter(sender, amountIn, usd, uint8(status));
        }
        QuantumSwapRouter.HookData memory h = abi.decode(hookData, (QuantumSwapRouter.HookData));
        if (h.tradeAuthorization.length == 0) revert TradeAuthorizationRequired(h.account, amountIn, usd, uint8(status));
        if (!accountFactory.isAccount(h.account)) revert UnknownAccount(h.account);
        // Flat encoding abi.encode(uint256 nonce, uint256 deadline, bytes signature) -- NOT a tuple.
        TradeAuthorization memory auth;
        (auth.nonce, auth.deadline, auth.signature) = abi.decode(h.tradeAuthorization, (uint256, uint256, bytes));
        if (block.timestamp > auth.deadline) revert TradeAuthorizationExpired();
        uint256 expected = tradeNonce[h.account];
        if (auth.nonce != expected) revert InvalidTradeNonce(expected, auth.nonce);

        Trade memory t = Trade({
            account: h.account,
            zeroForOne: params.zeroForOne,
            exactInput: params.amountSpecified < 0,
            amountIn: amountIn,
            amountOut: dOut > 0 ? uint256(uint128(dOut)) : 0,
            limit: h.limit,
            recipient: h.recipient
        });
        // Defence in depth: the signed limit must hold for the actual amounts.
        if (t.exactInput ? t.amountOut < t.limit : t.amountIn > t.limit) revert TradeLimitViolated();

        MLDSAAccount acct = MLDSAAccount(payable(h.account));
        if (
            !MLDSAKeyLib.verify(
                verifier, acct.pkBlob(), acct.pkBlobCodehash(), tradeAuthorizationMessage(t, auth.nonce, auth.deadline), auth.signature
            )
        ) revert InvalidTradeSignature();

        tradeNonce[h.account] = expected + 1;
        emit TradeAuthorized(h.account, expected, amountIn, usd);
        return (IHooks.afterSwap.selector, 0);
    }

    /// @notice Exact bytes the account signs to authorise one large swap (480 bytes).
    function tradeAuthorizationMessage(Trade memory t, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes memory)
    {
        (Currency cIn, Currency cOut) = t.zeroForOne ? (currency0, currency1) : (currency1, currency0);
        return abi.encode(
            TRADE_DOMAIN_TAG,
            block.chainid,
            address(this),
            address(trustedRouter),
            t.account,
            PoolId.unwrap(poolId),
            Currency.unwrap(cIn),
            Currency.unwrap(cOut),
            t.zeroForOne,
            t.exactInput,
            t.amountIn,
            t.limit,
            t.recipient,
            nonce_,
            deadline
        );
    }

    // ------------------------------------------------------------------ views

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey({
            currency0: currency0,
            currency1: currency1,
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: tickSpacing,
            hooks: IHooks(address(this))
        });
    }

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
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ------------------------------------------------------------------ unused IHooks entry points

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

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
