import { ActivityLevel, GoalType } from '@prisma/client';

import { getPreferredUserName } from '@/lib/auth-session';
import { goalForAge, minimumCalorieGoalFor } from '@/lib/goal-safety';

export type ProfileSettingsSnapshot = {
  name: string;
  age?: number | null;
  heightCm?: number | null;
  weightLbs?: number | null;
  goal: GoalType;
  activityLevel: ActivityLevel;
  dailyCalorieGoal: number;
  proteinGoal: number;
  nutritionPreferences?: string | null;
};

type CurrentUserLike = {
  name: string;
  email?: string | null;
  demo?: boolean | null;
  profile?: {
    age?: number | null;
    heightCm?: number | null;
    weightLbs?: number | null;
    goal?: GoalType | null;
    activityLevel?: ActivityLevel | null;
    dailyCalorieGoal?: number | null;
    proteinGoal?: number | null;
    aiPreferenceNotes?: string | null;
  } | null;
} | null;

export const defaultProfileSettings: ProfileSettingsSnapshot = {
  // Shown until the person picks a name. Never a real person's name: it reaches every new user.
  name: 'Guest',
  age: undefined,
  heightCm: undefined,
  weightLbs: undefined,
  goal: GoalType.MAINTAIN,
  activityLevel: ActivityLevel.MODERATE,
  dailyCalorieGoal: 2200,
  proteinGoal: 160,
  nutritionPreferences: null,
};

export function buildProfileSettingsSnapshot(user: CurrentUserLike): ProfileSettingsSnapshot {
  return {
    name: getPreferredUserName(user) ?? defaultProfileSettings.name,
    age: user?.profile?.age ?? defaultProfileSettings.age,
    heightCm: user?.profile?.heightCm ?? defaultProfileSettings.heightCm,
    weightLbs: user?.profile?.weightLbs ?? defaultProfileSettings.weightLbs,
    goal: goalForAge(user?.profile?.goal ?? defaultProfileSettings.goal, user?.profile?.age),
    activityLevel: user?.profile?.activityLevel ?? defaultProfileSettings.activityLevel,
    dailyCalorieGoal: Math.max(minimumCalorieGoalFor(user?.profile?.age), user?.profile?.dailyCalorieGoal ?? defaultProfileSettings.dailyCalorieGoal),
    proteinGoal: user?.profile?.proteinGoal ?? defaultProfileSettings.proteinGoal,
    nutritionPreferences: user?.profile?.aiPreferenceNotes ?? defaultProfileSettings.nutritionPreferences,
  };
}
