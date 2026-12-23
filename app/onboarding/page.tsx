import type { Metadata } from 'next';
import { ActivityLevel, GoalType } from '@prisma/client';

import { OnboardingForm } from '@/components/onboarding-form';
import { getPreferredUserName } from '@/lib/auth-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Set up, MacroMesh' };

export default async function OnboardingPage() {
  const user = await getCurrentUserWithProfile();

  return (
    <div className="app-page app-screen-narrow min-w-0 space-y-5 py-6">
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
    </div>
  );
}
