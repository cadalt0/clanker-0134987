// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20Minimal} from "@uniswap/v4-core/src/interfaces/external/IERC20Minimal.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {QuantumGuardHook} from "../src/QuantumGuardHook.sol";

/// @notice Withdraws part of the full-range liquidity added by DeployQuantumGuard through the official
///         PoolModifyLiquidityTest router, demonstrating that the hook never gates liquidity exits.
/// Env: DEPLOYMENTS_FILE, LP_PRIVATE_KEY (the account that added the liquidity),
///      REMOVE_LIQUIDITY (wei of liquidity units, default 50_000 ether)
contract RemoveLiquidity is Script {
    using StateLibrary for IPoolManager;

    function run() external {
        string memory json = vm.readFile(vm.envString("DEPLOYMENTS_FILE"));
        QuantumGuardHook hook = QuantumGuardHook(vm.parseJsonAddress(json, ".hook"));
        PoolModifyLiquidityTest router = PoolModifyLiquidityTest(vm.parseJsonAddress(json, ".poolModifyLiquidityTest"));
        uint256 amount = vm.envOr("REMOVE_LIQUIDITY", uint256(50_000 ether));
        uint256 pk = vm.envUint("LP_PRIVATE_KEY");
        address lp = vm.addr(pk);
        PoolKey memory key = hook.poolKey();
        IPoolManager manager = hook.poolManager();

        uint128 liqBefore = manager.getLiquidity(hook.poolId());
        uint256 b0 = IERC20Minimal(Currency.unwrap(key.currency0)).balanceOf(lp);
        uint256 b1 = IERC20Minimal(Currency.unwrap(key.currency1)).balanceOf(lp);

        vm.startBroadcast(pk);
        router.modifyLiquidity(
            key,
            ModifyLiquidityParams({tickLower: -887220, tickUpper: 887220, liquidityDelta: -int256(amount), salt: 0}),
            ""
        );
        vm.stopBroadcast();

        uint128 liqAfter = manager.getLiquidity(hook.poolId());
        console2.log("pool liquidity before:", uint256(liqBefore));
        console2.log("pool liquidity after :", uint256(liqAfter));
        console2.log("token0 returned to LP:", IERC20Minimal(Currency.unwrap(key.currency0)).balanceOf(lp) - b0);
        console2.log("token1 returned to LP:", IERC20Minimal(Currency.unwrap(key.currency1)).balanceOf(lp) - b1);
        require(liqAfter == liqBefore - uint128(amount), "liquidity did not decrease as expected");
    }
}
