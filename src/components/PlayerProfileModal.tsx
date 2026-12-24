import React, { useMemo } from 'react';
import { X } from 'lucide-react';
import type {
  ExcludedCareerMatch,
  Match,
  Player,
  PlayerCareerStats,
  PlayerTeamStats,
} from '../types/cricket';

interface PlayerProfileModalProps {
  player: Player | null;
  stats?: PlayerCareerStats;
  teamStats?: Map<string, PlayerTeamStats>;
  matches?: Match[];
  excludedMatches?: ExcludedCareerMatch[];
  onClose: () => void;
}

interface TeamSideMeta {
  isCasual: boolean;
  latestDate?: string;
  latestUpdatedAt: number;
}

const EMPTY_MATCHES: Match[] = [];
const EMPTY_EXCLUDED_MATCHES: ExcludedCareerMatch[] = [];

export const PlayerProfileModal: React.FC<PlayerProfileModalProps> = ({
  player,
  stats,
  teamStats,
  matches = EMPTY_MATCHES,
  excludedMatches = EMPTY_EXCLUDED_MATCHES,
  onClose,
}) => {
  const teamRows = useMemo(() => {
    if (!teamStats || teamStats.size === 0) return [];

    const excludedIds = new Set(excludedMatches.map((em) => em.matchId));
    const sideMetaMap = new Map<string, TeamSideMeta>();

    for (const m of matches) {
      if (excludedIds.has(m.id)) continue;
      for (const side of [m.sideA, m.sideB]) {
        const prev = sideMetaMap.get(side.id);
        const isCasual = m.mode === 'casual';
        if (!prev) {
          sideMetaMap.set(side.id, {
            isCasual,
            latestDate: m.date || undefined,
            latestUpdatedAt: m.updatedAt,
          });
          continue;
        }
        const prevDate = prev.latestDate || '';
        const nextDate = m.date || '';
        if (nextDate > prevDate || (nextDate === prevDate && m.updatedAt > prev.latestUpdatedAt)) {
          sideMetaMap.set(side.id, {
            isCasual: prev.isCasual || isCasual,
            latestDate: m.date || prev.latestDate,
            latestUpdatedAt: m.updatedAt,
          });
        } else if (isCasual && !prev.isCasual) {
          sideMetaMap.set(side.id, { ...prev, isCasual: true });
        }
      }
    }

    return Array.from(teamStats.values())
      .map((entry) => {
        const meta = sideMetaMap.get(entry.sideId);
        return {
          entry,
          isCasual: meta?.isCasual ?? false,
          latestDate: meta?.latestDate,
        };
      })
      .sort((a, b) => {
        if (b.entry.matches !== a.entry.matches) return b.entry.matches - a.entry.matches;
        if (b.entry.runs !== a.entry.runs) return b.entry.runs - a.entry.runs;
        if (b.entry.wickets !== a.entry.wickets) return b.entry.wickets - a.entry.wickets;
        const dateCmp = (b.latestDate || '').localeCompare(a.latestDate || '');
        if (dateCmp !== 0) return dateCmp;
        return a.entry.sideId.localeCompare(b.entry.sideId);
      });
  }, [teamStats, matches, excludedMatches]);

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

            {teamRows.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-[#526059] dark:text-[#8FA098] mb-2.5">
                  By Team / Side
                </h3>
                <div className="space-y-2.5">
                  {teamRows.map(({ entry, isCasual, latestDate }) => {
                    const dismissals = entry.dismissals ?? entry.inningsBatted - entry.notOuts;
                    const batAvg = dismissals > 0 ? entry.average.toFixed(1) : '—';
                    const hasFielding = entry.catches > 0 || entry.stumpings > 0 || entry.runOuts > 0;
                    const teamLabel = entry.sideName || entry.sideShortCode || entry.sideId;
                    return (
                      <div
                        key={entry.sideId}
                        data-side-id={entry.sideId}
                        className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-[#111815] dark:text-[#F1F5F3] truncate">
                                {teamLabel}
                              </span>
                              {isCasual && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#E7ECE9] dark:bg-[#1D2B24] text-[10px] font-semibold text-[#526059] dark:text-[#8FA098]">
                                  Casual
                                </span>
                              )}
                            </div>
                            {(isCasual || latestDate) && (
                              <div className="text-[11px] text-[#526059] dark:text-[#8FA098] mt-0.5">
                                {latestDate ? `Latest: ${latestDate}` : entry.sideShortCode || entry.sideId}
                              </div>
                            )}
                          </div>
                          <span className="font-mono-num text-xs font-semibold text-[#526059] dark:text-[#8FA098] shrink-0">
                            {entry.matches} {entry.matches === 1 ? 'match' : 'matches'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <div className="text-[10px] text-[#526059] dark:text-[#8FA098]">Bat</div>
                            <div className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3]">
                              {entry.inningsBatted > 0
                                ? `${entry.runs} (${entry.ballsFaced})`
                                : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#526059] dark:text-[#8FA098]">Avg / SR</div>
                            <div className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3]">
                              {entry.inningsBatted > 0
                                ? `${batAvg} / ${entry.strikeRate.toFixed(1)}`
                                : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#526059] dark:text-[#8FA098]">Bowl</div>
                            <div className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3]">
                              {entry.inningsBowled > 0
                                ? `${entry.wickets}/${entry.runsConceded} (${entry.hasMixedOversFormat ? `${entry.oversBowled} eq.` : entry.oversBowled})`
                                : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#526059] dark:text-[#8FA098]">Econ</div>
                            <div className="font-mono-num font-semibold text-[#111815] dark:text-[#F1F5F3]">
                              {entry.legalBallsBowled > 0 ? entry.economy.toFixed(2) : '—'}
                            </div>
                          </div>
                        </div>

                        {hasFielding && (
                          <div className="text-[11px] font-mono-num text-[#526059] dark:text-[#8FA098] pt-1 border-t border-[#DFE4E1]/70 dark:border-[#23302A]">
                            Ct {entry.catches} · St {entry.stumpings} · RO {entry.runOuts}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
