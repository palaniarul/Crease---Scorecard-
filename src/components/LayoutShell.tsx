import React from 'react';
import {
  BarChart3,
  Database,
  Home,
  Plus,
  Shield,
  Users,
  WifiOff,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export type AppView =
  | 'dashboard'
  | 'teams'
  | 'players'
  | 'stats'
  | 'data'
  | 'new-match'
  | 'live'
  | 'scorecard';

interface LayoutShellProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onNewMatch: () => void;
  hideBottomNav?: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: Home },
  { id: 'teams', label: 'Teams', icon: Shield },
  { id: 'players', label: 'Players', icon: Users },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
  { id: 'data', label: 'Data', icon: Database },
];

export const LayoutShell: React.FC<LayoutShellProps> = ({
  activeView,
  onNavigate,
  onNewMatch,
  hideBottomNav = false,
  children,
}) => {
  const isOnline = useOnlineStatus();
  const isScoringOrCard = activeView === 'live' || activeView === 'scorecard';

  return (
    <div className="min-h-dvh flex flex-col bg-[#F4F6F5] dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3]">
      {/* Strict 3-zone Top Bar (safe-area inset on outer header, h-12 mobile / h-14 desktop on inner container) */}
      <header className="sticky top-0 z-30 pt-safe border-b border-[#DFE4E1] dark:border-[#23302A] bg-[#FFFFFF]/90 dark:bg-[#131B17]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-12 md:h-14 px-4 md:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark only */}
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="font-display text-2xl font-bold tracking-tight text-[#111815] dark:text-[#F1F5F3] hover:text-[#0E6B47] dark:hover:text-[#22A06B] transition-colors whitespace-nowrap shrink-0"
          >
            Crease
          </button>

          {/* Zone 2: 5 clean single-line navigation links (desktop) */}
          <nav className="hidden md:flex items-center gap-7" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const isActive =
                activeView === item.id ||
                (item.id === 'dashboard' && isScoringOrCard);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-[#0E6B47] dark:text-[#22A06B]'
                      : 'text-[#526059] dark:text-[#8FA098] hover:text-[#111815] dark:hover:text-[#F1F5F3]'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span className="absolute left-0 right-0 -bottom-[17px] h-0.5 bg-[#0E6B47] dark:bg-[#22A06B]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary CTA */}
          <button
            type="button"
            onClick={onNewMatch}
            className="inline-flex items-center gap-1.5 min-h-[36px] md:min-h-[40px] px-3.5 md:px-4 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-xs md:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Match</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 ${
          hideBottomNav ? 'py-3 md:py-5 pb-8' : 'py-5 md:py-8 pb-20 md:pb-12'
        }`}
      >
        {children}
      </main>

      {/* Quiet Desktop Footer */}
      {!hideBottomNav && (
        <footer className="hidden md:block border-t border-[#DFE4E1] dark:border-[#23302A] py-5">
          <div className="max-w-7xl mx-auto px-6 flex items-center justify-between text-xs text-[#526059] dark:text-[#8FA098]">
            <span>Crease Cricket Scorecard</span>
            <span>All data stored locally on this device via IndexedDB · Works offline</span>
          </div>
        </footer>
      )}

      {/* Real Offline Banner (only shown when actually offline) */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-16 md:bottom-5 left-4 z-40 inline-flex items-center gap-2 rounded-xl bg-[#B45309] text-white px-3.5 py-2 text-xs font-medium shadow-lg"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline · Saving locally to device</span>
        </div>
      )}

      {/* Mobile Fixed Bottom Tab Bar (h-14 = 56px; total sticky 48+56=104px < 15% cap) */}
      {!hideBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 pb-safe bg-[#FFFFFF]/95 dark:bg-[#131B17]/95 backdrop-blur-md border-t border-[#DFE4E1] dark:border-[#23302A]"
        >
          <div className="grid grid-cols-5 h-14 items-center">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`flex flex-col items-center justify-center min-h-[44px] h-full gap-0.5 transition-colors ${
                    isActive
                      ? 'text-[#0E6B47] dark:text-[#22A06B]'
                      : 'text-[#526059] dark:text-[#8FA098]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] font-medium leading-none whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
};
