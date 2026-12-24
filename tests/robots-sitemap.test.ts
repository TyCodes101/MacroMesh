import { describe, expect, it } from 'vitest';

import robots from '@/app/robots';
import sitemap from '@/app/sitemap';

describe('robots.txt and sitemap', () => {
  it('lets crawlers read the public pages and keeps API and app screens out', () => {
    const { rules, sitemap: sitemapUrl } = robots();
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.allow).toEqual(expect.arrayContaining(['/start', '/privacy', '/terms', '/support', '/sources']));
    expect(rule.disallow).toEqual(expect.arrayContaining(['/api/', '/profile', '/logger']));
    for (const path of ['/start', '/privacy', '/terms', '/support', '/sources']) {
      expect((rule.disallow as string[]).some((blocked) => path.startsWith(blocked))).toBe(false);
    }
    expect(sitemapUrl).toBe('https://macromesh-app.vercel.app/sitemap.xml');
  });

  it('lists only the public pages, with absolute URLs', () => {
    expect(sitemap().map((entry) => entry.url)).toEqual([
      'https://macromesh-app.vercel.app/start',
      'https://macromesh-app.vercel.app/privacy',
      'https://macromesh-app.vercel.app/terms',
      'https://macromesh-app.vercel.app/support',
      'https://macromesh-app.vercel.app/sources',
    ]);
  });
});
