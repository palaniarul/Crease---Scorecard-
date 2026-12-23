import React from 'react';
import { X } from 'lucide-react';
import type { Player, PlayerCareerStats } from '../types/cricket';

interface PlayerProfileModalProps {
  player: Player | null;
  stats?: PlayerCareerStats;
  onClose: () => void;
}

export const PlayerProfileModal: React.FC<PlayerProfileModalProps> = ({
  player,
  stats,
  onClose,
}) => {
  if (!player) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 shadow-2xl space-y-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              {player.name}
            </h2>
            <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1 capitalize">
              {player.role.replace('-', ' ')} · {player.battingStyle.replace('-', ' ')} bat · {player.bowlingStyle.replace(/-/g, ' ')}
              {player.jerseyNumber !== undefined ? ` · #${player.jerseyNumber}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098]"
            aria-label="Close profile"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!stats || stats.matches === 0 ? (
          <p className="text-sm text-[#526059] dark:text-[#8FA098] py-4">
            No match appearances recorded yet for this player.
          </p>
        ) : (
          <div className="space-y-5">
            <div>
              <h3 className="text-xs font-semibold text-[#526059] dark:text-[#8FA098] mb-2.5">
                Batting Career
              </h3>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { label: 'Runs', val: stats.runs },
                  { label: 'Matches', val: stats.matches },
                  { label: 'Highest', val: `${stats.highestScore}${stats.highestScoreNotOut ? '*' : ''}` },
                  {
                    label: 'Average',
                    val:
                      (stats.dismissals ?? stats.inningsBatted - stats.notOuts) > 0
                        ? stats.average.toFixed(1)
                        : '—',
                  },
                  { label: 'Strike Rate', val: stats.strikeRate.toFixed(1) },
                  { label: '4s / 6s', val: `${stats.fours}/${stats.sixes}` },
                  { label: '30s / 50s', val: `${stats.thirties}/${stats.fifties}` },
                  { label: '100s', val: stats.hundreds },
                  { label: 'Not Outs', val: stats.notOuts },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3"
                  >
                    <div className="font-mono-num text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
                      {item.val}
                    </div>
                    <div className="text-[11px] text-[#526059] dark:text-[#8FA098] mt-0.5">
                      {item.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-[#526059] dark:text-[#8FA098] mb-2.5">
                Bowling &amp; Fielding
              </h3>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { label: 'Wickets', val: stats.wickets },
                  { label: stats.hasMixedOversFormat ? 'Overs (eq.)' : 'Overs', val: stats.oversBowled },
                  { label: 'Best', val: stats.inningsBowled > 0 ? `${stats.bestWickets}-${stats.bestRuns}` : '—' },
                  { label: 'Economy', val: stats.legalBallsBowled > 0 ? stats.economy.toFixed(2) : '—' },
                  { label: 'Bowl Avg', val: stats.wickets > 0 ? stats.bowlingAverage.toFixed(1) : '—' },
                  { label: 'Maidens', val: stats.maidens },
                  { label: 'Catches', val: stats.catches },
                  { label: 'Stumpings', val: stats.stumpings },
                  { label: 'Run Outs', val: stats.runOuts },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3"
                  >
                    <div className="font-mono-num text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
                      {item.val}
                    </div>
                    <div className="text-[11px] text-[#526059] dark:text-[#8FA098] mt-0.5">
                      {item.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
