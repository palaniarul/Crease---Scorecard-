import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import type {
  DeliveryEvent,
  DismissalType,
  ExtraType,
  Match,
  NoBallExtraType,
  PenaltyRecipient,
  Player,
  WicketInfo,
} from '../types/cricket';
import {
  DISMISSAL_LABELS,
  getEffectiveMatchConfig,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
  isNonDeliveryMatchEvent,
  reconstructInningsDeliveries,
} from '../engine/scoring';
import {
  formatPlayerDisplayName,
  getEligibleRosterForSideAtDeliveryCount,
  isCommonPlayerEnabled,
} from '../engine/commonPlayer';
import {
  applyEditExtraTypeChange,
  canDismissNonStriker,
  DISMISSAL_OPTIONS,
  MAX_EDIT_RUNS,
  normalizeEditedDelivery,
  supportsFielderSelection,
} from '../utils/scoringUi';

/**
 * Counts bowled deliveries completed across the entire match immediately BEFORE
 * `targetBall`. Wides and no-balls count; non-delivery events do not.
 */
export function getBowledDeliveryCountBeforeTarget(
  allDeliveries: readonly DeliveryEvent[],
  targetBall: Pick<DeliveryEvent, 'id' | 'inningsNumber' | 'sequence' | 'timestamp'>
): number {
  const ordered = [...allDeliveries].sort(
    (a, b) =>
      a.inningsNumber - b.inningsNumber ||
      a.sequence - b.sequence ||
      a.timestamp - b.timestamp ||
      a.id.localeCompare(b.id)
  );
  let bowled = 0;
  for (const d of ordered) {
    if (d.id === targetBall.id) {
      return bowled;
    }
    if (!isNonDeliveryMatchEvent(d)) {
      bowled += 1;
    }
  }
  // Fallback when targetBall isn't present in allDeliveries: count strictly earlier events.
  bowled = 0;
  for (const d of ordered) {
    const isBefore =
      d.inningsNumber < targetBall.inningsNumber ||
      (d.inningsNumber === targetBall.inningsNumber &&
        (d.sequence < targetBall.sequence ||
          (d.sequence === targetBall.sequence && d.timestamp < targetBall.timestamp)));
    if (isBefore && !isNonDeliveryMatchEvent(d)) {
      bowled += 1;
    }
  }
  return bowled;
}

export function getEditDeliveryEligibleRosters(
  match: Match,
  inningsNumber: 1 | 2,
  allDeliveries: readonly DeliveryEvent[],
  targetBall: Pick<DeliveryEvent, 'id' | 'inningsNumber' | 'sequence' | 'timestamp'>,
  activeStrikerId?: string,
  activeNonStrikerId?: string
): {
  cpEnabled: boolean;
  priorBowledCount: number;
  battingPlayerIds: string[];
  bowlingPlayerIds: string[];
  fielderPlayerIds: string[];
} {
  const sides = getMatchSidesForInnings(match, inningsNumber);
  const cpEnabled = isCommonPlayerEnabled(match);
  const priorBowledCount = getBowledDeliveryCountBeforeTarget(allDeliveries, targetBall);
  const battingPlayerIds = cpEnabled
    ? getEligibleRosterForSideAtDeliveryCount(match, sides.battingSide.id, priorBowledCount)
    : sides.battingSide.playerIds;
  const bowlingPlayerIds = cpEnabled
    ? getEligibleRosterForSideAtDeliveryCount(match, sides.bowlingSide.id, priorBowledCount)
    : sides.bowlingSide.playerIds;
  const excludedFielders = new Set<string>();
  if (cpEnabled) {
    if (activeStrikerId) excludedFielders.add(activeStrikerId);
    if (activeNonStrikerId) excludedFielders.add(activeNonStrikerId);
  }
  const fielderPlayerIds = cpEnabled
    ? bowlingPlayerIds.filter((id) => !excludedFielders.has(id))
    : bowlingPlayerIds;

  return {
    cpEnabled,
    priorBowledCount,
    battingPlayerIds,
    bowlingPlayerIds,
    fielderPlayerIds,
  };
}

