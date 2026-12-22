import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChevronRight } from 'lucide-react';

import { getCurrentUserWithProfile } from '@/lib/current-user';
import { buildProfileSettingsSnapshot } from '@/lib/profile-settings';
import { profileSections } from '@/lib/profile-sections';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const user = await getCurrentUserWithProfile();
  const profile = buildProfileSettingsSnapshot(user);

  if (!user) {
    redirect('/onboarding');
  }

  return (
    <div className="app-page app-screen flex min-w-0 flex-col gap-6 py-4 md:py-8">
      <h1 className="mm-title">Profile</h1>

      <section aria-labelledby="profile-targets-heading">
        <h2 id="profile-targets-heading" className="sr-only">Daily targets</h2>
        <p className="flex flex-wrap items-baseline gap-x-2.5">
          <span className="mm-numeric text-[2.875rem] font-bold leading-none">{profile.dailyCalorieGoal.toLocaleString('en-US')}</span>
          <span className="text-[1.0625rem] mm-secondary">calories and {profile.proteinGoal} g protein a day</span>
        </p>
        <Link href="/onboarding" className="mm-link mt-1 text-[0.9375rem]">
          Redo setup
        </Link>
      </section>

      <nav className="app-section mm-list" aria-label="Profile settings">
        {profileSections.map((section) => (
          <Link key={section.slug} href={`/profile/${section.slug}`} className="flex min-h-16 items-center justify-between gap-3 py-3">
            <span className="min-w-0">
              <span className="block font-medium">{section.label}</span>
              <span className="block text-sm mm-secondary">{section.description}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 mm-tertiary" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
