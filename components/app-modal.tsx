'use client';

import { type ReactNode, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

type AppModalProps = {
  open: boolean;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
};

export function AppModal({ open, title, description, children, footer, onClose }: AppModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previouslyFocused = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
        return;
      }
      // What opened this was deleted, so the keyboard continues from the page's title.
      const title = document.querySelector('h1');
      title?.setAttribute('tabindex', '-1');
      title?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
        ref={dialogRef}
        onCancel={(event) => { event.preventDefault(); onClose(); }}
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className="app-dialog fixed inset-x-0 bottom-4 top-auto mx-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-md rounded-2xl bg-[var(--background)] p-5 text-slate-950 backdrop:bg-black/45 sm:inset-y-0 sm:my-auto"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-bold text-slate-950">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-2 text-sm leading-6 mm-secondary">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-3 -mt-2 inline-grid h-11 w-11 shrink-0 place-items-center rounded-full mm-secondary"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {children ? <div className="mt-4">{children}</div> : null}
        {/* Stays in view when the text is taller than the screen, so the choices are never hidden below it. */}
        {footer ? <div className="sticky -bottom-5 -mx-5 -mb-5 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--background)] px-5 pb-5 pt-3">{footer}</div> : null}
    </dialog>
  );
}
