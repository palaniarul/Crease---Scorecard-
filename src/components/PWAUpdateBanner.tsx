import React, { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { usePWAUpdate } from '../hooks/usePWAUpdate';
import { shouldRequireActiveMatchConfirm } from '../utils/pwa';
import { ConfirmModal } from './ConfirmModal';

interface PWAUpdateBannerProps {
  hasActiveMatch: boolean;
}

export const PWAUpdateBanner: React.FC<PWAUpdateBannerProps> = ({ hasActiveMatch }) => {
  const { needRefresh, isDeferred, isUpdating, error, deferUpdate, applyUpdate } = usePWAUpdate();
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!needRefresh || isDeferred) {
    return null;
  }

  const handleApplyClick = () => {
    if (shouldRequireActiveMatchConfirm(hasActiveMatch)) {
      setConfirmOpen(true);
      return;
    }
    void applyUpdate();
  };

  const handleConfirmApply = () => {
    setConfirmOpen(false);
    void applyUpdate();
  };

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="mb-4 rounded-2xl border border-[#0E6B47]/30 dark:border-[#22A06B]/40 bg-white dark:bg-[#131B17] p-3.5 sm:p-4 shadow-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 rounded-lg bg-[#0E6B47]/10 dark:bg-[#22A06B]/15 p-1.5 text-[#0E6B47] dark:text-[#22A06B] shrink-0">
              <RefreshCw className={`w-4 h-4 ${isUpdating ? 'animate-spin' : ''}`} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#111815] dark:text-[#F1F5F3]">
                Update available
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#526059] dark:text-[#8FA098]">
                {hasActiveMatch
                  ? 'A match is in progress. Update later to keep scoring without interruption — your saved match data stays intact.'
                  : 'A newer version of Crease is ready. Reload when convenient to apply it — all saved matches stay intact.'}
              </p>
              {error && (
                <p className="mt-1.5 text-xs font-medium text-[#C02E2E] dark:text-[#F87171]">
                  {error}
                </p>
              )}
              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={handleApplyClick}
                  className="inline-flex items-center justify-center min-h-[36px] px-3.5 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isUpdating ? 'Updating…' : 'Update now'}
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={deferUpdate}
                  className="inline-flex items-center justify-center min-h-[36px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {hasActiveMatch ? 'Update later' : 'Later'}
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={isUpdating}
            onClick={deferUpdate}
            aria-label="Dismiss update notification"
            className="min-h-[32px] min-w-[32px] -mr-1 -mt-1 flex items-center justify-center rounded-lg text-[#526059] dark:text-[#8FA098] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors shrink-0 disabled:opacity-60"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Update during active match?"
        message="Reloading now will apply the latest version of Crease. All balls already saved in local storage will remain safe, and you can resume scoring right after reload."
        confirmLabel="Reload & Update"
        cancelLabel="Keep Scoring"
        busy={isUpdating}
        onConfirm={handleConfirmApply}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
};
