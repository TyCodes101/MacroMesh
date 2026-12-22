'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ArrowRight, Check, ChevronLeft } from 'lucide-react';

import { PRIVACY_POLICY_PATH, TERMS_PATH } from '@/lib/legal';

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

const steps = ['Welcome', 'Goal', 'Targets', 'Basics', 'Start'];

const goalOptions = [
  { value: 'LOSE_WEIGHT', label: 'Lose weight', description: 'Stay in a comfortable calorie deficit and keep protein high.' },
  { value: 'MAINTAIN', label: 'Maintain', description: 'Keep your intake steady and consistent day to day.' },
  { value: 'GAIN_MUSCLE', label: 'Build muscle', description: 'Focus on protein and a steady calorie surplus.' },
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

  const progress = useMemo(() => ((step + 1) / steps.length) * 100, [step]);

  function goNext() {
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  function goBack() {
    setStep((current) => Math.max(current - 1, 0));
  }

  async function finish() {
    if (!agreed) return;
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
        body: JSON.stringify(form),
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
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center justify-between text-[0.8125rem] font-medium mm-secondary">
          <span>Step {step + 1} of {steps.length}</span>
          <span>{steps[step]}</span>
        </div>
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
              style={{ background: index <= step ? 'var(--mm-accent)' : 'rgba(120, 120, 128, 0.2)' }}
            />
          ))}
        </div>
      </div>

      {step === 0 ? (
        <section className="space-y-6">
          <div className="space-y-2">
            <h2 className="text-[1.375rem] font-bold tracking-[-0.02em] text-slate-950">Log meals by describing them</h2>
            <p className="max-w-xl text-[0.9375rem] leading-6 mm-secondary">
              Restaurant meals, brands and partial servings all work. You check every food before it counts toward your day.
            </p>
          </div>
          <ul className="grid gap-2.5 sm:grid-cols-3">
            {['Check before you save', 'See where numbers come from', 'Repeat a meal without retyping'].map((item) => (
              <li key={item} className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full" style={{ background: 'var(--mm-accent)', color: 'var(--mm-on-accent)' }} aria-hidden="true">
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
                {item}
              </li>
            ))}
          </ul>
          <label className="block space-y-2 text-sm font-medium text-slate-700">
            <span>What should we call you?</span>
            <input
              value={form.name}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
              className="app-input px-4 py-3"
            />
          </label>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="space-y-4">
          <div>
            <h2 className="text-[1.375rem] font-bold tracking-[-0.02em] text-slate-950">What feels most important right now?</h2>
            <p className="mt-1.5 text-[0.9375rem] leading-6 mm-secondary">Pick the goal that best matches how you want the app to guide your day.</p>
          </div>
          <div className="grid gap-3">
            {goalOptions.map((option) => {
              const active = form.goal === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setForm((current) => ({ ...current, goal: option.value }))}
                  aria-pressed={active}
                  className="flex min-h-16 items-center justify-between gap-4 rounded-[16px] border px-4 py-3.5 text-left transition"
                  style={{ borderColor: active ? 'var(--mm-accent)' : 'var(--border)', background: active ? 'var(--surface-muted)' : 'var(--surface)', boxShadow: active ? 'inset 0 0 0 1px var(--mm-accent)' : 'none' }}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-950">{option.label}</span>
                    <span className="mt-0.5 block text-sm mm-secondary">{option.description}</span>
                  </span>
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
            <h2 className="text-[1.375rem] font-bold tracking-[-0.02em] text-slate-950">Set your daily targets</h2>
            <p className="mt-1.5 text-[0.9375rem] leading-6 mm-secondary">Change these anytime in Profile.</p>
            <p className="mt-2 text-[0.8125rem] leading-5 mm-secondary">
              Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition, or a history of disordered eating.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Daily calorie target</span>
              {form.dailyCalorieGoal < 1200 && (
                <span className="text-sm text-slate-600">MacroMesh uses a minimum goal of 1,200 calories.</span>
              )}
              <input
                type="number"
                value={form.dailyCalorieGoal}
                onChange={(event) => setForm((current) => ({ ...current, dailyCalorieGoal: Number(event.target.value) }))}
                className="app-input mm-numeric px-4 py-3 text-[2rem] font-extrabold"
              />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Protein target</span>
              <input
                type="number"
                value={form.proteinGoal}
                onChange={(event) => setForm((current) => ({ ...current, proteinGoal: Number(event.target.value) }))}
                className="app-input mm-numeric px-4 py-3 text-[2rem] font-extrabold"
                style={{ color: 'var(--mm-protein)' }}
              />
            </label>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="space-y-5">
          <div>
            <h2 className="text-[1.375rem] font-bold tracking-[-0.02em] text-slate-950">Add the basics</h2>
            <p className="mt-1.5 text-[0.9375rem] leading-6 mm-secondary">Change these anytime in Profile.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Age</span>
              <input type="number" min={13} max={120} value={form.age} onChange={(event) => setForm((current) => ({ ...current, age: Number(event.target.value) }))} className="app-input px-4 py-3" />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Height (cm)</span>
              <input type="number" value={form.heightCm} onChange={(event) => setForm((current) => ({ ...current, heightCm: Number(event.target.value) }))} className="app-input px-4 py-3" />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Weight (lb)</span>
              <input type="number" value={form.weightLbs} onChange={(event) => setForm((current) => ({ ...current, weightLbs: Number(event.target.value) }))} className="app-input px-4 py-3" />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700">
              <span>Activity level, optional</span>
              <select value={form.activityLevel} onChange={(event) => setForm((current) => ({ ...current, activityLevel: event.target.value as typeof form.activityLevel }))} className="app-select px-4 py-3">
                <option value="LOW">Low</option>
                <option value="MODERATE">Moderate</option>
                <option value="HIGH">High</option>
                <option value="VERY_HIGH">Very high</option>
              </select>
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700 sm:col-span-2">
              <span>Nutrition preferences, optional</span>
              <textarea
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
          <div>
            <h2 className="text-[1.375rem] font-bold tracking-[-0.02em] text-slate-950">You’re ready to log your first meal</h2>
            <p className="mt-1.5 text-[0.9375rem] leading-6 mm-secondary">
              Next, just talk naturally. Try “half a Chipotle bowl and a Fairlife shake,” then adjust portions or save it as a favorite. You’ll always get a review step before anything saves.
            </p>
          </div>
          <div className="rounded-[16px] p-4 text-sm mm-secondary" style={{ background: 'var(--surface-muted)' }}>
            <p><span className="font-medium text-slate-900">Goal:</span> {goalOptions.find((option) => option.value === form.goal)?.label}</p>
            <p className="mt-1"><span className="font-medium text-slate-900">Targets:</span> {Math.max(1200, form.dailyCalorieGoal)} calories, {form.proteinGoal}g protein</p>
            {form.nutritionPreferences.trim() ? (
              <p className="mt-1"><span className="font-medium text-slate-900">Preferences:</span> {form.nutritionPreferences.trim()}</p>
            ) : null}
          </div>
          <label className="flex items-start gap-3 rounded-[16px] border border-slate-200 p-4 text-sm leading-6 text-slate-700">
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
          <div className="flex flex-col gap-2.5" aria-label="Example conversation">
            <div className="ml-auto max-w-[85%] rounded-[18px] px-4 py-3 text-sm" style={{ background: 'var(--mm-accent)', color: 'var(--mm-on-accent)' }}>
              half a Chipotle bowl and a Fairlife shake
            </div>
            <div className="max-w-[92%] rounded-[18px] px-4 py-3 text-sm leading-6 text-slate-800" style={{ background: 'var(--surface-muted)' }}>
              Got it. I’ll keep the partial serving and branded shake separate, then show calories, macros, verification, and sources before saving.
            </div>
          </div>
        </section>
      ) : null}

      {error ? <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null}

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
          <button type="button" onClick={goNext} className="app-button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold sm:w-auto">
            Continue
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button type="button" onClick={finish} disabled={saving || !agreed} className="app-button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto">
            {saving ? 'Saving...' : 'Start logging'}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
