'use client';

import { useEffect } from 'react';

/** Wakes the chat's server while the person is still typing, so the first reply doesn't wait for it to start. */
export function WakeChat() {
  useEffect(() => {
    void fetch('/api/meal-assistant').catch(() => {});
  }, []);
  return null;
}
