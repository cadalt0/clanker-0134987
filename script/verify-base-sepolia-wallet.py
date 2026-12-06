#!/usr/bin/env python3
"""Source-verifies the new Base Sepolia wallet deployment on Blockscout (no API key). Constructor arguments are derived from the
saved creation transactions (initcode suffix), not guessed. Requests are spaced out (Blockscout rate-limits bursts) and the final
status is read back from the explorer API; rerun the script for anything still NOT verified. Set ETHERSCAN_API_KEY to also verify
on Basescan.

    python3 -I script/verify-base-sepolia-wallet.py
"""
import glob, json, os, subprocess, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RPC = os.environ.get("RPC_URL", "https://sepolia.base.org")
FORGE = os.path.expanduser("~/.foundry/bin/forge")
CAST = os.path.expanduser("~/.foundry/bin/cast")
BS = "https://base-sepolia.blockscout.com"
FLAGS = ["--compiler-version", "0.8.26", "--num-of-optimizations", "44444444", "--via-ir", "--evm-version", "cancun", "--chain", "84532"]
j = lambda p: json.load(open(os.path.join(ROOT, p)))


def cast(*a):
    return subprocess.run([CAST, *a, "--rpc-url", RPC], capture_output=True, text=True, check=True).stdout.strip().split(" ")[0]


def creation_len(art):
    return (len(j(art)["bytecode"]["object"]) - 2) // 2


def creation_txs(pattern):
    out = {}
    for f in sorted(glob.glob(os.path.join(ROOT, pattern))):
        for t in json.load(open(f))["transactions"]:
            if t.get("contractAddress"):
                out[t["contractAddress"].lower()] = t["transaction"]["input"]
    return out


def args_from_input(inp, art, create2=False):
    raw = bytes.fromhex(inp[2:])
    start = (32 if create2 else 0) + creation_len(art)
    return "0x" + raw[start:].hex()


def is_verified(addr):
    try:
        d = json.load(urllib.request.urlopen(urllib.request.Request(f"{BS}/api/v2/smart-contracts/{addr}", headers={"user-agent": "clanker-verify"}), timeout=30))
        return bool(d.get("is_verified"))
    except Exception:
        return False


def submit(addr, target, args, extra=()):
    if is_verified(addr):
        print(f"  already verified: {target} {addr}")
        return
    cmd = [FORGE, "verify-contract", addr, target, "--constructor-args", args, *FLAGS, "--verifier", "blockscout", "--verifier-url", f"{BS}/api/", *extra]
    r = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT)
    tail = (r.stdout + r.stderr).strip().splitlines()
    msg = next((l for l in tail if "GUID" in l or "Error" in l or "already" in l.lower()), tail[-1] if tail else "")
    print(f"  submitted {target} {addr}: {msg[:110]}")
    if os.environ.get("ETHERSCAN_API_KEY"):
        subprocess.run([FORGE, "verify-contract", addr, target, "--constructor-args", args, *FLAGS, "--etherscan-api-key", os.environ["ETHERSCAN_API_KEY"]], cwd=ROOT)
    time.sleep(20)


s1 = j("deployments/base-sepolia-wallet-stage1.json")
pc = j("deployments/base-sepolia-wallet-pool-chainlink.json")
pf = j("deployments/base-sepolia-wallet-pool-fault.json")
pr = j("deployments/base-sepolia-wallet-pool-real.json") if os.path.exists(os.path.join(ROOT, "deployments/base-sepolia-wallet-pool-real.json")) else None
st = j("deployments/base-sepolia-wallet-state.json")
orig = j("deployments/base-sepolia.json")
c1 = creation_txs("broadcast/DeployWalletInfraBaseSepolia.s.sol/84532/run-[0-9]*.json")
c2 = creation_txs("broadcast/DeployGuardPoolBaseSepolia.s.sol/84532/run-[0-9]*.json")

jobs = []
A = lambda p: f"out/{os.path.basename(p).split(':')[0]}/{p.split(':')[1]}.json"
jobs.append((s1["accountFactory"], "src/wallet/MLDSAAccountFactory.sol:MLDSAAccountFactory", args_from_input(c1[s1["accountFactory"].lower()], A("MLDSAAccountFactory.sol:MLDSAAccountFactory"))))
jobs.append((s1["quantumSwapRouter"], "src/swap/QuantumSwapRouter.sol:QuantumSwapRouter", args_from_input(c1[s1["quantumSwapRouter"].lower()], A("QuantumSwapRouter.sol:QuantumSwapRouter"))))
for k in ("qUSD", "qETH"):
    jobs.append((s1[k], "lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol:MockERC20", args_from_input(c1[s1[k].lower()], A("MockERC20.sol:MockERC20"))))
for p in [x for x in (pc, pf, pr) if x]:
    jobs.append((p["valuer"], "src/oracle/ChainlinkUsdValuer.sol:ChainlinkUsdValuer", args_from_input(c2[p["valuer"].lower()], A("ChainlinkUsdValuer.sol:ChainlinkUsdValuer"))))
    jobs.append((p["hook"], "src/QuantumSwapGuardHook.sol:QuantumSwapGuardHook", args_from_input(c2[p["hook"].lower()], A("QuantumSwapGuardHook.sol:QuantumSwapGuardHook"), create2=True)))
for k in ("usdFeed", "ethFeed"):
    jobs.append((pf[k], "src/testing/FaultInjectableAggregator.sol:FaultInjectableAggregator", args_from_input(c2[pf[k].lower()], A("FaultInjectableAggregator.sol:FaultInjectableAggregator"))))
pk = open(os.path.join(ROOT, "deployments/base-sepolia-wallet-public-key.hex")).read().strip()
wallet_args = subprocess.run([CAST, "abi-encode", "constructor(address,address,address,address,bytes)", s1["entryPoint"], s1["mldsaVerifier"], s1["keccakHelper"], st["blob"], pk],
                             capture_output=True, text=True, check=True).stdout.strip()
jobs.append((st["wallet"], "src/wallet/MLDSAAccount.sol:MLDSAAccount", wallet_args))

print(f"verifying {len(jobs)} contracts on Blockscout")
for addr, target, args in jobs:
    submit(addr, target, args)
print("waiting for the explorer to process...")
time.sleep(45)
bad = 0
for addr, target, _ in jobs:
    ok = is_verified(addr)
    bad += not ok
    print(f"  {'VERIFIED    ' if ok else 'NOT verified'} {target.split(':')[1]:34s} {addr}")
    time.sleep(3)
sys.exit(1 if bad else 0)