interface EditDeliveryModalProps {
  open: boolean;
  match: Match;
  allDeliveries: DeliveryEvent[];
  targetBall: DeliveryEvent | null;
  playerMap: Map<string, Player>;
  playerNameMap: Record<string, string>;
  inn1TotalRuns: number;
  isSaving: boolean;
  externalError?: string;
  onClose: () => void;
  onSave: (candidate: DeliveryEvent, confirmedIssues: boolean) => Promise<void>;
  onRequestDelete: (ball: DeliveryEvent, confirmedIssues: boolean) => void;
}

type NoBallClassification = 'bat' | NoBallExtraType;

export const EditDeliveryModal: React.FC<EditDeliveryModalProps> = ({
  open,
  match,
  allDeliveries,
  targetBall,
  playerMap,
  playerNameMap,
  inn1TotalRuns,
  isSaving,
  externalError = '',
  onClose,
  onSave,
  onRequestDelete,
}) => {
  const [draft, setDraft] = useState<DeliveryEvent | null>(null);
  const [localError, setLocalError] = useState('');
  const [confirmedIssues, setConfirmedIssues] = useState(false);

  useEffect(() => {
    if (open && targetBall) {
      setDraft({
        ...targetBall,
        wicket: targetBall.wicket ? { ...targetBall.wicket } : undefined,
      });
      setLocalError('');
      setConfirmedIssues(false);
    } else {
      setDraft(null);
      setLocalError('');
      setConfirmedIssues(false);
    }
  }, [open, targetBall]);

  const effectiveConfig = useMemo(() => getEffectiveMatchConfig(match.config), [match.config]);

  const inningsNumber: 1 | 2 = draft?.inningsNumber === 2 ? 2 : 1;
  const sides = useMemo(() => getMatchSidesForInnings(match, inningsNumber), [match, inningsNumber]);
  const meta = match.inningsMeta[inningsNumber];

  const eligibleRosters = useMemo(() => {
    if (!targetBall) {
      return {
        cpEnabled: isCommonPlayerEnabled(match),
        priorBowledCount: 0,
        battingPlayerIds: sides.battingSide.playerIds,
        bowlingPlayerIds: sides.bowlingSide.playerIds,
        fielderPlayerIds: sides.bowlingSide.playerIds,
      };
    }
    return getEditDeliveryEligibleRosters(
      match,
      inningsNumber,
      allDeliveries,
      targetBall,
      draft?.strikerId,
      draft?.nonStrikerId
    );
  }, [
    match,
    inningsNumber,
    allDeliveries,
    targetBall,
    draft?.strikerId,
    draft?.nonStrikerId,
    sides.battingSide.playerIds,
    sides.bowlingSide.playerIds,
  ]);

  const oldInningsEvents = useMemo(
    () =>
      allDeliveries
        .filter((d) => d.inningsNumber === inningsNumber)
        .sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp),
    [allDeliveries, inningsNumber]
  );

  const innings2DeliveryCount = useMemo(
    () => allDeliveries.filter((d) => d.inningsNumber === 2).length,
    [allDeliveries]
  );

  const externalPenaltyRuns = useMemo(
    () => getExternalFieldingPenaltyRuns(allDeliveries, inningsNumber),
    [allDeliveries, inningsNumber]
  );

  const normalizedCheck = useMemo(() => {
    if (!draft) return null;
    return normalizeEditedDelivery(draft, match.config);
  }, [draft, match.config]);

  const reconstruction = useMemo(() => {
    if (!draft || !meta || !normalizedCheck || !normalizedCheck.ok) return null;
    const candidateEvents = oldInningsEvents.map((ev) =>
      ev.id === draft.id ? normalizedCheck.event : ev
    );
    return reconstructInningsDeliveries(
      meta,
      oldInningsEvents,
      candidateEvents,
      sides.battingSide,
      match.config,
      {
        match,
        priorDeliveries:
          inningsNumber === 2
            ? allDeliveries.filter((d) => d.inningsNumber === 1)
            : undefined,
        playerNameMap,
        target: inningsNumber === 2 ? inn1TotalRuns + 1 : undefined,
        externalPenaltyRuns,
        editedSequence: draft.sequence,
        explicitlyEditedIds: new Set([draft.id]),
        innings2DeliveryCount: inningsNumber === 1 ? innings2DeliveryCount : undefined,
      }
    );
  }, [
    draft,
    meta,
    normalizedCheck,
    oldInningsEvents,
    allDeliveries,
    sides.battingSide,
    match,
    playerNameMap,
    inningsNumber,
    inn1TotalRuns,
    externalPenaltyRuns,
    innings2DeliveryCount,
  ]);

  if (!open || !draft || !targetBall) return null;

  const noBallClass: NoBallClassification = draft.noBallExtraType
    ? draft.noBallExtraType
    : 'bat';

  const errorIssues = reconstruction?.issues.filter((i) => i.severity === 'error') ?? [];
  const confirmIssues = reconstruction?.issues.filter((i) => i.severity === 'confirm') ?? [];
  const warningIssues = reconstruction?.issues.filter((i) => i.severity === 'warning') ?? [];
  const activeError =
    localError || externalError || (normalizedCheck && !normalizedCheck.ok ? normalizedCheck.error : '');

  const showOverthrows =
    effectiveConfig.allowOverthrows || Boolean(draft.overthrowRuns && draft.overthrowRuns > 0);
  const showPenaltyRuns =
    effectiveConfig.allowPenaltyRuns || Boolean(draft.penaltyRuns && draft.penaltyRuns > 0);

  const updateDraft = (patch: Partial<DeliveryEvent>) => {
    setLocalError('');
    setConfirmedIssues(false);
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleNoBallClassChange = (nextClass: NoBallClassification) => {
    setLocalError('');
    setConfirmedIssues(false);
    setDraft((prev) => {
      if (!prev) return prev;
      if (nextClass === 'bat') {
        return {
          ...prev,
          extraType: 'no-ball',
          extraRuns: 0,
          noBallExtraType: undefined,
          noBallExtraRuns: undefined,
        };
      }
      return {
        ...prev,
        extraType: 'no-ball',
        batRuns: 0,
        extraRuns: 0,
        noBallExtraType: nextClass,
        noBallExtraRuns: prev.noBallExtraRuns && prev.noBallExtraRuns >= 1 ? prev.noBallExtraRuns : 1,
      };
    });
  };

  const updateWicket = (patch: Partial<WicketInfo>) => {
    setLocalError('');
    setConfirmedIssues(false);
    setDraft((prev) => {
      if (!prev || !prev.wicket) return prev;
      const next: WicketInfo = { ...prev.wicket, ...patch };
      if (!canDismissNonStriker(next.dismissalType) && prev.strikerId) {
        next.dismissedPlayerId = prev.strikerId;
      }
      if (!supportsFielderSelection(next.dismissalType)) {
        next.fielderId = undefined;
      }
      if (next.dismissalType !== 'run-out') {
        next.crossed = undefined;
      }
      return { ...prev, wicket: next };
    });
  };

  const handleAddWicket = () => {
    const firstAllowed =
      DISMISSAL_OPTIONS.find((dt) => {
        if (dt === 'retired-hurt') return effectiveConfig.allowRetiredHurt;
        if (dt === 'retired-out') return effectiveConfig.allowRetiredOut;
        if (dt === 'caught-and-bowled') return effectiveConfig.allowedDismissals.caught;
        return effectiveConfig.allowedDismissals[dt];
      }) || 'run-out';
    updateDraft({
      wicket: {
        dismissalType: firstAllowed,
        dismissedPlayerId: draft.strikerId,
      },
    });
  };

  const handleRemoveWicket = () => {
    updateDraft({ wicket: undefined });
  };

  const handleSubmit = async () => {
    if (!normalizedCheck || !normalizedCheck.ok) {
      setLocalError(normalizedCheck?.ok === false ? normalizedCheck.error : 'Invalid delivery values.');
      return;
    }
    if (errorIssues.length > 0) {
      setLocalError(errorIssues[0].message);
      return;
    }
    if (confirmIssues.length > 0 && !confirmedIssues) {
      setLocalError('Please review and confirm the downstream impact checkbox before saving.');
      return;
    }
    await onSave(normalizedCheck.event, confirmedIssues);
  };

  const availableDismissalOptions = DISMISSAL_OPTIONS.filter((dt) => {
    if (draft.wicket?.dismissalType === dt) return true; // Keep legacy selection visible
    if (dt === 'retired-hurt') return effectiveConfig.allowRetiredHurt;
    if (dt === 'retired-out') return effectiveConfig.allowRetiredOut;
    if (dt === 'caught-and-bowled') return effectiveConfig.allowedDismissals.caught;
    return effectiveConfig.allowedDismissals[dt];
  });

  const numVal = (n: number | undefined): string | number =>
    n === undefined || !Number.isFinite(n) ? '' : n;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3] leading-none">
              Edit Delivery #{draft.sequence}
            </h3>
            <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
              Innings {inningsNumber} · Changes replay downstream state automatically
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              if (!isSaving) onClose();
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
            aria-label="Close edit delivery modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {activeError && (
            <div
              role="alert"
              className="rounded-xl border border-[#C02E2E]/40 bg-[#C02E2E]/10 px-3 py-2 text-xs font-medium text-[#C02E2E] dark:text-[#FCA5A5]"
            >
              {activeError}
            </div>
          )}

          {/* Section 1: Runs & Extras */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#526059] dark:text-[#8FA098]">
              Runs &amp; Extras
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Extra type
                </label>
                <select
                  disabled={isSaving}
                  value={draft.extraType || ''}
                  onChange={(e) => {
                    setLocalError('');
                    setConfirmedIssues(false);
                    setDraft((prev) =>
                      prev
                        ? applyEditExtraTypeChange(
                            prev,
                            (e.target.value || undefined) as ExtraType | undefined
                          )
                        : prev
                    );
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                >
                  <option value="">None</option>
                  <option value="wide">Wide</option>
                  <option value="no-ball">No Ball</option>
                  {(effectiveConfig.allowByes || draft.extraType === 'bye') && (
                    <option value="bye">Bye</option>
                  )}
                  {(effectiveConfig.allowLegByes || draft.extraType === 'leg-bye') && (
                    <option value="leg-bye">Leg Bye</option>
                  )}
                </select>
              </div>

              {draft.extraType === 'no-ball' ? (
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    No-ball classification
                  </label>
                  <select
                    disabled={isSaving}
                    value={noBallClass}
                    onChange={(e) => handleNoBallClassChange(e.target.value as NoBallClassification)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                  >
                    <option value="bat">Off the bat</option>
                    <option value="bye">Running bye (no bat)</option>
                    <option value="leg-bye">Running leg-bye (no bat)</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Bat runs
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={MAX_EDIT_RUNS}
                    step={1}
                    disabled={
                      isSaving ||
                      draft.extraType === 'wide' ||
                      draft.extraType === 'bye' ||
                      draft.extraType === 'leg-bye'
                    }
                    value={numVal(draft.batRuns)}
                    onChange={(e) =>
                      updateDraft({ batRuns: e.target.value === '' ? 0 : Number(e.target.value) })
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                  />
                </div>
              )}
            </div>

            {draft.extraType === 'no-ball' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    {noBallClass === 'bat'
                      ? 'Bat runs'
                      : `No-ball ${noBallClass.replace('-', ' ')} runs`}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={MAX_EDIT_RUNS}
                    step={1}
                    disabled={isSaving}
                    value={
                      noBallClass === 'bat' ? numVal(draft.batRuns) : numVal(draft.noBallExtraRuns)
                    }
                    onChange={(e) => {
                      const val = e.target.value === '' ? 0 : Number(e.target.value);
                      if (noBallClass === 'bat') {
                        updateDraft({ batRuns: val, extraRuns: 0, noBallExtraRuns: undefined, noBallExtraType: undefined });
                      } else {
                        updateDraft({ batRuns: 0, extraRuns: 0, noBallExtraType: noBallClass, noBallExtraRuns: val });
                      }
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                  />
                </div>
                <div className="flex items-end pb-1 text-[11px] text-[#526059] dark:text-[#8FA098]">
                  Batter runs and bye/leg-bye extras are mutually exclusive on a no-ball.
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Extra runs (additional on wide, or total bye/leg-bye)
                </label>
                <input
                  type="number"
                  min={draft.extraType === 'bye' || draft.extraType === 'leg-bye' ? 1 : 0}
                  max={MAX_EDIT_RUNS}
                  step={1}
                  disabled={isSaving || !draft.extraType}
                  value={numVal(draft.extraRuns)}
                  onChange={(e) =>
                    updateDraft({ extraRuns: e.target.value === '' ? 0 : Number(e.target.value) })
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                />
              </div>
            )}
          </div>

          {/* Section 2: Overthrows & Penalty Runs */}
          {(showOverthrows || showPenaltyRuns) && (
            <div className="pt-3 border-t border-[#DFE4E1] dark:border-[#23302A] space-y-3">
              {showOverthrows && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#526059] dark:text-[#8FA098]">
                    Overthrows (MCC Law 19.8)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Overthrow runs
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={MAX_EDIT_RUNS}
                        step={1}
                        disabled={isSaving}
                        value={numVal(draft.overthrowRuns ?? 0)}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          updateDraft({
                            overthrowRuns: val,
                            ...(val === 0
                              ? { overthrowIsBoundary: false, crossedBeforeThrow: false }
                              : {}),
                          });
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                      />
                    </div>
                    <label className="flex items-center justify-between gap-2 min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] text-xs cursor-pointer">
                      <span>Boundary (4)</span>
                      <input
                        type="checkbox"
                        disabled={isSaving || !draft.overthrowRuns}
                        checked={Boolean(draft.overthrowIsBoundary)}
                        onChange={(e) =>
                          updateDraft({
                            overthrowIsBoundary: e.target.checked,
                            ...(e.target.checked ? {} : { crossedBeforeThrow: false }),
                          })
                        }
                        className="w-4 h-4 accent-[#0E6B47]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] text-xs cursor-pointer">
                      <span>Crossed pre-throw</span>
                      <input
                        type="checkbox"
                        disabled={isSaving || !draft.overthrowIsBoundary}
                        checked={Boolean(draft.crossedBeforeThrow)}
                        onChange={(e) => updateDraft({ crossedBeforeThrow: e.target.checked })}
                        className="w-4 h-4 accent-[#0E6B47]"
                      />
                    </label>
                  </div>
                </div>
              )}

              {showPenaltyRuns && (
                <div className="space-y-2 pt-1">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#526059] dark:text-[#8FA098]">
                    Penalty Runs
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Penalty runs
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={MAX_EDIT_RUNS}
                        step={1}
                        disabled={isSaving}
                        value={numVal(draft.penaltyRuns ?? 0)}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          updateDraft({
                            penaltyRuns: val,
                            penaltyAwardedTo:
                              val > 0 ? draft.penaltyAwardedTo || 'batting' : undefined,
                          });
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Awarded to
                      </label>
                      <select
                        disabled={isSaving || !draft.penaltyRuns}
                        value={draft.penaltyAwardedTo || ''}
                        onChange={(e) =>
                          updateDraft({
                            penaltyAwardedTo: (e.target.value || undefined) as
                              | PenaltyRecipient
                              | undefined,
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-50"
                      >
                        <option value="">None</option>
                        <option value="batting">Batting side</option>
                        <option value="fielding">Fielding side</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Section 3: Players & Manual Intent */}
          <div className="pt-3 border-t border-[#DFE4E1] dark:border-[#23302A] space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#526059] dark:text-[#8FA098]">
              Players &amp; Strike
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Bowler
                </label>
                <select
                  disabled={isSaving}
                  value={draft.bowlerId}
                  onChange={(e) =>
                    updateDraft({
                      bowlerId: e.target.value,
                      manualBowler: e.target.value !== targetBall.bowlerId ? true : draft.manualBowler,
                    })
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                >
                  {eligibleRosters.bowlingPlayerIds.map((id) => (
                    <option key={id} value={id}>
                      {formatPlayerDisplayName(
                        playerMap.get(id)?.name || id,
                        id,
                        match,
                        eligibleRosters.priorBowledCount
                      )}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Striker
                </label>
                <select
                  disabled={isSaving}
                  value={draft.strikerId}
                  onChange={(e) => {
                    const nextStriker = e.target.value;
                    updateDraft({
                      strikerId: nextStriker,
                      wicket:
                        draft.wicket && !canDismissNonStriker(draft.wicket.dismissalType)
                          ? { ...draft.wicket, dismissedPlayerId: nextStriker }
                          : draft.wicket,
                    });
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                >
                  {eligibleRosters.battingPlayerIds.map((id) => (
                    <option key={id} value={id}>
                      {formatPlayerDisplayName(
                        playerMap.get(id)?.name || id,
                        id,
                        match,
                        eligibleRosters.priorBowledCount
                      )}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Non-striker
                </label>
                <select
                  disabled={isSaving}
                  value={draft.nonStrikerId}
                  onChange={(e) => updateDraft({ nonStrikerId: e.target.value })}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                >
                  <option value="">{match.config.lastManBatting ? 'None' : 'Select...'}</option>
                  {eligibleRosters.battingPlayerIds
                    .filter((id) => id !== draft.strikerId)
                    .map((id) => (
                      <option key={id} value={id}>
                        {formatPlayerDisplayName(
                          playerMap.get(id)?.name || id,
                          id,
                          match,
                          eligibleRosters.priorBowledCount
                        )}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between min-h-[42px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] text-sm cursor-pointer">
              <span>Swap strike before this ball</span>
              <input
                type="checkbox"
                disabled={isSaving || !draft.strikerId || !draft.nonStrikerId}
                checked={Boolean(draft.swapStrikeBefore)}
                onChange={(e) => updateDraft({ swapStrikeBefore: e.target.checked })}
                className="w-4 h-4 accent-[#0E6B47]"
              />
            </label>
          </div>

          {/* Section 4: Wicket / Retirement */}
          <div className="pt-3 border-t border-[#DFE4E1] dark:border-[#23302A] space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#526059] dark:text-[#8FA098]">
                Wicket / Retirement
              </div>
              {draft.wicket ? (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleRemoveWicket}
                  className="text-xs font-medium text-[#C02E2E] dark:text-[#EF5350] disabled:opacity-60"
                >
                  Remove wicket
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleAddWicket}
                  className="text-xs font-semibold text-[#0E6B47] dark:text-[#22A06B] disabled:opacity-60"
                >
                  + Add wicket
                </button>
              )}
            </div>

            {draft.wicket && (
              <div className="space-y-3 rounded-xl bg-[#F8FAF9] dark:bg-[#101713] border border-[#DFE4E1] dark:border-[#23302A] p-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Dismissal type
                    </label>
                    <select
                      disabled={isSaving}
                      value={draft.wicket.dismissalType}
                      onChange={(e) =>
                        updateWicket({ dismissalType: e.target.value as DismissalType })
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    >
                      {availableDismissalOptions.map((dt) => (
                        <option key={dt} value={dt}>
                          {DISMISSAL_LABELS[dt]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Batter dismissed
                    </label>
                    <select
                      disabled={isSaving || !canDismissNonStriker(draft.wicket.dismissalType)}
                      value={draft.wicket.dismissedPlayerId}
                      onChange={(e) => updateWicket({ dismissedPlayerId: e.target.value })}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                    >
                      {[draft.strikerId, draft.nonStrikerId]
                        .filter((id): id is string => Boolean(id))
                        .map((id) => (
                          <option key={id} value={id}>
                            {playerMap.get(id)?.name || id}
                            {id === draft.strikerId ? ' (striker)' : ' (non-striker)'}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {supportsFielderSelection(draft.wicket.dismissalType) && (
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Fielder / keeper
                      </label>
                      <select
                        disabled={isSaving}
                        value={draft.wicket.fielderId || ''}
                        onChange={(e) =>
                          updateWicket({ fielderId: e.target.value || undefined })
                        }
                        className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                      >
                        <option value="">Unspecified / substitute</option>
                        {eligibleRosters.fielderPlayerIds.map((id) => (
                          <option key={id} value={id}>
                            {formatPlayerDisplayName(
                              playerMap.get(id)?.name || id,
                              id,
                              match,
                              eligibleRosters.priorBowledCount
                            )}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Incoming batter (optional)
                    </label>
                    <select
                      disabled={isSaving}
                      value={draft.wicket.nextBatterId || ''}
                      onChange={(e) =>
                        updateWicket({ nextBatterId: e.target.value || undefined })
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    >
                      <option value="">Choose later</option>
                      {eligibleRosters.battingPlayerIds
                        .filter((id) => id !== draft.wicket?.dismissedPlayerId)
                        .map((id) => (
                          <option key={id} value={id}>
                            {formatPlayerDisplayName(
                              playerMap.get(id)?.name || id,
                              id,
                              match,
                              eligibleRosters.priorBowledCount
                            )}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                {draft.wicket.dismissalType === 'run-out' && (
                  <label className="flex items-center justify-between min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B110E] text-sm cursor-pointer">
                    <span>Batters crossed before run-out</span>
                    <input
                      type="checkbox"
                      disabled={isSaving}
                      checked={Boolean(draft.wicket.crossed)}
                      onChange={(e) => updateWicket({ crossed: e.target.checked })}
                      className="w-4 h-4 accent-[#C02E2E]"
                    />
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Section 5: Live Reconstruction Preview */}
          {reconstruction && (
            <div className="pt-3 border-t border-[#DFE4E1] dark:border-[#23302A] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#111815] dark:text-[#F1F5F3]">
                  Replay preview: {reconstruction.computed.totalRuns}/{reconstruction.computed.wickets} ({reconstruction.computed.oversDisplay})
                </span>
                <span className="text-[#526059] dark:text-[#8FA098] font-mono-num">
                  {reconstruction.changedDeliveryIds.length} event
                  {reconstruction.changedDeliveryIds.length === 1 ? '' : 's'} affected
                </span>
              </div>

              {errorIssues.length > 0 && (
                <div className="rounded-xl border border-[#C02E2E]/40 bg-[#C02E2E]/10 p-3 space-y-1.5 text-xs text-[#C02E2E] dark:text-[#FCA5A5]">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Cannot save this correction</span>
                  </div>
                  {errorIssues.map((issue) => (
                    <div key={`${issue.code}-${issue.deliveryId}`}>
                      Ball #{issue.sequence}: {issue.message}
                    </div>
                  ))}
                </div>
              )}

              {confirmIssues.length > 0 && errorIssues.length === 0 && (
                <div className="rounded-xl border border-[#B45309]/40 bg-[#B45309]/10 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FBBF24]">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Downstream impact requires confirmation</span>
                  </div>
                  {confirmIssues.map((issue) => (
                    <div key={`${issue.code}-${issue.deliveryId}`}>
                      Ball #{issue.sequence}: {issue.message}
                    </div>
                  ))}
                  <label className="flex items-center gap-2 pt-1 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={confirmedIssues}
                      onChange={(e) => {
                        setLocalError('');
                        setConfirmedIssues(e.target.checked);
                      }}
                      className="w-4 h-4 accent-[#B45309]"
                    />
                    <span>I confirm these downstream updates</span>
                  </label>
                </div>
              )}

              {warningIssues.length > 0 && (
                <div className="rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-[#F8FAF9] dark:bg-[#101713] p-2.5 space-y-1 text-[11px] text-[#526059] dark:text-[#8FA098]">
                  {warningIssues.map((issue) => (
                    <div key={`${issue.code}-${issue.deliveryId}`}>
                      Note (Ball #{issue.sequence}): {issue.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#DFE4E1] dark:border-[#23302A] flex gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => onRequestDelete(draft, confirmedIssues)}
            className="min-h-[44px] px-4 rounded-xl border border-[#C02E2E]/40 text-[#C02E2E] dark:text-[#EF5350] text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            disabled={isSaving || errorIssues.length > 0}
            onClick={handleSubmit}
            className="flex-1 min-h-[44px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save Correction'}
          </button>
        </div>
      </div>
    </div>
  );
};
