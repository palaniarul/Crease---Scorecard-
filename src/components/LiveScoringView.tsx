import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ClipboardList,
  Flag,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  DeliveryEvent,
  DismissalType,
  ExtraType,
  Match,
  Player,
} from '../types/cricket';
import {
  computeInnings,
  DISMISSAL_LABELS,
  generateId,
  getMatchSidesForInnings,
} from '../engine/scoring';
import {
  db,
  getDatabaseErrorMessage,
  getNextMatchDeliverySequence,
  refreshMatchSummary,
} from '../db/database';
import {
  applyEditExtraTypeChange,
  buildWicketDeliveryPayload,
  canDismissNonStriker,
  getAvailableDismissalOptions,
  getDefaultDismissalType,
  getDeliveryDismissalDisplay,
  getInitialInningsBreakSelection,
  isMatchWritable,
  isNonDeliveryDismissal,
  MAX_EDIT_RUNS,
  MAX_WICKET_RUNS,
  normalizeEditedDelivery,
  normalizeWicketFormForDismissal,
  shouldCloseSheetAfterSave,
  stripDerivedDeliveryFields,
  supportsFielderSelection,
  type RecordDeliveryOutcome,
} from '../utils/scoringUi';
import { ConfirmModal } from './ConfirmModal';

interface LiveScoringViewProps {
  match: Match;
  deliveries: DeliveryEvent[];
  players: Player[];
  onBack: () => void;
  onOpenScorecard: () => void;
}

