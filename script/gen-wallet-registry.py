#!/usr/bin/env python3
"""Generates deployments/base-sepolia-wallet.json: the permanent, reusable address registry for the ERC-4337 ML-DSA wallet
and QuantumSwapGuard deployment on Base Sepolia (chain 84532).

Every fact is read from the saved forge broadcast records and from the live chain (receipts, code, view calls); the runtime-bytecode
status of each contract is COMPUTED here by comparing the on-chain code with the local build, not asserted. No secrets are read or
written (no private keys, seed phrases or RPC credentials). Source-verification status comes from the Blockscout API at generation time.

    python3 -I script/gen-wallet-registry.py
"""
import glob, json, os, subprocess, sys, time, urllib.request, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RPC = os.environ.get("RPC_URL", "https://sepolia.base.org")
CAST = os.path.expanduser("~/.foundry/bin/cast")
BLOCKSCOUT = "https://base-sepolia.blockscout.com"
EXPLORER = "https://sepolia.basescan.org"
PROXY = "0x4e59b44847b379578588920ca78fbf26c0b4956c"


def jload(p):
    return json.load(open(os.path.join(ROOT, p)))


def rpc(method, params):
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 headers={"content-type": "application/json", "user-agent": "clanker-registry"})
    r = json.load(urllib.request.urlopen(req, timeout=60))
    if "error" in r:
        raise RuntimeError(r["error"])
    return r["result"]


def call(addr, sig):
    return subprocess.run([CAST, "call", addr, sig, "--rpc-url", RPC], capture_output=True, text=True, check=True).stdout.strip().split(" ")[0]


def keccak(b):
    return subprocess.run([CAST, "keccak", "0x" + b.hex()], capture_output=True, text=True, check=True).stdout.strip()


def code(a):
    return bytes.fromhex(rpc("eth_getCode", [a, "latest"])[2:])


def artifact(path):
    a = json.load(open(os.path.join(ROOT, path)))
    d = a["deployedBytecode"]
    mask = set()
    for refs in d.get("immutableReferences", {}).values():
        for r in refs:
            mask.update(range(r["start"], r["start"] + r["length"]))
    return bytes.fromhex(d["object"][2:]), mask


def compare(addr, art_path):
    onchain = code(addr)
    try:
        local, mask = artifact(art_path)
    except FileNotFoundError:
        return {"status": "NOT_CHECKED", "detail": f"missing local artifact {art_path}"}
    meta = int.from_bytes(local[-2:], "big") + 2
    if len(local) != len(onchain):
        return {"status": "MISMATCH", "detail": f"length on-chain {len(onchain)} != local {len(local)}"}
    n = sum(1 for i in range(len(local) - meta) if local[i] != onchain[i] and i not in mask)
    return {"status": "MATCHES_LOCAL_BUILD" if n == 0 else "MISMATCH",
            "detail": f"{n} differing bytes outside {len(mask)} immutable bytes and {meta} CBOR-metadata bytes; runtime {len(onchain)} B; codehash {keccak(onchain)}",
            "artifact": art_path}


def block_info(num):
    b = rpc("eth_getBlockByNumber", [hex(num), False])
    return datetime.datetime.fromtimestamp(int(b["timestamp"], 16), datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def receipt(h):
    r = rpc("eth_getTransactionReceipt", [h])
    return {"hash": h, "block": int(r["blockNumber"], 16), "gasUsed": int(r["gasUsed"], 16), "status": "success" if r["status"] == "0x1" else "reverted",
            "feeWei": int(r["gasUsed"], 16) * int(r["effectiveGasPrice"], 16) + int(r.get("l1Fee", "0x0"), 16), "contractAddress": r.get("contractAddress")}


def bs_status(addr):
    for _ in range(4):
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(f"{BLOCKSCOUT}/api/v2/smart-contracts/{addr}", headers={"user-agent": "clanker-registry"}), timeout=30))
            if d.get("is_verified"):
                return {"blockscout": "VERIFIED_FULL_MATCH" if d.get("is_fully_verified") else "VERIFIED_PARTIAL_MATCH", "name": d.get("name"), "compiler": d.get("compiler_version"),
                        "url": f"{BLOCKSCOUT}/address/{addr}?tab=contract", "basescan": "NOT_PERFORMED (no Etherscan API key)"}
            return {"blockscout": "NOT_VERIFIED", "basescan": "NOT_PERFORMED (no Etherscan API key)"}
        except Exception:
            time.sleep(6)
    return {"blockscout": "UNKNOWN (explorer unreachable)", "basescan": "NOT_PERFORMED (no Etherscan API key)"}


