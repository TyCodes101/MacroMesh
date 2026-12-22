'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BarChart3, Clock3, House, Plus, UserRound } from 'lucide-react';
import clsx from 'clsx';

const items = [
  { href: '/', label: 'Today', icon: House },
  { href: '/history', label: 'History', icon: Clock3 },
  { href: '/insights', label: 'Insights', icon: BarChart3 },
  { href: '/profile', label: 'Profile', icon: UserRound },
] as const;

function matchesPath(pathname: string, href: string) {
  if (href === '/') {
    return pathname === '/';
  }

  return pathname.startsWith(href);
}

function triggerHapticFeedback() {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(8);
  }
}

/** The tab bar on phones. */
export function MobileNav() {
  const pathname = usePathname();
  const tab = ({ href, label, icon: Icon }: (typeof items)[number]) => {
    const active = matchesPath(pathname, href);
    return (
      <Link
        key={href}
        href={href}
        onClick={triggerHapticFeedback}
        aria-current={active ? 'page' : undefined}
        className={clsx('mobile-nav-item', active && 'mobile-nav-item-active')}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
        {label}
      </Link>
    );
  };

  return (
    <nav className="mobile-nav" aria-label="Primary">
      {items.slice(0, 2).map(tab)}
      <Link href="/logger" onClick={triggerHapticFeedback} className="mobile-nav-fab">
        <span className="mobile-nav-fab-icon" aria-hidden="true">
          <Plus className="h-5 w-5" />
        </span>
        Log meal
      </Link>
      {items.slice(2).map(tab)}
    </nav>
  );
}

/** The same destinations in the header, from tablet width up. CSS shows one of the two. */
export function TopNav() {
  const pathname = usePathname();

  return (
    <nav className="top-nav" aria-label="Main">
      {items.map(({ href, label }) => (
        <Link key={href} href={href} aria-current={matchesPath(pathname, href) ? 'page' : undefined} className="top-nav-link">
          {label}
        </Link>
      ))}
      <Link href="/logger" className="app-button-primary ml-2 inline-flex items-center gap-2 px-4 text-[0.9375rem] font-semibold">
        <Plus className="h-4 w-4" aria-hidden="true" />
        Log meal
      </Link>
    </nav>
  );
}
