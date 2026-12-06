// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseAccount} from "account-abstraction/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {SIG_VALIDATION_FAILED, _packValidationData} from "account-abstraction/core/Helpers.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {MLDSAKeyLib} from "../libraries/MLDSAKeyLib.sol";

/// @title MLDSAAccount
/// @notice ERC-4337 (EntryPoint v0.7) smart account whose ONLY authority is one permanent ML-DSA-44 key.
///
///  - UserOperations are authorised by an ML-DSA-44 signature (pure, empty context) verified on-chain
///    in validateUserOp. There is no ECDSA path, no owner, no guardian, no recovery, no key rotation,
///    no upgrade (no proxy, no delegatecall, no selfdestruct) and no storage of its own.
///  - execute / executeBatch are callable only by the EntryPoint, which calls them only after
///    validateUserOp succeeded for that exact UserOperation. A direct call reverts.
///  - Losing the private key makes the account permanently inaccessible, exactly like losing an EOA key.
///
/// UserOperation signature layout (2,432 bytes):
///   validUntil (uint48, 6 bytes) || validAfter (uint48, 6 bytes) || ML-DSA-44 signature (2,420 bytes)
/// over userOpMessage(userOpHash, validUntil, validAfter). validUntil = 0 means "no expiry" (ERC-4337).
///
/// Research code, not audited; see docs/SECURITY.md.
contract MLDSAAccount is BaseAccount, IERC1271 {
    bytes32 public constant USEROP_DOMAIN_TAG = keccak256("clanker-0134987/MLDSAAccount/v1/UserOperation");
    bytes32 public constant ERC1271_DOMAIN_TAG = keccak256("clanker-0134987/MLDSAAccount/v1/ERC1271");
    bytes4 internal constant ERC1271_MAGIC = 0x1626ba7e;
    uint256 internal constant USEROP_SIGNATURE_BYTES = 12 + MLDSAKeyLib.SIGNATURE_BYTES;

    IEntryPoint private immutable _entryPoint;
    IMLDSAVerifier public immutable verifier;
    address public immutable pkBlob;
    bytes32 public immutable pkBlobCodehash;
    bytes32 public immutable publicKeyHash;

    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    event MLDSAAccountInitialized(IEntryPoint indexed entryPoint, bytes32 indexed publicKeyHash, address pkBlob);

    constructor(
        IEntryPoint entryPoint_,
        IMLDSAVerifier verifier_,
        address keccakHelper,
        address pkBlob_,
        bytes memory publicKey
    ) {
        pkBlobCodehash = MLDSAKeyLib.validate(verifier_, keccakHelper, publicKey, pkBlob_);
        _entryPoint = entryPoint_;
        verifier = verifier_;
        pkBlob = pkBlob_;
        publicKeyHash = keccak256(publicKey);
        emit MLDSAAccountInitialized(entryPoint_, keccak256(publicKey), pkBlob_);
    }

    receive() external payable {}

    function entryPoint() public view override returns (IEntryPoint) {
        return _entryPoint;
    }

    // ------------------------------------------------------------------ execution (EntryPoint only)

    function execute(address target, uint256 value, bytes calldata data) external {
        _requireFromEntryPoint();
        _call(target, value, data);
    }

    /// @notice All-or-nothing: if any call reverts, the whole batch reverts.
    function executeBatch(Call[] calldata calls) external {
        _requireFromEntryPoint();
        for (uint256 i; i < calls.length; ++i) {
            _call(calls[i].target, calls[i].value, calls[i].data);
        }
    }

    function _call(address target, uint256 value, bytes calldata data) private {
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    // ------------------------------------------------------------------ ERC-4337 validation

    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        view
        override
        returns (uint256 validationData)
    {
        bytes calldata sig = userOp.signature;
        if (sig.length != USEROP_SIGNATURE_BYTES) return SIG_VALIDATION_FAILED;
        uint48 validUntil = uint48(bytes6(sig[0:6]));
        uint48 validAfter = uint48(bytes6(sig[6:12]));
        bool ok = MLDSAKeyLib.verify(
            verifier, pkBlob, pkBlobCodehash, userOpMessage(userOpHash, validUntil, validAfter), sig[12:]
        );
        if (!ok) return SIG_VALIDATION_FAILED;
        return _packValidationData(false, validUntil, validAfter);
    }

    /// @notice Exact bytes the ML-DSA key signs for a UserOperation (128 bytes).
    ///         userOpHash already commits to the EntryPoint address and chain id (EntryPoint v0.7).
    function userOpMessage(bytes32 userOpHash, uint48 validUntil, uint48 validAfter)
        public
        pure
        returns (bytes memory)
    {
        return abi.encode(USEROP_DOMAIN_TAG, userOpHash, uint256(validUntil), uint256(validAfter));
    }

    // ------------------------------------------------------------------ ERC-1271

    /// @notice ERC-1271: `signature` is a 2,420-byte ML-DSA-44 signature over erc1271Message(hash).
    ///         Costs ~1.3M gas; integrations that cap gas for isValidSignature will reject it.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return MLDSAKeyLib.verify(verifier, pkBlob, pkBlobCodehash, erc1271Message(hash), signature)
            ? ERC1271_MAGIC
            : bytes4(0xffffffff);
    }

    function erc1271Message(bytes32 hash) public view returns (bytes memory) {
        return abi.encode(ERC1271_DOMAIN_TAG, block.chainid, address(this), hash);
    }
}
