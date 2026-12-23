'use client';

import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Says what was just done, then goes away by itself. `address` replaces the one that carried the note, so a reload doesn't repeat it. */
export function ArrivalToast({ children, address }: { children: string; address?: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Shown after the first render, because a screen reader only announces a status that changes.
    const show = window.setTimeout(() => setVisible(true), 50);
    const hide = window.setTimeout(() => setVisible(false), 3000);
    if (address) window.history.replaceState(null, '', address);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [address]);

  return (
    <div role="status" className="arrival-toast" data-visible={visible}>
      {visible ? (
        <span>
          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
          {children}
        </span>
      ) : null}
    </div>
  );
}
