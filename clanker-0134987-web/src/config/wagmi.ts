'use client';
import { connectorsForWallets } from '@rainbow-me/rainbowkit';
import { injectedWallet, rabbyWallet, braveWallet, coinbaseWallet, metaMaskWallet, walletConnectWallet } from '@rainbow-me/rainbowkit/wallets';
import { createConfig, http, fallback } from 'wagmi';
import { NETWORKS } from './networks';
import type { Chain } from 'viem';

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || '';
// Without a WalletConnect project id only browser-extension (injected / EIP-6963) wallets and Coinbase Wallet are offered.
const wallets = projectId
  ? [injectedWallet, metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet, braveWallet]
  : [injectedWallet, rabbyWallet, braveWallet, coinbaseWallet];

const connectors = connectorsForWallets([{ groupName: 'Wallets', wallets }], { appName: 'clanker-0134987', projectId: projectId || 'injected-only' });

const chains = Object.values(NETWORKS).map((n) => n.chain) as [Chain, ...Chain[]];
export const wagmiConfig = createConfig({
  chains,
  connectors,
  ssr: true,
  transports: Object.fromEntries(Object.values(NETWORKS).map((n) => [n.chain.id, fallback([http(n.rpcUrl), http(n.logsRpcUrl)])])),
});
