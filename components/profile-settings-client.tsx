'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ChevronRight, LoaderCircle } from 'lucide-react';

import { AppModal } from '@/components/app-modal';
import type { AccountFoundationSnapshot } from '@/lib/auth-session';
import type { ProfileSettingsSnapshot } from '@/lib/profile-settings';
import { readAiConsent, subscribeAiConsent, writeAiConsent } from '@/lib/ai-consent-client';

// Only the start screen is stored. Unit and notification controls were removed because nothing read them.
type PreferencesState = {
  defaultScreen: 'dashboard' | 'logger' | 'history' | 'insights';
};

const defaultPreferences: PreferencesState = {
  defaultScreen: 'dashboard',
};

function readStoredPreferences(): PreferencesState {
  if (typeof window === 'undefined') {
    return defaultPreferences;
  }

  try {
    const stored = window.localStorage.getItem('calorie-compass.preferences');
    const defaultScreen = stored ? JSON.parse(stored)?.defaultScreen : null;
    return defaultScreen ? { defaultScreen } : defaultPreferences;
  } catch {
    return defaultPreferences;
  }
}

const goalOptions = [
  {
    value: 'LOSE_WEIGHT',
    label: 'Lose weight',
    description: 'Aim for a steady deficit and keep protein support high.',
  },
  {
    value: 'MAINTAIN',
    label: 'Maintain',
    description: 'Keep intake steadier and focus on consistency.',
  },
  {
    value: 'GAIN_MUSCLE',
    label: 'Build muscle',
    description: 'Bias toward recovery, protein, and a modest surplus.',
  },
] as const;

const activityOptions = [
  {
    value: 'LOW',
    label: 'Low',
    description: 'Mostly sedentary days with light movement.',
  },
  {
    value: 'MODERATE',
    label: 'Moderate',
    description: 'Regular walking or a few active sessions each week.',
  },
  {
    value: 'HIGH',
    label: 'High',
    description: 'Frequent training or highly active days.',
  },
  {
    value: 'VERY_HIGH',
    label: 'Very high',
    description: 'Hard training or physically demanding days most of the week.',
  },
] as const;

/** Web twin of iOS Profile -> AI meal logging. Off means typed meals never reach OpenAI. */
function AiConsentControl() {
  const consent = useSyncExternalStore(subscribeAiConsent, () => readAiConsent(), () => 'undecided' as const);
  const on = consent === 'granted';
  return (
    <div className="app-section text-[0.9375rem] text-slate-600">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block font-semibold text-slate-900">AI meal logging</span>
          <span className="mt-1 block leading-6">
            {on ? 'On. What you type in the logger is sent to OpenAI to identify foods and portions.'
              : consent === 'denied' ? 'Off. Typed meals are not sent to OpenAI. Barcode and nutrition label logging still work.'
                : 'Not set. MacroMesh will ask the first time you describe a meal.'}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-checked={on}
          checked={on}
          onChange={(event) => {
            const next = event.target.checked ? 'granted' : 'denied';
            writeAiConsent(next);
          }}
          className="mt-1 h-5 w-5 shrink-0 accent-[var(--mm-accent)]"
        />
      </label>
    </div>
  );
}

