import React, { useMemo, useState } from 'react';
import type { Match, Player, PlayerCareerStats } from '../types/cricket';

interface HistoryStatsViewProps {
  matches: Match[];
  players: Player[];
  careerStats: Map<string, PlayerCareerStats>;
  onViewScorecard: (matchId: string) => void;
  onSelectPlayer: (player: Player) => void;
}

export const HistoryStatsView: React.FC<HistoryStatsViewProps> = ({
  matches,
  players,
  careerStats,
  onViewScorecard,
  onSelectPlayer,
}) => {
  const [tab, setTab] = useState<'history' | 'batting' | 'bowling'>('history');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'live' | 'casual'>('all');
  const [batSort, setBatSort] = useState<'runs' | 'average' | 'strikeRate'>('runs');
  const [bowlSort, setBowlSort] = useState<'wickets' | 'economy' | 'average'>('wickets');

  const filteredMatches = useMemo(() => {
    return [...matches]
      .filter((m) => {
        if (statusFilter === 'completed') return m.status === 'completed';
        if (statusFilter === 'live') return m.status === 'live' || m.status === 'innings-break';
        if (statusFilter === 'casual') return m.mode === 'casual';
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [matches, statusFilter]);

  const battingBoard = useMemo(() => {
    return players
      .map((p) => ({ player: p, stats: careerStats.get(p.id) }))
      .filter((x): x is { player: Player; stats: PlayerCareerStats } => Boolean(x.stats && x.stats.inningsBatted > 0))
      .sort((a, b) => {
        if (batSort === 'average') {
          const hasA = (a.stats.dismissals ?? a.stats.inningsBatted - a.stats.notOuts) > 0;
          const hasB = (b.stats.dismissals ?? b.stats.inningsBatted - b.stats.notOuts) > 0;
          if (hasA !== hasB) return hasA ? -1 : 1;
          if (!hasA && !hasB) return b.stats.runs - a.stats.runs;
          return b.stats.average - a.stats.average || b.stats.runs - a.stats.runs;
        }
        if (batSort === 'strikeRate') return b.stats.strikeRate - a.stats.strikeRate;
        return b.stats.runs - a.stats.runs;
      });
  }, [players, careerStats, batSort]);

  const bowlingBoard = useMemo(() => {
    return players
      .map((p) => ({ player: p, stats: careerStats.get(p.id) }))
      .filter((x): x is { player: Player; stats: PlayerCareerStats } => Boolean(x.stats && x.stats.inningsBowled > 0))
      .sort((a, b) => {
        if (bowlSort === 'economy') {
          const hasA = a.stats.legalBallsBowled > 0;
          const hasB = b.stats.legalBallsBowled > 0;
          if (hasA !== hasB) return hasA ? -1 : 1;
          if (!hasA && !hasB) return a.stats.runsConceded - b.stats.runsConceded;
          return a.stats.economy - b.stats.economy || b.stats.legalBallsBowled - a.stats.legalBallsBowled;
        }
        if (bowlSort === 'average') {
          const avA = a.stats.wickets > 0 ? a.stats.bowlingAverage : 9999;
          const avB = b.stats.wickets > 0 ? b.stats.bowlingAverage : 9999;
          return avA - avB;
        }
        return b.stats.wickets - a.stats.wickets || a.stats.runsConceded - b.stats.runsConceded;
      });
  }, [players, careerStats, bowlSort]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#111815] dark:text-[#F1F5F3]">
            History &amp; Stats
          </h1>
          <p className="mt-1 text-sm text-[#526059] dark:text-[#8FA098]">
            Career totals calculated live from every saved ball
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D]">
          {(
            [
              { id: 'history', label: 'Match History' },
              { id: 'batting', label: 'Batting' },
              { id: 'bowling', label: 'Bowling' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                  : 'text-[#526059] dark:text-[#8FA098]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D] w-fit">
            {(['all', 'completed', 'live', 'casual'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  statusFilter === f
                    ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                    : 'text-[#526059] dark:text-[#8FA098]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {filteredMatches.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-8 text-center text-sm text-[#526059] dark:text-[#8FA098]">
              No matches found for this filter.
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-hidden">
              {filteredMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onViewScorecard(m.id)}
                  className="w-full p-4 md:px-5 text-left hover:bg-[#F8FAF9] dark:hover:bg-[#17211C] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs text-[#526059] dark:text-[#8FA098]">
                      <span className="font-semibold text-[#111815] dark:text-[#F1F5F3]">{m.title}</span> · {m.date} · {m.config.oversPerInnings} ov · {m.mode === 'casual' ? 'Casual' : 'Team'}
                    </div>
                    <div className="mt-1 text-sm font-mono-num text-[#111815] dark:text-[#F1F5F3]">
                      {m.summary?.innings1 ? `${m.summary.innings1.shortCode} ${m.summary.innings1.runs}/${m.summary.innings1.wickets}` : m.sideA.shortCode}
                      <span className="mx-2 text-[#526059] dark:text-[#8FA098]">vs</span>
                      {m.summary?.innings2 ? `${m.summary.innings2.shortCode} ${m.summary.innings2.runs}/${m.summary.innings2.wickets}` : m.sideB.shortCode}
                    </div>
                  </div>
                  <div className="text-xs font-medium text-[#0E6B47] dark:text-[#22A06B] shrink-0">
                    {m.result?.summary ||
                      (m.status === 'abandoned'
                        ? 'Abandoned'
                        : m.status === 'innings-break'
                        ? 'Innings Break'
                        : 'In Progress')}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'batting' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#526059] dark:text-[#8FA098]">Sort by:</span>
            {(['runs', 'average', 'strikeRate'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setBatSort(k)}
                className={`min-h-[34px] px-3 rounded-lg border font-medium ${
                  batSort === k
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                {k === 'strikeRate' ? 'Strike Rate' : k === 'average' ? 'Average' : 'Runs'}
              </button>
            ))}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#DFE4E1] dark:border-[#23302A] text-xs text-[#526059] dark:text-[#8FA098]">
                  <th className="text-left font-medium py-3 px-4">Player</th>
                  <th className="text-right font-medium py-3 px-2.5">M</th>
                  <th className="text-right font-medium py-3 px-2.5">Inn</th>
                  <th className="text-right font-medium py-3 px-2.5">Runs</th>
                  <th className="text-right font-medium py-3 px-2.5">HS</th>
                  <th className="text-right font-medium py-3 px-2.5">Avg</th>
                  <th className="text-right font-medium py-3 px-4">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                {battingBoard.map(({ player, stats }) => (
                  <tr
                    key={player.id}
                    onClick={() => onSelectPlayer(player)}
                    className="hover:bg-[#F8FAF9] dark:hover:bg-[#17211C] cursor-pointer"
                  >
                    <td className="py-3 px-4 font-semibold min-w-[150px]">{player.name}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{stats.matches}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{stats.inningsBatted}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num font-bold text-[#0E6B47] dark:text-[#22A06B]">{stats.runs}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num">{stats.highestScore}{stats.highestScoreNotOut ? '*' : ''}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num">
                      {(stats.dismissals ?? stats.inningsBatted - stats.notOuts) > 0
                        ? stats.average.toFixed(1)
                        : '—'}
                    </td>
                    <td className="text-right py-3 px-4 font-mono-num">{stats.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
                {battingBoard.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-[#526059] dark:text-[#8FA098]">
                      Play a match to populate batting statistics.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'bowling' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#526059] dark:text-[#8FA098]">Sort by:</span>
            {(['wickets', 'economy', 'average'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setBowlSort(k)}
                className={`min-h-[34px] px-3 rounded-lg border font-medium capitalize ${
                  bowlSort === k
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#DFE4E1] dark:border-[#23302A] text-xs text-[#526059] dark:text-[#8FA098]">
                  <th className="text-left font-medium py-3 px-4">Player</th>
                  <th className="text-right font-medium py-3 px-2.5">Inn</th>
                  <th className="text-right font-medium py-3 px-2.5">O</th>
                  <th className="text-right font-medium py-3 px-2.5">W</th>
                  <th className="text-right font-medium py-3 px-2.5">Best</th>
                  <th className="text-right font-medium py-3 px-2.5">Econ</th>
                  <th className="text-right font-medium py-3 px-4">Avg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                {bowlingBoard.map(({ player, stats }) => (
                  <tr
                    key={player.id}
                    onClick={() => onSelectPlayer(player)}
                    className="hover:bg-[#F8FAF9] dark:hover:bg-[#17211C] cursor-pointer"
                  >
                    <td className="py-3 px-4 font-semibold min-w-[150px]">{player.name}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{stats.inningsBowled}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098] whitespace-nowrap">
                      {stats.hasMixedOversFormat ? `${stats.oversBowled} eq.` : stats.oversBowled}
                    </td>
                    <td className="text-right py-3 px-2.5 font-mono-num font-bold text-[#0E6B47] dark:text-[#22A06B]">{stats.wickets}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num">{stats.bestWickets}-{stats.bestRuns}</td>
                    <td className="text-right py-3 px-2.5 font-mono-num">
                      {stats.legalBallsBowled > 0 ? stats.economy.toFixed(2) : '—'}
                    </td>
                    <td className="text-right py-3 px-4 font-mono-num">{stats.wickets > 0 ? stats.bowlingAverage.toFixed(1) : '—'}</td>
                  </tr>
                ))}
                {bowlingBoard.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-[#526059] dark:text-[#8FA098]">
                      Play a match to populate bowling statistics.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
