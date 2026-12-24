'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { CONSUMER_HEALTH_DATA_PATH, PRIVACY_POLICY_PATH, SOURCES_PATH, TERMS_PATH } from '@/lib/legal';
import clsx from 'clsx';

import { MobileNav, TopNav } from '@/components/mobile-nav';
import { NewDayRefresh } from '@/components/new-day-refresh';
import { TimeZoneCookie } from '@/components/time-zone-cookie';

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const immersiveLogger = pathname.startsWith('/logger');
  // Setup is one path with its own buttons, and the tab bar would cover them on a phone.
  const showNav = !immersiveLogger && pathname !== '/onboarding';

  // The landing page is for people who have not used the app yet, so it carries its own header and no app navigation.
  if (pathname === '/start') return <main>{children}</main>;

  return (
    <div className={clsx('app-shell text-slate-900', immersiveLogger ? 'app-shell-immersive' : 'pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-8')}>
      {!immersiveLogger ? (
        <header className="app-header">
          <div className="app-screen-wide flex min-w-0 items-center justify-between gap-4 pt-4 md:py-2">
            <p className="app-brand">MacroMesh</p>
            {showNav ? <TopNav /> : null}
          </div>
        </header>
      ) : null}

      <TimeZoneCookie />
      <NewDayRefresh />
      <main className={clsx('min-w-0', immersiveLogger && 'app-main-immersive')}>{children}</main>
      {!immersiveLogger && (
        <footer className="app-screen-wide flex flex-wrap justify-center gap-x-5 py-2 text-sm mm-secondary">
          <Link className="inline-flex min-h-11 items-center underline" href={PRIVACY_POLICY_PATH}>Privacy Policy</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={TERMS_PATH}>Terms of Service</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={CONSUMER_HEALTH_DATA_PATH}>Consumer Health Data</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={SOURCES_PATH}>Where the numbers come from</Link>
        </footer>
      )}
      {showNav ? <MobileNav /> : null}
    </div>
  );
}
