#!/usr/bin/env python3
"""Read-only preflight for the Base Sepolia wallet deployment. Sends no transactions and reads no secrets.

Checks (exit status 1 if any FAIL):
  - RPC chain id == 84532
  - every reused address from deployments/base-sepolia.json has the expected runtime bytecode / state
  - canonical ERC-4337 EntryPoint v0.7 matches the official v0.7.0 source built with upstream settings
  - Chainlink feeds exist, have the expected description/decimals, and are fresh
  - deployer address and balance (address taken from the key store; the key itself is never read here)
Run after `script/build-verifier.sh && script/build-entrypoint.sh && forge build`.
"""
import json, os, subprocess, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RPC = os.environ.get("RPC_URL", "https://sepolia.base.org")
CAST = os.path.expanduser("~/.foundry/bin/cast")
KEYS = os.environ.get("CLANKER_KEY_DIR", os.path.expanduser("~/.clanker-0134987/keys"))
EXPECTED_CHAIN = 84532
ENTRYPOINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032"
FEEDS = {
    "ETH/USD": ("0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1", "ETH / USD", 8, 1200),
    "USDC/USD": ("0xd30e2101a97dcbAeBCBC04F14C3f624E67A35165", "USDC / USD", 8, 86400),
}
fails = []


def ok(cond, msg):
    print(("  PASS  " if cond else "  FAIL  ") + msg)
    if not cond:
        fails.append(msg)


def rpc(method, params):
    req = urllib.request.Request(
        RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        headers={"content-type": "application/json", "user-agent": "clanker-preflight"})
    r = json.load(urllib.request.urlopen(req, timeout=60))
    if "error" in r:
        raise RuntimeError(r["error"])
    return r["result"]


def code(addr):
    return bytes.fromhex(rpc("eth_getCode", [addr, "latest"])[2:])


def cast(*args):
    return subprocess.run([CAST, *args, "--rpc-url", RPC], capture_output=True, text=True, check=True).stdout.strip().split(" ")[0]


def keccak(b):
    return subprocess.run([CAST, "keccak", "0x" + b.hex()], capture_output=True, text=True, check=True).stdout.strip()


def artifact_runtime(path):
    a = json.load(open(os.path.join(ROOT, path)))
    d = a["deployedBytecode"]
    mask = set()
    for refs in d.get("immutableReferences", {}).values():
        for r in refs:
            mask.update(range(r["start"], r["start"] + r["length"]))
    return bytes.fromhex(d["object"][2:]), mask


def same_code(onchain, local, mask):
    """Equal outside immutable slots and the trailing CBOR metadata (compiler metadata hash only)."""
    if len(onchain) != len(local):
        return False, f"length {len(onchain)} != {len(local)}"
    meta = int.from_bytes(local[-2:], "big") + 2
    n = sum(1 for i in range(len(local) - meta) if local[i] != onchain[i] and i not in mask)
    return n == 0, f"{n} differing bytes outside {len(mask)} immutable bytes and {meta} metadata bytes"


print("== network")
chain = int(rpc("eth_chainId", []), 16)
ok(chain == EXPECTED_CHAIN, f"chain id {chain} == {EXPECTED_CHAIN} (Base Sepolia)")
ok(int(rpc("eth_getBlockByNumber", ["latest", False])["number"], 16) > 0, "RPC returns blocks")

print("== deployer")
kf = os.path.join(KEYS, "base-sepolia-evm.json")
ks = json.load(open(kf))
deployer = (ks.get("data") or ks)[0]["address"]
bal = int(rpc("eth_getBalance", [deployer, "latest"]), 16)
print(f"  deployer {deployer} balance {bal / 1e18:.6f} ETH")
ok(bal >= 5 * 10**15, "balance >= 0.005 ETH")

