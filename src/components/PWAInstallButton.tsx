import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white font-semibold transition-colors hover:bg-[#0A5739] dark:hover:bg-[#1B8A5B] whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[40px] px-3.5 text-xs' : 'min-h-[44px] px-5 text-sm'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-[#111815] dark:text-[#F1F5F3] font-medium transition-colors hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[40px] px-3.5 text-xs' : 'min-h-[44px] px-4 text-sm'
        }`}
      >
        <Smartphone className="w-4 h-4 shrink-0 text-[#0E6B47] dark:text-[#22A06B]" />
        <span>{isIOS ? 'Install on iOS' : 'Install Guide'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                Install Crease Offline
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520]"
                aria-label="Close install guide"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-[#526059] dark:text-[#8FA098] list-decimal list-inside leading-relaxed">
                <li>Tap the <strong className="text-[#111815] dark:text-[#F1F5F3]">Share</strong> button in Safari.</li>
                <li>Scroll down and tap <strong className="text-[#111815] dark:text-[#F1F5F3]">Add to Home Screen</strong>.</li>
                <li>Tap <strong className="text-[#111815] dark:text-[#F1F5F3]">Add</strong> to launch Crease like a native app, fully offline.</li>
              </ol>
            ) : (
              <p className="mt-4 text-sm text-[#526059] dark:text-[#8FA098] leading-relaxed">
                Open your browser menu and select <strong className="text-[#111815] dark:text-[#F1F5F3]">Install app</strong> or <strong className="text-[#111815] dark:text-[#F1F5F3]">Add to Home Screen</strong>. Once installed, Crease caches all screens and stores every ball locally in IndexedDB so scoring works without internet.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full min-h-[44px] rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white text-sm font-semibold hover:bg-[#0A5739] dark:hover:bg-[#1B8A5B] transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
