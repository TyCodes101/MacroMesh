'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft } from 'lucide-react';

import { NumberInput } from '@/components/number-input';
import { calorieMinimumNote, goalForAge, isTeenAge, minimumDailyCalorieGoal, minimumTeenCalorieGoal, teenGoalNote } from '@/lib/goal-safety';
import { PRIVACY_POLICY_PATH, SOURCES_PATH, TERMS_PATH } from '@/lib/legal';

const termsAcceptanceKey = 'macromesh.termsAccepted';

type OnboardingInitial = {
  name?: string;
  age?: number | null;
  heightCm?: number | null;
  weightLbs?: number | null;
  goal?: 'LOSE_WEIGHT' | 'MAINTAIN' | 'GAIN_MUSCLE';
  activityLevel?: 'LOW' | 'MODERATE' | 'HIGH' | 'VERY_HIGH';
  dailyCalorieGoal?: number;
  proteinGoal?: number;
  nutritionPreferences?: string | null;
};

const steps = ['Name', 'Goal', 'Targets', 'Basics', 'Start'];

const goalOptions = [
  { value: 'LOSE_WEIGHT', label: 'Lose weight' },
  { value: 'MAINTAIN', label: 'Maintain' },
  { value: 'GAIN_MUSCLE', label: 'Build muscle' },
] as const;

