export const profileSections = [
  {
    slug: 'goals',
    label: 'Goals',
  },
  {
    slug: 'nutrition-targets',
    label: 'Nutrition targets',
  },
  {
    slug: 'preferences',
    label: 'Start screen',
  },
  {
    slug: 'account',
    label: 'Account',
  },
] as const;

export type ProfileSectionSlug = (typeof profileSections)[number]['slug'];
