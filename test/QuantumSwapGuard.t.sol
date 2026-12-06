// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Test.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MockV3Aggregator} from "@chainlink/contracts/src/v0.8/tests/MockV3Aggregator.sol";
import {AggregatorV3Interface} from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";
import {QuantumSwapGuardHook} from "../src/QuantumSwapGuardHook.sol";
import {QuantumSwapRouter} from "../src/swap/QuantumSwapRouter.sol";
import {ChainlinkUsdValuer} from "../src/oracle/ChainlinkUsdValuer.sol";
import {MLDSAAccount} from "../src/wallet/MLDSAAccount.sol";
import {QuantumGuardDeploy} from "../script/base/QuantumGuardDeploy.sol";
import {WalletDeploy} from "../script/base/WalletDeploy.sol";
import {WalletTestBase} from "./utils/WalletTestBase.sol";

/// @notice $10,000 ML-DSA-44 trade authorisation on a genuine Uniswap v4 pool (official PoolManager,
///         official routers for liquidity / untrusted-router swaps), smart accounts via the canonical
///         EntryPoint v0.7, Chainlink-interface USD feeds.
contract QuantumSwapGuardTest is WalletTestBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    bytes32 internal constant ADMIN = keccak256("clanker-0134987 disposable swap-guard admin key");
    bytes32 internal constant SEED_A = keccak256("clanker-0134987 disposable trader A");
    bytes32 internal constant SEED_B = keccak256("clanker-0134987 disposable trader B");
    uint32 internal constant STALENESS = 1 hours;

    MockERC20 internal usd; // 6 decimals, $1
    MockERC20 internal eth; // 18 decimals, $2,000
    MockV3Aggregator internal usdFeed;
    MockV3Aggregator internal ethFeed;
    ChainlinkUsdValuer internal valuer;
    QuantumSwapRouter internal router;
    QuantumSwapGuardHook internal hook;
    MLDSAAccount internal acctA;
    MLDSAAccount internal acctB;
    bool internal usdIsC0;

    function setUp() public {
        _deployWalletInfra();
        deployFreshManagerAndRouters();
        usd = new MockERC20("Quantum Test USD", "qUSD", 6);
        eth = new MockERC20("Quantum Test ETH", "qETH", 18);
        usdFeed = new MockV3Aggregator(8, 1e8);
        ethFeed = new MockV3Aggregator(8, 2000e8);
        usdIsC0 = address(usd) < address(eth);
        (Currency c0, Currency c1) = usdIsC0
            ? (Currency.wrap(address(usd)), Currency.wrap(address(eth)))
            : (Currency.wrap(address(eth)), Currency.wrap(address(usd)));
        (AggregatorV3Interface f0, AggregatorV3Interface f1) = usdIsC0
            ? (AggregatorV3Interface(address(usdFeed)), AggregatorV3Interface(address(ethFeed)))
            : (AggregatorV3Interface(address(ethFeed)), AggregatorV3Interface(address(usdFeed)));
        valuer = new ChainlinkUsdValuer(c0, f0, STALENESS, c1, f1, STALENESS);
        router = new QuantumSwapRouter(manager);

        bytes memory adminPk = ffiPublicKey(ADMIN);
        address adminBlob = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(adminPk));
        // pool price ~ $2,006 per qETH (tick multiple of 60), consistent with the oracle
        int24 tick = usdIsC0 ? int24(200280) : int24(-200280);
        (hook,) = WalletDeploy.deploySwapGuardHook(
            QuantumSwapGuardHook.Config({
                poolManager: manager,
                verifier: verifier,
                keccakHelper: helper,
                pkBlob: adminBlob,
                publicKey: adminPk,
                valuer: valuer,
                trustedRouter: router,
                accountFactory: factory,
                currency0: c0,
                currency1: c1,
                tickSpacing: 60,
                sqrtPriceX96: TickMath.getSqrtPriceAtTick(tick),
                initialFee: 3000,
                minFee: 500,
                maxFee: 10000,
                maxFeeStep: 2000,
                minUpdateInterval: 60
            })
        );
        key = hook.poolKey();

        usd.mint(address(this), 100_000_000e6);
        eth.mint(address(this), 100_000 ether);
        usd.approve(address(modifyLiquidityRouter), type(uint256).max);
        eth.approve(address(modifyLiquidityRouter), type(uint256).max);
        usd.approve(address(swapRouter), type(uint256).max);
        eth.approve(address(swapRouter), type(uint256).max);
        modifyLiquidityRouter.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, 1e17, 0), ZERO_BYTES);

        acctA = _newAccount(SEED_A);
        acctB = _newAccount(SEED_B);
        _fund(address(acctA));
        _fund(address(acctB));
    }

    // ------------------------------------------------------------------ helpers

    function _fund(address a) internal {
        usd.mint(a, 1_000_000e6);
        eth.mint(a, 1_000 ether);
        vm.startPrank(a);
        usd.approve(address(router), type(uint256).max);
        eth.approve(address(router), type(uint256).max);
        vm.stopPrank();
    }

    function _req(bool usdIn, int256 amountSpecified, uint256 limit, address recipient, bytes memory auth)
        internal
        view
        returns (QuantumSwapRouter.SwapRequest memory r)
    {
        bool zeroForOne = usdIn == usdIsC0;
        r = QuantumSwapRouter.SwapRequest({
            key: key,
            zeroForOne: zeroForOne,
            amountSpecified: amountSpecified,
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1,
            limit: limit,
            recipient: recipient,
            deadline: _now() + 1 hours,
            tradeAuthorization: auth
        });
    }

    function _fields(address acct, QuantumSwapRouter.SwapRequest memory r, uint256 amountIn, uint256 n, uint256 deadline)
        internal
        view
        returns (TradeFields memory f)
    {
        (Currency cIn, Currency cOut) = r.zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        f = TradeFields({
            chainId: block.chainid,
            hook: address(hook),
            router: address(router),
            account: acct,
            poolId: PoolId.unwrap(hook.poolId()),
            currencyIn: Currency.unwrap(cIn),
            currencyOut: Currency.unwrap(cOut),
            zeroForOne: r.zeroForOne,
            exactInput: r.amountSpecified < 0,
            amountIn: amountIn,
            limit: r.limit,
            recipient: r.recipient,
            nonce: n,
            deadline: deadline
        });
    }

    function _auth(bytes32 seed, TradeFields memory f) internal returns (bytes memory) {
        return abi.encode(f.nonce, f.deadline, ffiSignTrade(seed, f));
    }

    /// @dev Authorisation for `acct` (signed by `seed`) for request `r` with actual input `amountIn`.
    function _authFor(bytes32 seed, MLDSAAccount acct, QuantumSwapRouter.SwapRequest memory r, uint256 amountIn)
        internal
        returns (bytes memory)
    {
        return _auth(seed, _fields(address(acct), r, amountIn, hook.tradeNonce(address(acct)), _now() + 30 minutes));
    }

    function _swap(MLDSAAccount acct, QuantumSwapRouter.SwapRequest memory r) internal returns (uint256 i, uint256 o) {
        vm.prank(address(acct));
        (i, o) = router.swap(r);
    }

    function _wrapped(bytes memory inner) internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            address(hook),
            IHooks.afterSwap.selector,
            inner,
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function _authRequired(MLDSAAccount acct, uint256 amountIn, uint256 usdValue, uint8 status)
        internal
        view
        returns (bytes memory)
    {
        return _wrapped(
            abi.encodeWithSelector(
                QuantumSwapGuardHook.TradeAuthorizationRequired.selector, address(acct), amountIn, usdValue, status
            )
        );
    }

    function _strip4(bytes memory b) internal pure returns (bytes memory out) {
        out = new bytes(b.length - 4);
        for (uint256 i; i < out.length; ++i) out[i] = b[i + 4];
    }

    /// @dev Simulates the swap without authorisation and reads the actual input from the hook's revert.
    function _requiredAmountIn(MLDSAAccount acct, QuantumSwapRouter.SwapRequest memory r) internal returns (uint256 amountIn) {
        vm.prank(address(acct));
        try router.swap(r) {
            revert("expected TradeAuthorizationRequired");
        } catch (bytes memory err) {
            (,, bytes memory reason,) = abi.decode(_strip4(err), (address, bytes4, bytes, bytes));
            (, amountIn,,) = abi.decode(_strip4(reason), (address, uint256, uint256, uint8));
        }
    }

    function _usdOf(uint256 dollars) internal pure returns (uint256) {
        return dollars * 1e6;
    }

    // ------------------------------------------------------------------ integration facts

    function test_hookFlagsPoolAndOracleWiring() public view {
        assertEq(uint160(address(hook)) & Hooks.ALL_HOOK_MASK, Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_SWAP_FLAG);
        assertEq(hook.currentFee(), 3000);
        assertEq(address(hook.trustedRouter()), address(router));
        (ChainlinkUsdValuer.Status s, uint256 v) = valuer.usdValue(Currency.wrap(address(eth)), 1 ether);
        assertEq(uint8(s), 0);
        assertEq(v, 2000e18);
    }

    function test_signerAndContractEncodeIdenticalTradeMessage() public {
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(_usdOf(15_000)), 1, address(acctA), "");
        TradeFields memory f = _fields(address(acctA), r, _usdOf(15_000), 3, 1_900_000_000);
        QuantumSwapGuardHook.Trade memory t = QuantumSwapGuardHook.Trade({
            account: address(acctA),
            zeroForOne: r.zeroForOne,
            exactInput: true,
            amountIn: _usdOf(15_000),
            amountOut: 0,
            limit: 1,
            recipient: address(acctA)
        });
        assertEq(ffiTradeMessage(f), hook.tradeAuthorizationMessage(t, 3, 1_900_000_000));
        assertEq(hook.tradeAuthorizationMessage(t, 3, 1_900_000_000).length, 480);
    }

    // ------------------------------------------------------------------ the threshold table

    function test_threshold_atOrBelow10k_noTradeSignatureNeeded() public {
        uint256[3] memory dollars = [uint256(100), 9_999, 10_000];
        for (uint256 i; i < dollars.length; ++i) {
            (uint256 inAmt, uint256 out) = _swap(acctA, _req(true, -int256(_usdOf(dollars[i])), 0, address(acctA), ""));
            assertEq(inAmt, _usdOf(dollars[i]));
            assertGt(out, 0);
        }
        assertEq(hook.tradeNonce(address(acctA)), 0, "no trade authorisation consumed");
    }

    function test_threshold_above10k_requiresTradeSignature() public {
        uint256[3] memory dollars = [uint256(10_001), 15_000, 50_000];
        for (uint256 i; i < dollars.length; ++i) {
            uint256 amt = _usdOf(dollars[i]);
            QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
            vm.prank(address(acctA));
            vm.expectRevert(_authRequired(acctA, amt, dollars[i] * 1e18, 0));
            router.swap(r);
            r.tradeAuthorization = _authFor(SEED_A, acctA, r, amt);
            (uint256 inAmt,) = _swap(acctA, r);
            assertEq(inAmt, amt);
            assertEq(hook.tradeNonce(address(acctA)), i + 1);
        }
    }

    function test_threshold_strictlyGreater_oneMicroDollarAbove() public {
        uint256 amt = _usdOf(10_000) + 1; // $10,000.000001
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        vm.prank(address(acctA));
        vm.expectRevert(_authRequired(acctA, amt, 10_000e18 + 1e12, 0));
        router.swap(r);
    }

    function test_threshold_tokenDecimals_18DecimalInput() public {
        // 5 qETH at $2,000 = $10,000 exactly -> no signature
        _swap(acctA, _req(false, -5 ether, 0, address(acctA), ""));
        // 5.0005 qETH = $10,001 -> signature required
        QuantumSwapRouter.SwapRequest memory r = _req(false, -5.0005 ether, 0, address(acctA), "");
        vm.prank(address(acctA));
        vm.expectRevert(_authRequired(acctA, 5.0005 ether, 10_001e18, 0));
        router.swap(r);
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, 5.0005 ether);
        _swap(acctA, r);
    }

    function test_exactOutput_usesActualInput() public {
        // ~4 qETH out costs ~$8,0xx: below the threshold
        (uint256 smallIn,) = _swap(acctA, _req(true, 4 ether, _usdOf(20_000), address(acctA), ""));
        assertLt(smallIn, _usdOf(10_000));
        // 6 qETH out costs ~$12,0xx: the hook values the ACTUAL input, not the user's max-input
        QuantumSwapRouter.SwapRequest memory r = _req(true, 6 ether, _usdOf(20_000), address(acctA), "");
        uint256 actualIn = _requiredAmountIn(acctA, r);
        assertGt(actualIn, _usdOf(10_000));
        assertLt(actualIn, _usdOf(20_000));
        // a signature over a different amount (e.g. the max input) is rejected
        QuantumSwapRouter.SwapRequest memory rBad = r;
        rBad.tradeAuthorization = _authFor(SEED_A, acctA, r, _usdOf(20_000));
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(rBad);
        // signing the actual input succeeds and exactly 6 qETH is received
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, actualIn);
        uint256 ethBefore = eth.balanceOf(address(acctA));
        (uint256 inAmt, uint256 outAmt) = _swap(acctA, r);
        assertEq(inAmt, actualIn);
        assertEq(outAmt, 6 ether);
        assertEq(eth.balanceOf(address(acctA)) - ethBefore, 6 ether);
    }

    // ------------------------------------------------------------------ rejected trade authorisations

    function test_reject_invalidSignature() public {
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        TradeFields memory f = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);
        bytes memory sig = ffiSignTrade(SEED_A, f);
        sig[777] = bytes1(uint8(sig[777]) ^ 0x01);
        r.tradeAuthorization = abi.encode(f.nonce, f.deadline, sig);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);
    }

    function test_reject_replay() public {
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, amt);
        _swap(acctA, r);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeNonce.selector, 1, 0)));
        router.swap(r);
    }

    function test_reject_expired() public {
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, amt); // deadline now + 30 min
        vm.warp(_now() + 31 minutes);
        usdFeed.updateAnswer(1e8); // keep the oracle fresh: only the trade deadline should fail
        ethFeed.updateAnswer(2000e8);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.TradeAuthorizationExpired.selector)));
        router.swap(r);
    }

    function test_reject_wrongAccount() public {
        // B submits A's authorisation: the router attests B, so the signed account (A) does not match.
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, amt);
        vm.prank(address(acctB));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);
        // and B cannot sign for itself with A's key either
        r.tradeAuthorization = _authFor(SEED_A, acctB, r, amt);
        vm.prank(address(acctB));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);
    }

    function test_reject_wrongPoolRecipientRouterAndDirection() public {
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        TradeFields memory base = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);

        TradeFields memory f = base;
        f.poolId = keccak256("another pool");
        r.tradeAuthorization = _auth(SEED_A, f);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);

        f = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);
        f.recipient = makeAddr("attacker recipient");
        r.tradeAuthorization = _auth(SEED_A, f);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);

        f = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);
        f.router = makeAddr("some other router");
        r.tradeAuthorization = _auth(SEED_A, f);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);

        // authorisation signed for recipient A, swap submitted with recipient B
        f = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);
        QuantumSwapRouter.SwapRequest memory r2 = _req(true, -int256(amt), 0, address(acctB), _auth(SEED_A, f));
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r2);

        // chain id is bound as well
        f = _fields(address(acctA), r, amt, 0, _now() + 30 minutes);
        f.chainId = 84532;
        r.tradeAuthorization = _auth(SEED_A, f);
        vm.prank(address(acctA));
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeSignature.selector)));
        router.swap(r);
    }

    function test_reject_untrustedRouterAndUnknownAccount() public {
        // Large swap through the official PoolSwapTest router: it cannot attest an account -> rejected.
        int256 big = -int256(_usdOf(15_000));
        bool zfo = usdIsC0;
        SwapParams memory p = SwapParams(zfo, big, zfo ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        vm.expectRevert(
            _wrapped(
                abi.encodeWithSelector(
                    QuantumSwapGuardHook.LargeSwapRequiresTrustedRouter.selector, address(swapRouter), _usdOf(15_000), 15_000e18, 0
                )
            )
        );
        swapRouter.swap(key, p, PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
        // small swaps through any router are fine
        p.amountSpecified = -int256(_usdOf(100));
        swapRouter.swap(key, p, PoolSwapTest.TestSettings(false, false), ZERO_BYTES);

        // an EOA (not a factory-registered MLDSAAccount) cannot authorise a large swap
        address eoa = makeAddr("eoa trader");
        _fund(eoa);
        QuantumSwapRouter.SwapRequest memory r = _req(true, big, 0, eoa, "");
        r.tradeAuthorization = _auth(SEED_A, _fields(eoa, r, _usdOf(15_000), 0, _now() + 30 minutes));
        vm.prank(eoa);
        vm.expectRevert(_wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.UnknownAccount.selector, eoa)));
        router.swap(r);
    }

    // ------------------------------------------------------------------ oracle failures (fail closed)

    function _expectOracleStatus(uint8 status) internal {
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(_usdOf(100)), 0, address(acctA), "");
        vm.prank(address(acctA));
        vm.expectRevert(_authRequired(acctA, _usdOf(100), 0, status));
        router.swap(r);
        // a valid ML-DSA trade signature still authorises the swap while the oracle is unusable
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, _usdOf(100));
        _swap(acctA, r);
    }

    function test_oracle_stalePrice() public {
        vm.warp(_now() + STALENESS + 1);
        ethFeed.updateAnswer(2000e8); // only the USD feed (the input currency here) is stale
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.STALE_PRICE));
    }

    function test_oracle_zeroAndNegativePrice() public {
        usdFeed.updateAnswer(0);
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.NON_POSITIVE_PRICE));
        usdFeed.updateAnswer(-1);
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.NON_POSITIVE_PRICE));
    }

    function test_oracle_feedReverts() public {
        vm.mockCallRevert(address(usdFeed), abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector), "feed down");
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.FEED_CALL_FAILED));
    }

    function test_oracle_incompleteRoundAndFutureTimestamp() public {
        vm.mockCall(
            address(usdFeed),
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(uint80(5), int256(1e8), _now(), _now(), uint80(4))
        );
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.INCOMPLETE_ROUND));
        vm.mockCall(
            address(usdFeed),
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(uint80(5), int256(1e8), _now() + 100, _now() + 100, uint80(5))
        );
        _expectOracleStatus(uint8(ChainlinkUsdValuer.Status.FUTURE_TIMESTAMP));
    }

    function test_oracle_failureThroughUntrustedRouterIsRejected() public {
        usdFeed.updateAnswer(0);
        bool zfo = usdIsC0;
        SwapParams memory p =
            SwapParams(zfo, -int256(_usdOf(100)), zfo ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        vm.expectRevert(
            _wrapped(
                abi.encodeWithSelector(
                    QuantumSwapGuardHook.LargeSwapRequiresTrustedRouter.selector, address(swapRouter), _usdOf(100), 0, 3
                )
            )
        );
        swapRouter.swap(key, p, PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
    }

    function test_valuer_roundsUpAndHandlesDecimals() public view {
        // 1 wei of qETH at $2,000 = 2e-15 USD = 2,000 units of 1e-18 USD (exact)
        (, uint256 v) = valuer.usdValue(Currency.wrap(address(eth)), 1);
        assertEq(v, 2000);
        // 1 base unit of qUSD (6 decimals) = 1e-6 USD = 1e12 units (exact)
        (, v) = valuer.usdValue(Currency.wrap(address(usd)), 1);
        assertEq(v, 1e12);
        (ChainlinkUsdValuer.Status s,) = valuer.usdValue(Currency.wrap(address(0xdead)), 1);
        assertEq(uint8(s), uint8(ChainlinkUsdValuer.Status.UNSUPPORTED_CURRENCY));
    }

    function test_valuer_roundingUpNeverHidesValue() public {
        // price $0.00000003 (8 decimals: 3): 1 wei of qETH is worth 3e-26 USD -> rounds UP to 1 unit, not 0
        ethFeed.updateAnswer(3);
        (, uint256 v) = valuer.usdValue(Currency.wrap(address(eth)), 1);
        assertEq(v, 1);
    }

    // ------------------------------------------------------------------ atomicity and settlement

    function test_rejectedSwapIsAtomic() public {
        uint256 amt = _usdOf(50_000);
        uint256 u0 = usd.balanceOf(address(acctA));
        uint256 e0 = eth.balanceOf(address(acctA));
        uint256 pmU = usd.balanceOf(address(manager));
        uint256 pmE = eth.balanceOf(address(manager));
        (uint160 sp,,,) = manager.getSlot0(key.toId());
        vm.prank(address(acctA));
        try router.swap(_req(true, -int256(amt), 0, address(acctA), "")) {
            revert("must revert");
        } catch {}
        assertEq(usd.balanceOf(address(acctA)), u0);
        assertEq(eth.balanceOf(address(acctA)), e0);
        assertEq(usd.balanceOf(address(manager)), pmU);
        assertEq(eth.balanceOf(address(manager)), pmE);
        (uint160 sp2,,,) = manager.getSlot0(key.toId());
        assertEq(sp2, sp, "pool price unchanged");
        assertEq(hook.tradeNonce(address(acctA)), 0);
    }

    function test_settlementMatchesDeltas() public {
        address recipient = makeAddr("recipient");
        uint256 u0 = usd.balanceOf(address(acctA));
        (uint256 inAmt, uint256 outAmt) = _swap(acctA, _req(true, -int256(_usdOf(2_500)), 1 ether, recipient, ""));
        assertEq(u0 - usd.balanceOf(address(acctA)), inAmt);
        assertEq(eth.balanceOf(recipient), outAmt);
        assertEq(usd.balanceOf(address(router)), 0);
        assertEq(eth.balanceOf(address(router)), 0);
        // slippage protection
        vm.prank(address(acctA));
        vm.expectRevert();
        router.swap(_req(true, -int256(_usdOf(2_500)), 100 ether, recipient, ""));
    }

    function test_liquidityProvisionAndRemoval() public {
        uint128 l0 = manager.getLiquidity(key.toId());
        modifyLiquidityRouter.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, 1e16, bytes32(uint256(1))), ZERO_BYTES);
        assertEq(manager.getLiquidity(key.toId()), l0 + 1e16);
        uint256 u0 = usd.balanceOf(address(this));
        modifyLiquidityRouter.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, -1e16, bytes32(uint256(1))), ZERO_BYTES);
        assertEq(manager.getLiquidity(key.toId()), l0);
        assertGt(usd.balanceOf(address(this)), u0, "tokens returned on removal");
    }

    function test_feeUpdateWithExistingMlDsaMechanism() public {
        vm.warp(_now() + 60);
        uint256 deadline = _now() + 10 minutes;
        bytes memory sig = ffiSignFee(
            ADMIN,
            FeeFields({
                chainId: block.chainid,
                hook: address(hook),
                poolId: PoolId.unwrap(hook.poolId()),
                fee: 3500,
                nonce: 0,
                deadline: deadline
            })
        );
        hook.updateFee(3500, 0, deadline, sig);
        assertEq(hook.currentFee(), 3500);
        vm.expectRevert(QuantumSwapGuardHook.InvalidNonce.selector);
        hook.updateFee(3500, 0, deadline, sig);
    }

    // ------------------------------------------------------------------ full ERC-4337 flow

    function _swapOp(MLDSAAccount acct, QuantumSwapRouter.SwapRequest memory r, uint256 approveAmount)
        internal
        view
        returns (PackedUserOperation memory)
    {
        MLDSAAccount.Call[] memory calls = new MLDSAAccount.Call[](2);
        calls[0] = MLDSAAccount.Call(address(usd), 0, abi.encodeCall(usd.approve, (address(router), approveAmount)));
        calls[1] = MLDSAAccount.Call(address(router), 0, abi.encodeCall(router.swap, (r)));
        return _op(address(acct), _batch(calls));
    }

    function test_e2e_smartWalletSwaps_viaEntryPoint() public {
        vm.prank(address(acctA));
        usd.approve(address(router), 0); // start from zero allowance; the batch must set it

        // small swap: only the normal UserOperation signature
        OpResult memory r1 = _handle(_sign(_swapOp(acctA, _req(true, -int256(_usdOf(100)), 0, address(acctA), ""), _usdOf(100)), SEED_A));
        assertTrue(r1.success);

        // large swap without trade signature: the UserOperation executes, the swap reverts atomically
        uint256 amt = _usdOf(15_000);
        QuantumSwapRouter.SwapRequest memory r = _req(true, -int256(amt), 0, address(acctA), "");
        uint256 u0 = usd.balanceOf(address(acctA));
        uint256 e0 = eth.balanceOf(address(acctA));
        OpResult memory r2 = _handle(_sign(_swapOp(acctA, r, amt), SEED_A));
        assertFalse(r2.success);
        assertEq(r2.revertReason, _authRequired(acctA, amt, 15_000e18, 0));
        assertEq(usd.balanceOf(address(acctA)), u0);
        assertEq(eth.balanceOf(address(acctA)), e0);
        assertEq(usd.allowance(address(acctA), address(router)), 0, "approve in the same batch rolled back");

        // with the trade signature
        r.tradeAuthorization = _authFor(SEED_A, acctA, r, amt);
        uint256 g = gasleft();
        OpResult memory r3 = _handle(_sign(_swapOp(acctA, r, amt), SEED_A));
        g -= gasleft();
        assertTrue(r3.success);
        assertEq(u0 - usd.balanceOf(address(acctA)), amt);
        assertEq(hook.tradeNonce(address(acctA)), 1);
        console2.log("handleOps gas, $15,000 swap (UserOp sig + trade sig, 2 ML-DSA verifications):", g);

        // replaying the trade signature in a new, validly signed UserOperation fails
        OpResult memory r4 = _handle(_sign(_swapOp(acctA, r, amt), SEED_A));
        assertFalse(r4.success);
        assertEq(r4.revertReason, _wrapped(abi.encodeWithSelector(QuantumSwapGuardHook.InvalidTradeNonce.selector, 1, 0)));
    }
}
