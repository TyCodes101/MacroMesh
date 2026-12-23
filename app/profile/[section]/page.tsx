import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import {
  AccountSettingsForm,
  GoalsSettingsForm,
  NutritionTargetsForm,
  PreferencesSettingsForm,
} from '@/components/profile-settings-client';
import { buildAccountFoundationSnapshot } from '@/lib/auth-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { buildProfileSettingsSnapshot } from '@/lib/profile-settings';
import { profileSections, type ProfileSectionSlug } from '@/lib/profile-sections';

export const dynamic = 'force-dynamic';

function isProfileSectionSlug(value: string): value is ProfileSectionSlug {
  return profileSections.some((section) => section.slug === value);
}

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }): Promise<Metadata> {
  const { section } = await params;
  return { title: `${profileSections.find((item) => item.slug === section)?.label ?? 'Profile'}, MacroMesh` };
}

export default async function ProfileSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;

  // The web notifications page was removed (its settings were never used); send old links back to Profile.
  if (section === 'notifications') {
    redirect('/profile');
  }

  if (!isProfileSectionSlug(section)) {
    notFound();
  }

  const user = await getCurrentUserWithProfile();

  if (!user) {
    redirect('/onboarding');
  }

  const initial = buildProfileSettingsSnapshot(user);
  const account = buildAccountFoundationSnapshot(user);

  switch (section) {
    case 'goals':
      return <GoalsSettingsForm initial={initial} />;
    case 'nutrition-targets':
      return <NutritionTargetsForm initial={initial} />;
    case 'preferences':
      return <PreferencesSettingsForm />;
    case 'account':
      return <AccountSettingsForm initial={initial} account={account} />;
    default:
      notFound();
  }
}
