/** Public production origin. Search engines and the App Store link here, so it must not follow a preview URL. */
export const siteOrigin = 'https://calorie-compass-chi.vercel.app';

/** Pages anyone can read without a session. App Store review links the privacy policy, terms and support pages. */
export const publicPaths = ['/privacy', '/terms', '/support'] as const;

/** API and signed-in app screens. They only redirect or return JSON for a crawler, so keep them out of search. */
export const crawlerBlockedPaths = ['/api/', '/logger', '/history', '/insights', '/profile', '/onboarding'] as const;
