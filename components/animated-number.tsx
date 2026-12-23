'use client';

import { useEffect, useRef, useState } from 'react';

const duration = 700;

/**
 * A whole number that counts to its new value when `value` changes, or from `from` when it first appears.
 * Screen readers and people who prefer reduced motion get the final value at once.
 */
export function AnimatedNumber({ value, from = value, className }: { value: number; from?: number; className?: string }) {
  const [shown, setShown] = useState(from);
  const shownRef = useRef(from);

  useEffect(() => {
    const start = shownRef.current;
    const show = (next: number) => {
      shownRef.current = next;
      setShown(next);
    };
    // Without matchMedia (tests, very old browsers) there is nothing to say motion is welcome.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
    let frame = 0;
    let startedAt: number | null = null;
    const step = (now: number) => {
      startedAt ??= now;
      const progress = still ? 1 : Math.min(1, (now - startedAt) / duration);
      show(Math.round(start + (value - start) * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    if (start !== value) frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <span className={className}>
      <span className="sr-only">{value.toLocaleString('en-US')}</span>
      <span aria-hidden="true">{shown.toLocaleString('en-US')}</span>
    </span>
  );
}
