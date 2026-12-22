import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChevronRight, Dumbbell, Goal, House, UserRound } from 'lucide-react';

import { getCurrentUserWithProfile } from '@/lib/current-user';
import { buildProfileSettingsSnapshot } from '@/lib/profile-settings';
import { profileSections } from '@/lib/profile-sections';

export const dynamic = 'force-dynamic';

const sectionIcons = {
  goals: Goal,
  'nutrition-targets': Dumbbell,
  preferences: House,
  account: UserRound,
} as const;

export default async function ProfilePage() {
  const user = await getCurrentUserWithProfile();
  const profile = buildProfileSettingsSnapshot(user);

  if (!user) {
    redirect('/onboarding');
  }

  return (
    <div className="app-page app-screen-narrow flex min-w-0 flex-col gap-5 py-6">
      <header>
        <h1 className="mm-title md:text-[2rem]">Profile</h1>
        <p className="mt-1 text-sm mm-secondary">Goals, defaults, reminders and your account.</p>
      </header>

      <section className="app-card min-w-0 rounded-[24px] p-5" aria-labelledby="profile-targets-heading">
        <h2 id="profile-targets-heading" className="text-[0.8125rem] font-semibold mm-secondary">Daily targets</h2>
        <div className="mt-2 grid grid-cols-2 gap-4">
          <div>
            <p className="mm-numeric text-[2.5rem] font-extrabold leading-none text-slate-950">{profile.dailyCalorieGoal.toLocaleString('en-US')}</p>
            <p className="mt-1.5 text-sm mm-secondary">calories a day</p>
          </div>
          <div>
            <p className="mm-numeric text-[2.5rem] font-extrabold leading-none" style={{ color: 'var(--mm-protein)' }}>
              {profile.proteinGoal}
              <span className="text-xl font-bold">g</span>
            </p>
            <p className="mt-1.5 text-sm mm-secondary">protein a day</p>
          </div>
        </div>
        <Link href="/onboarding" className="app-button-secondary mt-5 inline-flex min-h-11 w-full items-center justify-center px-4 text-sm font-medium">
          Edit onboarding basics
        </Link>
      </section>

      <nav className="app-card mm-list min-w-0 overflow-hidden rounded-[24px]" aria-label="Profile settings">
        {profileSections.map((section) => {
          const Icon = sectionIcons[section.slug];
          return (
            <Link
              key={section.slug}
              href={`/profile/${section.slug}`}
              className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-white" style={{ background: 'var(--mm-accent)' }} aria-hidden="true">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <span className="block text-[0.9375rem] font-medium text-slate-950">{section.label}</span>
                  <span className="mt-0.5 block text-[0.8125rem] leading-5 mm-secondary">{section.description}</span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 mm-tertiary" aria-hidden="true" />
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
