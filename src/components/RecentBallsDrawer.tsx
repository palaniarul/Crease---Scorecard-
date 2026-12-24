import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import type { ComputedInnings, DeliveryEvent, Match } from '../types/cricket';
import { isNonDeliveryMatchEvent } from '../engine/scoring';
import { formatPlayerDisplayName } from '../engine/commonPlayer';
import { getDeliveryDismissalDisplay } from '../utils/scoringUi';

interface RecentBallsDrawerProps {
  open: boolean;
  defaultInnings: 1 | 2;
  inn1: ComputedInnings;
  inn2?: ComputedInnings;
  inn1Label: string;
  inn2Label?: string;
  match?: Match;
  priorBowledCountById?: Map<string, number>;
  playerNameMap: Record<string, string>;
  isReadOnly: boolean;
  isBusy: boolean;
  badgeClass: (label: string) => string;
  onClose: () => void;
  onEditBall: (event: DeliveryEvent) => void;
  onDeleteBall: (event: DeliveryEvent) => void;
}

export const RecentBallsDrawer: React.FC<RecentBallsDrawerProps> = ({
  open,
  defaultInnings,
  inn1,
  inn2,
  inn1Label,
  inn2Label,
  match,
  priorBowledCountById,
  playerNameMap,
  isReadOnly,
  isBusy,
  badgeClass,
  onClose,
  onEditBall,
  onDeleteBall,
}) => {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(defaultInnings);
  const [selectedOver, setSelectedOver] = useState<number | 'all'>('all');

  useEffect(() => {
    if (open) {
      setSelectedInnings(defaultInnings === 2 && inn2 ? 2 : 1);
      setSelectedOver('all');
    }
  }, [open, defaultInnings, inn2]);

  const activeData = selectedInnings === 2 && inn2 ? inn2 : inn1;

  const overNumbers = useMemo(() => {
    const nums = Array.from(new Set(activeData.deliveries.map((d) => d.overNumber)));
    return nums.sort((a, b) => a - b);
  }, [activeData.deliveries]);

  const visibleDeliveries = useMemo(() => {
    const filtered =
      selectedOver === 'all'
        ? activeData.deliveries
        : activeData.deliveries.filter((d) => d.overNumber === selectedOver);
    return [...filtered].reverse();
  }, [activeData.deliveries, selectedOver]);

  const effectivePriorBowledCountById = useMemo(() => {
    if (priorBowledCountById) return priorBowledCountById;
    if (!match) return undefined;
    const allEvents = [
      ...inn1.deliveries.map((d) => d.event),
      ...(inn2 ? inn2.deliveries.map((d) => d.event) : []),
    ].sort(
      (a, b) =>
        a.inningsNumber - b.inningsNumber ||
        a.sequence - b.sequence ||
        a.timestamp - b.timestamp ||
        a.id.localeCompare(b.id)
    );
    const map = new Map<string, number>();
    let bowled = 0;
    for (const ev of allEvents) {
      map.set(ev.id, bowled);
      if (!isNonDeliveryMatchEvent(ev)) {
        bowled += 1;
      }
    }
    return map;
  }, [priorBowledCountById, match, inn1.deliveries, inn2]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Recent Balls"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-white dark:bg-[#131B17] border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3] leading-none">
              Recent Balls
            </h3>
            <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1 truncate">
              {isReadOnly
                ? 'Read-only delivery history'
                : 'Select a delivery to edit or delete'}
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close recent balls"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:bg-[#F4F6F5] dark:hover:bg-[#18221D] shrink-0 disabled:opacity-60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Innings Toggle & Over Filter */}
        <div className="px-4 py-3 bg-white dark:bg-[#131B17] border-b border-[#DFE4E1] dark:border-[#23302A] space-y-2.5 shrink-0">
          {inn2 && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedInnings(1);
                  setSelectedOver('all');
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors truncate ${
                  selectedInnings === 1
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                    : 'bg-[#F4F6F5] dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                1st Inn · {inn1Label} ({inn1.deliveries.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedInnings(2);
                  setSelectedOver('all');
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors truncate ${
                  selectedInnings === 2
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                    : 'bg-[#F4F6F5] dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                2nd Inn · {inn2Label || 'Chase'} ({inn2.deliveries.length})
              </button>
            </div>
          )}

          {overNumbers.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedOver('all')}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-medium border shrink-0 ${
                  selectedOver === 'all'
                    ? 'bg-[#111815] dark:bg-[#F1F5F3] text-white dark:text-[#111815] border-[#111815] dark:border-[#F1F5F3]'
                    : 'bg-[#F4F6F5] dark:bg-[#0B110E] text-[#526059] dark:text-[#8FA098] border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                All ({activeData.deliveries.length})
              </button>
              {overNumbers.map((ov) => (
                <button
                  key={ov}
                  type="button"
                  onClick={() => setSelectedOver(ov)}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-mono-num font-medium border shrink-0 ${
                    selectedOver === ov
                      ? 'bg-[#111815] dark:bg-[#F1F5F3] text-white dark:text-[#111815] border-[#111815] dark:border-[#F1F5F3]'
                      : 'bg-[#F4F6F5] dark:bg-[#0B110E] text-[#526059] dark:text-[#8FA098] border-[#DFE4E1] dark:border-[#23302A]'
                  }`}
                >
                  Ov {ov}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Deliveries List */}
        <div className="p-3 sm:p-4 overflow-y-auto space-y-2 flex-1 min-h-0">
          {visibleDeliveries.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 text-center text-xs text-[#526059] dark:text-[#8FA098]">
              No deliveries recorded in this view yet.
            </div>
          ) : (
            visibleDeliveries.map((d) => {
              const display = getDeliveryDismissalDisplay(d);
              const detailTags: string[] = [];
              if (d.event.overthrowRuns && d.event.overthrowRuns > 0) {
                detailTags.push(`+${d.event.overthrowRuns} OT`);
              }
              if (d.event.penaltyRuns && d.event.penaltyRuns > 0) {
                detailTags.push(
                  `+${d.event.penaltyRuns} pen (${d.event.penaltyAwardedTo === 'fielding' ? 'fld' : 'bat'})`
                );
              }
              if (d.event.swapStrikeBefore) {
                detailTags.push('Swap');
              }

              return (
                <div
                  key={d.event.id}
                  className="rounded-xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] px-3 py-2.5 flex items-center justify-between gap-2.5 min-w-0"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <span className="font-mono-num text-[11px] text-[#526059] dark:text-[#8FA098]">
                        {d.overBallLabel}
                      </span>
                      <span
                        className={`min-w-[36px] text-center px-1.5 py-0.5 rounded-md border font-mono-num font-bold text-[11px] ${badgeClass(
                          d.badgeLabel
                        )}`}
                      >
                        {d.badgeLabel}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[#111815] dark:text-[#F1F5F3] truncate">
                        {(() => {
                          const rawBowler = playerNameMap[d.event.bowlerId] || 'Bowler';
                          const rawStriker = playerNameMap[d.event.strikerId] || 'Batter';
                          if (!match) {
                            return `${rawBowler} to ${rawStriker}`;
                          }
                          const priorCount = effectivePriorBowledCountById?.get(d.event.id);
                          return `${formatPlayerDisplayName(
                            rawBowler,
                            d.event.bowlerId,
                            match,
                            priorCount
                          )} to ${formatPlayerDisplayName(
                            rawStriker,
                            d.event.strikerId,
                            match,
                            priorCount
                          )}`;
                        })()}
                      </div>
                      {display.label && (
                        <div
                          className={`text-[11px] truncate ${
                            display.isDisallowedFreeHit
                              ? 'text-[#526059] dark:text-[#8FA098] italic'
                              : 'text-[#C02E2E] dark:text-[#EF5350] font-medium'
                          }`}
                        >
                          {display.label}
                        </div>
                      )}
                      <div className="text-[11px] text-[#526059] dark:text-[#8FA098] font-mono-num flex flex-wrap items-center gap-x-2">
                        <span>
                          {d.scoreAfter.runs}/{d.scoreAfter.wickets}
                        </span>
                        {detailTags.length > 0 && <span>{detailTags.join(' · ')}</span>}
                      </div>
                    </div>
                  </div>

                  {!isReadOnly && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onEditBall(d.event)}
                        aria-label={`Edit delivery ${d.overBallLabel}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-[#DFE4E1] dark:border-[#23302A] bg-[#F4F6F5] dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] hover:border-[#0E6B47] dark:hover:border-[#22A06B] disabled:opacity-50"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onDeleteBall(d.event)}
                        aria-label={`Delete delivery ${d.overBallLabel}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-[#C02E2E]/25 bg-[#C02E2E]/10 text-[#C02E2E] dark:text-[#EF5350] hover:bg-[#C02E2E]/20 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