export function OnboardingForm({ initial }: { initial?: OnboardingInitial }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    age: initial?.age ?? 20,
    heightCm: initial?.heightCm ?? 180,
    weightLbs: initial?.weightLbs ?? 182,
    goal: initial?.goal ?? 'LOSE_WEIGHT',
    activityLevel: initial?.activityLevel ?? 'MODERATE',
    dailyCalorieGoal: initial?.dailyCalorieGoal ?? 2300,
    proteinGoal: initial?.proteinGoal ?? 180,
    nutritionPreferences: initial?.nutritionPreferences ?? '',
  });
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each step replaces the last, so move focus to its heading: it gets read out, and Tab continues from there.
  const formRef = useRef<HTMLFormElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    formRef.current?.querySelector('h1')?.focus();
  }, [step]);

  const progress = useMemo(() => ((step + 1) / steps.length) * 100, [step]);

  function goNext() {
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  function goBack() {
    setStep((current) => Math.max(current - 1, 0));
  }

  async function finish() {
    if (!agreed || saving) return;
    try {
      window.localStorage.setItem(termsAcceptanceKey, JSON.stringify({ terms: TERMS_PATH, at: new Date().toISOString() }));
    } catch {
      // Storage unavailable: the checkbox on this screen is still the agreement.
    }
    setSaving(true);
    setError(null);

    try {
      const response = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The name is only a greeting. Left empty, the person stays "Guest", as before sign-up.
        body: JSON.stringify({ ...form, goal: goalForAge(form.goal, form.age), name: form.name.trim() || 'Guest' }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setSaving(false);
        setError(data?.error ?? 'We couldn’t save your profile right now. Please try again.');
        return;
      }

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('calorie-compass.onboarding-complete', 'true');
      }

      router.push('/logger');
      router.refresh();
    } catch {
      setSaving(false);
      setError('We couldn’t save your profile right now. Please try again.');
    }
  }

  return (
    <form
      ref={formRef}
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (step < steps.length - 1) goNext();
        else void finish();
      }}
    >
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          {steps.map((label, index) => (
            <span
              key={label}
              className="h-1 rounded-full transition-colors duration-300 motion-reduce:transition-none"
              style={{ background: index <= step ? 'var(--mm-accent)' : 'var(--border)' }}
            />
          ))}
        </div>

      {step === 0 ? (
        <section>
          <h1 tabIndex={-1}><label htmlFor="onboarding-name" className="mm-title">What should we call you?</label></h1>
          <input
            id="onboarding-name"
            maxLength={100}
            autoComplete="given-name"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            className="app-input mt-4 px-4 py-3"
          />
        </section>
      ) : null}

      {step === 1 ? (
        <section className="space-y-4">
          <h1 tabIndex={-1} className="mm-title">What’s your goal?</h1>
          <div className="grid gap-3">
            {goalOptions.map((option) => {
              const active = form.goal === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setForm((current) => ({ ...current, goal: option.value }))}
                  aria-pressed={active}
                  className="flex min-h-16 items-center justify-between gap-4 rounded-2xl border px-4 py-3.5 text-left transition"
                  style={{ borderColor: active ? 'var(--mm-accent)' : 'var(--border)', background: active ? 'var(--surface-muted)' : 'var(--surface)', boxShadow: active ? 'inset 0 0 0 1px var(--mm-accent)' : 'none' }}
                >
                  <span className="font-semibold text-slate-950">{option.label}</span>
                  <span
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full border"
                    style={{ borderColor: active ? 'var(--mm-accent)' : 'var(--border)', background: active ? 'var(--mm-accent)' : 'transparent', color: 'var(--mm-on-accent)' }}
                    aria-hidden="true"
                  >
                    {active ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="space-y-5">
          <div>
            <h1 tabIndex={-1} className="mm-title">Set your daily targets</h1>
            <p className="mt-2 text-[0.8125rem] leading-5 mm-secondary">
              Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition, or a history of disordered eating.{' '}
              <Link className="underline" href={SOURCES_PATH} target="_blank">Where the numbers come from</Link>
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Daily calorie target</span>
              {form.dailyCalorieGoal < minimumDailyCalorieGoal && (
                <span className="text-sm text-slate-600">{calorieMinimumNote(null)}</span>
              )}
              <NumberInput
                min={1}
                max={20000}
                step={1}
                value={form.dailyCalorieGoal}
                onChange={(value) => setForm((current) => ({ ...current, dailyCalorieGoal: value }))}
                className="app-input mm-numeric px-4 py-3 text-[2rem] font-bold"
              />
            </label>
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Daily protein target (g)</span>
              <NumberInput
                min={1}
                max={1000}
                step={1}
                value={form.proteinGoal}
                onChange={(value) => setForm((current) => ({ ...current, proteinGoal: value }))}
                className="app-input mm-numeric px-4 py-3 text-[2rem] font-bold"
              />
            </label>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="space-y-5">
          <h1 tabIndex={-1} className="mm-title">About you</h1>
          {isTeenAge(form.age) && form.age >= 13 && (form.goal === 'LOSE_WEIGHT' || form.dailyCalorieGoal < minimumTeenCalorieGoal) ? (
            <p role="status" className="text-sm leading-6 text-slate-600">
              {form.goal === 'LOSE_WEIGHT' ? `${teenGoalNote} Your goal will be set to maintain. ` : null}
              {form.dailyCalorieGoal < minimumTeenCalorieGoal ? calorieMinimumNote(form.age) : null}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Age</span>
              <NumberInput min={13} max={120} step={1} value={form.age} onChange={(value) => setForm((current) => ({ ...current, age: value }))} className="app-input px-4 py-3" />
            </label>
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Height (cm)</span>
              <NumberInput min={30} max={300} step={1} value={form.heightCm} onChange={(value) => setForm((current) => ({ ...current, heightCm: value }))} className="app-input px-4 py-3" />
            </label>
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Weight (lb)</span>
              <NumberInput min={50} max={1000} value={form.weightLbs} onChange={(value) => setForm((current) => ({ ...current, weightLbs: value }))} className="app-input px-4 py-3" />
            </label>
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700">
              <span>Activity level, optional</span>
              <select value={form.activityLevel} onChange={(event) => setForm((current) => ({ ...current, activityLevel: event.target.value as typeof form.activityLevel }))} className="app-select px-4 py-3">
                <option value="LOW">Low</option>
                <option value="MODERATE">Moderate</option>
                <option value="HIGH">High</option>
                <option value="VERY_HIGH">Very high</option>
              </select>
            </label>
            <label className="grid content-start gap-2 text-sm font-medium text-slate-700 sm:col-span-2">
              <span>Food preferences, optional</span>
              <textarea
                maxLength={500}
                value={form.nutritionPreferences}
                onChange={(event) => setForm((current) => ({ ...current, nutritionPreferences: event.target.value }))}
                className="app-textarea min-h-28 px-4 py-3"
                placeholder="Example: high protein, lactose-light when possible, usually eat a quick breakfast"
              />
            </label>
          </div>
        </section>
      ) : null}

      {step === 4 ? (
        <section className="space-y-5">
          <h1 tabIndex={-1} className="mm-title">You’re ready to log your first meal</h1>
          <label className="flex items-start gap-3 text-[0.9375rem] leading-6 text-slate-700">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-[var(--mm-accent)]"
            />
            <span>
              I’m 13 or older and agree to the <Link className="underline" href={TERMS_PATH}>Terms of Service</Link> and{' '}
              <Link className="underline" href={PRIVACY_POLICY_PATH}>Privacy Policy</Link>. Estimates are not medical advice.
            </span>
          </label>
        </section>
      ) : null}

      {error ? <p role="alert" className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        {step > 0 ? (
          <button
            type="button"
            onClick={goBack}
            disabled={saving}
            className="app-button-secondary inline-flex min-h-11 w-full items-center justify-center gap-2 px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            <ChevronLeft className="h-4 w-4" />
            Back
          </button>
        ) : <span aria-hidden="true" className="hidden sm:block" />}

        {step < steps.length - 1 ? (
          <button type="submit" className="app-button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold sm:w-auto">
            Continue
          </button>
        ) : (
          <button type="submit" disabled={saving || !agreed} className="app-button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto">
            {saving ? 'Saving…' : 'Start logging'}
          </button>
        )}
      </div>
    </form>
  );
}
