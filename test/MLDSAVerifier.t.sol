// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {IMLDSAVerifier} from "evm-ml-dsa-verifier/src/IMLDSAVerifier.sol";
import {QuantumGuardDeploy} from "../script/base/QuantumGuardDeploy.sol";
import {SignerFFI} from "./utils/SignerFFI.sol";

/// @notice M1 — validation of the pinned Fireblocks MLDSA44Verifier, deployed from the artifact built
///         with its upstream configuration, against (a) official NIST ACVP vectors and (b) signatures
///         from an independent implementation (noble post-quantum).
contract MLDSAVerifierTest is Test, SignerFFI {
    IMLDSAVerifier internal verifier;
    address internal helper;
    mapping(bytes32 => address) internal blobOf;

    bytes32 internal constant SEED_A = keccak256("clanker-0134987 disposable verifier test key A");
    bytes32 internal constant SEED_B = keccak256("clanker-0134987 disposable verifier test key B");

    function setUp() public {
        helper = QuantumGuardDeploy.deployKeccakHelper();
        verifier = QuantumGuardDeploy.deployVerifier(helper);
    }

    function _blobFor(bytes memory pk) internal returns (address b) {
        b = blobOf[keccak256(pk)];
        if (b == address(0)) {
            b = QuantumGuardDeploy.deployBlob(QuantumGuardDeploy.prepareBlob(pk));
            blobOf[keccak256(pk)] = b;
        }
    }

    function _accepts(address blob, bytes memory m, bytes memory s) internal view returns (bool) {
        try verifier.verify(blob, m, s) returns (bool r) {
            return r;
        } catch {
            return false;
        }
    }

    function _msg(uint256 len, uint256 salt) internal pure returns (bytes memory m) {
        m = new bytes(len);
        for (uint256 i; i < len; ++i) {
            m[i] = bytes1(uint8(uint256(keccak256(abi.encode(salt, i)))));
        }
    }

    // ------------------------------------------------------------- deployment facts

    function test_deployedArtifactFacts() public view {
        assertEq(helper.codehash, 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b, "helper hash");
        assertEq(helper.code.length, 21622, "helper size");
        assertEq(address(verifier).code.length, 24032, "verifier runtime size (EIP-170 limit 24576)");
    }

    // ------------------------------------------------------------- NIST ACVP

    function test_nistAcvpVectors() public {
        string memory json = vm.readFile("test/fixtures/acvp-mldsa44.json");
        uint256 n = vm.parseJsonUint(json, ".accepts") + vm.parseJsonUint(json, ".rejects");
        uint256 accepted;
        uint256 rejected;
        for (uint256 i; i < n; ++i) {
            string memory p = string.concat(".cases[", vm.toString(i), "]");
            bytes memory pk = vm.parseJsonBytes(json, string.concat(p, ".pk"));
            bytes memory m = vm.parseJsonBytes(json, string.concat(p, ".message"));
            bytes memory s = vm.parseJsonBytes(json, string.concat(p, ".signature"));
            bool expect = vm.parseJsonBool(json, string.concat(p, ".expect"));
            bool got = _accepts(_blobFor(pk), m, s);
            assertEq(got, expect, vm.parseJsonString(json, string.concat(p, ".name")));
            if (got) ++accepted;
            else ++rejected;
        }
        console2.log("NIST ACVP cases:", n);
        console2.log("  accepted (pure, empty context, NIST-valid):", accepted);
        console2.log("  rejected (context-bound / HashML-DSA / NIST-invalid):", rejected);
        assertEq(accepted, 8);
    }

    // ------------------------------------------------------------- independent signer: accept

    function test_independentSigner_acceptsAllMessageLengths() public {
        bytes memory pk = ffiPublicKey(SEED_A);
        assertEq(pk.length, 1312);
        address blob = _blobFor(pk);
        uint16[15] memory lens = [0, 1, 31, 32, 33, 135, 136, 137, 288, 500, 733, 734, 735, 1024, 4096];
        for (uint256 i; i < lens.length; ++i) {
            bytes memory m = _msg(lens[i], i);
            bytes memory hedged = ffiSign(SEED_A, m, "hedged");
            bytes memory det = ffiSign(SEED_A, m, "deterministic");
            assertEq(hedged.length, 2420);
            assertTrue(_accepts(blob, m, hedged), string.concat("hedged len ", vm.toString(lens[i])));
            assertTrue(_accepts(blob, m, det), string.concat("deterministic len ", vm.toString(lens[i])));
        }
    }

    // ------------------------------------------------------------- independent signer: reject

    function test_rejectsMutatedSignatures() public {
        bytes memory pk = ffiPublicKey(SEED_A);
        address blob = _blobFor(pk);
        bytes memory m = _msg(288, 7);
        bytes memory s = ffiSign(SEED_A, m, "deterministic");
        assertTrue(_accepts(blob, m, s));

        // flip one bit in each signature region: c~ [0,32), z [32,2336), h [2336,2420)
        uint256[7] memory at = [uint256(0), 31, 32, 1000, 2335, 2336, 2419];
        for (uint256 i; i < at.length; ++i) {
            bytes memory t = bytes.concat(s);
            t[at[i]] = bytes1(uint8(t[at[i]]) ^ 0x01);
            assertFalse(_accepts(blob, m, t), string.concat("bit flip at ", vm.toString(at[i])));
        }
    }

    function test_rejectsWrongMessageKeyLengthContextAndPrehash() public {
        bytes memory pkA = ffiPublicKey(SEED_A);
        bytes memory pkB = ffiPublicKey(SEED_B);
        address blobA = _blobFor(pkA);
        address blobB = _blobFor(pkB);
        bytes memory m = _msg(288, 9);
        bytes memory s = ffiSign(SEED_A, m, "hedged");

        bytes memory m2 = bytes.concat(m);
        m2[100] = bytes1(uint8(m2[100]) ^ 0x80);
        assertFalse(_accepts(blobA, m2, s), "modified message");
        assertFalse(_accepts(blobA, bytes.concat(m, hex"00"), s), "extended message");
        assertFalse(_accepts(blobB, m, s), "wrong key");

        bytes memory shortSig = new bytes(2419);
        for (uint256 i; i < 2419; ++i) shortSig[i] = s[i];
        assertFalse(_accepts(blobA, m, shortSig), "truncated signature");
        assertFalse(_accepts(blobA, m, bytes.concat(s, hex"00")), "extended signature");
        assertFalse(_accepts(blobA, m, ""), "empty signature");

        assertFalse(_accepts(blobA, m, ffiSign(SEED_A, m, "context:01")), "non-empty context");
        assertFalse(_accepts(blobA, m, ffiSign(SEED_A, m, "context:636c616e6b6572")), "non-empty context 2");
        assertFalse(_accepts(blobA, m, ffiSign(SEED_A, m, "prehash:sha256")), "HashML-DSA sha256");
        assertFalse(_accepts(blobA, m, ffiSign(SEED_A, m, "prehash:sha512")), "HashML-DSA sha512");
    }

    function test_rejectsMalformedBlobs() public {
        bytes memory pk = ffiPublicKey(SEED_A);
        bytes memory blob = QuantumGuardDeploy.prepareBlob(pk);
        bytes memory m = _msg(288, 11);
        bytes memory s = ffiSign(SEED_A, m, "hedged");

        bytes memory truncated = new bytes(blob.length - 1);
        for (uint256 i; i < truncated.length; ++i) truncated[i] = blob[i];
        assertFalse(_accepts(QuantumGuardDeploy.deployRaw(truncated), m, s), "truncated blob");
        assertFalse(_accepts(QuantumGuardDeploy.deployRaw(bytes.concat(blob, hex"00")), m, s), "oversized blob");
        assertFalse(_accepts(address(0xdead), m, s), "no code at blob address");

        bytes memory corrupted = bytes.concat(blob);
        corrupted[5000] = bytes1(uint8(corrupted[5000]) ^ 0x01);
        assertFalse(_accepts(QuantumGuardDeploy.deployRaw(corrupted), m, s), "corrupted blob");
    }

    function testFuzz_rejectsRandomSignatures(bytes32 r) public {
        address blob = _blobFor(ffiPublicKeyCached());
        bytes memory s = new bytes(2420);
        for (uint256 i; i < 2420; i += 32) {
            bytes32 w = keccak256(abi.encode(r, i));
            for (uint256 j; j < 32 && i + j < 2420; ++j) s[i + j] = w[j];
        }
        assertFalse(_accepts(blob, _msg(288, uint256(r)), s));
    }

    bytes internal cachedPk;

    function ffiPublicKeyCached() internal returns (bytes memory) {
        if (cachedPk.length == 0) cachedPk = ffiPublicKey(SEED_A);
        return cachedPk;
    }

    // ------------------------------------------------------------- gas

    function test_gas_verify288ByteMessage() public {
        bytes memory pk = ffiPublicKey(SEED_A);
        address blob = _blobFor(pk);
        bytes memory m = _msg(288, 1);
        bytes memory s = ffiSign(SEED_A, m, "hedged");
        uint256 g = gasleft();
        bool ok = verifier.verify(blob, m, s);
        g -= gasleft();
        assertTrue(ok);
        console2.log("MLDSA44Verifier.verify() gas, 288-byte message (incl. external call):", g);
    }
}
