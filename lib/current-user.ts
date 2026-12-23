import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import type { UserProfile } from '@prisma/client';

import { buildGuestUserEmail, getGuestPlaceholderName, guestSessionCookieName } from '@/lib/auth-session';
import { getUserForNativeSessionToken } from '@/lib/auth/native-session';
import { prisma } from '@/lib/prisma';
import { defaultProfileSettings } from '@/lib/profile-settings';
import { limitRequest } from '@/lib/rate-limit/policy';

export function hasDatabaseConnectionString() {
  return Boolean(process.env.DATABASE_URL);
}

function buildLocalMockUserWithProfile() {
  const now = new Date();
  return {
    id: 'local-demo-user',
    name: 'Guest',
    email: 'local-demo@guest.caloriecompass.local',
    demo: true,
    createdAt: now,
    updatedAt: now,
    profile: {
      id: 'local-demo-profile',
      userId: 'local-demo-user',
      age: null,
      heightCm: null,
      weightLbs: null,
      goal: 'MAINTAIN' as const,
      activityLevel: 'MODERATE' as const,
      dailyCalorieGoal: 2200,
      proteinGoal: 160,
      aiPreferenceNotes: null,
      goalWeightLbs: null,
      weeklyRateLbs: null,
      adaptiveTargetsEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
  };
}

async function readGuestSessionId() {
  try {
    const cookieStore = await cookies();
    return cookieStore.get(guestSessionCookieName)?.value ?? null;
  } catch {
    return null;
  }
}

async function readNativeSessionToken() {
  try {
    const headerStore = await headers();
    const authorization = headerStore.get('authorization');
    const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);
    return bearerMatch?.[1]?.trim() || headerStore.get('x-calorie-compass-native-session')?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Pages and routes load several things in parallel, and each may be first to create the guest user or
 * profile. An insert that skips duplicates (ON CONFLICT DO NOTHING) lets every request race safely and then
 * read the one row that exists, with no unique-constraint error for Prisma to log on each new guest.
 */
async function createGuestUserIfMissing(email: string) {
  await prisma.user.createMany({
    skipDuplicates: true,
    data: [{ name: getGuestPlaceholderName(), email, demo: true }],
  });
}

/**
 * One page asks for the user from several places at once. `cache` makes them share a single lookup per page
 * render, so the page doesn't open a database connection for each. In API routes every call still reads.
 */
const getOrCreateGuestUser = cache(async () => {
  const sessionId = await readGuestSessionId();
  if (!sessionId) {
    return null;
  }

  const email = buildGuestUserEmail(sessionId);
  const existingUser = await prisma.user.findUnique({ where: { email }, include: { profile: true } });
  if (existingUser) return existingUser;
  if (!await canCreateCookieGuest(sessionId)) return null;
  await createGuestUserIfMissing(email);
  return prisma.user.findUnique({ where: { email }, include: { profile: true } });
});

const getGuestUserWithProfile = cache(async () => ensureProfileForUser(await getOrCreateGuestUser()));

async function ensureProfileForUser<T extends { id: string; profile?: UserProfile | null }>(user: T | null) {
  if (!user) return null;
  if (user.profile) return { ...user, profile: user.profile };

  await prisma.userProfile.createMany({
    skipDuplicates: true,
    data: [{
      userId: user.id,
      age: defaultProfileSettings.age ?? null,
      heightCm: defaultProfileSettings.heightCm ?? null,
      weightLbs: defaultProfileSettings.weightLbs ?? null,
      goal: defaultProfileSettings.goal,
      activityLevel: defaultProfileSettings.activityLevel,
      dailyCalorieGoal: defaultProfileSettings.dailyCalorieGoal,
      proteinGoal: defaultProfileSettings.proteinGoal,
      aiPreferenceNotes: defaultProfileSettings.nutritionPreferences ?? null,
    }],
  });
  const profile = await prisma.userProfile.findUnique({ where: { userId: user.id } });
  if (!profile) throw new Error('Guest profile could not be created.');
  return { ...user, profile };
}

async function canCreateCookieGuest(sessionId: string) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(sessionId)) return false;
  return !(await limitRequest(await headers(), 'guest'));
}

export async function getCurrentUserWithProfile() {
  if (!hasDatabaseConnectionString()) {
    return buildLocalMockUserWithProfile();
  }

  const nativeSessionUser = await getUserForNativeSessionToken(await readNativeSessionToken());
  if (nativeSessionUser) {
    return ensureProfileForUser(nativeSessionUser);
  }

  const guestUser = await getGuestUserWithProfile();
  if (guestUser) {
    return guestUser;
  }

  return null;
}

export async function getCurrentUserId() {
  if (!hasDatabaseConnectionString()) {
    return 'local-demo-user';
  }

  const nativeSessionUser = await getUserForNativeSessionToken(await readNativeSessionToken());
  if (nativeSessionUser) {
    return nativeSessionUser.id;
  }

  const guestUser = await getOrCreateGuestUser();
  if (guestUser) {
    return guestUser.id;
  }

  return null;
}
