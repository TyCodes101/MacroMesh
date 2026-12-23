'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function RouteErrorState({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry: () => void;
}) {
  const onToday = usePathname() === '/';
  return (
    <section className="app-page app-screen py-6">
      <h1 className="mm-title">{title}</h1>
      <p className="mt-2 leading-6 mm-secondary">{description}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={onRetry} className="app-button-primary px-5 font-semibold">
          Try again
        </button>
        {onToday ? null : <Link href="/" className="app-button-secondary inline-flex items-center px-5 font-medium">Go to Today</Link>}
      </div>
    </section>
  );
}
