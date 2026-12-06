// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {QuantumSwapGuardHook} from "../src/QuantumSwapGuardHook.sol";
import {QuantumSwapRouter} from "../src/swap/QuantumSwapRouter.sol";
import {MLDSAAccount} from "../src/wallet/MLDSAAccount.sol";
import {MLDSAAccountFactory} from "../src/wallet/MLDSAAccountFactory.sol";
import {QuantumGuardDeploy} from "./base/QuantumGuardDeploy.sol";

/// @notice LOCAL ANVIL ONLY. End-to-end ML-DSA-44 smart wallet demonstration against the stack deployed
///         by DeployQuantumWallet. Every UserOperation and trade authorisation is signed by the local
///         signer (signer/cli.mjs) with the wallet's key file; the private key never leaves this machine.
/// Env: WALLET_MLDSA_KEY_FILE, WALLET_MLDSA_PUBLIC_KEY_FILE, FUNDER_PRIVATE_KEY, BUNDLER_PRIVATE_KEY,
///      RECIPIENT, DEPLOYMENTS (default deployments/local-wallet.json), DEMO_OUT (default deployments/local-wallet-demo.json)
contract WalletDemo is Script {
    IEntryPoint internal ep;
    MLDSAAccountFactory internal factory;
    QuantumSwapRouter internal router;
    QuantumSwapGuardHook internal hook;
    MockERC20 internal usd;
    MLDSAAccount internal acct;
    string internal keyFile;
    uint256 internal bundlerKey;
    address internal bundler;
    string internal out = "demo";

    struct Result {
        bytes32 userOpHash;
        bool success;
        bytes revertReason;
    }

    function run() external {
        require(block.chainid == 31337, "local Anvil only");
        string memory d = vm.readFile(vm.envOr("DEPLOYMENTS", string("deployments/local-wallet.json")));
        ep = IEntryPoint(vm.parseJsonAddress(d, ".entryPoint"));
        factory = MLDSAAccountFactory(vm.parseJsonAddress(d, ".accountFactory"));
        router = QuantumSwapRouter(vm.parseJsonAddress(d, ".quantumSwapRouter"));
        hook = QuantumSwapGuardHook(vm.parseJsonAddress(d, ".hook"));
        usd = MockERC20(vm.parseJsonAddress(d, ".qUSD"));
        MockERC20 eth = MockERC20(vm.parseJsonAddress(d, ".qETH"));
        keyFile = vm.envString("WALLET_MLDSA_KEY_FILE");
        bundlerKey = vm.envUint("BUNDLER_PRIVATE_KEY");
        bundler = vm.addr(bundlerKey);
        address recipient = vm.envAddress("RECIPIENT");

        // 1-2. new wallet: public key registered permanently at construction
        bytes memory pk = vm.parseBytes(vm.trim(vm.readFile(vm.envString("WALLET_MLDSA_PUBLIC_KEY_FILE"))));
        bytes memory blob = QuantumGuardDeploy.prepareBlob(pk);
        vm.startBroadcast(vm.envUint("FUNDER_PRIVATE_KEY"));
        address blobAddr = QuantumGuardDeploy.deployBlob(blob);
        acct = factory.createAccount(pk, blobAddr);
        (bool ok,) = address(acct).call{value: 2 ether}("");
        require(ok);
        usd.mint(address(acct), 1_000_000e6);
        eth.mint(address(acct), 100 ether);
        vm.stopBroadcast();
        console2.log("1-2. wallet created:", address(acct));
        vm.serializeAddress(out, "wallet", address(acct));
        vm.serializeBytes32(out, "walletPublicKeyHash", acct.publicKeyHash());

        // 3. native transfer authorised by ML-DSA-44
        Result memory r = _submit(abi.encodeCall(MLDSAAccount.execute, (recipient, 0.1 ether, "")));
        require(r.success, "transfer failed");
        console2.log("3. transfer 0.1 ETH -> recipient: success");
        _record("transfer", r);

        // 4. $100 swap: UserOperation signature only
        r = _submit(_swapCall(100e6, ""));
        require(r.success, "small swap failed");
        console2.log("4. $100 swap (below threshold): success, no trade signature");
        _record("swapBelowThreshold", r);

        // 5. $15,000 swap without trade signature: executed and rejected atomically by afterSwap
        uint256 amt = 15_000e6;
        uint256 balBefore = usd.balanceOf(address(acct));
        r = _submit(_swapCall(amt, ""));
        require(!r.success, "large swap must be rejected");
        (string memory err, uint256 actualIn) = _decodeHookError(r.revertReason);
        require(usd.balanceOf(address(acct)) == balBefore, "not atomic");
        console2.log("5. $15,000 swap without trade signature: REJECTED ->", err);
        console2.log("   actual input reported by the hook:", actualIn);
        _record("swapAboveThresholdUnsigned", r);

        // 6. sign the trade with ML-DSA-44 and execute
        bytes memory auth = _tradeAuth(actualIn, hook.tradeNonce(address(acct)), block.timestamp + 30 minutes);
        r = _submit(_swapCall(amt, auth));
        require(r.success, "signed large swap failed");
        require(balBefore - usd.balanceOf(address(acct)) == amt);
        console2.log("6. $15,000 swap with ML-DSA-44 trade signature: success");
        _record("swapAboveThresholdSigned", r);
        PackedUserOperation memory executed = _lastOp;

        // 7a. replay the trade signature inside a new, validly signed UserOperation
        r = _submit(_swapCall(amt, auth));
        require(!r.success);
        (err,) = _decodeHookError(r.revertReason);
        console2.log("7a. trade-signature replay: REJECTED ->", err);
        _record("tradeSignatureReplay", r);

        // 7b. modified trade: signature for $15,000 submitted with $15,001
        r = _submit(_swapCall(amt + 1e6, _tradeAuth(amt, hook.tradeNonce(address(acct)), block.timestamp + 30 minutes)));
        require(!r.success);
        (err,) = _decodeHookError(r.revertReason);
        console2.log("7b. modified trade amount: REJECTED ->", err);
        _record("modifiedTrade", r);

        // 7c. replay of the executed UserOperation (EntryPoint rejects before execution)
        console2.log("7c. UserOperation replay: REJECTED ->", _simulateRejected(executed));
        vm.serializeBytes(out, "attackReplayCalldata", _handleOpsCalldata(executed));

        // 7d. UserOperation with a tampered ML-DSA signature
        PackedUserOperation memory tampered = _signed(_swapCall(100e6, ""));
        tampered.signature[700] = bytes1(uint8(tampered.signature[700]) ^ 0x01);
        console2.log("7d. tampered UserOperation signature: REJECTED ->", _simulateRejected(tampered));
        string memory json = vm.serializeBytes(out, "attackTamperedCalldata", _handleOpsCalldata(tampered));

        vm.writeJson(json, vm.envOr("DEMO_OUT", string("deployments/local-wallet-demo.json")));
    }

    // ------------------------------------------------------------------ helpers

    PackedUserOperation internal _lastOp;
    uint256 internal constant VERIFICATION_GAS = 2_000_000;
    uint256 internal constant CALL_GAS = 2_500_000;
    /// @dev A bundler must give handleOps enough gas for validation plus the FULL callGasLimit, because
    ///      EntryPoint v0.7 checks the remaining gas against callGasLimit before executing (AA95).
    uint256 internal constant HANDLE_OPS_GAS = VERIFICATION_GAS + CALL_GAS + 500_000;

    function _swapCall(uint256 usdIn, bytes memory auth) internal view returns (bytes memory) {
        bool zeroForOne = Currency.unwrap(hook.currency0()) == address(usd);
        QuantumSwapRouter.SwapRequest memory req = QuantumSwapRouter.SwapRequest({
            key: hook.poolKey(),
            zeroForOne: zeroForOne,
            amountSpecified: -int256(usdIn),
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1,
            limit: 0,
            recipient: address(acct),
            deadline: block.timestamp + 1 hours,
            tradeAuthorization: auth
        });
        MLDSAAccount.Call[] memory calls = new MLDSAAccount.Call[](2);
        calls[0] = MLDSAAccount.Call(address(usd), 0, abi.encodeCall(usd.approve, (address(router), usdIn)));
        calls[1] = MLDSAAccount.Call(address(router), 0, abi.encodeCall(router.swap, (req)));
        return abi.encodeCall(MLDSAAccount.executeBatch, (calls));
    }

    function _signed(bytes memory callData) internal returns (PackedUserOperation memory op) {
        op.sender = address(acct);
        op.nonce = ep.getNonce(address(acct), 0);
        op.callData = callData;
        // Realistic limits: ML-DSA validation ~1.45M; a guarded swap with a trade signature ~1.6M.
        op.accountGasLimits = bytes32((uint256(VERIFICATION_GAS) << 128) | CALL_GAS);
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | 5 gwei);
        string[] memory cmd = new string[](11);
        cmd[0] = "node";
        cmd[1] = "signer/cli.mjs";
        cmd[2] = "sign-userop";
        cmd[3] = "--key";
        cmd[4] = keyFile;
        cmd[5] = "--user-op-hash";
        cmd[6] = vm.toString(ep.getUserOpHash(op));
        cmd[7] = "--valid-until";
        cmd[8] = vm.toString(block.timestamp + 1 hours);
        cmd[9] = "--valid-after";
        cmd[10] = "0";
        op.signature = vm.ffi(cmd);
    }

    function _ops(PackedUserOperation memory op) internal pure returns (PackedUserOperation[] memory ops) {
        ops = new PackedUserOperation[](1);
        ops[0] = op;
    }

    function _submit(bytes memory callData) internal returns (Result memory r) {
        PackedUserOperation memory op = _signed(callData);
        _lastOp = op;
        r.userOpHash = ep.getUserOpHash(op);
        vm.recordLogs();
        vm.startBroadcast(bundlerKey);
        ep.handleOps{gas: HANDLE_OPS_GAS}(_ops(op), payable(bundler));
        vm.stopBroadcast();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ep) || logs[i].topics.length < 2 || logs[i].topics[1] != r.userOpHash) continue;
            if (logs[i].topics[0] == IEntryPoint.UserOperationEvent.selector) {
                (, r.success,,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
            } else if (logs[i].topics[0] == IEntryPoint.UserOperationRevertReason.selector) {
                (, r.revertReason) = abi.decode(logs[i].data, (uint256, bytes));
            }
        }
    }

    function _tradeAuth(uint256 amountIn, uint256 nonce, uint256 deadline) internal returns (bytes memory) {
        bool zeroForOne = Currency.unwrap(hook.currency0()) == address(usd);
        (Currency cIn, Currency cOut) =
            zeroForOne ? (hook.currency0(), hook.currency1()) : (hook.currency1(), hook.currency0());
        string[] memory c = new string[](33);
        c[0] = "node";
        c[1] = "signer/cli.mjs";
        c[2] = "sign-trade";
        c[3] = "--key";
        c[4] = keyFile;
        c[5] = "--chain-id";
        c[6] = vm.toString(block.chainid);
        c[7] = "--hook";
        c[8] = vm.toString(address(hook));
        c[9] = "--router";
        c[10] = vm.toString(address(router));
        c[11] = "--account";
        c[12] = vm.toString(address(acct));
        c[13] = "--pool-id";
        c[14] = vm.toString(PoolId.unwrap(hook.poolId()));
        c[15] = "--currency-in";
        c[16] = vm.toString(Currency.unwrap(cIn));
        c[17] = "--currency-out";
        c[18] = vm.toString(Currency.unwrap(cOut));
        c[19] = "--zero-for-one";
        c[20] = zeroForOne ? "true" : "false";
        c[21] = "--exact-input";
        c[22] = "true";
        c[23] = "--amount-in";
        c[24] = vm.toString(amountIn);
        c[25] = "--limit";
        c[26] = "0";
        c[27] = "--recipient";
        c[28] = vm.toString(address(acct));
        c[29] = "--nonce";
        c[30] = vm.toString(nonce);
        c[31] = "--deadline";
        c[32] = vm.toString(deadline);
        return abi.encode(nonce, deadline, vm.ffi(c));
    }

    function _strip4(bytes memory b) internal pure returns (bytes memory o) {
        o = new bytes(b.length - 4);
        for (uint256 i; i < o.length; ++i) o[i] = b[i + 4];
    }

    /// @dev Unwraps v4's WrappedError(hook, afterSwap, reason, HookCallFailed) and names the hook error.
    function _decodeHookError(bytes memory wrapped) internal pure returns (string memory name, uint256 amountIn) {
        (,, bytes memory reason,) = abi.decode(_strip4(wrapped), (address, bytes4, bytes, bytes));
        bytes4 sel = bytes4(reason);
        if (sel == QuantumSwapGuardHook.TradeAuthorizationRequired.selector) {
            (, amountIn,,) = abi.decode(_strip4(reason), (address, uint256, uint256, uint8));
            return ("TradeAuthorizationRequired", amountIn);
        }
        if (sel == QuantumSwapGuardHook.InvalidTradeNonce.selector) return ("InvalidTradeNonce", 0);
        if (sel == QuantumSwapGuardHook.InvalidTradeSignature.selector) return ("InvalidTradeSignature", 0);
        return ("other hook error", 0);
    }

    function _simulateRejected(PackedUserOperation memory op) internal returns (string memory reason) {
        try ep.handleOps(_ops(op), payable(bundler)) {
            revert("attack was not rejected");
        } catch (bytes memory err) {
            require(bytes4(err) == IEntryPoint.FailedOp.selector, "unexpected error");
            (, reason) = abi.decode(_strip4(err), (uint256, string));
        }
    }

    function _handleOpsCalldata(PackedUserOperation memory op) internal view returns (bytes memory) {
        return abi.encodeCall(IEntryPoint.handleOps, (_ops(op), payable(bundler)));
    }

    function _record(string memory k, Result memory r) internal {
        vm.serializeString(out, k, string.concat(vm.toString(r.userOpHash), r.success ? " success" : " failed"));
    }
}
