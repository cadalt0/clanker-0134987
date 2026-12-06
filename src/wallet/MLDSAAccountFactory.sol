// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {MLDSAAccount} from "./MLDSAAccount.sol";

/// @title MLDSAAccountFactory
/// @notice Deterministic CREATE2 factory for MLDSAAccount, usable directly or as the ERC-4337 v0.7
///         `factory` in a UserOperation. No owner, no admin. `isAccount` lets other contracts (the swap
///         guard hook) recognise genuine MLDSAAccounts, whose ML-DSA key fields can therefore be trusted.
contract MLDSAAccountFactory {
    IEntryPoint public immutable entryPoint;
    IMLDSAVerifier public immutable verifier;
    address public immutable keccakHelper;

    mapping(address => bool) public isAccount;

    event AccountCreated(address indexed account, bytes32 indexed publicKeyHash, address pkBlob);

    constructor(IEntryPoint entryPoint_, IMLDSAVerifier verifier_, address keccakHelper_) {
        entryPoint = entryPoint_;
        verifier = verifier_;
        keccakHelper = keccakHelper_;
    }

    /// @notice Deploys (or returns the existing) account for this public key and prepared blob.
    function createAccount(bytes calldata publicKey, address pkBlob) external returns (MLDSAAccount account) {
        address predicted = getAddress(publicKey, pkBlob);
        if (predicted.code.length > 0) return MLDSAAccount(payable(predicted));
        account = new MLDSAAccount{salt: keccak256(publicKey)}(entryPoint, verifier, keccakHelper, pkBlob, publicKey);
        isAccount[address(account)] = true;
        emit AccountCreated(address(account), keccak256(publicKey), pkBlob);
    }

    function getAddress(bytes calldata publicKey, address pkBlob) public view returns (address) {
        bytes32 initHash = keccak256(
            abi.encodePacked(
                type(MLDSAAccount).creationCode, abi.encode(entryPoint, verifier, keccakHelper, pkBlob, publicKey)
            )
        );
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), keccak256(publicKey), initHash))))
        );
    }
}
