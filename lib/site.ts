/** Public production origin. Search engines and the App Store link here, so it must not follow a preview URL. */
export const siteOrigin = 'https://macromesh-app.vercel.app';

/** Public App Store page. Null until Apple approves version 1.0; setting it switches the /start button to the app. */
export const appStoreUrl: string | null = null;

/** Pages anyone can read without a session. App Store review links the privacy policy, terms and support pages. */
export const publicPaths = ['/start', '/privacy', '/terms', '/support', '/sources'] as const;

/** API and signed-in app screens. They only redirect or return JSON for a crawler, so keep them out of search. */
export const crawlerBlockedPaths = ['/api/', '/logger', '/history', '/insights', '/profile', '/onboarding'] as const;
