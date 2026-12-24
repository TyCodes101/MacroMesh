import { ActivityLevel, GoalType } from '@prisma/client';
import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';

import { getCurrentUserWithProfile } from '@/lib/current-user';
import { getPersistenceErrorMessage, isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';
import { buildProfileSettingsSnapshot, defaultProfileSettings } from '@/lib/profile-settings';
import { saveProfile } from '@/lib/profile';

// Bounds are wider than the apps' own forms (45-260 cm, up to 1,000 lb) so no real person is refused, but they stop
// values that break the targets math or overflow the database (a 2^31 calorie goal was a 500). Age matches the
// iOS gate: MacroMesh is for 13 and up, and storing a younger age would be actual knowledge of a child (COPPA).
const minimumAge = 13;
const requestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  age: z.number().int().min(minimumAge).max(120).optional(),
  heightCm: z.number().int().min(30).max(300).optional(),
  weightLbs: z.number().min(50).max(1000).optional(),
  goal: z.nativeEnum(GoalType),
  activityLevel: z.nativeEnum(ActivityLevel),
  dailyCalorieGoal: z.number().int().positive().max(20_000),
  proteinGoal: z.number().int().positive().max(1_000),
  nutritionPreferences: z.string().max(500).nullable().optional(),
});

function isUnderMinimumAge(error: z.ZodError) {
  return error.issues.some((issue) => issue.path[0] === 'age' && issue.code === 'too_small');
}

const patchSchema = requestSchema
  .partial()
  .refine((payload) => Object.keys(payload).length > 0, { message: 'At least one setting is required.' });

/** One shape for reading and saving. The iPhone app puts the answer to a save on screen, so it can't be a raw row. */
function profileResponse(user: Parameters<typeof buildProfileSettingsSnapshot>[0]) {
  const snapshot = buildProfileSettingsSnapshot(user);
  // Guest profiles have seeded goals before the user has set any targets.
  const hasPersonalTargets = snapshot.age != null || snapshot.heightCm != null ||
    snapshot.weightLbs != null || snapshot.dailyCalorieGoal !== defaultProfileSettings.dailyCalorieGoal ||
    snapshot.proteinGoal !== defaultProfileSettings.proteinGoal ||
    snapshot.goal !== defaultProfileSettings.goal || snapshot.activityLevel !== defaultProfileSettings.activityLevel;
  return { ...snapshot, hasPersonalTargets };
}

export async function GET() {
  try {
    const user = await getCurrentUserWithProfile();
    return NextResponse.json(user ? profileResponse(user) : buildProfileSettingsSnapshot(user));
  } catch (error) {
    logWriteFailure('profile.route.get', error);
    // Never answer with default goals here: the apps would show them as the person's own and could save them back.
    return NextResponse.json({ error: "We couldn't load your profile right now. Please try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  if (process.env.DATABASE_URL && !await getCurrentUserWithProfile()) {
    return NextResponse.json({ error: 'Start a guest session or sign in to save your profile.' }, { status: 401 });
  }
  try {
    const body = await boundedJson(request, limits.writeBody);
    const payload = requestSchema.parse(body);
    const user = await saveProfile(payload);
    return NextResponse.json(profileResponse(user));
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('profile.route', error);

    if (error instanceof z.ZodError) {
      if (isUnderMinimumAge(error)) return NextResponse.json({ error: 'MacroMesh is for ages 13 and up.', code: 'UNDER_MINIMUM_AGE' }, { status: 400 });
      return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 500 });
    }

    return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  if (process.env.DATABASE_URL && !await getCurrentUserWithProfile()) {
    return NextResponse.json({ error: 'Start a guest session or sign in to save your profile.' }, { status: 401 });
  }
  try {
    const body = await boundedJson(request, limits.writeBody);
    const patch = patchSchema.parse(body);
    const currentUser = await getCurrentUserWithProfile();
    const current = buildProfileSettingsSnapshot(currentUser);
    const payload = {
      ...current,
      ...patch,
      // Keep the stored name when the patch has none, so a goal change never renames anyone to the placeholder.
      name: patch.name ?? (currentUser?.name?.trim() || current.name),
    };

    const user = await saveProfile(payload);
    return NextResponse.json(profileResponse(user));
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('profile.route.patch', error);

    if (error instanceof z.ZodError) {
      if (isUnderMinimumAge(error)) return NextResponse.json({ error: 'MacroMesh is for ages 13 and up.', code: 'UNDER_MINIMUM_AGE' }, { status: 400 });
      return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 500 });
    }

    return NextResponse.json({ error: getPersistenceErrorMessage('profile') }, { status: 500 });
  }
}
