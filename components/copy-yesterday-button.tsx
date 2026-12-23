'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Copy, LoaderCircle } from 'lucide-react';

import { AppModal } from '@/components/app-modal';
import { appFetch, connectionCopy } from '@/lib/client-request';

type CopyYesterdayButtonProps = {
  disabled?: boolean;
};

export function CopyYesterdayButton({ disabled }: CopyYesterdayButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  function openConfirmation() {
    if (disabled || loading) return;
    setMessage(null);
    setConfirmOpen(true);
  }

  async function handleCopy() {
    if (disabled || loading) return;
    setLoading(true);
    setMessage(null);

    try {
      const response = await appFetch('/api/meals/copy-yesterday', { method: 'POST' });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setMessage(data?.reason === 'localOnly' ? 'Copying isn’t available right now.'
          : data?.error ?? 'We couldn’t copy yesterday right now.');
        setLoading(false);
        return;
      }

      if (!data?.copied) {
        setMessage(
          data?.reason === 'empty'
            ? 'No meals to copy from yesterday.'
            : data?.reason === 'alreadyHasMeals'
              ? 'You already logged meals today, so nothing was copied.'
              : 'Nothing copied.',
        );
        setLoading(false);
        return;
      }

      setMessage(`Copied ${data.mealCount} meal${data.mealCount === 1 ? '' : 's'} from yesterday.`);
      setConfirmOpen(false);
      router.refresh();
      setLoading(false);
    } catch (error) {
      setMessage(connectionCopy(error, 'We couldn’t copy yesterday right now.'));
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={openConfirmation}
        disabled={disabled || loading}
        className="app-button-secondary inline-flex items-center justify-center gap-2 px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-70"
      >
        {loading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        Copy yesterday
      </button>
      {message && !confirmOpen ? <p role="status" className="text-sm mm-secondary">{message}</p> : null}
      <AppModal
        open={confirmOpen}
        title="Copy yesterday’s meals to today?"
        onClose={() => {
          if (!loading) setConfirmOpen(false);
        }}
        footer={
          <>
            <button type="button" onClick={() => setConfirmOpen(false)} disabled={loading} className="app-button-secondary px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-70">
              Cancel
            </button>
            <button type="button" onClick={handleCopy} disabled={loading} className="app-button-primary inline-flex items-center gap-2 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-70">
              {loading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {loading ? 'Copying…' : 'Copy meals'}
            </button>
          </>
        }
      >
        {message ? <p role="alert" className="text-sm text-rose-700">{message}</p> : null}
      </AppModal>
    </div>
  );
}

