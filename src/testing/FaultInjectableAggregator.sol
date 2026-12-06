// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {AggregatorV3Interface} from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";

/// @title FaultInjectableAggregator
/// @notice TEST FIXTURE ONLY. NOT a Chainlink feed and NOT for production. A deployer-controlled
///         AggregatorV3Interface used solely by the "oracle-fault" test instance of QuantumSwapGuardHook on
///         Base Sepolia, so that stale / invalid / unavailable oracle behaviour can be exercised on-chain.
///         A live Chainlink feed cannot be forced into those states. Every deployment record labels the
///         instances that use it as `NOT_CHAINLINK_TEST_FIXTURE`.
contract FaultInjectableAggregator is AggregatorV3Interface {
    uint8 public immutable override decimals;
    string public override description;
    uint256 public constant override version = 0;
    address public immutable operator;

    int256 public answer;
    uint256 public updatedAt;
    uint80 public roundId = 1;
    bool public failing;

    error NotOperator();
    error FeedDown();

    constructor(uint8 decimals_, string memory description_, int256 initialAnswer) {
        decimals = decimals_;
        description = description_;
        operator = msg.sender;
        answer = initialAnswer;
        updatedAt = block.timestamp;
    }

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    /// @notice Publish a fresh answer (updatedAt = now).
    function setAnswer(int256 newAnswer) external onlyOperator {
        answer = newAnswer;
        updatedAt = block.timestamp;
        ++roundId;
        failing = false;
    }

    /// @notice Make the latest answer `ageSeconds` old (to simulate a stale feed).
    function setAge(uint256 ageSeconds) external onlyOperator {
        updatedAt = block.timestamp - ageSeconds;
        failing = false;
    }

    /// @notice Make latestRoundData() revert (simulates an unavailable feed).
    function setFailing(bool isFailing) external onlyOperator {
        failing = isFailing;
    }

    function getRoundData(uint80) external view override returns (uint80, int256, uint256, uint256, uint80) {
        return _latest();
    }

    function latestRoundData() external view override returns (uint80, int256, uint256, uint256, uint80) {
        return _latest();
    }

    function _latest() private view returns (uint80, int256, uint256, uint256, uint80) {
        if (failing) revert FeedDown();
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }
}
