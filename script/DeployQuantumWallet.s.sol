// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MockV3Aggregator} from "@chainlink/contracts/src/v0.8/tests/MockV3Aggregator.sol";
import {AggregatorV3Interface} from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumSwapGuardHook} from "../src/QuantumSwapGuardHook.sol";
import {QuantumSwapRouter} from "../src/swap/QuantumSwapRouter.sol";
import {ChainlinkUsdValuer} from "../src/oracle/ChainlinkUsdValuer.sol";
import {MLDSAAccountFactory} from "../src/wallet/MLDSAAccountFactory.sol";
import {QuantumGuardDeploy} from "./base/QuantumGuardDeploy.sol";
import {WalletDeploy} from "./base/WalletDeploy.sol";

/// @notice LOCAL ANVIL ONLY. Deploys the ERC-4337 ML-DSA wallet + $10,000 swap-guard stack:
///   EntryPoint v0.7 (canonical bytecode, from pinned source), official Uniswap v4 PoolManager and
///   test routers (pinned v4-core), ML-DSA verifier stack, account factory, trusted swap router,
///   two worthless test tokens (qUSD 6 decimals, qETH 18 decimals), Chainlink-interface feeds
///   (MockV3Aggregator from Chainlink's own package: there is no Chainlink network on Anvil),
///   ChainlinkUsdValuer, QuantumSwapGuardHook (new pool), and full-range liquidity.
/// Env: DEPLOYER_PRIVATE_KEY, ADMIN_MLDSA_PUBLIC_KEY_FILE (fee-admin key), DEPLOYMENTS_OUT (optional)
contract DeployQuantumWallet is Script {
    struct Out {
        IEntryPoint entryPoint;
        IPoolManager manager;
        PoolSwapTest swapRouter;
        PoolModifyLiquidityTest liquidityRouter;
        address helper;
        IMLDSAVerifier verifier;
        MLDSAAccountFactory factory;
        QuantumSwapRouter router;
        MockERC20 usd;
        MockERC20 eth;
        MockV3Aggregator usdFeed;
        MockV3Aggregator ethFeed;
        ChainlinkUsdValuer valuer;
        address adminBlob;
        QuantumSwapGuardHook hook;
    }

    function run() external returns (Out memory o) {
        require(block.chainid == 31337, "local Anvil only");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        bytes memory adminPk = vm.parseBytes(vm.trim(vm.readFile(vm.envString("ADMIN_MLDSA_PUBLIC_KEY_FILE"))));
        bytes memory adminBlobBytes = QuantumGuardDeploy.prepareBlob(adminPk);

        vm.startBroadcast(pk);
        o.entryPoint = WalletDeploy.deployEntryPoint();
        o.manager = new PoolManager(vm.addr(pk));
        o.swapRouter = new PoolSwapTest(o.manager);
        o.liquidityRouter = new PoolModifyLiquidityTest(o.manager);
        o.helper = QuantumGuardDeploy.deployKeccakHelper();
        o.verifier = QuantumGuardDeploy.deployVerifier(o.helper);
        o.factory = new MLDSAAccountFactory(o.entryPoint, o.verifier, o.helper);
        o.router = new QuantumSwapRouter(o.manager);

        o.usd = new MockERC20("Quantum Test USD", "qUSD", 6);
        o.eth = new MockERC20("Quantum Test ETH", "qETH", 18);
        o.usdFeed = new MockV3Aggregator(8, 1e8); // $1.00
        o.ethFeed = new MockV3Aggregator(8, 2000e8); // $2,000.00
        bool usdIsC0 = address(o.usd) < address(o.eth);
        (Currency c0, Currency c1) = usdIsC0
            ? (Currency.wrap(address(o.usd)), Currency.wrap(address(o.eth)))
            : (Currency.wrap(address(o.eth)), Currency.wrap(address(o.usd)));
        (address f0, address f1) =
            usdIsC0 ? (address(o.usdFeed), address(o.ethFeed)) : (address(o.ethFeed), address(o.usdFeed));
        o.valuer =
            new ChainlinkUsdValuer(c0, AggregatorV3Interface(f0), 1 days, c1, AggregatorV3Interface(f1), 1 days);

        o.adminBlob = QuantumGuardDeploy.deployBlob(adminBlobBytes);
        (o.hook,) = WalletDeploy.deploySwapGuardHook(
            QuantumSwapGuardHook.Config({
                poolManager: o.manager,
                verifier: o.verifier,
                keccakHelper: o.helper,
                pkBlob: o.adminBlob,
                publicKey: adminPk,
                valuer: o.valuer,
                trustedRouter: o.router,
                accountFactory: o.factory,
                currency0: c0,
                currency1: c1,
                tickSpacing: 60,
                sqrtPriceX96: TickMath.getSqrtPriceAtTick(usdIsC0 ? int24(200280) : int24(-200280)), // ~$2,006
                initialFee: 3000,
                minFee: 500,
                maxFee: 10000,
                maxFeeStep: 2000,
                minUpdateInterval: 60
            })
        );

        address lp = vm.addr(pk);
        o.usd.mint(lp, 100_000_000e6);
        o.eth.mint(lp, 100_000 ether);
        o.usd.approve(address(o.liquidityRouter), type(uint256).max);
        o.eth.approve(address(o.liquidityRouter), type(uint256).max);
        o.liquidityRouter.modifyLiquidity(o.hook.poolKey(), ModifyLiquidityParams(-887220, 887220, 1e17, 0), "");
        vm.stopBroadcast();

        _write(o);
    }

    function _write(Out memory o) internal {
        string memory j = "wallet";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "entryPoint", address(o.entryPoint));
        vm.serializeAddress(j, "poolManager", address(o.manager));
        vm.serializeAddress(j, "poolSwapTest", address(o.swapRouter));
        vm.serializeAddress(j, "poolModifyLiquidityTest", address(o.liquidityRouter));
        vm.serializeAddress(j, "keccakHelper", o.helper);
        vm.serializeAddress(j, "mldsaVerifier", address(o.verifier));
        vm.serializeAddress(j, "accountFactory", address(o.factory));
        vm.serializeAddress(j, "quantumSwapRouter", address(o.router));
        vm.serializeAddress(j, "qUSD", address(o.usd));
        vm.serializeAddress(j, "qETH", address(o.eth));
        vm.serializeAddress(j, "usdFeed", address(o.usdFeed));
        vm.serializeAddress(j, "ethFeed", address(o.ethFeed));
        vm.serializeAddress(j, "valuer", address(o.valuer));
        vm.serializeAddress(j, "pkBlob", o.adminBlob);
        vm.serializeBytes32(j, "poolId", PoolId.unwrap(o.hook.poolId()));
        string memory json = vm.serializeAddress(j, "hook", address(o.hook));
        string memory path = vm.envOr("DEPLOYMENTS_OUT", string("deployments/local-wallet.json"));
        vm.writeJson(json, path);
        console2.log("deployment written to", path);
    }
}
