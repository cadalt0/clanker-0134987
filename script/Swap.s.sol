// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {QuantumGuardHook} from "../src/QuantumGuardHook.sol";

/// @notice Performs one real exact-input swap on the QuantumGuard pool through the official
///         PoolSwapTest router and logs the output and the LP fee in force.
/// Env: DEPLOYMENTS_FILE, SWAPPER_PRIVATE_KEY (must hold and have approved the test tokens),
///      SWAP_AMOUNT (wei, default 0.1 ether), SWAP_ZERO_FOR_ONE (default true)
contract Swap is Script {
    function run() external {
        string memory json = vm.readFile(vm.envString("DEPLOYMENTS_FILE"));
        QuantumGuardHook hook = QuantumGuardHook(vm.parseJsonAddress(json, ".hook"));
        PoolSwapTest router = PoolSwapTest(vm.parseJsonAddress(json, ".poolSwapTest"));
        uint256 amount = vm.envOr("SWAP_AMOUNT", uint256(0.1 ether));
        bool zeroForOne = vm.envOr("SWAP_ZERO_FOR_ONE", true);
        PoolKey memory key = hook.poolKey();
        uint24 fee = hook.currentFee();

        vm.startBroadcast(vm.envUint("SWAPPER_PRIVATE_KEY"));
        BalanceDelta d = router.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopBroadcast();

        int128 out = zeroForOne ? d.amount1() : d.amount0();
        console2.log("LP fee in force (hundredths of a bip):", uint256(fee));
        console2.log("amount in :", amount);
        console2.log("amount out:", uint256(int256(out)));
    }
}
