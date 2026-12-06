// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// @notice ffi bridge to the independent signer (signer/cli.mjs) for UserOperations, ERC-1271 and trade
///         authorisations. Test keys are DISPOSABLE seeds; they protect nothing.
abstract contract WalletFFI {
    Vm private constant vmw = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct TradeFields {
        uint256 chainId;
        address hook;
        address router;
        address account;
        bytes32 poolId;
        address currencyIn;
        address currencyOut;
        bool zeroForOne;
        bool exactInput;
        uint256 amountIn;
        uint256 limit;
        address recipient;
        uint256 nonce;
        uint256 deadline;
    }

    function _nodeW(string[] memory args) private returns (bytes memory) {
        string[] memory cmd = new string[](args.length + 2);
        cmd[0] = "node";
        cmd[1] = "signer/cli.mjs";
        for (uint256 i; i < args.length; ++i) {
            cmd[i + 2] = args[i];
        }
        return vmw.ffi(cmd);
    }

    function ffiSignUserOp(bytes32 seed, bytes32 userOpHash, uint48 validUntil, uint48 validAfter)
        internal
        returns (bytes memory)
    {
        string[] memory a = new string[](9);
        a[0] = "sign-userop";
        a[1] = "--insecure-test-seed";
        a[2] = vmw.toString(seed);
        a[3] = "--user-op-hash";
        a[4] = vmw.toString(userOpHash);
        a[5] = "--valid-until";
        a[6] = vmw.toString(uint256(validUntil));
        a[7] = "--valid-after";
        a[8] = vmw.toString(uint256(validAfter));
        return _nodeW(a);
    }

    function ffiSign1271(bytes32 seed, uint256 chainId, address account, bytes32 hash) internal returns (bytes memory) {
        string[] memory a = new string[](9);
        a[0] = "sign-1271";
        a[1] = "--insecure-test-seed";
        a[2] = vmw.toString(seed);
        a[3] = "--chain-id";
        a[4] = vmw.toString(chainId);
        a[5] = "--account";
        a[6] = vmw.toString(account);
        a[7] = "--hash";
        a[8] = vmw.toString(hash);
        return _nodeW(a);
    }

    function _tradeArgs(TradeFields memory f, uint256 extra) private pure returns (string[] memory a) {
        a = new string[](29 + extra);
        a[0] = "sign-trade";
        a[1] = "--chain-id";
        a[2] = vmw.toString(f.chainId);
        a[3] = "--hook";
        a[4] = vmw.toString(f.hook);
        a[5] = "--router";
        a[6] = vmw.toString(f.router);
        a[7] = "--account";
        a[8] = vmw.toString(f.account);
        a[9] = "--pool-id";
        a[10] = vmw.toString(f.poolId);
        a[11] = "--currency-in";
        a[12] = vmw.toString(f.currencyIn);
        a[13] = "--currency-out";
        a[14] = vmw.toString(f.currencyOut);
        a[15] = "--zero-for-one";
        a[16] = f.zeroForOne ? "true" : "false";
        a[17] = "--exact-input";
        a[18] = f.exactInput ? "true" : "false";
        a[19] = "--amount-in";
        a[20] = vmw.toString(f.amountIn);
        a[21] = "--limit";
        a[22] = vmw.toString(f.limit);
        a[23] = "--recipient";
        a[24] = vmw.toString(f.recipient);
        a[25] = "--nonce";
        a[26] = vmw.toString(f.nonce);
        a[27] = "--deadline";
        a[28] = vmw.toString(f.deadline);
    }

    function ffiSignTrade(bytes32 seed, TradeFields memory f) internal returns (bytes memory) {
        string[] memory a = _tradeArgs(f, 2);
        a[29] = "--insecure-test-seed";
        a[30] = vmw.toString(seed);
        return _nodeW(a);
    }

    function ffiTradeMessage(TradeFields memory f) internal returns (bytes memory) {
        string[] memory a = _tradeArgs(f, 1);
        a[29] = "--print-message";
        return _nodeW(a);
    }
}
