import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found, MacroMesh' };

export default function NotFound() {
  return (
    <section className="app-page app-screen py-6">
      <h1 className="mm-title">Page not found</h1>
      <p className="mt-2 mm-secondary">This page may have moved.</p>
      <Link href="/" className="app-button-primary mt-5 inline-flex items-center px-5 font-semibold">Go to Today</Link>
    </section>
  );
}