d = json.load(open(os.path.join(ROOT, "deployments/base-sepolia.json")))
print("== existing QuantumGuard deployment (reused, never modified)")
ok(d["chainId"] == 84532, "registry chain id is 84532")
pm = code(d["poolManager"])
pm_local, pm_mask = artifact_runtime("out/PoolManager.sol/PoolManager.json")
c, m = same_code(pm, pm_local, pm_mask)
ok(c, f"official PoolManager {d['poolManager']} == pinned v4-core build ({m})")
ver = code(d["mldsaVerifier"])
ver_local, ver_mask = artifact_runtime("artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json")
c, m = same_code(ver, ver_local, ver_mask)
ok(c, f"MLDSA44Verifier {d['mldsaVerifier']} == pinned fireblocks build ({m})")
ok(len(ver) == 24032, "MLDSA44Verifier runtime is 24,032 bytes")
helper_hex = open(os.path.join(ROOT, "lib/evm-ml-dsa-verifier/helpers/f1600_170.hex")).read().strip().removeprefix("0x")
ok(code(d["keccakHelper"]) == bytes.fromhex(helper_hex), f"Keccak helper {d['keccakHelper']} == helpers/f1600_170.hex")
ok(keccak(code(d["keccakHelper"])) == "0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b", "helper codehash == pin in verifier and hooks")
pk = open(os.path.join(ROOT, "deployments/base-sepolia-mldsa-public-key.hex")).read().strip()
blob = subprocess.run(["python3", "-I", os.path.join(ROOT, "lib/evm-ml-dsa-verifier/prepare/prepare.py"), pk], capture_output=True, text=True, check=True).stdout.strip()
ok(code(d["pkBlob"]) == bytes.fromhex(blob[2:] if blob.startswith("0x") else blob), f"admin key blob {d['pkBlob']} == prepare.py(public key)")
hook = code(d["hook"])
hook_local, hook_mask = artifact_runtime("out/QuantumGuardHook.sol/QuantumGuardHook.json")
c, m = same_code(hook, hook_local, hook_mask)
ok(c, f"original QuantumGuardHook {d['hook']} == local build ({m})")
for fn, key in [("publicKeyHash()(bytes32)", "publicKeyHash"), ("pkBlob()(address)", "pkBlob"), ("verifier()(address)", "mldsaVerifier"),
                ("pkBlobCodehash()(bytes32)", "pkBlobCodehash"), ("verifierCodehash()(bytes32)", "mldsaVerifierCodehash")]:
    v = cast("call", d["hook"], fn)
    ok(v.lower() == d[key].lower(), f"original hook {fn.split('(')[0]}() == registry {key}")
ok(keccak(bytes.fromhex(pk[2:])).lower() == d["publicKeyHash"].lower(), "registry publicKeyHash == keccak256(public key file)")
ok(cast("call", d["hook"], "currentFee()(uint24)") in ("3000", "3500", "4000", "4500", "5000"), "original hook still serves its pool (currentFee readable)")

print("== canonical ERC-4337 EntryPoint v0.7")
ep = code(ENTRYPOINT)
ep_local, ep_mask = artifact_runtime("artifacts/entrypoint/EntryPoint.sol/EntryPoint.json")
c, m = same_code(ep, ep_local, ep_mask)
ok(c, f"{ENTRYPOINT} == official v0.7.0 source built with upstream settings ({m})")
ok(len(ep) == 16035, "EntryPoint runtime is 16,035 bytes")
start = min(r["start"] for refs in json.load(open(os.path.join(ROOT, "artifacts/entrypoint/EntryPoint.sol/EntryPoint.json")))["deployedBytecode"]["immutableReferences"].values() for r in refs)
sc = "0x" + ep[start + 12:start + 32].hex()
ok(len(code(sc)) > 0, f"EntryPoint SenderCreator (immutable) {sc} has code")

print("== Chainlink feeds (genuine, on Base Sepolia)")
now = int(time.time())
for name, (addr, desc, dec, hb) in FEEDS.items():
    ok(len(code(addr)) > 0, f"{name} feed {addr} has code")
    got = subprocess.run([CAST, "call", addr, "description()(string)", "--rpc-url", RPC], capture_output=True, text=True).stdout.strip().strip('"')
    ok(got == desc, f"{name} description() == '{desc}' (got '{got}')")
    ok(cast("call", addr, "decimals()(uint8)") == str(dec), f"{name} decimals == {dec}")
    out = subprocess.run([CAST, "call", addr, "latestRoundData()(uint80,int256,uint256,uint256,uint80)", "--rpc-url", RPC], capture_output=True, text=True).stdout.split("\n")
    answer, updated = int(out[1].split(" ")[0]), int(out[3].split(" ")[0])
    age = now - updated
    print(f"       answer {answer} ({answer / 10**dec:.6f}), age {age}s, heartbeat {hb}s")
    ok(answer > 0 and age <= hb * 2, f"{name} price positive and age {age}s <= 2 x heartbeat {hb}s")

print()
if fails:
    print(f"PREFLIGHT FAILED ({len(fails)} problem(s)):")
    for f in fails:
        print("  -", f)
    sys.exit(1)
print("PREFLIGHT PASSED")
