import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/components/providers';
import { Nav, WrongNetworkBanner } from '@/components/nav';

export const metadata: Metadata = {
  title: { default: 'clanker-0134987', template: '%s · clanker-0134987' },
  description: 'Uniswap v4 pools and ERC-4337 smart wallets authorized by ML-DSA-44 (FIPS 204). Base Sepolia testnet.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#09090b', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen">
        <Providers>
          <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-elevated focus:px-3 focus:py-2">Skip to content</a>
          <Nav />
          <WrongNetworkBanner />
          <main id="main" className="mx-auto max-w-[1280px] px-4 pb-24 pt-8 sm:px-6">{children}</main>
          <footer className="border-t border-border">
            <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-5 text-[12px] text-subtle sm:px-6">
              <span>clanker-0134987 · Base Sepolia testnet only · No backend: keys never leave this browser.</span>
              <span>ML-DSA-44 (FIPS 204) · ERC-4337 v0.7 · Uniswap v4</span>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
