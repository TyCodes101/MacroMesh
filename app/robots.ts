import type { MetadataRoute } from 'next';

import { crawlerBlockedPaths, publicPaths, siteOrigin } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: ['/', ...publicPaths], disallow: [...crawlerBlockedPaths] },
    sitemap: `${siteOrigin}/sitemap.xml`,
  };
}
