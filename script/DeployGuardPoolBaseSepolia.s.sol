// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {AggregatorV3Interface} from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumSwapGuardHook} from "../src/QuantumSwapGuardHook.sol";
import {QuantumSwapRouter} from "../src/swap/QuantumSwapRouter.sol";
import {ChainlinkUsdValuer} from "../src/oracle/ChainlinkUsdValuer.sol";
import {MLDSAAccountFactory} from "../src/wallet/MLDSAAccountFactory.sol";
import {FaultInjectableAggregator} from "../src/testing/FaultInjectableAggregator.sol";
import {WalletDeploy} from "./base/WalletDeploy.sol";

/// @notice BASE SEPOLIA ONLY. Stage 2: one QuantumSwapGuardHook instance, its valuer and a NEW pool, on the
///         official PoolManager. Run once per instance:
///
///   POOL_KIND=chainlink  qUSD/qETH, valued by the genuine Chainlink USDC/USD and ETH/USD feeds
///   POOL_KIND=fault      qUSD/qETH, valued by FaultInjectableAggregator test feeds (NOT Chainlink), used only
///                        to exercise stale / invalid / unavailable oracle handling on-chain
///   POOL_KIND=real       REAL tokens (Circle testnet USDC 0x036C…, WETH9 predeploy 0x4200…0006) valued by the genuine
///                        Chainlink USDC/USD and ETH/USD feeds. Liquidity is small (a few dollars), so the $10,000
///                        threshold cannot be reached with real balances; this instance shows genuine token + feed pairing.
///
/// The fee-administration key is the EXISTING Base Sepolia admin key (blob 0x6f2A…, public key in
/// deployments/base-sepolia-mldsa-public-key.hex); signatures stay bound to each hook's own address.
///
/// Env: DEPLOYER_PRIVATE_KEY, POOL_KIND, INITIAL_TICK (tick of the pool for the sorted currency order),
///      OUT (output json path), STALE_USD / STALE_ETH (seconds, chainlink kind only)
contract DeployGuardPoolBaseSepolia is Script {
    address internal constant CHAINLINK_ETH_USD = 0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1;
    address internal constant CHAINLINK_USDC_USD = 0xd30e2101a97dcbAeBCBC04F14C3f624E67A35165;
    address internal constant LIQUIDITY_ROUTER = 0x37429cD17Cb1454C34E7F50b09725202Fd533039;
    address internal constant CIRCLE_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e; // 6 decimals, USDC
    address internal constant WETH9 = 0x4200000000000000000000000000000000000006; // OP-stack predeploy, 18 decimals

    struct Wiring {
        MockERC20 qUSD;
        MockERC20 qETH;
        AggregatorV3Interface usdFeed;
        AggregatorV3Interface ethFeed;
        uint32 staleUsd;
        uint32 staleEth;
    }

    function run() external {
        require(block.chainid == 84532, "Base Sepolia (84532) only");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        string memory kind = vm.envString("POOL_KIND");
        bool fault = keccak256(bytes(kind)) == keccak256("fault");
        bool real = keccak256(bytes(kind)) == keccak256("real");
        require(fault || real || keccak256(bytes(kind)) == keccak256("chainlink"), "POOL_KIND must be chainlink|fault|real");

        string memory s1 = vm.readFile("deployments/base-sepolia-wallet-stage1.json");
        string memory old = vm.readFile("deployments/base-sepolia.json");
        bytes memory adminPk = vm.parseBytes(vm.trim(vm.readFile("deployments/base-sepolia-mldsa-public-key.hex")));

        Wiring memory w;
        w.qUSD = MockERC20(real ? CIRCLE_USDC : vm.parseJsonAddress(s1, ".qUSD"));
        w.qETH = MockERC20(real ? WETH9 : vm.parseJsonAddress(s1, ".qETH"));
        w.staleUsd = uint32(vm.envOr("STALE_USD", uint256(90_000))); // USDC/USD heartbeat 24h (+1h margin)
        w.staleEth = uint32(vm.envOr("STALE_ETH", uint256(3_600))); // ETH/USD heartbeat 20 min (x3 margin)

        vm.startBroadcast(pk);
        if (fault) {
            // Test feeds seeded from the live Chainlink answers; operator = deployer.
            (, int256 u,,,) = AggregatorV3Interface(CHAINLINK_USDC_USD).latestRoundData();
            (, int256 e,,,) = AggregatorV3Interface(CHAINLINK_ETH_USD).latestRoundData();
            w.usdFeed = AggregatorV3Interface(address(new FaultInjectableAggregator(8, "TEST USDC / USD", u)));
            w.ethFeed = AggregatorV3Interface(address(new FaultInjectableAggregator(8, "TEST ETH / USD", e)));
        } else {
            w.usdFeed = AggregatorV3Interface(CHAINLINK_USDC_USD);
            w.ethFeed = AggregatorV3Interface(CHAINLINK_ETH_USD);
        }

        bool usdIsC0 = address(w.qUSD) < address(w.qETH);
        (Currency c0, Currency c1) = usdIsC0
            ? (Currency.wrap(address(w.qUSD)), Currency.wrap(address(w.qETH)))
            : (Currency.wrap(address(w.qETH)), Currency.wrap(address(w.qUSD)));
        (AggregatorV3Interface f0, AggregatorV3Interface f1) = usdIsC0 ? (w.usdFeed, w.ethFeed) : (w.ethFeed, w.usdFeed);
        (uint32 s0, uint32 sx) = usdIsC0 ? (w.staleUsd, w.staleEth) : (w.staleEth, w.staleUsd);
        ChainlinkUsdValuer valuer = new ChainlinkUsdValuer(c0, f0, s0, c1, f1, sx);

        QuantumSwapGuardHook hook = _deployHook(adminPk, old, s1, valuer, c0, c1);
        if (real) _addRealLiquidity(pk, hook, w);
        else _addLiquidity(pk, hook, w);
        vm.stopBroadcast();

        _write(kind, hook, valuer, w, c0, c1, adminPk);
    }

    function _deployHook(
        bytes memory adminPk,
        string memory old,
        string memory s1,
        ChainlinkUsdValuer valuer,
        Currency c0,
        Currency c1
    ) internal returns (QuantumSwapGuardHook hook) {
        int24 tick = int24(vm.envInt("INITIAL_TICK"));
        (hook,) = WalletDeploy.deploySwapGuardHook(
            QuantumSwapGuardHook.Config({
                poolManager: IPoolManager(vm.parseJsonAddress(old, ".poolManager")),
                verifier: IMLDSAVerifier(vm.parseJsonAddress(old, ".mldsaVerifier")),
                keccakHelper: vm.parseJsonAddress(old, ".keccakHelper"),
                pkBlob: vm.parseJsonAddress(old, ".pkBlob"), // existing admin key blob (reused)
                publicKey: adminPk,
                valuer: valuer,
                trustedRouter: QuantumSwapRouter(vm.parseJsonAddress(s1, ".quantumSwapRouter")),
                accountFactory: MLDSAAccountFactory(vm.parseJsonAddress(s1, ".accountFactory")),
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
    }

    function _addLiquidity(uint256 pk, QuantumSwapGuardHook hook, Wiring memory w) internal {
        address lp = vm.addr(pk);
        w.qUSD.mint(lp, 100_000_000e6);
        w.qETH.mint(lp, 100_000 ether);
        w.qUSD.approve(LIQUIDITY_ROUTER, type(uint256).max);
        w.qETH.approve(LIQUIDITY_ROUTER, type(uint256).max);
        // L = 1e16 full range: depth on the order of a few hundred thousand dollars at ~$1,400/ETH.
        PoolModifyLiquidityTest(LIQUIDITY_ROUTER).modifyLiquidity(
            hook.poolKey(), ModifyLiquidityParams(-887220, 887220, 1e16, 0), ""
        );
    }

    /// @dev Real assets: wrap 0.02 ETH into WETH9 and add ~$19 of full-range liquidity (L = 5e11) next to real USDC.
    function _addRealLiquidity(uint256 pk, QuantumSwapGuardHook hook, Wiring memory w) internal {
        (bool ok,) = address(w.qETH).call{value: 0.02 ether}(abi.encodeWithSignature("deposit()"));
        require(ok, "WETH wrap failed");
        w.qUSD.approve(LIQUIDITY_ROUTER, type(uint256).max);
        w.qETH.approve(LIQUIDITY_ROUTER, type(uint256).max);
        require(w.qUSD.balanceOf(vm.addr(pk)) >= 20e6, "deployer needs >= 20 USDC (real Circle testnet USDC)");
        PoolModifyLiquidityTest(LIQUIDITY_ROUTER).modifyLiquidity(
            hook.poolKey(), ModifyLiquidityParams(-887220, 887220, 5e11, 0), ""
        );
    }

    function _write(
        string memory kind,
        QuantumSwapGuardHook hook,
        ChainlinkUsdValuer valuer,
        Wiring memory w,
        Currency c0,
        Currency c1,
        bytes memory adminPk
    ) internal {
        string memory j = string.concat("pool-", kind);
        vm.serializeString(j, "kind", kind);
        vm.serializeString(j, "oracleKind", keccak256(bytes(kind)) == keccak256("fault") ? "NOT_CHAINLINK_TEST_FIXTURE" : "CHAINLINK");
        vm.serializeBool(j, "realTokens", keccak256(bytes(kind)) == keccak256("real"));
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "hook", address(hook));
        vm.serializeBytes32(j, "poolId", PoolId.unwrap(hook.poolId()));
        vm.serializeAddress(j, "valuer", address(valuer));
        vm.serializeAddress(j, "usdFeed", address(w.usdFeed));
        vm.serializeAddress(j, "ethFeed", address(w.ethFeed));
        vm.serializeUint(j, "staleUsd", w.staleUsd);
        vm.serializeUint(j, "staleEth", w.staleEth);
        vm.serializeAddress(j, "currency0", Currency.unwrap(c0));
        vm.serializeAddress(j, "currency1", Currency.unwrap(c1));
        vm.serializeBytes32(j, "publicKeyHash", keccak256(adminPk));
        vm.serializeInt(j, "initialTick", vm.envInt("INITIAL_TICK"));
        string memory json = vm.serializeBytes32(j, "pkBlobCodehash", hook.pkBlobCodehash());
        vm.writeJson(json, vm.envString("OUT"));
        console2.log("hook:", address(hook));
        console2.log("pool id:");
        console2.logBytes32(PoolId.unwrap(hook.poolId()));
    }
}
