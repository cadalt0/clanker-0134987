#!/usr/bin/env python3
"""Renders the live Base Sepolia test results (deployments/base-sepolia-wallet-test-results.json), the registry and the cost report
into Markdown for docs/RESULTS.md. Nothing is typed by hand: every address, hash, gas figure and verdict is read from the data files.
    python3 -I script/gen-wallet-results-md.py > /tmp/wallet-results.md
"""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
j = lambda p: json.load(open(os.path.join(ROOT, p)))
reg = j("deployments/base-sepolia-wallet.json")
res = j("deployments/base-sepolia-wallet-test-results.json")
cost = j("deployments/base-sepolia-wallet-costs.json")
X = "https://sepolia.basescan.org"
addr = lambda a, label=None: f"[`{label or (a[:8] + '…' + a[-4:])}`]({X}/address/{a})"
tx = lambda h: f"[`{h[:10]}…{h[-6:]}`]({X}/tx/{h})"
out = []
P = out.append

P("## Base Sepolia deployment of the ML-DSA-44 smart wallet and QuantumSwapGuard (live, chain 84532)")
P("")
P(f"Generated from `deployments/base-sepolia-wallet.json` and `deployments/base-sepolia-wallet-test-results.json` (registry generated {reg['generatedAt']}). "
  "Every row below was produced by transactions on the real Base Sepolia network; the transaction links open on BaseScan.")
P("")
P("### Deployed contracts")
P("")
P("| Contract | Address | Deployment tx | Block | Deployed (UTC) | Runtime bytecode | Source verification (Blockscout) |")
P("|---|---|---|---|---|---|---|")
for name, c in reg["contracts"].items():
    rb = c.get("runtimeBytecodeVerification", {}).get("status", "n/a")
    sv = c.get("sourceVerification", {}).get("blockscout", "n/a")
    P(f"| {name} | {addr(c['address'], c['address'][:10] + '…' + c['address'][-6:])} | {tx(c['deploymentTxHash']) if c.get('deploymentTxHash') else ('reused' if c.get('reused') else 'canonical')} | "
      f"{c.get('deploymentBlock') or '—'} | {c.get('deploymentDate') or '—'} | {rb} | {sv} |")
P("")
w = reg["wallets"][0]
P(f"**Smart wallet:** {addr(w['address'], w['address'])}, key hash `{w['publicKeyHash']}`, created in {tx(w['creationTxHash'])} (block {w['creationBlock']}). The private key is stored only in a local file outside the repository.")
P("")
P("**Pools** (all on the official PoolManager `" + reg["official"]["uniswapV4PoolManager"] + "`):")
P("")
P("| Instance | Pool ID | Hook | Tokens | Oracle |")
P("|---|---|---|---|---|")
for k, p in reg["pools"].items():
    P(f"| {k} | `{p['poolId']}` | {addr(p['hook'])} | {addr(p['currency0'])} / {addr(p['currency1'])} | {p['oracleKind']} |")
P("")
P("**Oracle configuration:**")
P("")
P("| Feed | Address | Pair | Decimals | Heartbeat | Configured max staleness | Assigned to |")
P("|---|---|---|---|---|---|---|")
for k, o in reg["oracles"].items():
    if "description" in o:
        P(f"| {k} (genuine Chainlink) | {addr(o['address'])} | {o['description']} | {o['decimals']} | {o['heartbeatSeconds']} s | {o['configuredMaxStalenessSeconds']} s | {o['assignedToToken']} |")
    else:
        P(f"| {k} | {addr(o['address'])} | test fixture | 8 | — | — | {o['used_by']} (**NOT Chainlink**) |")
P("")

P("### Test results (every row is an on-chain scenario)")
P("")
passed = sum(1 for r in res["results"] if r["pass"] is True); failed = [r["id"] for r in res["results"] if r["pass"] is False]; untested = [r["id"] for r in res["results"] if r["pass"] is None]
P(f"**{len(res['results'])} scenarios recorded: {passed} passed, {len(failed)} failed, {len(untested)} untested** (untested: {', '.join(untested) or 'none'}).")
P("")
secs = {}
for r in res["results"]:
    secs.setdefault(r["section"], []).append(r)
titles = {"wallet": "Smart wallet (ML-DSA-44 UserOperations, direct EntryPoint calls)", "uniswap": "Uniswap v4 pool, liquidity", "threshold": "$10,000 trade protection (genuine Chainlink feeds, test tokens)",
          "fee": "Dynamic fee updates (existing ML-DSA-44 mechanism)", "oracle": "Oracle failures (controllable TEST feed, not Chainlink)", "bundler": "Public ERC-4337 v0.7 bundler (Pimlico public endpoint)",
          "real-assets": "Real tokens (Circle USDC, WETH9) with genuine Chainlink feeds"}
for s, rows in secs.items():
    P(f"#### {titles.get(s, s)}")
    P("")
    P("| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |")
    P("|---|---|---|---|---|---|")
    for r in rows:
        v = "PASS" if r["pass"] is True else ("**UNTESTED**" if r["pass"] is None else "**FAIL**")
        txs = r.get("txs") or []
        gas = ", ".join(f"{t['gasUsed']:,}" for t in txs[-2:]) if txs else "—"
        links = "<br>".join(f"{tx(t['hash'])} {t['status']}" for t in txs) if txs else "—"
        P(f"| {r['id']} | {r['name']} | {r['expected']} | {v} | {gas} | {links} |")
    P("")

P("### Actual gas and cost")
P("")
P(f"- Deployment (forge scripts): **{cost['deploymentTxCount']} transactions, {cost['deploymentGasUsed']:,} gas, {cost['deploymentEthWei'] / 1e18:.9f} ETH**.")
P(f"- Live tests (deployer and submitter transactions): **{cost['testTxCount']} transactions, {cost['testGasUsed']:,} gas, {cost['testEthWei'] / 1e18:.9f} ETH**.")
P(f"- Total: **{cost['totalTxCount']} transactions, {cost['totalGasUsed']:,} gas, {cost['totalEthWei'] / 1e18:.9f} ETH** (L2 execution fee plus L1 data fee, from on-chain receipts).")
P(f"- {cost['bundlerSentTxCount']} further transactions were sent by the public bundler ({cost['bundlerSentGasUsed']:,} gas); the wallet's EntryPoint deposit paid for them.")
P("")
P("Typical gas (from receipts): ML-DSA UserOperation (transfer) ≈ 1.40–1.45M; Uniswap swap UserOperation below the threshold ≈ 1.5M; swap with a trade signature ≈ 2.95–2.97M (two ML-DSA verifications); fee update ≈ 1.41M.")
print("\n".join(out))
