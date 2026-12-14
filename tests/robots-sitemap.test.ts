import { describe, expect, it } from 'vitest';

import robots from '@/app/robots';
import sitemap from '@/app/sitemap';

describe('robots.txt and sitemap', () => {
  it('lets crawlers read the public pages and keeps API and app screens out', () => {
    const { rules, sitemap: sitemapUrl } = robots();
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.allow).toEqual(expect.arrayContaining(['/privacy', '/terms', '/support']));
    expect(rule.disallow).toEqual(expect.arrayContaining(['/api/', '/profile', '/logger']));
    for (const path of ['/privacy', '/terms', '/support']) {
      expect((rule.disallow as string[]).some((blocked) => path.startsWith(blocked))).toBe(false);
    }
    expect(sitemapUrl).toBe('https://calorie-compass-chi.vercel.app/sitemap.xml');
  });

  it('lists only the public pages, with absolute URLs', () => {
    expect(sitemap().map((entry) => entry.url)).toEqual([
      'https://calorie-compass-chi.vercel.app/privacy',
      'https://calorie-compass-chi.vercel.app/terms',
      'https://calorie-compass-chi.vercel.app/support',
    ]);
  });
});
