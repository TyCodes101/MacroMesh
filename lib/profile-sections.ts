export const profileSections = [
  {
    slug: 'goals',
    label: 'Goals',
    description: 'What you’re working toward, and how much you move.',
  },
  {
    slug: 'nutrition-targets',
    label: 'Nutrition targets',
    description: 'Your calories and protein for each day.',
  },
  {
    slug: 'preferences',
    label: 'Start screen',
    description: 'Which screen opens first in this browser.',
  },
  {
    slug: 'account',
    label: 'Account',
    description: 'Your name, food preferences and data.',
  },
] as const;

export type ProfileSectionSlug = (typeof profileSections)[number]['slug'];
