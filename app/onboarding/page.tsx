import { ActivityLevel, GoalType } from '@prisma/client';

import { OnboardingForm } from '@/components/onboarding-form';
import { getPreferredUserName } from '@/lib/auth-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';

export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const user = await getCurrentUserWithProfile();

  return (
    <div className="app-page app-screen-narrow min-w-0 space-y-5 py-6">
      <header className="px-1 pt-2">
        <span className="app-brand-mark" aria-hidden="true" />
        <h1 className="mm-title mt-4 md:text-[2rem]">Let’s set your daily targets</h1>
        <p className="mt-2 max-w-xl text-[0.9375rem] leading-6 mm-secondary">
          A few basics make Today useful right away. Your first meal log is right after this.
        </p>
      </header>
      <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6">
        <p className="mb-5 rounded-2xl px-4 py-3 text-[0.8125rem] leading-5 mm-secondary" style={{ background: 'var(--surface-muted)' }}>
          Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition,
          or a history of disordered eating.
        </p>
        <OnboardingForm
          initial={{
            name: getPreferredUserName(user) ?? undefined,
            age: user?.profile?.age,
            heightCm: user?.profile?.heightCm,
            weightLbs: user?.profile?.weightLbs,
            goal: (user?.profile?.goal as keyof typeof GoalType | undefined) ?? 'LOSE_WEIGHT',
            activityLevel: (user?.profile?.activityLevel as keyof typeof ActivityLevel | undefined) ?? 'MODERATE',
            dailyCalorieGoal: user?.profile?.dailyCalorieGoal,
            proteinGoal: user?.profile?.proteinGoal,
            nutritionPreferences: user?.profile?.aiPreferenceNotes,
          }}
        />
      </section>
    </div>
  );
}
