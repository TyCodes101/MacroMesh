'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, CheckCircle2, ChevronRight, LoaderCircle } from 'lucide-react';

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
    <div className="rounded-[24px] border border-slate-200 bg-white p-4 text-sm text-slate-600">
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
  if (saving) {
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
        Saving
      </div>
    );
  }

  if (error) {
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">
        {error}
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
      <CheckCircle2 className="h-3.5 w-3.5" />
      {savedLabel}
    </div>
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
    <div className="app-page app-screen-narrow flex min-w-0 flex-col gap-6 py-6">
      <section className="app-card min-w-0 rounded-[32px] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <Link href="/profile" className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 transition hover:text-slate-700">
              <ArrowLeft className="h-4 w-4" />
              Back to profile
            </Link>
            <p className="app-section-label mt-4">Settings</p>
            <h1 className="mt-2 text-3xl font-semibold text-slate-950">{title}</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">{description}</p>
          </div>
          {badge ?? null}
        </div>
      </section>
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
      description="Keep the app’s guidance aligned with what matters most right now, without reopening the full onboarding flow."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-card min-w-0 rounded-[32px] p-6">
        <p className="app-section-label">Primary goal</p>
        <div className="mt-5 grid gap-3">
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
                className={`rounded-[24px] border px-5 py-4 text-left transition active:scale-[0.99] ${active ? 'border-teal-300 bg-teal-50 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300'}`}
              >
                <p className="font-semibold text-slate-950">{option.label}</p>
                <p className="mt-1 text-sm text-slate-600">{option.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="app-card min-w-0 rounded-[32px] p-6">
        <p className="app-section-label">Daily activity pace</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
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
                className={`rounded-[24px] border px-5 py-4 text-left transition active:scale-[0.99] ${active ? 'border-sky-300 bg-sky-50 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300'}`}
              >
                <p className="font-semibold text-slate-950">{option.label}</p>
                <p className="mt-1 text-sm text-slate-600">{option.description}</p>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 rounded-[18px] px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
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
      description="Make your calorie and protein targets easy to tune as your schedule, appetite, or training changes."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-card min-w-0 rounded-[32px] p-6">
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

        <div className="mt-5 rounded-[24px] border border-slate-200 bg-slate-50/80 p-4 text-sm text-slate-600">
          Keep targets realistic. A trustworthy app feels better when the numbers are maintainable, not aspirational noise.
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 rounded-[18px] px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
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
      <section className="app-card min-w-0 rounded-[32px] p-6">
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
              <option value="dashboard">Dashboard</option>
              <option value="logger">Log Meal</option>
              <option value="history">History</option>
              <option value="insights">Insights</option>
            </select>
          </label>
        </div>

        <div className="mt-5 rounded-[24px] border border-sky-100 bg-sky-50/70 p-4 text-sm text-slate-600">
          This choice is saved in this browser only.
        </div>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={save} disabled={saving || saved} className="app-button-primary inline-flex items-center justify-center gap-2 rounded-[18px] px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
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
      description="Keep your display name, nutrition preferences, and data controls tidy without cluttering this area with settings you do not need every day."
      badge={<SaveState saving={saving} savedLabel={saved ? 'Saved' : 'Unsaved'} error={error} />}
    >
      <section className="app-card min-w-0 rounded-[32px] p-6">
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[24px] border border-slate-200 bg-slate-50/80 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Profile status</p>
              <p className="mt-3 text-base font-semibold text-slate-950">{account?.title ?? 'Ready for everyday use'}</p>
              <p className="mt-2 text-sm leading-6 text-slate-600">{account?.description ?? 'Your name and nutrition preferences feed the live dashboard, logger, and history flows across the app.'}</p>
            </div>
            <div className="rounded-[24px] border border-slate-200 bg-slate-50/80 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Persistence</p>
              <p className="mt-3 text-base font-semibold text-slate-950">{account?.persistenceLabel ?? 'Meal data saves live'}</p>
              <p className="mt-2 text-sm leading-6 text-slate-600">Your meal history, favorites, and profile values continue to save through the live database-backed flow.</p>
            </div>
          </div>

          {account ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {account.providers.map((provider) => (
                <div key={provider.id} className="rounded-[24px] border border-slate-200 bg-white p-4">
                  <p className="text-sm font-semibold text-slate-950">{provider.label}</p>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{provider.detail}</p>
                  <p className="mt-3 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">{provider.status === 'planned' ? 'planned provider architecture' : provider.status}</p>
                </div>
              ))}
            </div>
          ) : null}

          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Link href="/onboarding" className="app-button-secondary inline-flex items-center justify-between rounded-[20px] px-4 py-4 text-sm font-medium transition hover:border-teal-200 hover:text-teal-700">
              <span>Revisit onboarding basics</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
            <Link href="/profile/goals" className="app-button-secondary inline-flex items-center justify-between rounded-[20px] px-4 py-4 text-sm font-medium transition hover:border-teal-200 hover:text-teal-700">
              <span>Review goals and activity</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-4 flex justify-end">
            <button type="button" onClick={save} disabled={saving || saved || !name.trim()} className="app-button-primary inline-flex items-center justify-center gap-2 rounded-[18px] px-5 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60">
              {saving ? 'Saving...' : 'Save account changes'}
            </button>
          </div>

          <AiConsentControl />

          <div className="rounded-[24px] border border-slate-200 bg-slate-50/80 p-4 text-sm text-slate-600">
            <p className="font-semibold text-slate-900">Privacy and data note</p>
            <p className="mt-2 leading-6">Export gives you a JSON backup. Reset clears logged meals and keeps your profile, goals and preferences. Resetting your history does not delete your account.</p>
            <Link className="mt-2 inline-block underline" href="/privacy#data-collection">What MacroMesh collects and why</Link>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={exportData} disabled={exporting || resetting} className="app-button-secondary inline-flex items-center justify-center gap-2 rounded-[20px] px-4 py-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60">
              {exporting ? 'Preparing export...' : 'Export meal history'}
            </button>
            <button type="button" onClick={() => setResetConfirmOpen(true)} disabled={resetting || exporting} className="inline-flex items-center justify-center gap-2 rounded-[20px] border border-rose-200 bg-rose-50 px-4 py-4 text-sm font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60">
              {resetting ? 'Resetting...' : 'Reset meal history'}
            </button>
          </div>

          {account?.mode === 'guest' && (
            <button type="button" onClick={() => { setGuestDeleteError(false); setGuestDeleteOpen(true); }} className="min-h-11 rounded-[20px] border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
              Delete my data
            </button>
          )}
          {dataActionNotice ? (
            <div className={`rounded-[20px] border px-4 py-3 text-sm ${dataActionNotice.includes('couldn’t') ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-sky-200 bg-sky-50 text-sky-800'}`}>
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
          <button type="button" className="rounded-full bg-rose-600 px-4 py-2 font-semibold text-white disabled:opacity-70" disabled={deletingGuest} onClick={deleteGuestData}>{deletingGuest ? 'Deleting…' : 'Delete my data'}</button>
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
            <button type="button" onClick={resetMealHistory} disabled={resetting} className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-70">
              {resetting ? 'Resetting...' : 'Reset history'}
            </button>
          </>
        }
      >
        <div className="rounded-[20px] border border-rose-100 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">
          Reset is permanent for saved meal history. Export first if you want a JSON backup.
        </div>
      </AppModal>
    </SectionLayout>
  );
}
