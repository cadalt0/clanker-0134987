// Address derivation, existence checks and creation of an MLDSAAccount from a public key.
//
// The key blob is deployed through the canonical CREATE2 deployer with a fixed salt, so its address is a pure
// function of the public key (no duplicate deployments, discoverable on import). The account address comes from the
// factory's own getAddress(publicKey, pkBlob) view. Accounts created with a different blob (e.g. the reference wallet,
// whose blob was deployed with CREATE) are discovered from the factory's AccountCreated(publicKeyHash) events.
// Both creation steps are plain transactions that any EOA can pay for; the EOA gets NO authority over the account.
import { concat, encodeFunctionData, getContractAddress, keccak256, toHex as vToHex, type Address, type Hex } from 'viem';
import { factoryAbi, accountAbi } from './abis';
import { readClient } from './clients';
import { getLogsChunked } from './logs';
import { network, DEFAULT_CHAIN_ID } from '@/config/networks';
import { buildPkBlob, blobInitCode, BLOB_BYTES } from '@/lib/crypto/blob';
import { toHex } from '@/lib/crypto/bytes';

export const BLOB_SALT: Hex = keccak256(vToHex('clanker-0134987/pk-blob/v1'));

const dep = (chainId: number) => network(chainId).deployments;

export interface Derivation { publicKey: Hex; publicKeyHash: Hex; blob: Uint8Array; blobCodehash: Hex; blobAddress: Address; blobInitCode: Hex }

export function deriveBlob(publicKey: Uint8Array, chainId = DEFAULT_CHAIN_ID): Derivation {
  const blob = buildPkBlob(publicKey);
  const init = toHex(blobInitCode(blob));
  const blobAddress = getContractAddress({ opcode: 'CREATE2', from: dep(chainId).official.create2Deployer as Address, salt: BLOB_SALT, bytecode: init });
  return { publicKey: toHex(publicKey), publicKeyHash: keccak256(publicKey), blob, blobCodehash: keccak256(blob), blobAddress, blobInitCode: init };
}

export const predictAccount = (publicKey: Hex, blobAddress: Address, chainId = DEFAULT_CHAIN_ID) =>
  readClient(chainId).readContract({ address: dep(chainId).core.accountFactory as Address, abi: factoryAbi, functionName: 'getAddress', args: [publicKey, blobAddress] });

export interface AccountRecord { account: Address; pkBlob: Address; txHash: Hex | null; blockNumber: bigint | null; source: 'event' | 'predicted' }

/** Every account the factory has created for this public key (any blob). */
export async function findAccountsByKey(publicKeyHash: Hex, chainId = DEFAULT_CHAIN_ID): Promise<AccountRecord[]> {
  const d = dep(chainId);
  const logs = await getLogsChunked({
    chainId, address: d.core.accountFactory as Address, abi: factoryAbi, eventName: 'AccountCreated',
    args: { publicKeyHash }, fromBlock: BigInt(d.core.accountFactoryBlock),
  });
  return logs.map((l) => ({ account: l.args.account as Address, pkBlob: l.args.pkBlob as Address, txHash: l.transactionHash, blockNumber: l.blockNumber, source: 'event' as const }));
}

export interface AccountStatus {
  blobAddress: Address; blobDeployed: boolean; blobMatches: boolean;
  account: Address; accountDeployed: boolean; isFactoryAccount: boolean;
  onchainPublicKeyHash: Hex | null; onchainPkBlob: Address | null; keyMatches: boolean;
}

/** On-chain truth for (publicKey, blob). */
export async function accountStatus(publicKey: Hex, blobAddress: Address, expectedBlobCodehash: Hex | null, chainId = DEFAULT_CHAIN_ID): Promise<AccountStatus> {
  const c = readClient(chainId);
  const d = dep(chainId);
  const [blobCode, account] = await Promise.all([c.getCode({ address: blobAddress }), predictAccount(publicKey, blobAddress, chainId)]);
  const blobDeployed = !!blobCode && blobCode !== '0x';
  const blobMatches = blobDeployed && (blobCode!.length - 2) / 2 === BLOB_BYTES && (!expectedBlobCodehash || keccak256(blobCode!) === expectedBlobCodehash);
  const code = await c.getCode({ address: account });
  const accountDeployed = !!code && code !== '0x';
  let isFactoryAccount = false, onchainPublicKeyHash: Hex | null = null, onchainPkBlob: Address | null = null;
  if (accountDeployed) {
    [isFactoryAccount, onchainPublicKeyHash, onchainPkBlob] = await Promise.all([
      c.readContract({ address: d.core.accountFactory as Address, abi: factoryAbi, functionName: 'isAccount', args: [account] }),
      c.readContract({ address: account, abi: accountAbi, functionName: 'publicKeyHash' }),
      c.readContract({ address: account, abi: accountAbi, functionName: 'pkBlob' }),
    ]);
  }
  const keyMatches = accountDeployed && onchainPublicKeyHash === keccak256(publicKey) && onchainPkBlob?.toLowerCase() === blobAddress.toLowerCase();
  return { blobAddress, blobDeployed, blobMatches, account, accountDeployed, isFactoryAccount, onchainPublicKeyHash, onchainPkBlob, keyMatches };
}

/** Transaction request: deploy the blob via the CREATE2 deployer (calldata = salt || initcode). */
export const blobDeployTx = (dv: Derivation, chainId = DEFAULT_CHAIN_ID) => ({
  to: dep(chainId).official.create2Deployer as Address,
  data: concat([BLOB_SALT, dv.blobInitCode]),
});

/** Transaction request: factory.createAccount(publicKey, blob). Returns the existing account if already deployed. */
export const createAccountTx = (publicKey: Hex, blobAddress: Address, chainId = DEFAULT_CHAIN_ID) => ({
  to: dep(chainId).core.accountFactory as Address,
  data: encodeFunctionData({ abi: factoryAbi, functionName: 'createAccount', args: [publicKey, blobAddress] }),
});

/** Validate that a deployed account really belongs to a key (used for imports). */
export async function validateAccountForKey(account: Address, publicKey: Hex, chainId = DEFAULT_CHAIN_ID) {
  const c = readClient(chainId);
  const d = dep(chainId);
  const code = await c.getCode({ address: account });
  if (!code || code === '0x') return { ok: false as const, reason: 'no contract is deployed at this address' };
  const [isAcc, pkh, blob] = await Promise.all([
    c.readContract({ address: d.core.accountFactory as Address, abi: factoryAbi, functionName: 'isAccount', args: [account] }),
    c.readContract({ address: account, abi: accountAbi, functionName: 'publicKeyHash' }).catch(() => null),
    c.readContract({ address: account, abi: accountAbi, functionName: 'pkBlob' }).catch(() => null),
  ]);
  if (!isAcc) return { ok: false as const, reason: 'address was not created by the MLDSAAccountFactory' };
  if (pkh !== keccak256(publicKey)) return { ok: false as const, reason: 'the account’s on-chain publicKeyHash does not match this key' };
  return { ok: true as const, pkBlob: blob as Address };
}
