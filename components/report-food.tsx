'use client';

import { useState } from 'react';

const reasons = { wrong_food:'Wrong food', wrong_calories:'Wrong calories', wrong_portion:'Wrong amount', missing_food:'Missing a food', other:'Other' };

export function ReportFood({ mealId, foods }: { mealId:string; foods:string[] }) {
  const [status, setStatus] = useState('idle');
  if (status === 'sent') return <p role="status" className="mt-2 text-sm">Thanks. Your report was sent.</p>;
  return <details className="mt-1 text-sm">
    <summary className="cursor-pointer py-3 mm-secondary">Report a wrong food</summary>
    <form className="grid grid-cols-1 gap-3" onSubmit={async event => {
      event.preventDefault();
      if (status === 'sending') return;
      const input = Object.fromEntries(new FormData(event.currentTarget));
      setStatus('sending');
      try {
        const response = await fetch('/api/food-reports', { method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({ ...input, mealId, platform:'web' }) });
        setStatus(response.ok && (await response.json()).accepted ? 'sent' : 'error');
      } catch { setStatus('error'); }
    }}>
      <select name="food" aria-label="Reported food" className="min-h-11 min-w-0 rounded-xl border px-2 text-base">
        {foods.map((food,i) => <option key={i}>{food}</option>)}
      </select>
      <fieldset className="min-w-0 flex flex-wrap gap-2">
        <legend className="mb-2 font-semibold">What went wrong?</legend>
        {Object.entries(reasons).map(([value,title]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 has-checked:bg-slate-100 has-checked:border-[var(--mm-accent)]">
          <input required type="radio" name="reason" value={value} />{title}
        </label>)}
      </fieldset>
      <label>Add a note (optional)
        <textarea name="note" maxLength={200} className="mt-1 block w-full rounded-xl border p-2 text-base" />
      </label>
      <p className="mm-secondary">Sends this food, how we calculated it and your note. Edit the meal separately to correct it.</p>
      {status === 'error' && <p role="alert">Couldn’t send. Refresh your meal and try again.</p>}
      <button disabled={status === 'sending'} className="app-button-primary min-h-11">{status === 'sending' ? 'Sending…' : 'Send report'}</button>
    </form>
  </details>;
}