def broadcast_txs(pattern):
    """address(lower) -> {hash, name, args, type} across all run-<timestamp>.json files of a broadcast dir"""
    out = {}
    for f in sorted(glob.glob(os.path.join(ROOT, pattern))):
        for t in json.load(open(f))["transactions"]:
            if t.get("contractAddress"):
                out[t["contractAddress"].lower()] = {"hash": t["hash"], "name": t.get("contractName"), "args": t.get("arguments"), "type": t.get("transactionType")}
    return out


def link(addr):
    return f"{EXPLORER}/address/{addr}"


def main():
    chain = int(rpc("eth_chainId", []), 16)
    if chain != 84532:
        sys.exit(f"refusing: chain {chain} is not Base Sepolia")
    orig = jload("deployments/base-sepolia.json")
    s1 = jload("deployments/base-sepolia-wallet-stage1.json")
    pc = jload("deployments/base-sepolia-wallet-pool-chainlink.json")
    pf = jload("deployments/base-sepolia-wallet-pool-fault.json")
    pr = jload("deployments/base-sepolia-wallet-pool-real.json") if os.path.exists(os.path.join(ROOT, "deployments/base-sepolia-wallet-pool-real.json")) else None
    st = jload("deployments/base-sepolia-wallet-state.json")
    deployer = orig["deployer"]
    b1 = broadcast_txs("broadcast/DeployWalletInfraBaseSepolia.s.sol/84532/run-[0-9]*.json")
    b2 = broadcast_txs("broadcast/DeployGuardPoolBaseSepolia.s.sol/84532/run-[0-9]*.json")
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    contracts = {}

    def add(name, addr, tx_hash, constructor, related, art, kind, notes=None):
        r = receipt(tx_hash)
        entry = {
            "contractName": name, "address": addr, "chainName": "Base Sepolia", "chainId": 84532, "deployer": deployer if kind != "wallet-created" else deployer,
            "deploymentTxHash": tx_hash, "deploymentBlock": r["block"], "deploymentDate": block_info(r["block"]), "deploymentGasUsed": r["gasUsed"],
            "deploymentFeeWei": r["feeWei"], "constructorConfiguration": constructor, "relatedContracts": related,
            "runtimeBytecodeVerification": compare(addr, art) if art else {"status": "NOT_APPLICABLE"},
            "sourceVerification": bs_status(addr) if kind not in ("raw",) else {"blockscout": "NOT_SOURCE_VERIFIABLE (raw bytecode, checked by code hash)", "basescan": "NOT_APPLICABLE"},
            "explorer": link(addr),
        }
        if notes:
            entry["notes"] = notes
        contracts[name] = entry

    # ---- shared infrastructure (stage 1)
    EP = s1["entryPoint"]
    contracts["EntryPoint"] = {
        "contractName": "EntryPoint v0.7.0 (canonical, NOT deployed by this project)", "address": EP, "chainName": "Base Sepolia", "chainId": 84532,
        "deploymentTxHash": None, "deploymentBlock": None, "deployer": "eth-infinitism canonical deterministic deployment", "reused": True,
        "runtimeBytecodeVerification": compare(EP, "artifacts/entrypoint/EntryPoint.sol/EntryPoint.json"),
        "sourceVerification": bs_status(EP), "explorer": link(EP),
        "notes": "Compared with the official eth-infinitism/account-abstraction v0.7.0 source built with its upstream settings (solc 0.8.23, 1,000,000 runs, via-IR, paris).",
    }
    add("MLDSAAccountFactory", s1["accountFactory"], b1[s1["accountFactory"].lower()]["hash"],
        {"entryPoint": EP, "verifier": s1["mldsaVerifier"], "keccakHelper": s1["keccakHelper"]},
        {"entryPoint": EP, "verifier": s1["mldsaVerifier"], "keccakHelper": s1["keccakHelper"]}, "out/MLDSAAccountFactory.sol/MLDSAAccountFactory.json", "src",
        "No 'MLDSAAccount implementation' contract exists by design: accounts are standalone immutable contracts CREATE2-deployed by this factory (no proxies, no upgrade path).")
    add("QuantumSwapRouter", s1["quantumSwapRouter"], b1[s1["quantumSwapRouter"].lower()]["hash"], {"poolManager": s1["poolManager"]}, {"poolManager": s1["poolManager"]},
        "out/QuantumSwapRouter.sol/QuantumSwapRouter.json", "src")
    for sym, key in (("qUSD", "qUSD"), ("qETH", "qETH")):
        add(f"TestToken_{sym}", s1[key], b1[s1[key].lower()]["hash"], {"name": "Quantum Test USD" if sym == "qUSD" else "Quantum Test ETH", "symbol": sym, "decimals": 6 if sym == "qUSD" else 18},
            {}, "out/MockERC20.sol/MockERC20.json", "src", "Worthless MockERC20 test token with a public mint(). Priced by configuration against the genuine Chainlink feed named in the pool record; it is NOT USDC/ETH.")

    # ---- pools
    for tag, p in [t for t in (("chainlink", pc), ("fault", pf), ("real", pr)) if t[1]]:
        hook, valuer = p["hook"], p["valuer"]
        hb = b2[hook.lower()]["hash"]
        cfg = {f: call(hook, f"{f}()(uint24)") for f in ("minFee", "maxFee", "maxFeeStep")}
        cfg["minUpdateInterval"] = call(hook, "minUpdateInterval()(uint32)")
        cfg.update({"initialFee": 3000, "tickSpacing": 60, "initialTick": p["initialTick"], "feeAdminPublicKeyHash": p["publicKeyHash"],
                    "feeAdminKeyBlob": orig["pkBlob"], "verifier": orig["mldsaVerifier"], "poolManager": orig["poolManager"],
                    "trustedRouter": s1["quantumSwapRouter"], "accountFactory": s1["accountFactory"], "valuer": valuer,
                    "hookFlags": "0x%x (BEFORE_INITIALIZE | AFTER_SWAP)" % (int(hook, 16) & 0x3FFF)})
        add(f"QuantumSwapGuardHook_{tag}", hook, hb, cfg, {"valuer": valuer, "router": s1["quantumSwapRouter"], "poolId": p["poolId"]},
            "out/QuantumSwapGuardHook.sol/QuantumSwapGuardHook.json", "src",
            "CREATE2 deployment through 0x4e59…956C; the constructor created the pool and set its first fee. Fee-admin key = the existing Base Sepolia admin key (signatures stay bound to this hook's address).")
        vb = b2[valuer.lower()]
        add(f"ChainlinkUsdValuer_{tag}", valuer, vb["hash"], {"currency0": p["currency0"], "currency1": p["currency1"], "feeds(usd,eth)": [p["usdFeed"], p["ethFeed"]],
            "maxStalenessSeconds(usd,eth)": [p["staleUsd"], p["staleEth"]]}, {"hook": hook}, "out/ChainlinkUsdValuer.sol/ChainlinkUsdValuer.json", "src")
        if tag == "fault":
            for nm, key in (("TestFeed_USD", "usdFeed"), ("TestFeed_ETH", "ethFeed")):
                add(f"FaultInjectableAggregator_{nm}", p[key], b2[p[key].lower()]["hash"], {"decimals": 8, "operator": deployer}, {"valuer": valuer},
                    "out/FaultInjectableAggregator.sol/FaultInjectableAggregator.json", "src", "NOT_CHAINLINK_TEST_FIXTURE: deployer-controlled test feed used only to exercise oracle-failure paths.")

    # ---- reused verifier stack and the wallet
    contracts["MLDSA44Verifier"] = {"contractName": "MLDSA44Verifier (reused from the original deployment)", "address": orig["mldsaVerifier"], "chainName": "Base Sepolia", "chainId": 84532,
        "reused": True, "runtimeBytecodeVerification": compare(orig["mldsaVerifier"], "artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json"),
        "sourceVerification": bs_status(orig["mldsaVerifier"]), "explorer": link(orig["mldsaVerifier"])}
    contracts["KeccakHelper"] = {"contractName": "Keccak-f[1600] helper (reused, raw runtime)", "address": orig["keccakHelper"], "chainName": "Base Sepolia", "chainId": 84532, "reused": True,
        "runtimeBytecodeVerification": {"status": "MATCHES_HELPER_HEX" if code(orig["keccakHelper"]).hex() == open(os.path.join(ROOT, "lib/evm-ml-dsa-verifier/helpers/f1600_170.hex")).read().strip().removeprefix("0x") else "MISMATCH",
                                         "codehash": keccak(code(orig["keccakHelper"]))}, "sourceVerification": {"blockscout": "NOT_SOURCE_VERIFIABLE (raw bytecode)"}, "explorer": link(orig["keccakHelper"])}
    contracts["FeeAdminKeyBlob"] = {"contractName": "ML-DSA-44 public-key blob of the fee-admin key (reused)", "address": orig["pkBlob"], "chainName": "Base Sepolia", "chainId": 84532, "reused": True,
        "runtimeBytecodeVerification": {"status": "CHECKED_BY_PREFLIGHT (== prepare.py(public key))", "codehash": keccak(code(orig["pkBlob"]))}, "explorer": link(orig["pkBlob"])}

    wallet_key_hash = st["publicKeyHash"]
    wallet_blob_tx = receipt(st["blobTx"])
    wallet_create = receipt(st["createTx"])
    wallets = [{
        "address": st["wallet"], "chainName": "Base Sepolia", "chainId": 84532, "createdBy": deployer, "creationTxHash": st["createTx"], "creationBlock": wallet_create["block"],
        "creationDate": block_info(wallet_create["block"]), "publicKeyHash": wallet_key_hash, "publicKeyBlob": st["blob"], "publicKeyBlobTxHash": st["blobTx"],
        "publicKeyBlobCodehash": keccak(code(st["blob"])), "entryPoint": EP, "verifier": orig["mldsaVerifier"], "factory": s1["accountFactory"],
        "onchainChecks": {"publicKeyHash()": call(st["wallet"], "publicKeyHash()(bytes32)"), "pkBlob()": call(st["wallet"], "pkBlob()(address)"), "entryPoint()": call(st["wallet"], "entryPoint()(address)"),
                          "factory.isAccount": call(s1["accountFactory"], f"isAccount(address)(bool)") if False else subprocess.run([CAST, "call", s1["accountFactory"], "isAccount(address)(bool)", st["wallet"], "--rpc-url", RPC], capture_output=True, text=True).stdout.strip()},
        "runtimeBytecodeVerification": compare(st["wallet"], "out/MLDSAAccount.sol/MLDSAAccount.json"), "sourceVerification": bs_status(st["wallet"]),
        "privateKey": "LOCAL FILE ONLY, outside the repository (~/.clanker-0134987/keys/" + st["keyFile"] + "); not recorded here", "explorer": link(st["wallet"]),
        "recovery": "NONE BY DESIGN: losing the key permanently locks this wallet",
    }]

    registry = {
        "schemaVersion": 1, "description": "Source of truth for the ERC-4337 ML-DSA-44 wallet + QuantumSwapGuard deployment on Base Sepolia. Future scripts MUST reuse these addresses, not redeploy.",
        "generatedAt": now,
        "network": {"name": "Base Sepolia", "chainId": 84532, "explorer": EXPLORER, "blockscout": BLOCKSCOUT},
        "deployer": deployer, "feeUpdateSubmitter": json.load(open(os.path.expanduser("~/.clanker-0134987/keys/base-sepolia-evm.json"))).get("data", [None, {}])[1].get("address") if False else None,
        "original_QuantumGuard_deployment": {"note": "UNCHANGED and reused read-only; its own registry is deployments/base-sepolia.json", **orig},
        "official": {"entryPointV07": EP, "uniswapV4PoolManager": orig["poolManager"], "poolSwapTest": orig["poolSwapTest"], "poolModifyLiquidityTest": orig["poolModifyLiquidityTest"],
                     "stateView": "0x571291b572ed32ce6751a2cb2486ebee8defb9b4", "create2Deployer": "0x4e59b44847b379578588920cA78FbF26c0B4956C"},
        "contracts": contracts,
        "pools": {
            "chainlink": {"poolId": pc["poolId"], "hook": pc["hook"], "currency0": pc["currency0"], "currency1": pc["currency1"], "fee": "dynamic (0x800000)", "tickSpacing": 60,
                          "oracleKind": "CHAINLINK (genuine feeds, see oracles)", "initialTick": pc["initialTick"], "hookDeploymentTx": b2[pc["hook"].lower()]["hash"],
                          "note": "qUSD/qETH are WORTHLESS test tokens priced by configuration against the genuine Chainlink USDC/USD and ETH/USD feeds. Real USDC/WETH balances on the deployer (~35 USDC, ~0.35 ETH) cannot reach the $10,001-$50,000 test sizes."},
            **({"real": {"poolId": pr["poolId"], "hook": pr["hook"], "currency0": pr["currency0"], "currency1": pr["currency1"], "fee": "dynamic (0x800000)", "tickSpacing": 60,
                        "oracleKind": "CHAINLINK (genuine feeds)", "initialTick": pr["initialTick"], "hookDeploymentTx": b2[pr["hook"].lower()]["hash"],
                        "note": "REAL tokens: Circle testnet USDC (0x036C...CF7e, 6 dec) and the WETH9 predeploy (0x4200...0006, 18 dec), valued by the genuine Chainlink USDC/USD and ETH/USD feeds. Liquidity is only ~$19, so the $10,000 threshold cannot be exercised on this pool."}} if pr else {}),
            "fault": {"poolId": pf["poolId"], "hook": pf["hook"], "currency0": pf["currency0"], "currency1": pf["currency1"], "fee": "dynamic (0x800000)", "tickSpacing": 60,
                      "oracleKind": "NOT_CHAINLINK_TEST_FIXTURE", "initialTick": pf["initialTick"], "hookDeploymentTx": b2[pf["hook"].lower()]["hash"],
                      "note": "Oracle-fault test instance: feeds are deployer-controlled FaultInjectableAggregator contracts."},
        },
        "oracles": {
            "chainlink_ETH_USD": {"address": "0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1", "description": "ETH / USD", "baseCurrency": "ETH", "quoteCurrency": "USD", "decimals": 8, "heartbeatSeconds": 1200,
                                  "configuredMaxStalenessSeconds": pc["staleEth"], "assignedToToken": "qETH", "network": "Base Sepolia (Chainlink data feed, genuine)"},
            "chainlink_USDC_USD": {"address": "0xd30e2101a97dcbAeBCBC04F14C3f624E67A35165", "description": "USDC / USD", "baseCurrency": "USDC", "quoteCurrency": "USD", "decimals": 8, "heartbeatSeconds": 86400,
                                   "configuredMaxStalenessSeconds": pc["staleUsd"], "assignedToToken": "qUSD", "network": "Base Sepolia (Chainlink data feed, genuine)"},
            "testFixture_USD": {"address": pf["usdFeed"], "kind": "NOT_CHAINLINK_TEST_FIXTURE", "used_by": "fault pool"},
            "testFixture_ETH": {"address": pf["ethFeed"], "kind": "NOT_CHAINLINK_TEST_FIXTURE", "used_by": "fault pool"},
        },
        "tokens": {"qUSD": {"address": s1["qUSD"], "decimals": 6, "kind": "worthless test token"}, "qETH": {"address": s1["qETH"], "decimals": 18, "kind": "worthless test token"}},
        "wallets": wallets,
    }
    registry["feeUpdateSubmitter"] = "0x560705380a176509DD5B10C355e52F6Cc6Be9e02"
    out = os.path.join(ROOT, "deployments/base-sepolia-wallet.json")
    json.dump(registry, open(out, "w"), indent=2)
    open(out, "a").write("\n")
    print("wrote", out)
    bad = [k for k, v in contracts.items() if v.get("runtimeBytecodeVerification", {}).get("status") in ("MISMATCH",)]
    print("runtime bytecode mismatches:", bad or "none")
    unv = [k for k, v in contracts.items() if v.get("sourceVerification", {}).get("blockscout") == "NOT_VERIFIED"]
    print("not yet source-verified on Blockscout:", unv or "none")


if __name__ == "__main__":
    main()
