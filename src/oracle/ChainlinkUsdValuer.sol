// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {AggregatorV3Interface} from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

/// @title ChainlinkUsdValuer
/// @notice Immutable USD valuation of the two currencies of one pool from Chainlink AggregatorV3 feeds.
///         Used by QuantumSwapGuardHook; deliberately independent of the pool's own spot price.
///
///  - Returns (ok=false, reason) instead of reverting on any oracle problem, so the caller can fail
///    closed (the hook then requires trade authorisation).
///  - USD value is returned with 18 decimals and ROUNDED UP, so a value even 1 wei above a threshold is
///    never rounded down to it.
///  - No owner, no setters: feeds and staleness limits are fixed at construction.
contract ChainlinkUsdValuer {
    enum Status {
        OK,
        UNSUPPORTED_CURRENCY,
        FEED_CALL_FAILED,
        NON_POSITIVE_PRICE,
        PRICE_TOO_LARGE,
        INCOMPLETE_ROUND,
        STALE_PRICE,
        FUTURE_TIMESTAMP
    }

    uint256 public constant USD_DECIMALS = 18;
    /// @dev Sanity cap on a raw feed answer (keeps answer * 1e18 far from overflow).
    uint256 internal constant MAX_ANSWER = type(uint128).max;

    Currency public immutable currency0;
    Currency public immutable currency1;
    AggregatorV3Interface public immutable feed0;
    AggregatorV3Interface public immutable feed1;
    uint8 public immutable feedDecimals0;
    uint8 public immutable feedDecimals1;
    uint8 public immutable tokenDecimals0;
    uint8 public immutable tokenDecimals1;
    uint32 public immutable maxStaleness0;
    uint32 public immutable maxStaleness1;

    error InvalidFeedConfig();

    constructor(
        Currency currency0_,
        AggregatorV3Interface feed0_,
        uint32 maxStaleness0_,
        Currency currency1_,
        AggregatorV3Interface feed1_,
        uint32 maxStaleness1_
    ) {
        if (Currency.unwrap(currency0_) == Currency.unwrap(currency1_) || maxStaleness0_ == 0 || maxStaleness1_ == 0) {
            revert InvalidFeedConfig();
        }
        currency0 = currency0_;
        currency1 = currency1_;
        feed0 = feed0_;
        feed1 = feed1_;
        feedDecimals0 = feed0_.decimals();
        feedDecimals1 = feed1_.decimals();
        tokenDecimals0 = _tokenDecimals(currency0_);
        tokenDecimals1 = _tokenDecimals(currency1_);
        if (
            feedDecimals0 > 36 || feedDecimals1 > 36 || uint256(tokenDecimals0) + feedDecimals0 > 76
                || uint256(tokenDecimals1) + feedDecimals1 > 76
        ) revert InvalidFeedConfig();
        maxStaleness0 = maxStaleness0_;
        maxStaleness1 = maxStaleness1_;
    }

    /// @notice USD value (18 decimals, rounded up) of `amount` base units of `currency`.
    function usdValue(Currency currency, uint256 amount) external view returns (Status status, uint256 usd) {
        AggregatorV3Interface feed;
        uint8 fDec;
        uint8 tDec;
        uint32 maxAge;
        if (Currency.unwrap(currency) == Currency.unwrap(currency0)) {
            (feed, fDec, tDec, maxAge) = (feed0, feedDecimals0, tokenDecimals0, maxStaleness0);
        } else if (Currency.unwrap(currency) == Currency.unwrap(currency1)) {
            (feed, fDec, tDec, maxAge) = (feed1, feedDecimals1, tokenDecimals1, maxStaleness1);
        } else {
            return (Status.UNSUPPORTED_CURRENCY, 0);
        }

        uint256 price;
        try feed.latestRoundData() returns (uint80 roundId, int256 answer, uint256, uint256 updatedAt, uint80 answeredInRound) {
            if (answer <= 0) return (Status.NON_POSITIVE_PRICE, 0);
            if (uint256(answer) > MAX_ANSWER) return (Status.PRICE_TOO_LARGE, 0);
            if (updatedAt == 0 || answeredInRound < roundId) return (Status.INCOMPLETE_ROUND, 0);
            if (updatedAt > block.timestamp) return (Status.FUTURE_TIMESTAMP, 0);
            if (block.timestamp - updatedAt > maxAge) return (Status.STALE_PRICE, 0);
            price = uint256(answer);
        } catch {
            return (Status.FEED_CALL_FAILED, 0);
        }
        // usd = amount * price / 10^(tDec + fDec), scaled to 18 decimals, rounded up.
        usd = FullMath.mulDivRoundingUp(amount, price * 10 ** USD_DECIMALS, 10 ** (uint256(tDec) + fDec));
        return (Status.OK, usd);
    }

    function _tokenDecimals(Currency c) private view returns (uint8) {
        if (Currency.unwrap(c) == address(0)) return 18; // native ETH
        return IERC20Metadata(Currency.unwrap(c)).decimals();
    }
}
