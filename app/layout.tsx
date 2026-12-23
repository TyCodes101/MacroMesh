import type { Metadata } from 'next';
import { Figtree } from 'next/font/google';

import { AppChrome } from '@/components/app-chrome';

import './globals.css';

const figtree = Figtree({ subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  title: 'MacroMesh',
  description: 'Say what you ate, check each food, and see what is left for today.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body className={`${figtree.className} antialiased`}>
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
