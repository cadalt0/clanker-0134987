// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";

/// @title MLDSAKeyLib
/// @notice Shared ML-DSA-44 public-key registration checks and verification for the smart account and
///         the swap-guard hook. The logic is the same as in QuantumGuardHook (deployed on Base Sepolia,
///         left unchanged so its verified source keeps matching): exact key length, degenerate-key floor,
///         pinned Keccak helper, blob size/prefix, tr == SHAKE256(pk, 64), canonical coefficients.
///         See docs/SECURITY.md for what these checks do and do not prove.
library MLDSAKeyLib {
    uint256 internal constant PUBLIC_KEY_BYTES = 1312;
    uint256 internal constant PK_BLOB_BYTES = 20545;
    uint256 internal constant SIGNATURE_BYTES = 2420;
    uint256 internal constant MIN_LARGE_T1_COEFFS = 960;
    bytes32 internal constant KECCAK_HELPER_CODEHASH =
        0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;

    uint256 private constant Q = 8380417;
    uint256 private constant GAMMA2 = 95232;
    uint256 private constant HALF_Q = 4190208;

    error InvalidPublicKeyLength();
    error DegeneratePublicKey(uint256 largeCoefficients);
    error InvalidKeccakHelper();
    error InvalidVerifier();
    error InvalidPkBlob();
    error PkBlobDoesNotMatchPublicKey();
    error NonCanonicalPkBlob();

    /// @notice Validates a public key and its prepared blob; returns the blob's EXTCODEHASH to pin.
    function validate(IMLDSAVerifier verifier, address helper, bytes memory pk, address blob)
        internal
        view
        returns (bytes32 blobCodehash)
    {
        if (pk.length != PUBLIC_KEY_BYTES) revert InvalidPublicKeyLength();
        uint256 large = countLargeT1(pk);
        if (large < MIN_LARGE_T1_COEFFS) revert DegeneratePublicKey(large);
        if (helper.codehash != KECCAK_HELPER_CODEHASH) revert InvalidKeccakHelper();
        if (address(verifier).code.length == 0) revert InvalidVerifier();
        bytes memory code = blob.code;
        if (code.length != PK_BLOB_BYTES || code[0] != 0x00) revert InvalidPkBlob();
        if (!trMatches(helper, pk, code)) revert PkBlobDoesNotMatchPublicKey();
        if (!coefficientsCanonical(code)) revert NonCanonicalPkBlob();
        blobCodehash = blob.codehash;
    }

    /// @notice Pure ML-DSA-44 (empty context) verification. Never reverts: any failure is "not valid".
    function verify(IMLDSAVerifier verifier, address blob, bytes32 blobCodehash, bytes memory message, bytes memory sig)
        internal
        view
        returns (bool)
    {
        if (sig.length != SIGNATURE_BYTES || blob.codehash != blobCodehash) return false;
        try verifier.verify(blob, message, sig) returns (bool ok) {
            return ok;
        } catch {
            return false;
        }
    }

    function countLargeT1(bytes memory pk) internal pure returns (uint256 count) {
        for (uint256 off = 32; off < PUBLIC_KEY_BYTES; off += 5) {
            uint256 v = uint256(uint8(pk[off])) | (uint256(uint8(pk[off + 1])) << 8)
                | (uint256(uint8(pk[off + 2])) << 16) | (uint256(uint8(pk[off + 3])) << 24)
                | (uint256(uint8(pk[off + 4])) << 32);
            for (uint256 j; j < 4; ++j) {
                uint256 t = (((v >> (10 * j)) & 0x3ff) << 13) % Q;
                uint256 mag = t > HALF_Q ? Q - t : t;
                if (mag > GAMMA2) ++count;
            }
        }
    }

    function trMatches(address helper, bytes memory pk, bytes memory blob) internal view returns (bool) {
        (bool success, bytes memory out) = helper.staticcall(pk);
        if (!success || out.length != 136) return false;
        bytes32 a0;
        bytes32 a1;
        bytes32 b0;
        bytes32 b1;
        assembly ("memory-safe") {
            a0 := mload(add(out, 0x20))
            a1 := mload(add(out, 0x40))
            b0 := mload(add(blob, 0x21))
            b1 := mload(add(blob, 0x41))
        }
        return a0 == b0 && a1 == b1;
    }

    function coefficientsCanonical(bytes memory blob) internal pure returns (bool ok) {
        assembly ("memory-safe") {
            ok := 1
            let p := add(blob, 0x61)
            let end := add(p, mul(640, 0x20))
            for {} lt(p, end) { p := add(p, 0x20) } {
                let w := mload(p)
                for { let s := 0 } lt(s, 256) { s := add(s, 32) } {
                    if iszero(lt(and(shr(s, w), 0xffffffff), Q)) { ok := 0 }
                }
            }
        }
    }
}
