export const profileSections = [
  {
    slug: 'goals',
    label: 'Goals',
    description: 'Choose the goal and activity pace that should shape your day.',
  },
  {
    slug: 'nutrition-targets',
    label: 'Nutrition targets',
    description: 'Adjust your calorie and protein targets without redoing onboarding.',
  },
  {
    slug: 'preferences',
    label: 'Start screen',
    description: 'Choose which screen opens first in this browser.',
  },
  {
    slug: 'account',
    label: 'Account',
    description: 'Keep your name, nutrition preferences, and data controls tidy in one simple place.',
  },
] as const;

export type ProfileSectionSlug = (typeof profileSections)[number]['slug'];
