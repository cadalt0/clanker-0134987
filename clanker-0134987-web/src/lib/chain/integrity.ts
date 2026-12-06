// On-chain integrity checks shown in the Security Center. Each check reads live chain state and compares it with a
// value pinned in the deployment registry or in the contracts' own immutables.
import { keccak256, type Address, type Hex } from 'viem';
import { readClient } from './clients';
import { factoryAbi, routerAbi, positionManagerAbi, feeHookAbi, swapGuardAbi } from './abis';
import { D, PERIPHERY, POOLS } from '@/config';

export interface Check { name: string; ok: boolean; detail: string }

export async function integrityChecks(): Promise<Check[]> {
  const c = readClient();
  const out: Check[] = [];
  const code = async (a: string) => (await c.getCode({ address: a as Address })) ?? '0x';
  const [verifierCode, helperCode, epCode] = await Promise.all([code(D.core.verifier), code(D.core.keccakHelper), code(D.official.entryPoint)]);
  out.push({ name: 'ML-DSA-44 verifier code hash', ok: keccak256(verifierCode) === D.core.verifierCodehash.toLowerCase(), detail: `keccak256(code) ${keccak256(verifierCode).slice(0, 18)}… vs pinned ${D.core.verifierCodehash.slice(0, 18)}…` });
  out.push({ name: 'Keccak helper code hash (MLDSAKeyLib constant)', ok: keccak256(helperCode) === D.core.keccakHelperCodehash.toLowerCase(), detail: `${keccak256(helperCode).slice(0, 18)}…` });
  out.push({ name: 'EntryPoint v0.7 deployed at canonical address', ok: epCode.length > 2, detail: D.official.entryPoint });
  const [ep, ver, helper] = await Promise.all([
    c.readContract({ address: D.core.accountFactory as Address, abi: factoryAbi, functionName: 'entryPoint' }),
    c.readContract({ address: D.core.accountFactory as Address, abi: factoryAbi, functionName: 'verifier' }),
    c.readContract({ address: D.core.accountFactory as Address, abi: factoryAbi, functionName: 'keccakHelper' }),
  ]);
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  out.push({ name: 'Factory wiring (EntryPoint, verifier, helper)', ok: eq(ep, D.official.entryPoint) && eq(ver, D.core.verifier) && eq(helper, D.core.keccakHelper), detail: 'factory immutables equal registry addresses' });
  const rpm = await c.readContract({ address: D.core.quantumSwapRouter as Address, abi: routerAbi, functionName: 'poolManager' });
  out.push({ name: 'QuantumSwapRouter → official PoolManager', ok: eq(rpm, D.official.poolManager), detail: rpm });
  const [pm, p2] = await Promise.all([
    c.readContract({ address: PERIPHERY.positionManager, abi: positionManagerAbi, functionName: 'poolManager' }),
    c.readContract({ address: PERIPHERY.positionManager, abi: positionManagerAbi, functionName: 'permit2' }),
  ]);
  out.push({ name: 'PositionManager → official PoolManager / Permit2', ok: eq(pm, D.official.poolManager) && eq(p2, PERIPHERY.permit2), detail: `${pm.slice(0, 10)}… / ${p2.slice(0, 10)}…` });
  for (const p of POOLS) {
    const [pkh, blob, blobHash, hpm] = await Promise.all([
      c.readContract({ address: p.hook, abi: feeHookAbi, functionName: 'publicKeyHash' }),
      c.readContract({ address: p.hook, abi: feeHookAbi, functionName: 'pkBlob' }),
      c.readContract({ address: p.hook, abi: feeHookAbi, functionName: 'pkBlobCodehash' }),
      c.readContract({ address: p.hook, abi: feeHookAbi, functionName: 'poolManager' }),
    ]);
    const live = keccak256((await code(blob)) as Hex);
    let extra = true;
    if (p.kind === 'swap-guard') {
      const [r, f] = await Promise.all([
        c.readContract({ address: p.hook, abi: swapGuardAbi, functionName: 'trustedRouter' }),
        c.readContract({ address: p.hook, abi: swapGuardAbi, functionName: 'accountFactory' }),
      ]);
      extra = eq(r, D.core.quantumSwapRouter) && eq(f, D.core.accountFactory);
    }
    out.push({ name: `Hook ${p.id}: operator key, key blob, PoolManager${p.kind === 'swap-guard' ? ', router, factory' : ''}`, ok: eq(pkh, p.publicKeyHash) && live === blobHash && eq(hpm, D.official.poolManager) && extra, detail: `publicKeyHash ${pkh.slice(0, 14)}… · blob code hash ${live === blobHash ? 'matches' : 'CHANGED'}` });
  }
  return out;
}
