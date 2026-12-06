#!/usr/bin/env python3
"""Actual gas and ETH spent by the Base Sepolia wallet deployment and its live tests (read-only; no secrets).
Fees come from on-chain receipts (gasUsed x effectiveGasPrice + l1Fee). Transactions sent by the public bundler are excluded from
our spend (the wallet's EntryPoint deposit pays the bundler). Cross-checked against balance changes."""
import glob, json, os, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RPC = os.environ.get("RPC_URL", "https://sepolia.base.org")
def rpc(m, p):
    r = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": m, "params": p}).encode(), headers={"content-type": "application/json", "user-agent": "cost"})
    return json.load(urllib.request.urlopen(r, timeout=60))["result"]
j = lambda p: json.load(open(os.path.join(ROOT, p)))
orig = j("deployments/base-sepolia.json")
DEPLOYER = orig["deployer"].lower(); SUBMITTER = "0x560705380a176509dd5b10c355e52f6cc6be9e02"
hashes = {}
for pat, label in (("broadcast/DeployWalletInfraBaseSepolia.s.sol/84532/run-[0-9]*.json", "deploy: infra"), ("broadcast/DeployGuardPoolBaseSepolia.s.sol/84532/run-[0-9]*.json", "deploy: pool")):
    for f in sorted(glob.glob(os.path.join(ROOT, pat))):
        for t in json.load(open(f))["transactions"]:
            hashes[t["hash"]] = label
tests = j("deployments/base-sepolia-wallet-test-results.json")["transactions"]
for t in tests:
    hashes.setdefault(t["hash"], "test: " + t["label"][:60])
rows = []
for h, label in hashes.items():
    r = rpc("eth_getTransactionReceipt", [h])
    if not r: continue
    fee = int(r["gasUsed"], 16) * int(r["effectiveGasPrice"], 16) + int(r.get("l1Fee", "0x0"), 16)
    rows.append({"hash": h, "label": label, "from": r["from"].lower(), "gasUsed": int(r["gasUsed"], 16), "status": "success" if r["status"] == "0x1" else "reverted", "feeWei": fee, "block": int(r["blockNumber"], 16)})
ours = [x for x in rows if x["from"] in (DEPLOYER, SUBMITTER)]
bundler = [x for x in rows if x["from"] not in (DEPLOYER, SUBMITTER)]
dep = [x for x in ours if x["label"].startswith("deploy")]; tst = [x for x in ours if x["label"].startswith("test")]
S = lambda xs: (sum(x["gasUsed"] for x in xs), sum(x["feeWei"] for x in xs))
print(f"{'group':34s} {'txs':>4s} {'gasUsed':>14s} {'ETH':>14s}")
for name, xs in (("deployment (forge scripts)", dep), ("live tests (deployer+submitter txs)", tst), ("TOTAL spent by our accounts", ours)):
    g, f = S(xs); print(f"{name:34s} {len(xs):>4d} {g:>14,d} {f / 1e18:>14.9f}")
g, f = S(bundler); print(f"{'sent by public bundler (not ours)':34s} {len(bundler):>4d} {g:>14,d} {f / 1e18:>14.9f}  (paid from the wallet's EntryPoint deposit)")
print("reverted txs among ours (expected rejections):", sum(1 for x in ours if x["status"] == "reverted"))
out = {"network": "Base Sepolia (84532)", "deploymentTxCount": len(dep), "deploymentGasUsed": S(dep)[0], "deploymentEthWei": S(dep)[1], "testTxCount": len(tst), "testGasUsed": S(tst)[0], "testEthWei": S(tst)[1],
       "totalTxCount": len(ours), "totalGasUsed": S(ours)[0], "totalEthWei": S(ours)[1], "bundlerSentTxCount": len(bundler), "bundlerSentGasUsed": S(bundler)[0]}
json.dump(out, open(os.path.join(ROOT, "deployments/base-sepolia-wallet-costs.json"), "w"), indent=2); open(os.path.join(ROOT, "deployments/base-sepolia-wallet-costs.json"), "a").write("\n")
d0 = 346374381615938456  # deployer balance read by the preflight immediately before stage 1
dnow = int(rpc("eth_getBalance", [orig["deployer"], "latest"]), 16)
print(f"deployer balance before stage 1: {d0 / 1e18:.9f} ETH; now {dnow / 1e18:.9f} ETH; decrease {(d0 - dnow) / 1e18:.9f} ETH")
