// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title QuantumSwapRouter
/// @notice Trusted swap adapter for the official Uniswap v4 PoolManager (unlock -> swap -> sync/settle -> take).
///
/// Its job is to give QuantumSwapGuardHook an identity it can trust. The hook trusts hookData ONLY when
/// the PoolManager reports this router as the swap `sender`, and this router always writes
/// `msg.sender` (the smart account that called it) as the account. A caller cannot claim to be anyone
/// else, and the router only ever pulls input tokens from `msg.sender`.
///
/// Also enforces deadline and slippage (minimum output for exact-input, maximum input for exact-output).
/// ERC-20 currencies only (native ETH pools are rejected). No owner, no state.
contract QuantumSwapRouter is IUnlockCallback {
    using SafeERC20 for IERC20;

    IPoolManager public immutable poolManager;

    struct SwapRequest {
        PoolKey key;
        bool zeroForOne;
        /// @dev v4 convention: negative = exact input, positive = exact output.
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
        /// @dev exact input: minimum output; exact output: maximum input.
        uint256 limit;
        address recipient;
        uint256 deadline;
        /// @dev abi.encode(uint256 nonce, uint256 deadline, bytes mlDsaSignature) or empty.
        bytes tradeAuthorization;
    }

    /// @notice Layout of the hookData this router passes to the PoolManager (decoded by the hook).
    struct HookData {
        address account;
        address recipient;
        uint256 limit;
        bytes tradeAuthorization;
    }

    error NotPoolManager();
    error DeadlineExpired();
    error InvalidRecipient();
    error ZeroAmount();
    error NativeCurrencyUnsupported();
    error SlippageExceeded(uint256 amountIn, uint256 amountOut, uint256 limit);
    error UnexpectedDelta();

    event Swapped(
        address indexed account, bytes32 indexed poolId, bool zeroForOne, uint256 amountIn, uint256 amountOut, address recipient
    );

    constructor(IPoolManager poolManager_) {
        poolManager = poolManager_;
    }

    function swap(SwapRequest calldata r) external returns (uint256 amountIn, uint256 amountOut) {
        if (block.timestamp > r.deadline) revert DeadlineExpired();
        if (r.recipient == address(0)) revert InvalidRecipient();
        if (r.amountSpecified == 0) revert ZeroAmount();
        if (r.key.currency0.isAddressZero()) revert NativeCurrencyUnsupported();
        (amountIn, amountOut) = abi.decode(poolManager.unlock(abi.encode(msg.sender, r)), (uint256, uint256));
        emit Swapped(msg.sender, keccak256(abi.encode(r.key)), r.zeroForOne, amountIn, amountOut, r.recipient);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (address payer, SwapRequest memory r) = abi.decode(data, (address, SwapRequest));

        bytes memory hookData = abi.encode(
            HookData({account: payer, recipient: r.recipient, limit: r.limit, tradeAuthorization: r.tradeAuthorization})
        );
        BalanceDelta delta = poolManager.swap(
            r.key,
            SwapParams({zeroForOne: r.zeroForOne, amountSpecified: r.amountSpecified, sqrtPriceLimitX96: r.sqrtPriceLimitX96}),
            hookData
        );

        (int128 dIn, int128 dOut) = r.zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        if (dIn > 0 || dOut < 0) revert UnexpectedDelta();
        uint256 amountIn = uint256(uint128(-dIn));
        uint256 amountOut = uint256(uint128(dOut));

        bool exactInput = r.amountSpecified < 0;
        if (exactInput ? amountOut < r.limit : amountIn > r.limit) revert SlippageExceeded(amountIn, amountOut, r.limit);

        (Currency cIn, Currency cOut) = r.zeroForOne ? (r.key.currency0, r.key.currency1) : (r.key.currency1, r.key.currency0);
        if (amountIn > 0) {
            poolManager.sync(cIn);
            IERC20(Currency.unwrap(cIn)).safeTransferFrom(payer, address(poolManager), amountIn);
            poolManager.settle();
        }
        if (amountOut > 0) poolManager.take(cOut, r.recipient, amountOut);
        return abi.encode(amountIn, amountOut);
    }
}