export const LiveScoringView: React.FC<LiveScoringViewProps> = ({
  match,
  deliveries,
  players,
  onBack,
  onOpenScorecard,
}) => {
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

  const inn1Sides = getMatchSidesForInnings(match, 1);
  const inn1 = useMemo(
    () => computeInnings(match.inningsMeta[1], deliveries, inn1Sides.battingSide, match.config, playerNameMap),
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
      inn1.totalRuns + 1
    );
  }, [match, deliveries, inn2Sides.battingSide, playerNameMap, inn1.totalRuns]);

  const activeInningsNumber: 1 | 2 = match.inningsMeta[2] ? 2 : 1;
  const activeInnings = activeInningsNumber === 2 && inn2 ? inn2 : inn1;
  const activeSides = activeInningsNumber === 2 ? inn2Sides : inn1Sides;

  // UI transient overrides for striker swap & selected next batter / bowler before next ball
  const [manualSwapForSeq, setManualSwapForSeq] = useState<number | null>(null);
  const [pendingBatterId, setPendingBatterId] = useState<string>('');
  const [pendingBowlerId, setPendingBowlerId] = useState<string>('');

  // Sheets & modals
  const [extraSheetType, setExtraSheetType] = useState<ExtraType | null>(null);
  const [extraRunsInput, setExtraRunsInput] = useState<number>(0);
  const [noBallBatRuns, setNoBallBatRuns] = useState<number>(0);
  const [wicketSheetOpen, setWicketSheetOpen] = useState(false);
  const [bowlerSheetOpen, setBowlerSheetOpen] = useState(false);
  const [batterSheetOpen, setBatterSheetOpen] = useState(false);
  const [endMatchConfirm, setEndMatchConfirm] = useState(false);
  const [declareConfirm, setDeclareConfirm] = useState(false);
  const [editingBall, setEditingBall] = useState<DeliveryEvent | null>(null);
  const [editBallError, setEditBallError] = useState('');
  const [deleteBallConfirm, setDeleteBallConfirm] = useState(false);

  // Wicket form state
  const [dismissalType, setDismissalType] = useState<DismissalType>('caught');
  const [dismissedId, setDismissedId] = useState<string>('');
  const [fielderId, setFielderId] = useState<string>('');
  const [wicketRuns, setWicketRuns] = useState<number>(0);
  const [wicketExtraType, setWicketExtraType] = useState<'' | ExtraType>('');
  const [wicketCrossed, setWicketCrossed] = useState(false);
  const [wicketNextBatterId, setWicketNextBatterId] = useState('');

  // Second innings start form
  const [s2Striker, setS2Striker] = useState('');
  const [s2NonStriker, setS2NonStriker] = useState('');
  const [s2Bowler, setS2Bowler] = useState('');
  const [uiNotice, setUiNotice] = useState('');
  const [uiNoticeType, setUiNoticeType] = useState<'info' | 'error'>('info');
  const [isSaving, setIsSaving] = useState(false);
  const writingRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const inningsBreakInitRef = useRef<string | null>(null);

  const isAbandoned = !isMatchWritable(match.status);
  const hasSecondInnings = Boolean(match.inningsMeta[2]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Initialize 2nd-innings opener defaults once per innings-break entry (F4-D2).
  useEffect(() => {
    if (match.status === 'innings-break' && !hasSecondInnings) {
      if (inningsBreakInitRef.current !== match.id) {
        inningsBreakInitRef.current = match.id;
        const defaults = getInitialInningsBreakSelection(
          inn2Sides.battingSide.playerIds,
          inn2Sides.bowlingSide.playerIds
        );
        setS2Striker(defaults.strikerId);
        setS2NonStriker(defaults.nonStrikerId);
        setS2Bowler(defaults.bowlerId);
      }
    } else if (inningsBreakInitRef.current === match.id) {
      inningsBreakInitRef.current = null;
    }
  }, [
    match.id,
    match.status,
    hasSecondInnings,
    inn2Sides.battingSide.playerIds,
    inn2Sides.bowlingSide.playerIds,
  ]);

  // Derive effective striker/non-striker/bowler right now
  const lastSeq = activeInnings.deliveries[activeInnings.deliveries.length - 1]?.event.sequence || 0;
  const isSwapped = manualSwapForSeq === lastSeq;

  let effStrikerId = activeInnings.strikerId;
  let effNonStrikerId = activeInnings.nonStrikerId;
  if (activeInnings.awaitingNewBatter && pendingBatterId) {
    if (activeInnings.awaitingBatterEnd === 'non-striker') {
      effNonStrikerId = pendingBatterId;
    } else {
      effStrikerId = pendingBatterId;
    }
  }
  if (isSwapped && effStrikerId && effNonStrikerId) {
    const tmp = effStrikerId;
    effStrikerId = effNonStrikerId;
    effNonStrikerId = tmp;
  }

  const effBowlerId = pendingBowlerId || activeInnings.currentBowlerId || '';
  const needsBatterSelection =
    !activeInnings.isComplete &&
    ((activeInnings.awaitingNewBatter && !pendingBatterId) ||
      (!effStrikerId && activeInnings.availableBatters.length > 0));
  const needsBowlerSelection =
    !activeInnings.isComplete && activeInnings.awaitingNewBowler && !pendingBowlerId;

  const strikerStats = activeInnings.battingStats.find((b) => b.playerId === effStrikerId);
  const nonStrikerStats = activeInnings.battingStats.find((b) => b.playerId === effNonStrikerId);
  const bowlerStats = activeInnings.bowlingStats.find((b) => b.playerId === effBowlerId);

  const flashNotice = (msg: string, type: 'info' | 'error' = 'info') => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setUiNotice(msg);
    setUiNoticeType(type);
    noticeTimerRef.current = window.setTimeout(() => {
      setUiNotice('');
      noticeTimerRef.current = null;
    }, type === 'error' ? 4000 : 2400);
  };

  const runExclusiveWrite = async <T,>(
    work: () => Promise<T>,
    errorFallback: string
  ): Promise<{ ok: true; value: T } | { ok: false; busy?: boolean }> => {
    if (writingRef.current) {
      return { ok: false, busy: true };
    }
    writingRef.current = true;
    setIsSaving(true);
    try {
      const value = await work();
      return { ok: true, value };
    } catch (err) {
      flashNotice(getDatabaseErrorMessage(err, errorFallback), 'error');
      return { ok: false };
    } finally {
      writingRef.current = false;
      setIsSaving(false);
    }
  };

  const recordDelivery = async (partial: {
    batRuns: number;
    extraType?: ExtraType;
    extraRuns: number;
    wicket?: DeliveryEvent['wicket'];
    note?: string;
  }): Promise<RecordDeliveryOutcome> => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return 'blocked';
    }
    if (activeInnings.isComplete) {
      flashNotice('This innings is already complete.');
      return 'blocked';
    }
    if (needsBatterSelection) {
      setBatterSheetOpen(true);
      flashNotice('Choose the incoming batter first.');
      return 'blocked';
    }
    if (needsBowlerSelection) {
      setBowlerSheetOpen(true);
      flashNotice('Choose the next bowler for the new over.');
      return 'blocked';
    }
    if (!effStrikerId || !effBowlerId) {
      flashNotice('Assign striker and bowler first.');
      return 'blocked';
    }

    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return 'abandoned' as const;
        }
        const sequence = await getNextMatchDeliverySequence(match.id);
        const event: DeliveryEvent = {
          id: generateId('d'),
          matchId: match.id,
          inningsNumber: activeInningsNumber,
          sequence,
          timestamp: Date.now(),
          strikerId: effStrikerId,
          nonStrikerId: effNonStrikerId || '',
          bowlerId: effBowlerId,
          batRuns: partial.batRuns,
          extraType: partial.extraType,
          extraRuns: partial.extraRuns,
          wicket: partial.wicket,
          note: partial.note,
        };
        await db.deliveries.put(event);
        await refreshMatchSummary(match.id);
        return 'saved' as const;
      });
    }, 'Failed to save delivery. Please try again.');

    if (!res.ok) return 'failed';
    if (res.value === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return 'blocked';
    }
    clearTransientCreaseState();
    return 'saved';
  };

  const clearTransientCreaseState = () => {
    setManualSwapForSeq(null);
    setPendingBatterId('');
    setPendingBowlerId('');
  };

  const openEditBall = (event: DeliveryEvent) => {
    if (isAbandoned || isSaving) return;
    const raw = deliveries.find((d) => d.id === event.id) || event;
    setEditingBall(stripDerivedDeliveryFields(raw));
    setEditBallError('');
    setDeleteBallConfirm(false);
  };

  const handleUndo = async () => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return 'abandoned' as const;
        }
        const innDeliveries = (
          await db.deliveries
            .where('[matchId+inningsNumber]')
            .equals([match.id, activeInningsNumber])
            .toArray()
        ).sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
        const last = innDeliveries[innDeliveries.length - 1];
        if (!last) return 'empty' as const;
        await db.deliveries.delete(last.id);
        await refreshMatchSummary(match.id);
        return 'undone' as const;
      });
    }, 'Failed to undo last ball. Please try again.');

    if (!res.ok) return;
    if (res.value === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (res.value === 'empty') {
      flashNotice('No deliveries to undo.');
      return;
    }
    clearTransientCreaseState();
    flashNotice('Last ball undone.');
  };

  const openExtraSheet = (type: ExtraType) => {
    if (isAbandoned || isSaving) return;
    if (activeInnings.isComplete) {
      flashNotice('This innings is already complete.');
      return;
    }
    if (needsBatterSelection) {
      setBatterSheetOpen(true);
      flashNotice('Choose the incoming batter first.');
      return;
    }
    if (needsBowlerSelection) {
      setBowlerSheetOpen(true);
      flashNotice('Choose the next bowler for the new over.');
      return;
    }
    setExtraSheetType(type);
    setExtraRunsInput(type === 'bye' || type === 'leg-bye' ? 1 : 0);
    setNoBallBatRuns(0);
  };

  const handleConfirmExtra = async () => {
    if (!extraSheetType) return;
    let outcome: RecordDeliveryOutcome;
    if (extraSheetType === 'no-ball') {
      outcome = await recordDelivery({
        batRuns: noBallBatRuns,
        extraType: 'no-ball',
        extraRuns: noBallBatRuns > 0 ? 0 : extraRunsInput,
      });
    } else if (extraSheetType === 'wide') {
      outcome = await recordDelivery({
        batRuns: 0,
        extraType: 'wide',
        extraRuns: extraRunsInput,
      });
    } else {
      outcome = await recordDelivery({
        batRuns: 0,
        extraType: extraSheetType,
        extraRuns: Math.max(1, extraRunsInput),
      });
    }
    if (shouldCloseSheetAfterSave(outcome)) {
      setExtraSheetType(null);
    }
  };

  const handleDismissalTypeChange = (nextType: DismissalType) => {
    const normalized = normalizeWicketFormForDismissal(
      {
        dismissalType,
        dismissedId,
        fielderId,
        wicketRuns,
        wicketExtraType,
        wicketCrossed,
      },
      nextType,
      effStrikerId || ''
    );
    setDismissalType(normalized.dismissalType);
    setDismissedId(normalized.dismissedId);
    setFielderId(normalized.fielderId);
    setWicketRuns(normalized.wicketRuns);
    setWicketExtraType(normalized.wicketExtraType);
    setWicketCrossed(normalized.wicketCrossed);
  };

  const openWicketSheet = () => {
    if (isAbandoned || isSaving) return;
    if (activeInnings.isComplete) {
      flashNotice('This innings is already complete.');
      return;
    }
    if (needsBatterSelection) {
      setBatterSheetOpen(true);
      flashNotice('Choose the incoming batter first.');
      return;
    }
    if (needsBowlerSelection) {
      setBowlerSheetOpen(true);
      flashNotice('Choose the next bowler for the new over.');
      return;
    }
    const defaultType = getDefaultDismissalType(Boolean(activeInnings.nextBallIsFreeHit));
    setDismissalType(defaultType);
    setDismissedId(effStrikerId || '');
    setFielderId('');
    setWicketRuns(0);
    setWicketExtraType('');
    setWicketCrossed(false);
    setWicketNextBatterId(activeInnings.availableBatters[0] || '');
    setWicketSheetOpen(true);
  };

  const handleConfirmWicket = async () => {
    const validation = buildWicketDeliveryPayload(
      {
        dismissalType,
        dismissedId,
        fielderId,
        wicketRuns,
        wicketExtraType,
        wicketCrossed,
      },
      {
        isFreeHit: Boolean(activeInnings.nextBallIsFreeHit),
        strikerId: effStrikerId || '',
        nextBatterId: wicketNextBatterId,
      }
    );
    if (!validation.ok) {
      flashNotice(validation.error, 'error');
      return;
    }
    const outcome = await recordDelivery(validation.payload);
    if (shouldCloseSheetAfterSave(outcome)) {
      setWicketSheetOpen(false);
    }
  };

  const handleStartSecondInnings = async () => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (!s2Striker) {
      flashNotice('Choose opening striker for 2nd innings.');
      return;
    }
    if (!match.config.lastManBatting && (!s2NonStriker || s2NonStriker === s2Striker)) {
      flashNotice('Choose two different opening batters.');
      return;
    }
    if (!s2Bowler) {
      flashNotice('Choose opening bowler for 2nd innings.');
      return;
    }

    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) return 'abandoned' as const;
        if (latest.inningsMeta[2]) return 'exists' as const;
        const updated: Match = {
          ...latest,
          status: 'live',
          currentInningsNumber: 2,
          inningsMeta: {
            ...latest.inningsMeta,
            2: {
              inningsNumber: 2,
              battingSideId: inn2Sides.battingSide.id,
              bowlingSideId: inn2Sides.bowlingSide.id,
              openerStrikerId: s2Striker,
              openerNonStrikerId: s2NonStriker && s2NonStriker !== s2Striker ? s2NonStriker : '',
              openingBowlerId: s2Bowler,
              target: inn1.totalRuns + 1,
              startedAt: Date.now(),
            },
          },
          updatedAt: Date.now(),
        };
        await db.matches.put(updated);
        await refreshMatchSummary(match.id);
        return 'started' as const;
      });
    }, 'Failed to start 2nd innings. Please try again.');

    if (!res.ok) return;
    if (res.value === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    clearTransientCreaseState();
  };

  const handleDeclareInnings = async () => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) return 'abandoned' as const;
        const meta = latest.inningsMeta[activeInningsNumber];
        if (!meta) return 'missing' as const;
        const updated: Match = {
          ...latest,
          inningsMeta: {
            ...latest.inningsMeta,
            [activeInningsNumber]: { ...meta, declared: true, endedAt: Date.now() },
          },
          updatedAt: Date.now(),
        };
        await db.matches.put(updated);
        await refreshMatchSummary(match.id);
        return 'declared' as const;
      });
    }, 'Failed to end innings. Please try again.');

    if (!res.ok) return;
    setDeclareConfirm(false);
    if (res.value === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    clearTransientCreaseState();
  };

  const handleAbandonMatch = async () => {
    if (isAbandoned) {
      flashNotice('This match is already abandoned.', 'error');
      setEndMatchConfirm(false);
      return;
    }
    const res = await runExclusiveWrite(async () => {
      await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) return;
        await db.matches.update(match.id, {
          status: 'abandoned',
          result: { type: 'abandoned', summary: 'Match abandoned' },
          updatedAt: Date.now(),
        });
      });
    }, 'Failed to abandon match. Please try again.');

    if (!res.ok) return;
    setEndMatchConfirm(false);
    clearTransientCreaseState();
    onOpenScorecard();
  };

  const handleSaveEditedBall = async () => {
    if (!editingBall) return;
    if (isAbandoned) {
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const normalized = normalizeEditedDelivery(editingBall);
    if (!normalized.ok) {
      setEditBallError(normalized.error);
      flashNotice(normalized.error, 'error');
      return;
    }
    const ballToSave = stripDerivedDeliveryFields(normalized.event);
    setEditBallError('');
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return 'abandoned' as const;
        }
        await db.deliveries.put(ballToSave);
        await refreshMatchSummary(match.id);
        return 'saved' as const;
      });
    }, 'Failed to save delivery correction. Please try again.');

    if (!res.ok) {
      setEditBallError('Failed to save delivery correction. Please try again.');
      return;
    }
    if (res.value === 'abandoned') {
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    clearTransientCreaseState();
    setEditingBall(null);
    setEditBallError('');
    flashNotice('Delivery updated & score recalculated.');
  };

  const handleDeleteEditedBall = async () => {
    if (!editingBall) return;
    if (isAbandoned) {
      setDeleteBallConfirm(false);
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const ballId = editingBall.id;
    setEditBallError('');
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return 'abandoned' as const;
        }
        await db.deliveries.delete(ballId);
        await refreshMatchSummary(match.id);
        return 'deleted' as const;
      });
    }, 'Failed to delete delivery. Please try again.');

    if (!res.ok) {
      setDeleteBallConfirm(false);
      setEditBallError('Failed to delete delivery. Please try again.');
      return;
    }
    if (res.value === 'abandoned') {
      setDeleteBallConfirm(false);
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    clearTransientCreaseState();
    setDeleteBallConfirm(false);
    setEditingBall(null);
    setEditBallError('');
    flashNotice('Delivery removed.');
  };

  const ballsLeft = activeInnings.requiredBalls;
  const maxOversBowler = match.config.maxOversPerBowler;

  const badgeClass = (label: string) => {
    if (label.startsWith('W')) {
      return 'bg-[#C02E2E] text-white border-[#C02E2E]';
    }
    if (label === '4') {
      return 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]';
    }
    if (label === '6') {
      return 'bg-[#1D4ED8] text-white border-[#1D4ED8]';
    }
    if (label.includes('wd') || label.includes('nb') || label.includes('lb') || label.endsWith('b')) {
      return 'bg-[#B45309]/15 text-[#B45309] dark:text-[#F59E0B] border-[#B45309]/40';
    }
    return 'bg-[#F4F6F5] dark:bg-[#1B2621] text-[#111815] dark:text-[#F1F5F3] border-[#DFE4E1] dark:border-[#2B3B33]';
  };

  return (
    <div className="space-y-4">
      {/* Compact Sub-header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium text-[#111815] dark:text-[#F1F5F3]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Dashboard</span>
        </button>

        <div className="text-xs text-[#526059] dark:text-[#8FA098] truncate hidden sm:block">
          {match.title} · {match.config.oversPerInnings} ov · {match.mode === 'casual' ? 'Casual' : 'Team'}
        </div>

        <button
          type="button"
          onClick={onOpenScorecard}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium text-[#111815] dark:text-[#F1F5F3]"
        >
          <ClipboardList className="w-4 h-4" />
          <span>Scorecard</span>
        </button>
      </div>

      {uiNotice && (
        <div
          role={uiNoticeType === 'error' ? 'alert' : 'status'}
          className={`rounded-xl text-white text-xs font-medium px-4 py-2 text-center ${
            uiNoticeType === 'error' ? 'bg-[#C02E2E]' : 'bg-[#0E6B47] dark:bg-[#22A06B]'
          }`}
        >
          {uiNotice}
        </div>
      )}

      {/* Responsive Split: Left = Broadcast Scoreboard & Active Batters/Bowler, Right = One-Handed Keypad */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-7 space-y-4">
          {/* Broadcast Scoreboard Card */}
          <div className="rounded-2xl bg-[#10201A] dark:bg-[#131B17] border border-[#1E3B2F] dark:border-[#2B463B] p-5 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CC4B1]">
              <span className="font-semibold text-[#E6F2EC] truncate">
                {activeSides.battingSide.name}
                {activeInningsNumber === 2 ? ' · Chasing ' + (inn1.totalRuns + 1) : ' · 1st Innings'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {activeInnings.nextBallIsFreeHit && (
                  <span
                    role="status"
                    className="inline-flex items-center rounded-md bg-[#F59E0B] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[#111815] shadow-xs"
                  >
                    FREE HIT
                  </span>
                )}
                <span className="font-mono-num">
                  CRR {activeInnings.runRate.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-4">
              <div className="font-display text-6xl md:text-7xl font-bold leading-none tracking-tight tabular-nums">
                {activeInnings.totalRuns}/{activeInnings.wickets}
              </div>
              <div className="text-right">
                <div className="font-mono-num text-2xl md:text-3xl font-bold text-[#E6F2EC]">
                  {activeInnings.oversDisplay}
                </div>
                <div className="text-xs text-[#9CC4B1] font-mono-num">
                  of {match.config.oversPerInnings}.0 ov
                </div>
              </div>
            </div>

            {/* Chase Target / 1st Innings Summary */}
            <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B7D6C8]">
              {activeInningsNumber === 2 && activeInnings.target !== undefined ? (
                <>
                  <span>
                    {match.status === 'completed' && match.result
                      ? match.result.summary
                      : `Need ${activeInnings.requiredRuns} off ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'}`}
                  </span>
                  {match.status !== 'completed' && (
                    <span className="font-mono-num">
                      RRR {(activeInnings.requiredRunRate || 0).toFixed(2)}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span>
                    Extras: {activeInnings.extras.total} (wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}, b {activeInnings.extras.byes}, lb {activeInnings.extras.legByes})
                  </span>
                  <span className="font-mono-num">
                    {activeInnings.currentOverBalls.length > 0
                      ? `This ov: ${activeInnings.currentOverBalls.reduce((s, b) => s + b.totalRunsThisBall, 0)}`
                      : 'New over'}
                  </span>
                </>
              )}
            </div>

            {/* Current Over Ball Tracker */}
            <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
              {activeInnings.currentOverBalls.length === 0 ? (
                <span className="text-xs text-[#88AB9B]">Awaiting first ball of the over</span>
              ) : (
                activeInnings.currentOverBalls.map((b) =>
                  isAbandoned ? (
                    <span
                      key={b.event.id}
                      className={`min-w-[38px] h-9 px-2 inline-flex items-center justify-center rounded-lg border font-mono-num text-xs font-bold shrink-0 ${badgeClass(b.badgeLabel)}`}
                    >
                      {b.badgeLabel}
                    </span>
                  ) : (
                    <button
                      key={b.event.id}
                      type="button"
                      disabled={isSaving}
                      onClick={() => openEditBall(b.event)}
                      title="Tap to edit this ball"
                      className={`min-w-[38px] h-9 px-2 rounded-lg border font-mono-num text-xs font-bold shrink-0 transition-transform active:scale-95 disabled:opacity-60 ${badgeClass(b.badgeLabel)}`}
                    >
                      {b.badgeLabel}
                    </button>
                  )
                )
              )}
            </div>
          </div>

          {/* Active Crease Players Table */}
          <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between text-[11px] font-medium text-[#526059] dark:text-[#8FA098]">
              <span>Batters at Crease</span>
              <span className="font-mono-num">R (B) · 4s · 6s · SR</span>
            </div>

            <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
              {/* Striker */}
              <div className="px-4 py-3 flex items-center justify-between gap-3 bg-[#0E6B47]/6 dark:bg-[#22A06B]/10">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-[#111815] dark:text-[#F1F5F3] truncate">
                      {effStrikerId ? playerMap.get(effStrikerId)?.name || 'Batter' : 'Select Batter'}
                    </span>
                    <span className="text-xs font-bold text-[#0E6B47] dark:text-[#22A06B]">*</span>
                  </div>
                  <div className="text-[11px] text-[#0E6B47] dark:text-[#22A06B]">On strike</div>
                </div>
                <div className="font-mono-num text-right shrink-0">
                  <span className="text-base font-bold text-[#111815] dark:text-[#F1F5F3]">
                    {strikerStats?.runs ?? 0}
                  </span>
                  <span className="text-xs text-[#526059] dark:text-[#8FA098] ml-1">
                    ({strikerStats?.balls ?? 0})
                  </span>
                  <span className="hidden sm:inline text-xs text-[#526059] dark:text-[#8FA098] ml-3">
                    {strikerStats?.fours ?? 0} · {strikerStats?.sixes ?? 0} · {(strikerStats?.strikeRate ?? 0).toFixed(1)}
                  </span>
                </div>
              </div>

              {/* Non-striker */}
              {(!match.config.lastManBatting || effNonStrikerId) && (
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#111815] dark:text-[#F1F5F3] truncate">
                      {effNonStrikerId ? playerMap.get(effNonStrikerId)?.name || 'Batter' : 'Waiting for batter'}
                    </div>
                    <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">Non-striker</div>
                  </div>
                  <div className="font-mono-num text-right shrink-0">
                    <span className="text-base font-semibold text-[#111815] dark:text-[#F1F5F3]">
                      {nonStrikerStats?.runs ?? 0}
                    </span>
                    <span className="text-xs text-[#526059] dark:text-[#8FA098] ml-1">
                      ({nonStrikerStats?.balls ?? 0})
                    </span>
                    <span className="hidden sm:inline text-xs text-[#526059] dark:text-[#8FA098] ml-3">
                      {nonStrikerStats?.fours ?? 0} · {nonStrikerStats?.sixes ?? 0} · {(nonStrikerStats?.strikeRate ?? 0).toFixed(1)}
                    </span>
                  </div>
                </div>
              )}

              {/* Active Bowler */}
              <div className="px-4 py-3 flex items-center justify-between gap-3 bg-[#F8FAF9] dark:bg-[#101713]">
                <div className="min-w-0">
                  <div className="text-xs text-[#526059] dark:text-[#8FA098]">Bowler</div>
                  <button
                    type="button"
                    disabled={isAbandoned || isSaving}
                    onClick={() => {
                      if (!isAbandoned && !isSaving) setBowlerSheetOpen(true);
                    }}
                    className="text-sm font-semibold text-[#111815] dark:text-[#F1F5F3] hover:text-[#0E6B47] dark:hover:text-[#22A06B] truncate text-left disabled:hover:text-[#111815] dark:disabled:hover:text-[#F1F5F3] disabled:cursor-default"
                  >
                    {effBowlerId ? playerMap.get(effBowlerId)?.name || 'Bowler' : 'Select Bowler'}
                  </button>
                </div>
                <div className="font-mono-num text-right shrink-0">
                  <span className="text-base font-bold text-[#111815] dark:text-[#F1F5F3]">
                    {bowlerStats?.wickets ?? 0}-{bowlerStats?.runsConceded ?? 0}
                  </span>
                  <span className="text-xs text-[#526059] dark:text-[#8FA098] ml-1.5">
                    ({bowlerStats?.oversDisplay ?? '0.0'})
                  </span>
                  <span className="hidden sm:inline text-xs text-[#526059] dark:text-[#8FA098] ml-3">
                    Ec {(bowlerStats?.economy ?? 0).toFixed(1)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Recent Ball Log (Desktop + scroll mobile) */}
          {activeInnings.deliveries.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 hidden lg:block">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-[#526059] dark:text-[#8FA098]">
                  {isAbandoned ? 'Recent Balls (read-only)' : 'Recent Balls (tap to edit or correct)'}
                </h3>
                <span className="text-xs text-[#526059] dark:text-[#8FA098]">
                  {activeInnings.deliveries.length} events saved
                </span>
              </div>
              <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A] max-h-52 overflow-y-auto">
                {[...activeInnings.deliveries].reverse().slice(0, 12).map((d) => (
                  <button
                    key={d.event.id}
                    type="button"
                    disabled={isAbandoned || isSaving}
                    onClick={() => openEditBall(d.event)}
                    className="w-full py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-[#F4F6F5] dark:hover:bg-[#18221D] px-2 rounded-lg disabled:hover:bg-transparent disabled:cursor-default disabled:opacity-80"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono-num text-[#526059] dark:text-[#8FA098] w-8 shrink-0">
                        {d.overBallLabel}
                      </span>
                      <span className={`min-w-[34px] text-center px-1.5 py-0.5 rounded-md border font-mono-num font-bold text-[11px] ${badgeClass(d.badgeLabel)}`}>
                        {d.badgeLabel}
                      </span>
                      <span className="truncate text-[#111815] dark:text-[#F1F5F3]">
                        {playerNameMap[d.event.bowlerId] || 'Bowler'} to {playerNameMap[d.event.strikerId] || 'Batter'}
                        {(() => {
                          const display = getDeliveryDismissalDisplay(d);
                          if (!display.label) return null;
                          if (display.isDisallowedFreeHit) {
                            return (
                              <span className="text-[#526059] dark:text-[#8FA098] italic">
                                {` — ${display.label}`}
                              </span>
                            );
                          }
                          return ` — ${display.label}`;
                        })()}
                      </span>
                    </div>
                    <span className="font-mono-num text-[#526059] dark:text-[#8FA098] shrink-0">
                      {d.scoreAfter.runs}/{d.scoreAfter.wickets}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: ONE-HANDED THUMB SCORING CONSOLE OR STATE TRANSITION */}
        <div className="lg:col-span-5">
          {isAbandoned ? (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 text-center space-y-4">
              <div className="text-xs font-semibold text-[#C02E2E] dark:text-[#EF5350]">
                Match Abandoned · Read-Only
              </div>
              <h2 className="font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                {match.result?.summary || 'Match abandoned'}
              </h2>
              <p className="text-xs text-[#526059] dark:text-[#8FA098]">
                Scoring, edits, and deletions are disabled for abandoned matches. All recorded deliveries remain available to view.
              </p>
              <div className="text-sm font-mono-num text-[#526059] dark:text-[#8FA098] space-y-1">
                <div>{inn1Sides.battingSide.name}: {inn1.totalRuns}/{inn1.wickets} ({inn1.oversDisplay})</div>
                {inn2 && <div>{inn2Sides.battingSide.name}: {inn2.totalRuns}/{inn2.wickets} ({inn2.oversDisplay})</div>}
              </div>
              <div className="pt-2 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={onOpenScorecard}
                  className="w-full min-h-[48px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold"
                >
                  View Full Scorecard
                </button>
                <button
                  type="button"
                  onClick={onBack}
                  className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3]"
                >
                  Back to Dashboard
                </button>
              </div>
            </div>
          ) : match.status === 'completed' ? (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 text-center space-y-4">
              <div className="text-xs font-semibold text-[#0E6B47] dark:text-[#22A06B]">
                Match Complete
              </div>
              <h2 className="font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                {match.result?.summary || 'Result recorded'}
              </h2>
              <div className="text-sm font-mono-num text-[#526059] dark:text-[#8FA098] space-y-1">
                <div>{inn1Sides.battingSide.name}: {inn1.totalRuns}/{inn1.wickets} ({inn1.oversDisplay})</div>
                {inn2 && <div>{inn2Sides.battingSide.name}: {inn2.totalRuns}/{inn2.wickets} ({inn2.oversDisplay})</div>}
              </div>
              <div className="pt-2 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={onOpenScorecard}
                  className="w-full min-h-[48px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold"
                >
                  View Full Scorecard
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleUndo}
                  className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-60"
                >
                  Undo Last Ball
                </button>
              </div>
            </div>
          ) : match.status === 'innings-break' && !match.inningsMeta[2] ? (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
              <div>
                <div className="text-xs font-semibold text-[#B45309] dark:text-[#F59E0B]">
                  Innings Break
                </div>
                <h2 className="font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3] mt-1">
                  Target: {inn1.totalRuns + 1}
                </h2>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
                  {inn2Sides.battingSide.name} need {inn1.totalRuns + 1} runs in {match.config.oversPerInnings} overs to win.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Opening striker ({inn2Sides.battingSide.shortCode})
                  </label>
                  <select
                    value={s2Striker}
                    onChange={(e) => setS2Striker(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                  >
                    <option value="">Select striker...</option>
                    {inn2Sides.battingSide.playerIds.map((id) => (
                      <option key={id} value={id}>{playerMap.get(id)?.name || id}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Non-striker ({inn2Sides.battingSide.shortCode})
                  </label>
                  <select
                    value={s2NonStriker}
                    onChange={(e) => setS2NonStriker(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                  >
                    <option value="">{match.config.lastManBatting ? 'None' : 'Select non-striker...'}</option>
                    {inn2Sides.battingSide.playerIds
                      .filter((id) => id !== s2Striker)
                      .map((id) => (
                        <option key={id} value={id}>{playerMap.get(id)?.name || id}</option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Opening bowler ({inn2Sides.bowlingSide.shortCode})
                  </label>
                  <select
                    value={s2Bowler}
                    onChange={(e) => setS2Bowler(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                  >
                    <option value="">Select bowler...</option>
                    {inn2Sides.bowlingSide.playerIds.map((id) => (
                      <option key={id} value={id}>{playerMap.get(id)?.name || id}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={isSaving}
                onClick={handleStartSecondInnings}
                className="w-full min-h-[50px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold disabled:opacity-60"
              >
                Start 2nd Innings
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleUndo}
                className="w-full min-h-[42px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#526059] dark:text-[#8FA098] disabled:opacity-60"
              >
                Undo last ball of 1st innings
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 space-y-3">
              {/* Contextual Prompts for Next Batter / Bowler */}
              {needsBatterSelection && (
                <button
                  type="button"
                  onClick={() => setBatterSheetOpen(true)}
                  className="w-full min-h-[48px] rounded-xl bg-[#C02E2E] text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Select Next Batter</span>
                </button>
              )}
              {needsBowlerSelection && !needsBatterSelection && (
                <button
                  type="button"
                  onClick={() => setBowlerSheetOpen(true)}
                  className="w-full min-h-[48px] rounded-xl bg-[#B45309] text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <span>Over Complete · Select Next Bowler</span>
                </button>
              )}

              {/* Primary Runs Keypad (Large >= 60px targets for one-handed mobile scoring) */}
              <div className="grid grid-cols-4 gap-2.5">
                {[0, 1, 2, 3].map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={isSaving}
                    onClick={() => recordDelivery({ batRuns: r, extraRuns: 0 })}
                    className="h-[62px] rounded-2xl bg-[#F4F6F5] dark:bg-[#1B2621] hover:bg-[#E7ECE9] dark:hover:bg-[#24332C] border border-[#DFE4E1] dark:border-[#2B3B33] font-display text-3xl font-bold text-[#111815] dark:text-[#F1F5F3] active:scale-[0.96] transition-transform disabled:opacity-60"
                  >
                    {r === 0 ? '0' : r}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => recordDelivery({ batRuns: 4, extraRuns: 0 })}
                  className="h-[64px] rounded-2xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white font-display text-3xl font-bold active:scale-[0.96] transition-transform disabled:opacity-60"
                >
                  4
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => recordDelivery({ batRuns: 6, extraRuns: 0 })}
                  className="h-[64px] rounded-2xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-display text-3xl font-bold active:scale-[0.96] transition-transform disabled:opacity-60"
                >
                  6
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={openWicketSheet}
                  className="h-[64px] rounded-2xl bg-[#C02E2E] hover:bg-[#A62525] text-white font-display text-2xl font-bold tracking-wide active:scale-[0.96] transition-transform disabled:opacity-60"
                >
                  OUT
                </button>
              </div>

              {/* Extras Row */}
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    { id: 'wide', label: 'Wide' },
                    { id: 'no-ball', label: 'No Ball' },
                    { id: 'bye', label: 'Bye' },
                    { id: 'leg-bye', label: 'Leg Bye' },
                  ] as const
                ).map((ext) => (
                  <button
                    key={ext.id}
                    type="button"
                    disabled={isSaving}
                    onClick={() => openExtraSheet(ext.id)}
                    className="min-h-[48px] rounded-xl bg-[#B45309]/10 hover:bg-[#B45309]/20 border border-[#B45309]/30 text-[#B45309] dark:text-[#F59E0B] text-xs font-semibold active:scale-[0.97] transition-transform disabled:opacity-60"
                  >
                    {ext.label}
                  </button>
                ))}
              </div>

              {/* Utility Controls */}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#DFE4E1] dark:border-[#23302A]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setManualSwapForSeq(isSwapped ? null : lastSeq)}
                  className="min-h-[44px] px-2 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Swap</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setBowlerSheetOpen(true)}
                  className="min-h-[44px] px-2 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <span>Bowler</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleUndo}
                  className="min-h-[44px] px-2 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
              </div>

              {/* Secondary Match Actions */}
              <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setDeclareConfirm(true)}
                  className="min-h-[36px] px-2 text-[#526059] dark:text-[#8FA098] hover:text-[#111815] dark:hover:text-[#F1F5F3] font-medium inline-flex items-center gap-1 disabled:opacity-60"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>End innings</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setEndMatchConfirm(true)}
                  className="min-h-[36px] px-2 text-[#526059] dark:text-[#8FA098] hover:text-[#C02E2E] dark:hover:text-[#EF5350] font-medium disabled:opacity-60"
                >
                  Abandon match
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Extras Bottom Sheet */}
      {extraSheetType && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving) setExtraSheetType(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold capitalize">
                {extraSheetType.replace('-', ' ')}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setExtraSheetType(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {extraSheetType === 'wide' && (
              <div>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mb-3">
                  Penalty: +{match.config.widePenalty} run. Select any additional runs taken:
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {[0, 1, 2, 3, 4].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setExtraRunsInput(r)}
                      className={`min-h-[48px] rounded-xl font-mono-num text-base font-bold border ${
                        extraRunsInput === r
                          ? 'bg-[#B45309] text-white border-[#B45309]'
                          : 'border-[#DFE4E1] dark:border-[#23302A]'
                      }`}
                    >
                      +{r}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {extraSheetType === 'no-ball' && (
              <div className="space-y-4">
                <div>
                  <p className="text-xs text-[#526059] dark:text-[#8FA098] mb-2">
                    Penalty: +{match.config.noBallPenalty} run. Runs off the bat:
                  </p>
                  <div className="grid grid-cols-6 gap-2">
                    {[0, 1, 2, 3, 4, 6].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setNoBallBatRuns(r);
                          if (r > 0) setExtraRunsInput(0);
                        }}
                        className={`min-h-[44px] rounded-xl font-mono-num text-sm font-bold border ${
                          noBallBatRuns === r
                            ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47]'
                            : 'border-[#DFE4E1] dark:border-[#23302A]'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
                {noBallBatRuns === 0 && (
                  <div>
                    <p className="text-xs text-[#526059] dark:text-[#8FA098] mb-2">
                      Or running byes off no-ball:
                    </p>
                    <div className="grid grid-cols-5 gap-2">
                      {[0, 1, 2, 3, 4].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setExtraRunsInput(r)}
                          className={`min-h-[44px] rounded-xl font-mono-num text-sm font-bold border ${
                            extraRunsInput === r
                              ? 'bg-[#B45309] text-white border-[#B45309]'
                              : 'border-[#DFE4E1] dark:border-[#23302A]'
                          }`}
                        >
                          +{r}b
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(extraSheetType === 'bye' || extraSheetType === 'leg-bye') && (
              <div>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mb-3">
                  Select {extraSheetType.replace('-', ' ')} runs (not credited to batter or bowler):
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {[1, 2, 3, 4, 5].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setExtraRunsInput(r)}
                      className={`min-h-[48px] rounded-xl font-mono-num text-base font-bold border ${
                        extraRunsInput === r
                          ? 'bg-[#B45309] text-white border-[#B45309]'
                          : 'border-[#DFE4E1] dark:border-[#23302A]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isSaving}
              onClick={handleConfirmExtra}
              className="w-full min-h-[48px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold disabled:opacity-60"
            >
              Record Extra
            </button>
          </div>
        </div>
      )}

      {/* Wicket Bottom Sheet */}
      {wicketSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving) setWicketSheetOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold text-[#C02E2E] dark:text-[#EF5350]">
                Record Wicket
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setWicketSheetOpen(false);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activeInnings.nextBallIsFreeHit && (
              <div className="text-xs font-medium text-[#B45309] dark:text-[#F59E0B] bg-[#B45309]/10 rounded-xl px-3 py-2">
                Free Hit active — only Run Out and Obstructing Field are valid delivery dismissals. Retired / Timed Out events keep the Free Hit.
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Dismissal type
                </label>
                <select
                  value={dismissalType}
                  onChange={(e) => handleDismissalTypeChange(e.target.value as DismissalType)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                >
                  {getAvailableDismissalOptions(Boolean(activeInnings.nextBallIsFreeHit)).map((dt) => (
                    <option key={dt} value={dt}>
                      {DISMISSAL_LABELS[dt]}
                      {activeInnings.nextBallIsFreeHit && isNonDeliveryDismissal(dt)
                        ? ' (keeps Free Hit)'
                        : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Batter dismissed
                  {!canDismissNonStriker(dismissalType) && (
                    <span className="ml-1.5 font-normal text-[#526059]/80 dark:text-[#8FA098]/80">
                      (striker only)
                    </span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {[effStrikerId, effNonStrikerId]
                    .filter((id): id is string => Boolean(id))
                    .map((id) => {
                      const isNonStriker = id !== effStrikerId;
                      const blocked = isNonStriker && !canDismissNonStriker(dismissalType);
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={blocked}
                          onClick={() => {
                            if (!blocked) setDismissedId(id);
                          }}
                          className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold border truncate disabled:opacity-40 disabled:cursor-not-allowed ${
                            dismissedId === id
                              ? 'bg-[#C02E2E] text-white border-[#C02E2E]'
                              : 'border-[#DFE4E1] dark:border-[#23302A]'
                          }`}
                        >
                          {playerMap.get(id)?.shortName || 'Batter'}
                          {id === effStrikerId ? ' *' : ''}
                        </button>
                      );
                    })}
                </div>
              </div>

              {supportsFielderSelection(dismissalType) && (
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Fielder / keeper
                  </label>
                  <select
                    value={fielderId}
                    onChange={(e) => setFielderId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                  >
                    <option value="">Unspecified / substitute</option>
                    {activeSides.bowlingSide.playerIds.map((id) => (
                      <option key={id} value={id}>{playerMap.get(id)?.name || id}</option>
                    ))}
                  </select>
                </div>
              )}

              {dismissalType === 'run-out' && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Runs completed
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={MAX_WICKET_RUNS}
                        step={1}
                        value={Number.isFinite(wicketRuns) ? wicketRuns : ''}
                        onChange={(e) =>
                          setWicketRuns(e.target.value === '' ? 0 : Number(e.target.value))
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                        Extra on ball
                      </label>
                      <select
                        value={wicketExtraType}
                        onChange={(e) => setWicketExtraType(e.target.value as '' | ExtraType)}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                      >
                        <option value="">None (bat runs)</option>
                        <option value="wide">Wide</option>
                        <option value="no-ball">No Ball</option>
                        <option value="bye">Bye</option>
                        <option value="leg-bye">Leg Bye</option>
                      </select>
                    </div>
                  </div>
                  <label className="flex items-center justify-between min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] text-sm cursor-pointer">
                    <span>Batters crossed before wicket</span>
                    <input
                      type="checkbox"
                      checked={wicketCrossed}
                      onChange={(e) => setWicketCrossed(e.target.checked)}
                      className="w-4 h-4 accent-[#C02E2E]"
                    />
                  </label>
                </div>
              )}

              {activeInnings.availableBatters.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Incoming batter
                  </label>
                  <select
                    value={wicketNextBatterId}
                    onChange={(e) => setWicketNextBatterId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                  >
                    <option value="">Choose later</option>
                    {activeInnings.availableBatters.map((id) => (
                      <option key={id} value={id}>
                        {playerMap.get(id)?.name || id}
                        {activeInnings.retiredHurtBatters.includes(id) ? ' (Retired hurt)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isSaving}
              onClick={handleConfirmWicket}
              className="w-full min-h-[50px] rounded-xl bg-[#C02E2E] hover:bg-[#A62525] text-white text-sm font-semibold disabled:opacity-60"
            >
              Confirm Wicket
            </button>
          </div>
        </div>
      )}

      {/* Select Bowler Sheet */}
      {bowlerSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving) setBowlerSheetOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[80dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-2xl font-bold">Select Bowler</h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setBowlerSheetOpen(false);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-y-auto">
              {activeSides.bowlingSide.playerIds.map((id) => {
                const st = activeInnings.bowlingStats.find((b) => b.playerId === id);
                const bowledPrevOver =
                  activeInnings.awaitingNewBowler && activeInnings.lastOverBowlerId === id;
                const hitCap = Boolean(
                  maxOversBowler && st && st.legalBalls >= maxOversBowler * match.config.ballsPerOver
                );
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setPendingBowlerId(id);
                      setBowlerSheetOpen(false);
                    }}
                    className={`w-full min-h-[48px] py-2.5 flex items-center justify-between text-left ${
                      bowledPrevOver || hitCap ? 'opacity-50' : ''
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold">{playerMap.get(id)?.name || id}</div>
                      <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">
                        {bowledPrevOver
                          ? 'Bowled last over'
                          : hitCap
                          ? `Max ${maxOversBowler} overs reached`
                          : playerMap.get(id)?.bowlingStyle.replace(/-/g, ' ') || 'Bowler'}
                      </div>
                    </div>
                    <span className="font-mono-num text-xs text-[#526059] dark:text-[#8FA098]">
                      {st ? `${st.wickets}-${st.runsConceded} (${st.oversDisplay})` : '0-0 (0.0)'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Select Incoming Batter Sheet */}
      {batterSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving) setBatterSheetOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[80dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-2xl font-bold">Select Next Batter</h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setBatterSheetOpen(false);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-y-auto">
              {activeInnings.availableBatters.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setPendingBatterId(id);
                    setBatterSheetOpen(false);
                  }}
                  className="w-full min-h-[48px] py-2.5 flex items-center justify-between text-left"
                >
                  <span className="text-sm font-semibold">
                    {playerMap.get(id)?.name || id}
                  </span>
                  <span className="text-xs text-[#526059] dark:text-[#8FA098]">
                    {activeInnings.retiredHurtBatters.includes(id) ? 'Retired hurt' : playerMap.get(id)?.role || ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Edit / Correct Delivery Modal */}
      {editingBall && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving && !deleteBallConfirm) {
              setEditingBall(null);
              setEditBallError('');
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold">Correct Delivery #{editingBall.sequence}</h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) {
                    setEditingBall(null);
                    setEditBallError('');
                    setDeleteBallConfirm(false);
                  }
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editBallError && (
              <div
                role="alert"
                className="rounded-xl border border-[#C02E2E]/40 bg-[#C02E2E]/10 px-3 py-2 text-xs font-medium text-[#C02E2E] dark:text-[#FCA5A5]"
              >
                {editBallError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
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
                    editingBall.extraType === 'wide' ||
                    editingBall.extraType === 'bye' ||
                    editingBall.extraType === 'leg-bye'
                  }
                  value={Number.isFinite(editingBall.batRuns) ? editingBall.batRuns : ''}
                  onChange={(e) => {
                    setEditBallError('');
                    setEditingBall({
                      ...editingBall,
                      batRuns: e.target.value === '' ? 0 : Number(e.target.value),
                    });
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Extra type
                </label>
                <select
                  disabled={isSaving}
                  value={editingBall.extraType || ''}
                  onChange={(e) => {
                    setEditBallError('');
                    setEditingBall(
                      applyEditExtraTypeChange(
                        editingBall,
                        (e.target.value || undefined) as ExtraType | undefined
                      )
                    );
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm disabled:opacity-60"
                >
                  <option value="">None</option>
                  <option value="wide">Wide</option>
                  <option value="no-ball">No Ball</option>
                  <option value="bye">Bye</option>
                  <option value="leg-bye">Leg Bye</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                Extra runs (additional on wd/nb, or total b/lb)
              </label>
              <input
                type="number"
                min={editingBall.extraType === 'bye' || editingBall.extraType === 'leg-bye' ? 1 : 0}
                max={MAX_EDIT_RUNS}
                step={1}
                disabled={isSaving || !editingBall.extraType}
                value={Number.isFinite(editingBall.extraRuns) ? editingBall.extraRuns : ''}
                onChange={(e) => {
                  setEditBallError('');
                  setEditingBall({
                    ...editingBall,
                    extraRuns: e.target.value === '' ? 0 : Number(e.target.value),
                  });
                }}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] font-mono-num disabled:opacity-50"
              />
              {editingBall.extraType === 'no-ball' && (
                <p className="mt-1 text-[11px] text-[#526059] dark:text-[#8FA098]">
                  Enter either bat runs or running bye extra runs on a no-ball (not both at once).
                </p>
              )}
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setDeleteBallConfirm(true)}
                className="min-h-[44px] px-4 rounded-xl border border-[#C02E2E]/40 text-[#C02E2E] dark:text-[#EF5350] text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveEditedBall}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white text-sm font-semibold disabled:opacity-60"
              >
                Save Correction
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={deleteBallConfirm}
        title="Delete this delivery?"
        message={`Delivery #${editingBall?.sequence ?? ''} will be removed and match scores will be recalculated.`}
        confirmLabel="Delete Delivery"
        destructive
        busy={isSaving}
        onConfirm={handleDeleteEditedBall}
        onCancel={() => {
          if (!isSaving) setDeleteBallConfirm(false);
        }}
      />

      <ConfirmModal
        open={declareConfirm}
        title="End this innings?"
        message="This will close the current innings immediately and proceed to the innings break or final result."
        confirmLabel="End Innings"
        busy={isSaving}
        onConfirm={handleDeclareInnings}
        onCancel={() => {
          if (!isSaving) setDeclareConfirm(false);
        }}
      />

      <ConfirmModal
        open={endMatchConfirm}
        title="Abandon match?"
        message="All balls scored so far will remain saved in match history with status Abandoned."
        confirmLabel="Abandon Match"
        destructive
        busy={isSaving}
        onConfirm={handleAbandonMatch}
        onCancel={() => {
          if (!isSaving) setEndMatchConfirm(false);
        }}
      />
    </div>
  );
};
