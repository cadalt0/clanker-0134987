'use client';
import * as React from 'react';
import { WagmiProvider } from 'wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit';
import { Toaster } from 'sonner';
import { wagmiConfig } from '@/config/wagmi';
import { TooltipProvider } from '@/components/ui/misc';
import { keySession } from '@/lib/crypto/session';
import { DEFAULT_CHAIN_ID } from '@/config/networks';
import '@rainbow-me/rainbowkit/styles.css';

const theme = darkTheme({ accentColor: '#e8e8ec', accentColorForeground: '#09090b', borderRadius: 'medium', overlayBlur: 'small', fontStack: 'system' });
theme.colors.modalBackground = '#101012';
theme.colors.modalBorder = '#232329';
theme.colors.connectButtonBackground = '#16161a';
theme.colors.generalBorder = '#232329';

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false, staleTime: 10_000 } } }));
  React.useEffect(() => {
    // Lock (wipe) the ML-DSA key when the page is being unloaded; auto-lock after 10 min idle (session.ts).
    const onHide = () => keySession.lock();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <RainbowKitProvider theme={theme} initialChain={DEFAULT_CHAIN_ID} modalSize="compact" appInfo={{ appName: 'clanker-0134987' }}>
          <TooltipProvider>
            {children}
            <Toaster theme="dark" position="bottom-right" toastOptions={{ style: { background: '#16161a', border: '1px solid #2e2e36', color: '#ededf0', fontSize: 13 } }} />
          </TooltipProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
