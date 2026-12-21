'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { CONSUMER_HEALTH_DATA_PATH, PRIVACY_POLICY_PATH, TERMS_PATH } from '@/lib/legal';
import clsx from 'clsx';

import { MobileNav } from '@/components/mobile-nav';
import { TimeZoneCookie } from '@/components/time-zone-cookie';

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const immersiveLogger = pathname.startsWith('/logger');

  // The landing page is for people who have not used the app yet, so it carries its own header and no app navigation.
  if (pathname === '/start') return <main>{children}</main>;

  return (
    <div className={clsx('app-shell text-slate-900', immersiveLogger ? 'app-shell-immersive' : 'pb-[calc(9.5rem+env(safe-area-inset-bottom))] md:pb-36')}>
      {!immersiveLogger ? (
        <header className="border-b border-slate-200/70 bg-white/78 backdrop-blur-xl">
          <div className="app-screen-wide flex min-w-0 items-center justify-between gap-4 py-3.5 md:py-4">
            <p className="text-sm font-semibold tracking-[-0.02em] text-slate-950">MacroMesh</p>
          </div>
        </header>
      ) : null}

      <TimeZoneCookie />
      <main className={clsx('min-w-0', immersiveLogger && 'app-main-immersive')}>{children}</main>
      {!immersiveLogger && (
        <footer className="app-screen-wide flex flex-wrap justify-center gap-5 py-4 text-sm text-slate-600">
          <Link className="underline" href={PRIVACY_POLICY_PATH}>Privacy Policy</Link>
          <Link className="underline" href={TERMS_PATH}>Terms of Service</Link>
          <Link className="underline" href={CONSUMER_HEALTH_DATA_PATH}>Consumer Health Data</Link>
        </footer>
      )}
      {!immersiveLogger ? <MobileNav /> : null}
    </div>
  );
}
