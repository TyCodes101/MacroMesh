/**
 * Web AI meal-logging consent, kept in the browser like the iOS AppStorage choice.
 * A new version asks again, so a change to what is shared needs a fresh yes.
 */
export const aiConsentStorageKey = 'macromesh.aiConsent';
export const aiConsentVersion = '2026-12-15';

export type AiConsent = 'granted' | 'denied' | 'undecided';

// If persistence is blocked, honor the person's choice for this page.
let pageChoice: AiConsent = 'undecided';

export function readAiConsent(storage: Pick<Storage, 'getItem'> | null = browserStorage()): AiConsent {
  if (pageChoice !== 'undecided') return pageChoice;
  try {
    const stored = JSON.parse(storage?.getItem(aiConsentStorageKey) ?? 'null') as { choice?: unknown; version?: unknown } | null;
    if (stored?.version === aiConsentVersion && (stored.choice === 'granted' || stored.choice === 'denied')) return stored.choice;
  } catch {
    // Unreadable storage counts as not yet asked.
  }
  return 'undecided';
}

const changeEvent = 'macromesh:ai-consent';

export function writeAiConsent(choice: Exclude<AiConsent, 'undecided'>, storage: Pick<Storage, 'setItem'> | null = browserStorage()) {
  try {
    storage?.setItem(aiConsentStorageKey, JSON.stringify({ choice, version: aiConsentVersion, at: new Date().toISOString() }));
    pageChoice = storage ? 'undecided' : choice;
  } catch {
    pageChoice = choice;
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(changeEvent));
}

/** For useSyncExternalStore: re-read on a change in this tab or another. */
export function subscribeAiConsent(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  const sync = (event: StorageEvent) => {
    if (event.key !== null && event.key !== aiConsentStorageKey) return;
    pageChoice = 'undecided';
    onChange();
  };
  window.addEventListener('storage', sync);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener('storage', sync);
  };
}

/** Only a recorded grant enables external AI processing on the server. */
export function aiConsentHeader(consent: AiConsent): Record<string, string> {
  return consent === 'undecided' ? {} : { 'x-macromesh-ai-consent': consent };
}

function browserStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
