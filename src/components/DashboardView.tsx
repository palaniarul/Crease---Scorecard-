import React, { useState } from 'react';
import {
  ArrowRight,
  Moon,
  Play,
  Plus,
  Sun,
  Trash2,
  Users,
  Shield,
  ClipboardList,
} from 'lucide-react';
import type { Match, Player, Team } from '../types/cricket';
import type { ThemeMode } from '../hooks/useTheme';
import { PWAInstallButton } from './PWAInstallButton';
import { ConfirmModal } from './ConfirmModal';
import { loadSampleClubData } from '../db/seed';
import { db } from '../db/database';

interface DashboardViewProps {
  matches: Match[];
  teams: Team[];
  players: Player[];
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNewMatch: () => void;
  onResumeMatch: (matchId: string) => void;
  onViewScorecard: (matchId: string) => void;
  onNavigate: (view: 'teams' | 'players' | 'stats' | 'data') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  matches,
  teams,
  players,
  theme,
  onToggleTheme,
  onNewMatch,
  onResumeMatch,
  onViewScorecard,
  onNavigate,
}) => {
  const [loadingSample, setLoadingSample] = useState(false);
  const [matchToDelete, setMatchToDelete] = useState<Match | null>(null);

  const liveMatches = matches.filter((m) => m.status === 'live' || m.status === 'innings-break');
  const recentMatches = [...matches].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
  const completedCount = matches.filter((m) => m.status === 'completed').length;

  const handleLoadSample = async () => {
    setLoadingSample(true);
    try {
      await loadSampleClubData();
    } finally {
      setLoadingSample(false);
    }
  };

  const handleDeleteMatch = async () => {
    if (!matchToDelete) return;
    await db.transaction('rw', [db.matches, db.deliveries], async () => {
      await db.deliveries.where('matchId').equals(matchToDelete.id).delete();
      await db.matches.delete(matchToDelete.id);
    });
    setMatchToDelete(null);
  };

  return (
    <div className="space-y-6 md:space-y-8">
      {/* Compact Welcome & Utility Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight leading-none text-[#111815] dark:text-[#F1F5F3]">
            Match Center
          </h1>
          <p className="mt-2 text-sm text-[#526059] dark:text-[#8FA098]">
            {matches.length} {matches.length === 1 ? 'match' : 'matches'} · {teams.length} {teams.length === 1 ? 'team' : 'teams'} · {players.length} {players.length === 1 ? 'player' : 'players'} · Saved locally
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors whitespace-nowrap"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <PWAInstallButton compact />
        </div>
      </div>

      {/* Primary Live Match Anchor (only if matches are in progress) */}
      {liveMatches.length > 0 && (
        <section className="space-y-3" aria-label="In progress matches">
          <h2 className="text-xs font-semibold tracking-wide text-[#0E6B47] dark:text-[#22A06B]">
            In Progress
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {liveMatches.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl bg-[#10201A] dark:bg-[#131B17] border border-[#1E3B2F] dark:border-[#2B463B] p-5 text-white flex flex-col justify-between gap-5"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 text-xs text-[#9CC4B1]">
                    <span className="truncate">{m.title} · {m.config.oversPerInnings} ov · {m.mode === 'casual' ? 'Casual' : 'Team'}</span>
                    <span className="shrink-0 font-semibold text-[#5EE3A4]">
                      {m.status === 'innings-break' ? 'Innings Break' : `Innings ${m.currentInningsNumber}`}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="font-semibold text-base text-[#E6F2EC] truncate">
                        {m.summary?.innings1?.sideName || m.sideA.name}
                      </span>
                      <span className="font-mono-num text-xl font-bold text-white whitespace-nowrap">
                        {m.summary?.innings1
                          ? `${m.summary.innings1.runs}/${m.summary.innings1.wickets}`
                          : '0/0'}
                        <span className="ml-1.5 text-xs font-normal text-[#9CC4B1]">
                          ({m.summary?.innings1?.overs || '0.0'})
                        </span>
                      </span>
                    </div>

                    {m.summary?.innings2 ? (
                      <div className="flex items-baseline justify-between gap-4">
                        <span className="font-semibold text-base text-[#E6F2EC] truncate">
                          {m.summary.innings2.sideName}
                        </span>
                        <span className="font-mono-num text-xl font-bold text-white whitespace-nowrap">
                          {m.summary.innings2.runs}/{m.summary.innings2.wickets}
                          <span className="ml-1.5 text-xs font-normal text-[#9CC4B1]">
                            ({m.summary.innings2.overs})
                          </span>
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-baseline justify-between gap-4 text-sm text-[#9CC4B1]">
                        <span>{m.battingFirstSideId === m.sideA.id ? m.sideB.name : m.sideA.name}</span>
                        <span>Yet to bat</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => onResumeMatch(m.id)}
                    className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-[#22A06B] hover:bg-[#1B8A5B] text-white text-sm font-semibold transition-colors"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{m.status === 'innings-break' ? 'Start 2nd Innings' : 'Resume Scoring'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewScorecard(m.id)}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    Scorecard
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Action Cards Grid (Full width 4-col on desktop) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4" aria-label="Quick overview">
        <button
          type="button"
          onClick={onNewMatch}
          className="text-left rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 md:p-5 hover:border-[#0E6B47] dark:hover:border-[#22A06B] transition-colors flex flex-col justify-between min-h-[112px]"
        >
          <Plus className="w-5 h-5 text-[#0E6B47] dark:text-[#22A06B]" />
          <div className="mt-4">
            <div className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Start Match
            </div>
            <div className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Team vs team or casual
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('teams')}
          className="text-left rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 md:p-5 hover:border-[#0E6B47] dark:hover:border-[#22A06B] transition-colors flex flex-col justify-between min-h-[112px]"
        >
          <Shield className="w-5 h-5 text-[#526059] dark:text-[#8FA098]" />
          <div className="mt-4">
            <div className="font-mono-num text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              {teams.length}
            </div>
            <div className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Teams & squads
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('players')}
          className="text-left rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 md:p-5 hover:border-[#0E6B47] dark:hover:border-[#22A06B] transition-colors flex flex-col justify-between min-h-[112px]"
        >
          <Users className="w-5 h-5 text-[#526059] dark:text-[#8FA098]" />
          <div className="mt-4">
            <div className="font-mono-num text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              {players.length}
            </div>
            <div className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Registered players
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('stats')}
          className="text-left rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 md:p-5 hover:border-[#0E6B47] dark:hover:border-[#22A06B] transition-colors flex flex-col justify-between min-h-[112px]"
        >
          <ClipboardList className="w-5 h-5 text-[#526059] dark:text-[#8FA098]" />
          <div className="mt-4">
            <div className="font-mono-num text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              {completedCount}
            </div>
            <div className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Completed matches
            </div>
          </div>
        </button>
      </section>

      {/* First-time Onboarding Empty State */}
      {matches.length === 0 && players.length === 0 && (
        <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 md:p-10 text-center max-w-2xl mx-auto">
          <h2 className="font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3]">
            Ready for the First Ball
          </h2>
          <p className="mt-2 text-sm text-[#526059] dark:text-[#8FA098] max-w-md mx-auto leading-relaxed">
            Set up your own players and teams, jump straight into a casual game with flexible player counts, or load two sample squads to test the scoreboard.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={onNewMatch}
              className="w-full sm:w-auto min-h-[44px] px-6 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-sm font-semibold transition-colors"
            >
              Create First Match
            </button>
            <button
              type="button"
              onClick={handleLoadSample}
              disabled={loadingSample}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors disabled:opacity-50"
            >
              {loadingSample ? 'Loading...' : 'Load Sample Teams & Match'}
            </button>
          </div>
        </section>
      )}

      {/* Recent Matches List */}
      {recentMatches.length > 0 && (
        <section className="space-y-3" aria-label="Recent matches">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Recent Matches
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('stats')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0E6B47] dark:text-[#22A06B] hover:underline whitespace-nowrap"
            >
              <span>All history & stats</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-hidden">
            {recentMatches.map((m) => (
              <div
                key={m.id}
                className="p-4 md:px-5 hover:bg-[#F8FAF9] dark:hover:bg-[#17211C] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() =>
                    m.status === 'live' || m.status === 'innings-break'
                      ? onResumeMatch(m.id)
                      : onViewScorecard(m.id)
                  }
                  className="flex-1 text-left min-w-0"
                >
                  <div className="flex items-center gap-2 text-xs text-[#526059] dark:text-[#8FA098] flex-wrap">
                    <span className="font-medium text-[#111815] dark:text-[#F1F5F3] truncate">
                      {m.title}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{m.date}</span>
                    <span aria-hidden="true">·</span>
                    <span>{m.config.oversPerInnings} ov</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        m.status === 'completed'
                          ? 'text-[#0E6B47] dark:text-[#22A06B] font-medium'
                          : m.status === 'live' || m.status === 'innings-break'
                          ? 'text-[#B45309] dark:text-[#F59E0B] font-medium'
                          : ''
                      }
                    >
                      {m.status === 'completed'
                        ? 'Completed'
                        : m.status === 'innings-break'
                        ? 'Innings Break'
                        : m.status === 'abandoned'
                        ? 'Abandoned'
                        : 'Live'}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-6 max-w-xl">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate text-[#111815] dark:text-[#F1F5F3]">
                        {m.summary?.innings1?.sideName || m.sideA.name}
                      </span>
                      <span className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3] whitespace-nowrap">
                        {m.summary?.innings1
                          ? `${m.summary.innings1.runs}/${m.summary.innings1.wickets} (${m.summary.innings1.overs})`
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate text-[#111815] dark:text-[#F1F5F3]">
                        {m.summary?.innings2?.sideName ||
                          (m.battingFirstSideId === m.sideA.id ? m.sideB.name : m.sideA.name)}
                      </span>
                      <span className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3] whitespace-nowrap">
                        {m.summary?.innings2
                          ? `${m.summary.innings2.runs}/${m.summary.innings2.wickets} (${m.summary.innings2.overs})`
                          : 'Yet to bat'}
                      </span>
                    </div>
                  </div>

                  {m.result && (
                    <div className="mt-1.5 text-xs font-medium text-[#0E6B47] dark:text-[#22A06B]">
                      {m.result.summary}
                    </div>
                  )}
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onViewScorecard(m.id)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1E2A24] transition-colors whitespace-nowrap"
                  >
                    Scorecard
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchToDelete(m)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:text-[#C02E2E] dark:hover:text-[#EF5350] hover:bg-[#C02E2E]/10 transition-colors"
                    aria-label={`Delete ${m.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <ConfirmModal
        open={Boolean(matchToDelete)}
        title="Delete match?"
        message={`This will permanently remove "${matchToDelete?.title || ''}" and all of its ball-by-ball records from this device.`}
        confirmLabel="Delete Match"
        destructive
        onConfirm={handleDeleteMatch}
        onCancel={() => setMatchToDelete(null)}
      />
    </div>
  );
};
