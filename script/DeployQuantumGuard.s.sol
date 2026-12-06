// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumGuardHook} from "../src/QuantumGuardHook.sol";
import {QuantumGuardDeploy} from "./base/QuantumGuardDeploy.sol";

/// @notice Deploys the full QuantumGuard demonstration.
///
///  Anvil (chainid 31337): deploys the official Uniswap v4 PoolManager and the official v4-core test
///  routers (PoolSwapTest, PoolModifyLiquidityTest) from the pinned v4-core source.
///  Base Sepolia (84532): uses Uniswap's official deployments (developers.uniswap.org v4 deployments).
///
///  Then: two worthless test ERC-20s, the Keccak helper, the Fireblocks verifier (upstream artifact),
///  the ML-DSA-44 public-key blob, the hook (CREATE2-mined address, pool initialised in its
///  constructor), full-range liquidity and one real swap.
///
/// Env:
///   DEPLOYER_PRIVATE_KEY   EVM key paying for deployment (disposable; never a real key)
///   MLDSA_PUBLIC_KEY_FILE  file with the 0x-hex 1312-byte public key (signer: `info --write-pk`)
///   MIN_UPDATE_INTERVAL    optional, seconds (default 60 for the demo)
///   DEPLOYMENTS_OUT        optional output path (default deployments/local.json | base-sepolia.json)
contract DeployQuantumGuard is Script {
    // Official Uniswap v4 deployments on Base Sepolia (verified on-chain to hold code).
    address internal constant BASE_SEPOLIA_POOL_MANAGER = 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
    address internal constant BASE_SEPOLIA_POOL_SWAP_TEST = 0x8B5bcC363ddE2614281aD875bad385E0A785D3B9;
    address internal constant BASE_SEPOLIA_POOL_MODIFY_LIQUIDITY_TEST = 0x37429cD17Cb1454C34E7F50b09725202Fd533039;

    uint24 internal constant INITIAL_FEE = 3000; // 0.30%
    uint24 internal constant MIN_FEE = 500; // 0.05%
    uint24 internal constant MAX_FEE = 10000; // 1.00%
    uint24 internal constant MAX_FEE_STEP = 2000; // 0.20% per update
    int24 internal constant TICK_SPACING = 60;
    int24 internal constant FULL_RANGE_LOWER = -887220;
    int24 internal constant FULL_RANGE_UPPER = 887220;

    struct Out {
        IPoolManager manager;
        PoolSwapTest swapRouter;
        PoolModifyLiquidityTest liquidityRouter;
        MockERC20 tokenA;
        MockERC20 tokenB;
        address helper;
        IMLDSAVerifier verifier;
        address blob;
        QuantumGuardHook hook;
        bytes32 salt;
    }

    function run() external returns (Out memory o) {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        bytes memory mlDsaPublicKey = vm.parseBytes(vm.trim(vm.readFile(vm.envString("MLDSA_PUBLIC_KEY_FILE"))));
        require(mlDsaPublicKey.length == 1312, "ML-DSA-44 public key must be 1312 bytes");
        uint32 interval = uint32(vm.envOr("MIN_UPDATE_INTERVAL", uint256(60)));

        // Upstream prepare.py (pinned) builds the blob off-chain; the hook constructor re-checks
        // size, prefix, tr == SHAKE256(pk) and canonical coefficients on-chain.
        bytes memory blobBytes = QuantumGuardDeploy.prepareBlob(mlDsaPublicKey);

        vm.startBroadcast(deployerKey);

        if (block.chainid == 31337) {
            o.manager = new PoolManager(deployer);
            o.swapRouter = new PoolSwapTest(o.manager);
            o.liquidityRouter = new PoolModifyLiquidityTest(o.manager);
        } else if (block.chainid == 84532) {
            o.manager = IPoolManager(BASE_SEPOLIA_POOL_MANAGER);
            o.swapRouter = PoolSwapTest(BASE_SEPOLIA_POOL_SWAP_TEST);
            o.liquidityRouter = PoolModifyLiquidityTest(BASE_SEPOLIA_POOL_MODIFY_LIQUIDITY_TEST);
        } else {
            revert("unsupported chain: only Anvil (31337) and Base Sepolia (84532)");
        }

        // Worthless test tokens (testnet only).
        o.tokenA = new MockERC20("QuantumGuard Test Token A", "QGTA", 18);
        o.tokenB = new MockERC20("QuantumGuard Test Token B", "QGTB", 18);
        o.tokenA.mint(deployer, 1_000_000 ether);
        o.tokenB.mint(deployer, 1_000_000 ether);
        o.tokenA.approve(address(o.liquidityRouter), type(uint256).max);
        o.tokenB.approve(address(o.liquidityRouter), type(uint256).max);
        o.tokenA.approve(address(o.swapRouter), type(uint256).max);
        o.tokenB.approve(address(o.swapRouter), type(uint256).max);
        (Currency c0, Currency c1) = address(o.tokenA) < address(o.tokenB)
            ? (Currency.wrap(address(o.tokenA)), Currency.wrap(address(o.tokenB)))
            : (Currency.wrap(address(o.tokenB)), Currency.wrap(address(o.tokenA)));

        // ML-DSA verification stack.
        o.helper = QuantumGuardDeploy.deployKeccakHelper();
        o.verifier = QuantumGuardDeploy.deployVerifier(o.helper);
        o.blob = QuantumGuardDeploy.deployBlob(blobBytes);

        // The hook (creates the pool and sets the first fee in its constructor).
        (o.hook, o.salt) = QuantumGuardDeploy.deployHook(
            QuantumGuardHook.Config({
                poolManager: o.manager,
                verifier: o.verifier,
                keccakHelper: o.helper,
                pkBlob: o.blob,
                publicKey: mlDsaPublicKey,
                currency0: c0,
                currency1: c1,
                tickSpacing: TICK_SPACING,
                sqrtPriceX96: TickMath.getSqrtPriceAtTick(0),
                initialFee: INITIAL_FEE,
                minFee: MIN_FEE,
                maxFee: MAX_FEE,
                maxFeeStep: MAX_FEE_STEP,
                minUpdateInterval: interval
            })
        );
        PoolKey memory key = o.hook.poolKey();

        // Liquidity and one real swap through the official routers.
        o.liquidityRouter.modifyLiquidity(
            key,
            ModifyLiquidityParams({
                tickLower: FULL_RANGE_LOWER,
                tickUpper: FULL_RANGE_UPPER,
                liquidityDelta: 100_000 ether,
                salt: 0
            }),
            ""
        );
        o.swapRouter.swap(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        vm.stopBroadcast();

        _write(o, key, deployer, interval);
    }

    function _write(Out memory o, PoolKey memory key, address deployer, uint32 interval) internal {
        string memory j = "deployment";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "deployer", deployer);
        vm.serializeAddress(j, "poolManager", address(o.manager));
        vm.serializeAddress(j, "poolSwapTest", address(o.swapRouter));
        vm.serializeAddress(j, "poolModifyLiquidityTest", address(o.liquidityRouter));
        vm.serializeAddress(j, "currency0", Currency.unwrap(key.currency0));
        vm.serializeAddress(j, "currency1", Currency.unwrap(key.currency1));
        vm.serializeAddress(j, "keccakHelper", o.helper);
        vm.serializeAddress(j, "mldsaVerifier", address(o.verifier));
        vm.serializeBytes32(j, "mldsaVerifierCodehash", address(o.verifier).codehash);
        vm.serializeAddress(j, "pkBlob", o.blob);
        vm.serializeBytes32(j, "pkBlobCodehash", o.blob.codehash);
        vm.serializeBytes32(j, "publicKeyHash", o.hook.publicKeyHash());
        vm.serializeBytes32(j, "hookSalt", o.salt);
        vm.serializeBytes32(j, "poolId", PoolId.unwrap(o.hook.poolId()));
        vm.serializeUint(j, "minUpdateInterval", interval);
        string memory json = vm.serializeAddress(j, "hook", address(o.hook));
        string memory path = vm.envOr(
            "DEPLOYMENTS_OUT",
            block.chainid == 31337 ? string("deployments/local.json") : string("deployments/base-sepolia.json")
        );
        vm.writeJson(json, path);
        console2.log("hook:", address(o.hook));
        console2.log("deployment written to", path);
    }
}