function SaveState({ saving, savedLabel, error }: { saving: boolean; savedLabel: string; error: string | null }) {
  return (
    <p role="status" className={`inline-flex min-h-6 items-center gap-1.5 text-sm ${error && !saving ? 'text-rose-700' : 'mm-secondary'}`}>
      {saving ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {saving ? 'Saving' : (error ?? savedLabel)}
    </p>
  );
}

function SectionLayout({
  title,
  description,
  children,
  badge,
}: {
  title: string;
  description: string;
  children: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="app-page app-screen-narrow flex min-w-0 flex-col gap-7 py-6">
      <header>
        <Link href="/profile" className="mm-link gap-1.5 text-[0.9375rem]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Profile
        </Link>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4">
          <h1 className="mm-title">{title}</h1>
          {badge ?? null}
        </div>
        <p className="mt-1 leading-6 mm-secondary">{description}</p>
      </header>
      {children}
    </div>
  );
}

async function saveProfilePatch(patch: Partial<ProfileSettingsSnapshot>) {
  const response = await fetch('/api/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.error ?? 'We couldn’t save your settings right now. Please try again.');
  }

  return data;
}

export function GoalsSettingsForm({ initial }: { initial: ProfileSettingsSnapshot }) {
  const [goal, setGoal] = useState(initial.goal);
  const [activityLevel, setActivityLevel] = useState(initial.activityLevel);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);

  async function save() {
    setSaving(true);
    setError(null);

    try {
      await saveProfilePatch({ goal, activityLevel });
      setSaved(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'We couldn’t save your settings right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionLayout
      title="Goals"
      description="What you’re working toward, and how much you move."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-section min-w-0">
        <h2 className="mm-headline">Goal</h2>
        <div className="mt-3 grid gap-2.5">
          {goalOptions.map((option) => {
            const active = goal === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setGoal(option.value);
                  setSaved(false);
                }}
                aria-pressed={active}
                className={`rounded-2xl border px-4 py-3.5 text-left ${active ? 'border-[var(--mm-accent)] bg-slate-50' : 'border-slate-200'}`}
              >
                <p className="font-semibold text-slate-950">{option.label}</p>
                <p className="mt-1 text-sm text-slate-600">{option.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="app-section min-w-0">
        <h2 className="mm-headline">How active you are</h2>
        <div className="mt-3 grid gap-2.5">
          {activityOptions.map((option) => {
            const active = activityLevel === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setActivityLevel(option.value);
                  setSaved(false);
                }}
                aria-pressed={active}
                className={`rounded-2xl border px-4 py-3.5 text-left ${active ? 'border-[var(--mm-accent)] bg-slate-50' : 'border-slate-200'}`}
              >
                <p className="font-semibold text-slate-950">{option.label}</p>
                <p className="mt-1 text-sm text-slate-600">{option.description}</p>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? 'Saving...' : 'Save goals'}
          </button>
        </div>
      </section>
    </SectionLayout>
  );
}

export function NutritionTargetsForm({ initial }: { initial: ProfileSettingsSnapshot }) {
  const [dailyCalorieGoal, setDailyCalorieGoal] = useState(initial.dailyCalorieGoal);
  const [proteinGoal, setProteinGoal] = useState(initial.proteinGoal);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);

  async function save() {
    setSaving(true);
    setError(null);

    try {
      await saveProfilePatch({ dailyCalorieGoal, proteinGoal });
      setSaved(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'We couldn’t save your settings right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionLayout
      title="Nutrition targets"
      description="Your calories and protein for each day."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-section min-w-0">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm text-slate-600">
            <span>Daily calorie target</span>
            <input
              type="number"
              value={dailyCalorieGoal}
              onChange={(event) => {
                setDailyCalorieGoal(Number(event.target.value));
                setSaved(false);
              }}
              className="app-input px-4 py-3"
            />
          </label>
          <label className="space-y-2 text-sm text-slate-600">
            <span>Protein target</span>
            <input
              type="number"
              value={proteinGoal}
              onChange={(event) => {
                setProteinGoal(Number(event.target.value));
                setSaved(false);
              }}
              className="app-input px-4 py-3"
            />
          </label>
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? 'Saving...' : 'Save targets'}
          </button>
        </div>
      </section>
    </SectionLayout>
  );
}

export function PreferencesSettingsForm() {
  const [preferences, setPreferences] = useState<PreferencesState>(readStoredPreferences);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);

  async function save() {
    setSaving(true);
    setError(null);

    try {
      window.localStorage.setItem('calorie-compass.preferences', JSON.stringify(preferences));
      window.sessionStorage.removeItem('calorie-compass.default-screen-applied');
      setSaved(true);
    } catch {
      setError('We couldn’t save your preferences right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const badge = useMemo(
    () => <SaveState saving={saving} savedLabel={saved ? 'Saved on this device' : 'Unsaved'} error={error} />,
    [error, saved, saving],
  );

  return (
    <SectionLayout title="Start screen" description="Choose which screen opens first in this browser." badge={badge}>
      <section className="app-section min-w-0">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm text-slate-600">
            <span>Default start screen</span>
            <select
              value={preferences.defaultScreen}
              onChange={(event) => {
                setPreferences((current) => ({ ...current, defaultScreen: event.target.value as PreferencesState['defaultScreen'] }));
                setSaved(false);
              }}
              className="app-select px-4 py-3"
            >
              <option value="dashboard">Today</option>
              <option value="logger">Log Meal</option>
              <option value="history">History</option>
              <option value="insights">Insights</option>
            </select>
          </label>
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </div>
      </section>
    </SectionLayout>
  );
}

export function AccountSettingsForm({ initial, account }: { initial: ProfileSettingsSnapshot; account?: AccountFoundationSnapshot }) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [nutritionPreferences, setNutritionPreferences] = useState(initial.nutritionPreferences ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [guestDeleteOpen, setGuestDeleteOpen] = useState(false);
  const [deletingGuest, setDeletingGuest] = useState(false);
  const [guestDeleteError, setGuestDeleteError] = useState(false);
  const [dataActionNotice, setDataActionNotice] = useState<string | null>(null);

  async function deleteGuestData() {
    setDeletingGuest(true);
    setGuestDeleteError(false);
    try {
      const response = await fetch('/api/account/guest', { method: 'DELETE' });
      if (!response.ok) throw new Error('Guest deletion failed');
      window.location.replace('/onboarding');
    } catch {
      setGuestDeleteError(true);
      setDeletingGuest(false);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);

    try {
      await saveProfilePatch({ name, nutritionPreferences });
      setSaved(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'We couldn’t save your settings right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function exportData() {
    setExporting(true);
    setDataActionNotice(null);

    try {
      const response = await fetch('/api/profile/export');
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload) {
        throw new Error('We couldn’t export your data right now. Please try again.');
      }

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `macromesh-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Safari, including iOS, can drop the download if the URL is revoked in the same tick as the click.
      window.setTimeout(() => window.URL.revokeObjectURL(url), 30_000);
      setDataActionNotice('Export downloaded. It has your profile, meals, favorites and weigh-ins as a JSON file.');
    } catch {
      setDataActionNotice('We couldn’t export your data right now. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  async function resetMealHistory() {
    setResetting(true);
    setDataActionNotice(null);

    try {
      const response = await fetch('/api/profile/reset', { method: 'POST' });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error ?? 'We couldn’t reset your meal history right now. Please try again.');
      }

      setDataActionNotice('Meal history reset. Your profile stayed intact, and the app is ready for a clean logging pass.');
      setResetConfirmOpen(false);
      router.refresh();
    } catch {
      setDataActionNotice('We couldn’t reset your meal history right now. Please try again.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <SectionLayout
      title="Account"
      description="Your name, food preferences, and what MacroMesh does with your data."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-section min-w-0">
        <div className="grid gap-4">
          <label className="space-y-2 text-sm text-slate-600">
            <span>Display name</span>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSaved(false);
              }}
              className="app-input px-4 py-3"
            />
          </label>
          <label className="space-y-2 text-sm text-slate-600">
            <span>Nutrition preferences</span>
            <textarea
              value={nutritionPreferences}
              onChange={(event) => {
                setNutritionPreferences(event.target.value);
                setSaved(false);
              }}
              className="app-textarea min-h-28 px-4 py-3"
              placeholder="Example: high protein, avoid heavy dairy, quick breakfasts on weekdays"
            />
          </label>

          <div className="flex justify-end">
            <button type="button" onClick={save} disabled={saving || saved || !name.trim()} className="app-button-primary inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
              {saving ? 'Saving...' : 'Save account changes'}
            </button>
          </div>

          <div className="app-section">
            <p className="font-semibold text-slate-900">{account?.mode === 'guest' ? 'You’re using a guest profile' : 'You’re signed in'}</p>
            <p className="mt-1 text-[0.9375rem] leading-6 mm-secondary">
              {account?.mode === 'guest'
                ? 'Your meals, favorites and goals are saved to this browser’s session. Clearing cookies can cut off access to them, so export first.'
                : 'Your meals, favorites and goals are saved to your account.'}
            </p>
          </div>

          <nav className="app-section mm-list" aria-label="Related settings">
            <Link href="/onboarding" className="flex min-h-12 items-center justify-between font-medium">
              <span>Revisit onboarding basics</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
            <Link href="/profile/goals" className="flex min-h-12 items-center justify-between font-medium">
              <span>Review goals and activity</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </nav>

          <AiConsentControl />

          <div className="app-section text-[0.9375rem] text-slate-600">
            <p className="font-semibold text-slate-900">Your data</p>
            <p className="mt-2 leading-6">Export gives you a JSON backup. Reset clears logged meals and keeps your profile, goals and preferences. Resetting your history does not delete your account.</p>
            <Link className="mt-2 inline-block underline" href="/privacy#data-collection">What MacroMesh collects and why</Link>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={exportData} disabled={exporting || resetting} className="app-button-secondary inline-flex items-center justify-center gap-2 px-4 py-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60">
              {exporting ? 'Preparing export...' : 'Export meal history'}
            </button>
            <button type="button" onClick={() => setResetConfirmOpen(true)} disabled={resetting || exporting} className="inline-flex items-center min-h-11 justify-center gap-2 rounded-2xl bg-rose-50 px-4 text-sm font-medium text-rose-700 transition disabled:cursor-not-allowed disabled:opacity-60">
              {resetting ? 'Resetting...' : 'Reset meal history'}
            </button>
          </div>

          {account?.mode === 'guest' && (
            <button type="button" onClick={() => { setGuestDeleteError(false); setGuestDeleteOpen(true); }} className="min-h-11 rounded-2xl bg-rose-50 px-4 text-sm font-medium text-rose-700">
              Delete my data
            </button>
          )}
          {dataActionNotice ? (
            <div className={`rounded-2xl px-4 py-3 text-sm ${dataActionNotice.includes('couldn’t') ? 'bg-rose-50 text-rose-700' : 'bg-slate-100'}`}>
              {dataActionNotice}
            </div>
          ) : null}
        </div>
      </section>
      <AppModal
        open={guestDeleteOpen}
        title="Delete your guest data?"
        description="This deletes this guest profile, meals, favorites and weigh-ins. You can start again with a new profile."
        onClose={() => { if (!deletingGuest) setGuestDeleteOpen(false); }}
        footer={<>
          <button type="button" className="app-button-secondary px-4 py-2" disabled={deletingGuest} onClick={() => setGuestDeleteOpen(false)}>Cancel</button>
          <button type="button" className="min-h-11 rounded-2xl bg-rose-600 px-4 py-2 font-semibold text-white disabled:opacity-70" disabled={deletingGuest} onClick={deleteGuestData}>{deletingGuest ? 'Deleting…' : 'Delete my data'}</button>
        </>}
      >
        {guestDeleteError && <p role="alert" className="text-sm text-rose-700">We couldn’t delete your guest data. Try again.</p>}
      </AppModal>
      <AppModal
        open={resetConfirmOpen}
        title="Reset meal history"
        description="This clears logged meals and favorites from your account data. Your profile, goals, and nutrition preferences will stay in place."
        onClose={() => {
          if (!resetting) setResetConfirmOpen(false);
        }}
        footer={
          <>
            <button type="button" onClick={() => setResetConfirmOpen(false)} disabled={resetting} className="app-button-secondary px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-70">
              Cancel
            </button>
            <button type="button" onClick={resetMealHistory} disabled={resetting} className="inline-flex items-center gap-2 min-h-11 rounded-2xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-70">
              {resetting ? 'Resetting...' : 'Reset history'}
            </button>
          </>
        }
      >
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">
          Reset is permanent for saved meal history. Export first if you want a JSON backup.
        </div>
      </AppModal>
    </SectionLayout>
  );
}
