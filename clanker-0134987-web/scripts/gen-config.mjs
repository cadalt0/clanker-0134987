// Generates src/config/deployments.generated.ts from the repository's deployment registries
// (READ-ONLY: ../deployments/base-sepolia-wallet.json and ../deployments/base-sepolia.json are never written).
// Every address in the app comes from this generated file; nothing is typed by hand.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
const j = (p) => JSON.parse(readFileSync(join(REPO, p), 'utf8'));
const reg = j('deployments/base-sepolia-wallet.json');
const orig = j('deployments/base-sepolia.json');
const poolFile = (k) => j(`deployments/base-sepolia-wallet-pool-${k}.json`);
if (reg.network.chainId !== 84532 || orig.chainId !== 84532) throw new Error('registries are not Base Sepolia');

const c = reg.contracts;
const pool = (k) => ({ ...reg.pools[k], ...poolFile(k) });
const pc = pool('chainlink'), pr = pool('real'), pf = pool('fault');

// Every pool file deployments/base-sepolia-wallet-pool-<name>.json is picked up automatically, except the
// oracle-fault TEST fixture (which is never offered in the app).
import { readdirSync } from 'node:fs';
const extraPools = {};
for (const f of readdirSync(join(REPO, 'deployments')).filter((x) => /^base-sepolia-wallet-pool-.+\.json$/.test(x)).sort()) {
  const name = f.replace(/^base-sepolia-wallet-pool-/, '').replace(/\.json$/, '');
  if (name === 'fault' || ['chainlink', 'real'].includes(name)) continue;
  const p = j(`deployments/${f}`);
  if (p.chainId !== 84532) throw new Error(`${f} is not Base Sepolia`);
  extraPools[name] = {
    id: name, kind: 'swap-guard', production: true,
    poolId: p.poolId, hook: p.hook, valuer: p.valuer, currency0: p.currency0, currency1: p.currency1,
    tickSpacing: 60, deployBlock: p.deployBlock, oracleKind: p.oracleKind,
    usdFeed: p.usdFeed, ethFeed: p.ethFeed, staleUsd: p.staleUsd, staleEth: p.staleEth, publicKeyHash: p.publicKeyHash,
    mockTokens: true,
  };
}

const out = {
  source: {
    walletRegistry: 'deployments/base-sepolia-wallet.json',
    walletRegistryGeneratedAt: reg.generatedAt,
    originalRegistry: 'deployments/base-sepolia.json',
  },
  chainId: 84532,
  explorer: reg.network.explorer,
  blockscout: reg.network.blockscout,
  official: {
    entryPoint: reg.official.entryPointV07,
    poolManager: reg.official.uniswapV4PoolManager,
    stateView: reg.official.stateView,
    poolSwapTest: reg.official.poolSwapTest,
    poolModifyLiquidityTest: reg.official.poolModifyLiquidityTest,
    create2Deployer: reg.official.create2Deployer,
  },
  core: {
    verifier: c.MLDSA44Verifier.address,
    verifierCodehash: orig.mldsaVerifierCodehash,
    keccakHelper: c.KeccakHelper.address,
    keccakHelperCodehash: '0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b',
    accountFactory: c.MLDSAAccountFactory.address,
    accountFactoryBlock: c.MLDSAAccountFactory.deploymentBlock,
    quantumSwapRouter: c.QuantumSwapRouter.address,
    quantumSwapRouterBlock: c.QuantumSwapRouter.deploymentBlock,
    feeAdminKeyBlob: c.FeeAdminKeyBlob.address,
    feeAdminKeyBlobCodehash: orig.pkBlobCodehash,
    feeAdminPublicKeyHash: orig.publicKeyHash,
  },
  oracles: {
    ethUsd: reg.oracles.chainlink_ETH_USD,
    usdcUsd: reg.oracles.chainlink_USDC_USD,
  },
  pools: {
    chainlink: {
      id: 'chainlink', kind: 'swap-guard', production: true,
      poolId: pc.poolId, hook: pc.hook, valuer: pc.valuer, currency0: pc.currency0, currency1: pc.currency1,
      tickSpacing: 60, deployBlock: c.QuantumSwapGuardHook_chainlink.deploymentBlock, oracleKind: 'CHAINLINK',
      usdFeed: pc.usdFeed, ethFeed: pc.ethFeed, staleUsd: pc.staleUsd, staleEth: pc.staleEth, publicKeyHash: pc.publicKeyHash,
      mockTokens: true,
    },
    real: {
      id: 'real', kind: 'swap-guard', production: true,
      poolId: pr.poolId, hook: pr.hook, valuer: pr.valuer, currency0: pr.currency0, currency1: pr.currency1,
      tickSpacing: 60, deployBlock: c.QuantumSwapGuardHook_real.deploymentBlock, oracleKind: 'CHAINLINK',
      usdFeed: pr.usdFeed, ethFeed: pr.ethFeed, staleUsd: pr.staleUsd, staleEth: pr.staleEth, publicKeyHash: pr.publicKeyHash,
      mockTokens: false,
    },
    ...extraPools,
    original: {
      id: 'original', kind: 'fee-guard', production: true,
      poolId: orig.poolId, hook: orig.hook, valuer: null, currency0: orig.currency0, currency1: orig.currency1,
      tickSpacing: 60, deployBlock: 68118000, oracleKind: 'NONE',
      usdFeed: null, ethFeed: null, staleUsd: null, staleEth: null, publicKeyHash: orig.publicKeyHash,
      mockTokens: true,
    },
  },
  testOnlyPools: {
    fault: {
      id: 'fault', note: 'Oracle-fault TEST fixture: EOA-controlled feeds. NOT a production pool; never offered for trading.',
      poolId: pf.poolId, hook: pf.hook, valuer: pf.valuer,
    },
  },
  tokens: {
    [reg.tokens.qUSD.address]: { symbol: 'qUSD', name: 'clanker test USD (MOCK)', decimals: 6, mock: true },
    [reg.tokens.qETH.address]: { symbol: 'qETH', name: 'clanker test ETH (MOCK)', decimals: 18, mock: true },
    [orig.currency0]: { symbol: 'QGTB', name: 'QuantumGuard original-pool test token B (MOCK)', decimals: 18, mock: true },
    [orig.currency1]: { symbol: 'QGTA', name: 'QuantumGuard original-pool test token A (MOCK)', decimals: 18, mock: true },
    [pr.currency0]: { symbol: 'USDC', name: 'Circle testnet USDC', decimals: 6, mock: false },
    [pr.currency1]: { symbol: 'WETH', name: 'Wrapped Ether (WETH9 predeploy)', decimals: 18, mock: false },
  },
  contractVerification: Object.fromEntries(Object.entries(c).map(([name, x]) => [name, {
    address: x.address,
    blockscout: x.sourceVerification?.blockscout ?? null,
    runtimeBytecode: x.runtimeBytecodeVerification?.status ?? null,
  }])),
  referenceWallets: reg.wallets.map((w) => ({ address: w.address, publicKeyHash: w.publicKeyHash, pkBlob: w.publicKeyBlob, creationBlock: w.creationBlock })),
};

const ts = `// AUTO-GENERATED by scripts/gen-config.mjs from ${out.source.walletRegistry} and ${out.source.originalRegistry}.
// Do not edit by hand: run \`npm run gen:config\`.
export const DEPLOYMENTS = ${JSON.stringify(out, null, 2)} as const;
`;
writeFileSync(join(ROOT, 'src/config/deployments.generated.ts'), ts);
console.log('wrote src/config/deployments.generated.ts');
