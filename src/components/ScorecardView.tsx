import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Copy, Play } from 'lucide-react';
import type { DeliveryEvent, Match, Player } from '../types/cricket';
import {
  buildMatchTextSummary,
  computeInnings,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
  isNonDeliveryMatchEvent,
} from '../engine/scoring';
import { formatPlayerDisplayName } from '../engine/commonPlayer';
import {
  getDeduplicatedDidNotBat,
  getDeliveryDismissalDisplay,
  getOverBowlerNames,
} from '../utils/scoringUi';

interface ScorecardViewProps {
  match: Match;
  deliveries: DeliveryEvent[];
  players: Player[];
  onBack: () => void;
  onResumeScoring: () => void;
}

export const ScorecardView: React.FC<ScorecardViewProps> = ({
  match,
  deliveries,
  players,
  onBack,
  onResumeScoring,
}) => {
  const [tab, setTab] = useState<'scorecard' | 'overs' | 'balls'>('scorecard');
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(match.inningsMeta[2] ? 2 : 1);
  const [copied, setCopied] = useState(false);

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const playerNameMap = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const p of players) rec[p.id] = p.shortName || p.name;
    return rec;
  }, [players]);

  const priorBowledCountById = useMemo(() => {
    const ordered = [...deliveries].sort(
      (a, b) =>
        a.inningsNumber - b.inningsNumber ||
        a.sequence - b.sequence ||
        a.timestamp - b.timestamp ||
        a.id.localeCompare(b.id)
    );
    const map = new Map<string, number>();
    let bowled = 0;
    for (const d of ordered) {
      map.set(d.id, bowled);
      if (!isNonDeliveryMatchEvent(d)) {
        bowled += 1;
      }
    }
    return map;
  }, [deliveries]);

  const inn1Sides = getMatchSidesForInnings(match, 1);
  const inn1 = useMemo(
    () =>
      computeInnings(
        match.inningsMeta[1],
        deliveries,
        inn1Sides.battingSide,
        match.config,
        playerNameMap,
        undefined,
        getExternalFieldingPenaltyRuns(deliveries, 1),
        { match }
      ),
    [match, deliveries, inn1Sides.battingSide, playerNameMap]
  );

  const inn2Sides = getMatchSidesForInnings(match, 2);
  const inn2 = useMemo(() => {
    if (!match.inningsMeta[2]) return undefined;
    return computeInnings(
      match.inningsMeta[2],
      deliveries,
      inn2Sides.battingSide,
      match.config,
      playerNameMap,
      inn1.totalRuns + 1,
      getExternalFieldingPenaltyRuns(deliveries, 2),
      { match }
    );
  }, [match, deliveries, inn2Sides.battingSide, playerNameMap, inn1.totalRuns]);

  const activeInn = selectedInnings === 2 && inn2 ? inn2 : inn1;
  const activeSides = selectedInnings === 2 && inn2 ? inn2Sides : inn1Sides;

  const didNotBat = getDeduplicatedDidNotBat(
    activeSides.battingSide.playerIds,
    activeInn.battingOrder
  );

  const handleCopySummary = async () => {
    const text = buildMatchTextSummary(match, inn1, inn2, playerNameMap);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback omitted; clipboard unsupported in restricted context
    }
  };

  // Compute chart scaling for Manhattan overs bar chart
  const maxOverRuns = Math.max(
    6,
    ...activeInn.overs.map((o) => o.runs)
  );

  return (
    <div className="space-y-5">
      {/* Top Row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium"
          >
            {copied ? <Check className="w-4 h-4 text-[#0E6B47] dark:text-[#22A06B]" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Copied' : 'Copy Summary'}</span>
          </button>

          {(match.status === 'live' || match.status === 'innings-break') && (
            <button
              type="button"
              onClick={onResumeScoring}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume</span>
            </button>
          )}
        </div>
      </div>

      {/* Match Header Summary */}
      <div className="rounded-2xl bg-[#10201A] dark:bg-[#131B17] border border-[#1E3B2F] dark:border-[#2B463B] p-5 text-white space-y-4">
        <div className="text-xs text-[#9CC4B1]">
          {match.title} · {match.date}
          {match.venue ? ` · ${match.venue}` : ''} · {match.config.oversPerInnings} ov
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-semibold text-lg text-[#E6F2EC] truncate">{inn1Sides.battingSide.name}</span>
            <span className="font-display text-3xl font-bold tabular-nums whitespace-nowrap">
              {inn1.totalRuns}/{inn1.wickets}
              <span className="ml-1.5 font-mono-num text-xs font-normal text-[#9CC4B1]">({inn1.oversDisplay})</span>
            </span>
          </div>

          <div className="flex items-baseline justify-between gap-4">
            <span className="font-semibold text-lg text-[#E6F2EC] truncate">{inn2Sides.battingSide.name}</span>
            <span className="font-display text-3xl font-bold tabular-nums whitespace-nowrap">
              {inn2 ? (
                <>
                  {inn2.totalRuns}/{inn2.wickets}
                  <span className="ml-1.5 font-mono-num text-xs font-normal text-[#9CC4B1]">({inn2.oversDisplay})</span>
                </>
              ) : (
                <span className="text-sm font-sans font-normal text-[#9CC4B1]">Yet to bat</span>
              )}
            </span>
          </div>
        </div>

        {match.result && (
          <div className="pt-3 border-t border-white/10 text-sm font-semibold text-[#5EE3A4]">
            {match.result.summary}
          </div>
        )}
      </div>

      {/* Innings Selector + View Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D]">
          <button
            type="button"
            onClick={() => setSelectedInnings(1)}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              selectedInnings === 1
                ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                : 'text-[#526059] dark:text-[#8FA098]'
            }`}
          >
            {inn1Sides.battingSide.shortCode} ({inn1.totalRuns}/{inn1.wickets})
          </button>
          {inn2 && (
            <button
              type="button"
              onClick={() => setSelectedInnings(2)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                selectedInnings === 2
                  ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                  : 'text-[#526059] dark:text-[#8FA098]'
              }`}
            >
              {inn2Sides.battingSide.shortCode} ({inn2.totalRuns}/{inn2.wickets})
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D]">
          {(
            [
              { id: 'scorecard', label: 'Scorecard' },
              { id: 'overs', label: 'Overs' },
              { id: 'balls', label: 'Ball-by-Ball' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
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

      {tab === 'scorecard' && (
        <div className="space-y-5">
          {/* Batting Scorecard */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">Batting — {activeSides.battingSide.name}</h2>
              <span className="text-xs font-mono-num text-[#526059] dark:text-[#8FA098]">
                RR {activeInn.runRate.toFixed(2)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#DFE4E1] dark:border-[#23302A] text-xs text-[#526059] dark:text-[#8FA098]">
                    <th className="text-left font-medium py-2.5 px-4">Batter</th>
                    <th className="text-right font-medium py-2.5 px-2.5">R</th>
                    <th className="text-right font-medium py-2.5 px-2.5">B</th>
                    <th className="text-right font-medium py-2.5 px-2.5">4s</th>
                    <th className="text-right font-medium py-2.5 px-2.5">6s</th>
                    <th className="text-right font-medium py-2.5 px-4">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                  {activeInn.battingStats.map((b) => (
                    <tr key={b.playerId}>
                      <td className="py-3 px-4 min-w-[160px]">
                        <div className="font-semibold text-[#111815] dark:text-[#F1F5F3]">
                          {formatPlayerDisplayName(
                            playerMap.get(b.playerId)?.name || 'Batter',
                            b.playerId,
                            match
                          )}
                          {!b.isOut && !b.isRetiredHurt ? '*' : ''}
                        </div>
                        <div className="text-[11px] text-[#526059] dark:text-[#8FA098] mt-0.5">
                          {b.dismissalText}
                        </div>
                      </td>
                      <td className="text-right py-3 px-2.5 font-mono-num font-bold">{b.runs}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{b.balls}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{b.fours}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{b.sixes}</td>
                      <td className="text-right py-3 px-4 font-mono-num text-[#526059] dark:text-[#8FA098]">{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))}
                  {activeInn.battingStats.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-[#526059] dark:text-[#8FA098]">
                        No deliveries recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-[#DFE4E1] dark:border-[#23302A] bg-[#F8FAF9] dark:bg-[#101713] text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#526059] dark:text-[#8FA098]">Extras</span>
                <span className="font-mono-num font-semibold">
                  {activeInn.extras.total} (wd {activeInn.extras.wides}, nb {activeInn.extras.noBalls}, b {activeInn.extras.byes}, lb {activeInn.extras.legByes}
                  {activeInn.extras.penalties > 0 ? `, pen ${activeInn.extras.penalties}` : ''})
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 font-semibold text-sm pt-1 border-t border-[#DFE4E1] dark:border-[#23302A]">
                <span>Total</span>
                <span className="font-mono-num">
                  {activeInn.totalRuns}/{activeInn.wickets} ({activeInn.oversDisplay} ov)
                </span>
              </div>
              {didNotBat.length > 0 && (
                <div className="pt-1 text-[#526059] dark:text-[#8FA098]">
                  Did not bat:{' '}
                  {didNotBat
                    .map((id) =>
                      formatPlayerDisplayName(playerMap.get(id)?.shortName || id, id, match)
                    )
                    .join(', ')}
                </div>
              )}
            </div>
          </section>

          {/* Bowling Scorecard */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DFE4E1] dark:border-[#23302A]">
              <h2 className="font-display text-xl font-bold">Bowling — {activeSides.bowlingSide.name}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#DFE4E1] dark:border-[#23302A] text-xs text-[#526059] dark:text-[#8FA098]">
                    <th className="text-left font-medium py-2.5 px-4">Bowler</th>
                    <th className="text-right font-medium py-2.5 px-2.5">O</th>
                    <th className="text-right font-medium py-2.5 px-2.5">M</th>
                    <th className="text-right font-medium py-2.5 px-2.5">R</th>
                    <th className="text-right font-medium py-2.5 px-2.5">W</th>
                    <th className="text-right font-medium py-2.5 px-4">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                  {activeInn.bowlingStats.map((bw) => (
                    <tr key={bw.playerId}>
                      <td className="py-3 px-4 font-semibold min-w-[140px]">
                        {formatPlayerDisplayName(
                          playerMap.get(bw.playerId)?.name || 'Bowler',
                          bw.playerId,
                          match
                        )}
                      </td>
                      <td className="text-right py-3 px-2.5 font-mono-num">{bw.oversDisplay}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{bw.maidens}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num text-[#526059] dark:text-[#8FA098]">{bw.runsConceded}</td>
                      <td className="text-right py-3 px-2.5 font-mono-num font-bold text-[#0E6B47] dark:text-[#22A06B]">{bw.wickets}</td>
                      <td className="text-right py-3 px-4 font-mono-num text-[#526059] dark:text-[#8FA098]">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                  {activeInn.bowlingStats.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-[#526059] dark:text-[#8FA098]">
                        No overs bowled yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Fall of Wickets & Partnerships */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4">
              <h3 className="font-display text-lg font-bold mb-2">Fall of Wickets</h3>
              {activeInn.fallOfWickets.length === 0 ? (
                <p className="text-xs text-[#526059] dark:text-[#8FA098]">No wickets fallen.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {activeInn.fallOfWickets.map((f) => {
                    const matchedDelivery = activeInn.deliveries.find(
                      (d) =>
                        d.event.wicket?.dismissedPlayerId === f.playerId &&
                        d.scoreAfter.wickets === f.wicketNumber &&
                        d.scoreAfter.runs === f.runs
                    );
                    const fowPriorCount = matchedDelivery
                      ? priorBowledCountById.get(matchedDelivery.event.id)
                      : undefined;
                    return (
                      <div key={f.wicketNumber} className="flex items-center justify-between py-1 border-b border-[#DFE4E1]/60 dark:border-[#23302A]/60 last:border-0">
                        <span className="truncate pr-2">
                          <span className="font-mono-num font-bold mr-1.5">{f.wicketNumber}-{f.runs}</span>
                          {formatPlayerDisplayName(
                            playerMap.get(f.playerId)?.shortName || 'Batter',
                            f.playerId,
                            match,
                            fowPriorCount
                          )}
                        </span>
                        <span className="font-mono-num text-[#526059] dark:text-[#8FA098] shrink-0">
                          {f.oversDisplay} ov
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4">
              <h3 className="font-display text-lg font-bold mb-2">Partnerships</h3>
              {activeInn.partnerships.length === 0 ? (
                <p className="text-xs text-[#526059] dark:text-[#8FA098]">No partnerships yet.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {activeInn.partnerships.map((pt, i) => (
                    <div key={i} className="flex items-center justify-between py-1 border-b border-[#DFE4E1]/60 dark:border-[#23302A]/60 last:border-0">
                      <span className="truncate pr-2">
                        {formatPlayerDisplayName(
                          playerMap.get(pt.batter1Id)?.shortName || 'Batter',
                          pt.batter1Id,
                          match
                        )}{' '}
                        &amp;{' '}
                        {formatPlayerDisplayName(
                          playerMap.get(pt.batter2Id)?.shortName || 'Batter',
                          pt.batter2Id,
                          match
                        )}
                        {pt.endedReason === 'retired-hurt' && (
                          <span className="ml-1.5 text-[10px] text-[#B45309] dark:text-[#F59E0B] font-medium">
                            (ret. hurt)
                          </span>
                        )}
                        {pt.resumed && (
                          <span className="ml-1.5 text-[10px] text-[#0E6B47] dark:text-[#22A06B] font-medium">
                            (resumed)
                          </span>
                        )}
                      </span>
                      <span className="font-mono-num font-semibold shrink-0">
                        {pt.runs}
                        {pt.endedReason === 'retired-hurt' ? '*' : ''}{' '}
                        <span className="font-normal text-[#526059] dark:text-[#8FA098]">({pt.balls})</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'overs' && (
        <div className="space-y-5">
          {/* Clean SVG Manhattan Over Chart */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5">
            <h2 className="font-display text-xl font-bold mb-4">Runs per Over</h2>
            {activeInn.overs.length === 0 ? (
              <p className="text-xs text-[#526059] dark:text-[#8FA098]">No overs completed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <div className="flex items-end gap-2.5 h-44 min-w-fit px-1 pb-2">
                  {activeInn.overs.map((ov) => {
                    const heightPct = Math.max(4, Math.round((ov.runs / maxOverRuns) * 100));
                    return (
                      <div key={ov.overNumber} className="flex flex-col items-center gap-1.5 w-10 shrink-0 h-full justify-end">
                        <span className="font-mono-num text-[11px] font-semibold text-[#111815] dark:text-[#F1F5F3]">
                          {ov.runs}
                          {ov.wickets > 0 ? `/${ov.wickets}w` : ''}
                        </span>
                        <div className="w-7 flex-1 flex items-end">
                          <div
                            className={`w-full rounded-t-lg transition-all ${
                              ov.wickets > 0
                                ? 'bg-[#C02E2E] dark:bg-[#D14343]'
                                : 'bg-[#0E6B47] dark:bg-[#22A06B]'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="font-mono-num text-[10px] text-[#526059] dark:text-[#8FA098]">
                          Ov {ov.overNumber}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Over-by-over breakdown */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
            {activeInn.overs.map((ov) => (
              <div key={ov.overNumber} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">
                    Over {ov.overNumber} ·{' '}
                    {getOverBowlerNames(ov, (id) => {
                      let maxPrior: number | undefined;
                      for (const b of ov.balls) {
                        if (b.event.bowlerId !== id) continue;
                        const prior = priorBowledCountById.get(b.event.id);
                        if (prior !== undefined && (maxPrior === undefined || prior > maxPrior)) {
                          maxPrior = prior;
                        }
                      }
                      return formatPlayerDisplayName(
                        playerMap.get(id)?.name || 'Bowler',
                        id,
                        match,
                        maxPrior
                      );
                    })}
                    {ov.isMaiden ? ' · Maiden' : ''}
                  </div>
                  <div className="text-xs text-[#526059] dark:text-[#8FA098] font-mono-num mt-0.5">
                    {ov.runs} runs · {ov.wickets} wicket{ov.wickets === 1 ? '' : 's'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {ov.balls.map((b) => (
                    <span
                      key={b.event.id}
                      className={`min-w-[30px] h-7 px-1.5 inline-flex items-center justify-center rounded-md border font-mono-num text-[11px] font-bold ${
                        b.badgeLabel.startsWith('W')
                          ? 'bg-[#C02E2E] text-white border-[#C02E2E]'
                          : b.badgeLabel === '4'
                          ? 'bg-[#0E6B47] text-white border-[#0E6B47]'
                          : b.badgeLabel === '6'
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : 'border-[#DFE4E1] dark:border-[#2B3B33]'
                      }`}
                    >
                      {b.badgeLabel}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === 'balls' && (
        <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
          {activeInn.deliveries.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#526059] dark:text-[#8FA098]">
              No ball-by-ball events recorded.
            </div>
          ) : (
            [...activeInn.deliveries].reverse().map((d) => (
              <div key={d.event.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono-num text-xs text-[#526059] dark:text-[#8FA098] w-9 shrink-0">
                    {d.overBallLabel}
                  </span>
                  <span
                    className={`min-w-[38px] h-7 px-1.5 inline-flex items-center justify-center rounded-md border font-mono-num text-[11px] font-bold shrink-0 ${
                      d.badgeLabel.startsWith('W')
                        ? 'bg-[#C02E2E] text-white border-[#C02E2E]'
                        : d.badgeLabel === '4'
                        ? 'bg-[#0E6B47] text-white border-[#0E6B47]'
                        : d.badgeLabel === '6'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'border-[#DFE4E1] dark:border-[#2B3B33]'
                    }`}
                  >
                    {d.badgeLabel}
                  </span>
                  <div className="min-w-0 truncate text-xs md:text-sm">
                    <span className="font-medium">
                      {(() => {
                        const priorCount = priorBowledCountById.get(d.event.id);
                        return `${formatPlayerDisplayName(
                          playerNameMap[d.event.bowlerId] || 'Bowler',
                          d.event.bowlerId,
                          match,
                          priorCount
                        )} to ${formatPlayerDisplayName(
                          playerNameMap[d.event.strikerId] || 'Batter',
                          d.event.strikerId,
                          match,
                          priorCount
                        )}`;
                      })()}
                    </span>
                    {(() => {
                      const display = getDeliveryDismissalDisplay(d);
                      if (!display.label) return null;
                      return (
                        <span
                          className={
                            display.isDisallowedFreeHit
                              ? 'text-[#526059] dark:text-[#8FA098] ml-1.5 italic'
                              : 'text-[#C02E2E] dark:text-[#EF5350] ml-1.5 font-medium'
                          }
                        >
                          {display.label}
                        </span>
                      );
                    })()}
                    {d.event.extraType && (
                      <span className="text-[#B45309] dark:text-[#F59E0B] ml-1.5 capitalize">
                        ({d.event.extraType.replace('-', ' ')})
                      </span>
                    )}
                  </div>
                </div>
                <span className="font-mono-num text-xs font-semibold text-[#526059] dark:text-[#8FA098] shrink-0">
                  {d.scoreAfter.runs}/{d.scoreAfter.wickets}
                </span>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
};
