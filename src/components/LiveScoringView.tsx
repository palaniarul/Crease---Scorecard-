import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ClipboardList,
  Flag,
  RotateCcw,
  SlidersHorizontal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  BowlerReplacementReason,
  DeliveryEvent,
  DismissalType,
  ExtraType,
  Match,
  MatchConfig,
  Player,
} from '../types/cricket';
import {
  computeInnings,
  DISMISSAL_LABELS,
  getEffectiveMatchConfig,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
  isLegalDelivery,
  isMatchRulesLocked,
  isNonDeliveryMatchEvent,
  reconstructInningsDeliveries,
} from '../engine/scoring';
import {
  countBowledDeliveries,
  formatPlayerDisplayName,
  getBowlerLegalBallsForSide,
  getEligibleRosterForSideAtDeliveryCount,
  isCommonPlayerEnabled,
} from '../engine/commonPlayer';
import {
  db,
  getDatabaseErrorMessage,
  getMembershipEventsBeyondDeliveryCount,
  recordDeliveryAtomically,
  refreshMatchSummary,
  startSecondInningsAtomically,
} from '../db/database';
import {
  buildReopenDeclaredInningsMatch,
  buildSecondInningsRollbackResult,
  buildWicketDeliveryPayload,
  canDismissNonStriker,
  clearInningsDeclarationMeta,
  getDefaultDismissalTypeForConfig,
  getDeliveryDismissalDisplay,
  getEffectiveAvailableDismissals,
  getInitialInningsBreakSelection,
  getMatchRulesLockReason,
  isExtraAllowedByRules,
  isMatchWritable,
  isNonDeliveryDismissal,
  MAX_WICKET_RUNS,
  maybeClearRulesLockedAt,
  normalizeEditedDelivery,
  normalizeWicketFormForDismissal,
  shouldCloseSheetAfterSave,
  stripDerivedDeliveryFields,
  supportsFielderSelection,
  validateMatchRulesConfig,
  type RecordDeliveryOutcome,
  type SecondInningsDraftOpeners,
} from '../utils/scoringUi';
import { ConfirmModal } from './ConfirmModal';
import { EditDeliveryModal } from './EditDeliveryModal';
import { MatchRulesEditor } from './MatchRulesEditor';
import { MembershipSheet } from './MembershipSheet';
import { RecentBallsDrawer } from './RecentBallsDrawer';

type ForcedBowlerReplacementReason = Extract<
  BowlerReplacementReason,
  'sole-remaining-batter' | 'injury' | 'unable-to-continue'
>;

export const FORCED_BOWLER_REPLACEMENT_OPTIONS: ReadonlyArray<{
  value: ForcedBowlerReplacementReason;
  label: string;
}> = [
  { value: 'sole-remaining-batter', label: 'Sole remaining batter' },
  { value: 'injury', label: 'Injury' },
  { value: 'unable-to-continue', label: 'Unable to continue' },
];

export function getUnfinishedOverBowlerIdForUi(innings: {
  awaitingNewBowler: boolean;
  currentOverBalls: readonly unknown[];
  currentBowlerId: string | null | undefined;
}): string | null {
  return !innings.awaitingNewBowler && innings.currentOverBalls.length > 0
    ? innings.currentBowlerId || null
    : null;
}

export function getAllowedMidOverBowlerReplacementReasons(params: {
  cpEnabled: boolean;
  awaitingNewBowler: boolean;
  currentOverBalls: readonly unknown[];
  currentBowlerId: string | null | undefined;
  strikerId?: string | null;
  nonStrikerId?: string | null;
}): ReadonlyArray<{
  value: ForcedBowlerReplacementReason;
  label: string;
}> {
  if (!params.cpEnabled) return [];
  const unfinishedBowlerId = getUnfinishedOverBowlerIdForUi(params);
  if (!unfinishedBowlerId) return [];
  const departingBowlerEnteredBatting =
    params.strikerId === unfinishedBowlerId || params.nonStrikerId === unfinishedBowlerId;
  if (departingBowlerEnteredBatting) {
    return FORCED_BOWLER_REPLACEMENT_OPTIONS.filter(
      (opt) => opt.value === 'sole-remaining-batter'
    );
  }
  return FORCED_BOWLER_REPLACEMENT_OPTIONS.filter(
    (opt) => opt.value === 'injury' || opt.value === 'unable-to-continue'
  );
}

export function isForcedMidOverBowlerReplacementRequired(params: {
  cpEnabled: boolean;
  awaitingNewBowler: boolean;
  currentOverBalls: readonly unknown[];
  currentBowlerId: string | null | undefined;
  strikerId?: string | null;
  nonStrikerId?: string | null;
}): boolean {
  return getAllowedMidOverBowlerReplacementReasons(params).length > 0;
}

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

  const activeInningsNumber: 1 | 2 = match.inningsMeta[2] ? 2 : 1;
  const activeInnings = activeInningsNumber === 2 && inn2 ? inn2 : inn1;
  const activeSides = activeInningsNumber === 2 ? inn2Sides : inn1Sides;
  const activeInningsMeta = match.inningsMeta[activeInningsNumber];
  const isActiveInningsDeclared = Boolean(activeInningsMeta?.declared);

  // UI transient overrides for striker swap & selected next batter / bowler before next ball
  const [manualSwapForSeq, setManualSwapForSeq] = useState<number | null>(null);
  const [pendingBatterId, setPendingBatterId] = useState<string>('');
  const [pendingBowlerId, setPendingBowlerId] = useState<string>('');
  const [pendingBowlerReplacementReason, setPendingBowlerReplacementReason] = useState<
    ForcedBowlerReplacementReason | ''
  >('');
  const [draftReplacementReason, setDraftReplacementReason] = useState<
    ForcedBowlerReplacementReason | ''
  >('');
  const [bowlerSheetError, setBowlerSheetError] = useState('');

  // Sheets & modals
  const [extraSheetType, setExtraSheetType] = useState<ExtraType | null>(null);
  const [extraRunsInput, setExtraRunsInput] = useState<number>(0);
  const [noBallBatRuns, setNoBallBatRuns] = useState<number>(0);
  const [wicketSheetOpen, setWicketSheetOpen] = useState(false);
  const [bowlerSheetOpen, setBowlerSheetOpen] = useState(false);
  const [batterSheetOpen, setBatterSheetOpen] = useState(false);
  const [endMatchConfirm, setEndMatchConfirm] = useState(false);
  const [declareConfirm, setDeclareConfirm] = useState(false);
  const [rollbackInn2Confirm, setRollbackInn2Confirm] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [draftRulesConfig, setDraftRulesConfig] = useState<MatchConfig | null>(null);
  const [rulesError, setRulesError] = useState('');
  const [editingBall, setEditingBall] = useState<DeliveryEvent | null>(null);
  const [editBallError, setEditBallError] = useState('');
  const [deleteBallConfirm, setDeleteBallConfirm] = useState(false);
  const [deleteConfirmConfirmedIssues, setDeleteConfirmConfirmedIssues] = useState(false);
  const [recentDrawerOpen, setRecentDrawerOpen] = useState(false);
  const [membershipSheetOpen, setMembershipSheetOpen] = useState(false);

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
  const pendingRollbackOpenersRef = useRef<SecondInningsDraftOpeners | null>(null);

  const effectiveConfig = useMemo(() => getEffectiveMatchConfig(match.config), [match.config]);
  const rulesLocked = isMatchRulesLocked(match, deliveries.length);
  const rulesLockReason = getMatchRulesLockReason(match, deliveries.length);
  const availableDismissals = useMemo(
    () =>
      getEffectiveAvailableDismissals(match.config, Boolean(activeInnings.nextBallIsFreeHit)),
    [match.config, activeInnings.nextBallIsFreeHit]
  );
  const maxSquadCount = Math.max(match.sideA.playerIds.length, match.sideB.playerIds.length, 1);

  const { orderedMatchDeliveries, currentBowledCount, priorBowledCountById } = useMemo(() => {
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
    return {
      orderedMatchDeliveries: ordered,
      currentBowledCount: countBowledDeliveries(ordered, isNonDeliveryMatchEvent),
      priorBowledCountById: map,
    };
  }, [deliveries]);

  const cpEnabled = isCommonPlayerEnabled(match);

  const inn2EligibleBattingIds = useMemo(
    () =>
      cpEnabled
        ? getEligibleRosterForSideAtDeliveryCount(
            match,
            inn2Sides.battingSide.id,
            currentBowledCount
          )
        : inn2Sides.battingSide.playerIds,
    [cpEnabled, match, inn2Sides.battingSide.id, inn2Sides.battingSide.playerIds, currentBowledCount]
  );

  const inn2EligibleBowlingIds = useMemo(
    () =>
      cpEnabled
        ? getEligibleRosterForSideAtDeliveryCount(
            match,
            inn2Sides.bowlingSide.id,
            currentBowledCount
          )
        : inn2Sides.bowlingSide.playerIds,
    [cpEnabled, match, inn2Sides.bowlingSide.id, inn2Sides.bowlingSide.playerIds, currentBowledCount]
  );

  const activeEligibleBowlingIds = useMemo(
    () =>
      cpEnabled
        ? getEligibleRosterForSideAtDeliveryCount(
            match,
            activeSides.bowlingSide.id,
            currentBowledCount
          )
        : activeSides.bowlingSide.playerIds,
    [cpEnabled, match, activeSides.bowlingSide.id, activeSides.bowlingSide.playerIds, currentBowledCount]
  );

  const isAbandoned = !isMatchWritable(match.status);
  const hasSecondInnings = Boolean(match.inningsMeta[2]);
  const canRollbackInn2 =
    !isAbandoned && activeInningsNumber === 2 && activeInnings.deliveries.length === 0;

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Initialize 2nd-innings opener defaults once per innings-break entry (F4-D2).
  // When returning from an empty 2nd-innings rollback (F4-C2), restore prior opener picks.
  useEffect(() => {
    if (match.status === 'innings-break' && !hasSecondInnings) {
      if (inningsBreakInitRef.current !== match.id) {
        inningsBreakInitRef.current = match.id;
        const rolledBackDraft = pendingRollbackOpenersRef.current;
        if (rolledBackDraft) {
          pendingRollbackOpenersRef.current = null;
          setS2Striker(rolledBackDraft.strikerId);
          setS2NonStriker(rolledBackDraft.nonStrikerId);
          setS2Bowler(rolledBackDraft.bowlerId);
        } else {
          const defaults = getInitialInningsBreakSelection(
            inn2EligibleBattingIds,
            inn2EligibleBowlingIds
          );
          setS2Striker(defaults.strikerId);
          setS2NonStriker(defaults.nonStrikerId);
          setS2Bowler(defaults.bowlerId);
        }
      }
    } else if (inningsBreakInitRef.current === match.id) {
      inningsBreakInitRef.current = null;
    }
  }, [
    match.id,
    match.status,
    hasSecondInnings,
    inn2EligibleBattingIds,
    inn2EligibleBowlingIds,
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
  const unfinishedOverBowlerId = getUnfinishedOverBowlerIdForUi(activeInnings);
  const allowedReplacementReasons = getAllowedMidOverBowlerReplacementReasons({
    cpEnabled,
    awaitingNewBowler: activeInnings.awaitingNewBowler,
    currentOverBalls: activeInnings.currentOverBalls,
    currentBowlerId: activeInnings.currentBowlerId,
    strikerId: effStrikerId,
    nonStrikerId: effNonStrikerId,
  });
  const departingBowlerEnteredBatting = Boolean(
    unfinishedOverBowlerId &&
      (effStrikerId === unfinishedOverBowlerId || effNonStrikerId === unfinishedOverBowlerId)
  );
  const requiresForcedReplacementReason = allowedReplacementReasons.length > 0;
  const eligibleFielderIds = useMemo(() => {
    if (!cpEnabled) return activeEligibleBowlingIds;
    const excluded = new Set<string>();
    if (effStrikerId) excluded.add(effStrikerId);
    if (effNonStrikerId) excluded.add(effNonStrikerId);
    if (wicketNextBatterId) excluded.add(wicketNextBatterId);
    return activeEligibleBowlingIds.filter((id) => !excluded.has(id));
  }, [cpEnabled, activeEligibleBowlingIds, effStrikerId, effNonStrikerId, wicketNextBatterId]);
  const needsBatterSelection =
    !activeInnings.isComplete &&
    ((activeInnings.awaitingNewBatter && !pendingBatterId) ||
      (!effStrikerId && activeInnings.availableBatters.length > 0));
  const needsBowlerSelection =
    !activeInnings.isComplete && activeInnings.awaitingNewBowler && !pendingBowlerId;

  const strikerStats = activeInnings.battingStats.find((b) => b.playerId === effStrikerId);
  const nonStrikerStats = activeInnings.battingStats.find((b) => b.playerId === effNonStrikerId);
  const bowlerStats = activeInnings.bowlingStats.find((b) => b.playerId === effBowlerId);

  const closeBowlerSheet = (resetPendingSelection = false) => {
    setDraftReplacementReason('');
    setBowlerSheetError('');
    if (resetPendingSelection) {
      setPendingBowlerId('');
      setPendingBowlerReplacementReason('');
    }
    setBowlerSheetOpen(false);
  };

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

    const manualIncomingBatterId =
      activeInnings.awaitingNewBatter && pendingBatterId ? pendingBatterId : undefined;
    const isMidOverReplacementSubmission = Boolean(
      unfinishedOverBowlerId && effBowlerId && effBowlerId !== unfinishedOverBowlerId
    );
    const isRetirementOnlySubmission = Boolean(
      partial.wicket && isNonDeliveryMatchEvent({ wicket: partial.wicket } as DeliveryEvent)
    );
    const isSelectedReasonAllowed = allowedReplacementReasons.some(
      (opt) => opt.value === pendingBowlerReplacementReason
    );
    if (
      !isRetirementOnlySubmission &&
      requiresForcedReplacementReason &&
      isMidOverReplacementSubmission &&
      !isSelectedReasonAllowed
    ) {
      setBowlerSheetError(
        departingBowlerEnteredBatting
          ? 'Select sole remaining batter reason before replacing the unfinished-over bowler.'
          : 'Select injury or unable to continue before replacing the unfinished-over bowler.'
      );
      setBowlerSheetOpen(true);
      flashNotice('Select a replacement bowler and reason first.', 'error');
      return 'blocked';
    }
    const res = await runExclusiveWrite(async () => {
      return await recordDeliveryAtomically({
        matchId: match.id,
        expectedInningsNumber: activeInningsNumber,
        strikerId: effStrikerId,
        nonStrikerId: effNonStrikerId || '',
        bowlerId: effBowlerId,
        isSwapped,
        manualBowler: Boolean(pendingBowlerId),
        bowlerReplacementReason:
          isMidOverReplacementSubmission && pendingBowlerReplacementReason
            ? pendingBowlerReplacementReason
            : undefined,
        manualIncomingBatterId,
        manualIncomingBatterEnd: manualIncomingBatterId
          ? activeInnings.awaitingBatterEnd || 'striker'
          : undefined,
        batRuns: partial.batRuns,
        extraType: partial.extraType,
        extraRuns: partial.extraRuns,
        wicket: partial.wicket,
        note: partial.note,
        playerNameMap,
      });
    }, 'Failed to save delivery. Please try again.');

    if (!res.ok) return 'failed';
    if (res.value.status === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return 'blocked';
    }
    if (res.value.status === 'rule-blocked' || res.value.status === 'validation-blocked') {
      if (
        res.value.error.includes('bowlerReplacementReason') ||
        res.value.error.includes('Forced mid-over bowler replacement')
      ) {
        setBowlerSheetError(res.value.error);
        setBowlerSheetOpen(true);
      }
      flashNotice(res.value.error, 'error');
      return 'blocked';
    }
    clearTransientCreaseState();
    return 'saved';
  };

  const clearTransientCreaseState = () => {
    setManualSwapForSeq(null);
    setPendingBatterId('');
    setPendingBowlerId('');
    setPendingBowlerReplacementReason('');
    setDraftReplacementReason('');
    setBowlerSheetError('');
  };

  const openEditBall = (event: DeliveryEvent) => {
    if (isAbandoned || isSaving) return;
    const raw = deliveries.find((d) => d.id === event.id) || event;
    setRecentDrawerOpen(false);
    setEditingBall(stripDerivedDeliveryFields(raw));
    setEditBallError('');
    setDeleteBallConfirm(false);
  };

  const handleRequestDeleteFromDrawer = (event: DeliveryEvent) => {
    if (isAbandoned || isSaving) return;
    const raw = stripDerivedDeliveryFields(
      deliveries.find((d) => d.id === event.id) || event
    );
    const meta = match.inningsMeta[raw.inningsNumber];
    if (!meta) return;
    const innEvents = deliveries
      .filter((d) => d.inningsNumber === raw.inningsNumber)
      .sort((a, b) => a.sequence - b.sequence);
    const candidateEvents = innEvents.filter((d) => d.id !== raw.id);
    const sides = getMatchSidesForInnings(match, raw.inningsNumber);
    const inn2Count =
      raw.inningsNumber === 1
        ? deliveries.filter((d) => d.inningsNumber === 2).length
        : undefined;
    const recon = reconstructInningsDeliveries(
      meta,
      innEvents,
      candidateEvents,
      sides.battingSide,
      match.config,
      {
        match,
        priorDeliveries:
          raw.inningsNumber === 2
            ? deliveries.filter((d) => d.inningsNumber === 1)
            : undefined,
        playerNameMap,
        target: raw.inningsNumber === 2 ? inn1.totalRuns + 1 : undefined,
        externalPenaltyRuns: getExternalFieldingPenaltyRuns(deliveries, raw.inningsNumber),
        editedSequence: raw.sequence,
        innings2DeliveryCount: inn2Count,
      }
    );

    setRecentDrawerOpen(false);
    setEditingBall(raw);
    setEditBallError('');
    setDeleteConfirmConfirmedIssues(false);
    const hasBlockingOrConfirm = recon.issues.some(
      (i) => i.severity === 'error' || i.severity === 'confirm'
    );
    setDeleteBallConfirm(!hasBlockingOrConfirm);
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
        const targetInningsNumber: 1 | 2 = latest.inningsMeta[2] ? 2 : 1;
        const targetMeta = latest.inningsMeta[targetInningsNumber];
        const innDeliveries = (
          await db.deliveries
            .where('[matchId+inningsNumber]')
            .equals([match.id, targetInningsNumber])
            .toArray()
        ).sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
        const last = innDeliveries[innDeliveries.length - 1];
        if (!last) {
          if (targetMeta?.declared) {
            const reopened = buildReopenDeclaredInningsMatch(latest, targetInningsNumber);
            if (reopened.ok) {
              await db.matches.put(reopened.match);
              await refreshMatchSummary(match.id);
              return 'reopened' as const;
            }
          }
          if (targetInningsNumber === 2) {
            return 'confirm-rollback-inn2' as const;
          }
          return 'empty' as const;
        }

        await db.deliveries.delete(last.id);
        const wasDeclared = Boolean(targetMeta?.declared);
        const remainingDeliveries = await db.deliveries
          .where('matchId')
          .equals(match.id)
          .toArray();
        const remainingCount = remainingDeliveries.length;
        const remainingBowledCount = countBowledDeliveries(
          remainingDeliveries,
          isNonDeliveryMatchEvent
        );
        const crossedMembershipEvents = getMembershipEventsBeyondDeliveryCount(
          latest,
          remainingBowledCount
        );
        let updatedMatch = latest;
        if (wasDeclared && targetMeta) {
          updatedMatch = {
            ...updatedMatch,
            inningsMeta: {
              ...updatedMatch.inningsMeta,
              [targetInningsNumber]: clearInningsDeclarationMeta(targetMeta),
            },
            result: targetInningsNumber === 2 ? undefined : updatedMatch.result,
            updatedAt: Date.now(),
          };
        }
        updatedMatch = maybeClearRulesLockedAt(updatedMatch, remainingCount);
        if (updatedMatch !== latest) {
          await db.matches.put(updatedMatch);
        }
        await refreshMatchSummary(match.id);
        return {
          outcome: wasDeclared ? ('undone-and-reopened' as const) : ('undone' as const),
          crossedMembershipCount: crossedMembershipEvents.length,
        };
      });
    }, 'Failed to undo last ball. Please try again.');

    if (!res.ok) return;
    if (res.value === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (res.value === 'confirm-rollback-inn2') {
      setRollbackInn2Confirm(true);
      return;
    }
    if (res.value === 'empty') {
      flashNotice('No deliveries to undo.');
      return;
    }
    clearTransientCreaseState();
    if (res.value === 'reopened') {
      flashNotice('Innings declaration undone — innings reopened.');
    } else if (res.value.crossedMembershipCount > 0) {
      flashNotice(
        res.value.outcome === 'undone-and-reopened'
          ? 'Last ball undone and innings reopened. Membership event(s) remain in history and are temporarily beyond the current delivery count.'
          : 'Last ball undone. Membership event(s) remain in history and are temporarily beyond the current delivery count.'
      );
    } else if (res.value.outcome === 'undone-and-reopened') {
      flashNotice('Last ball undone and innings reopened.');
    } else {
      flashNotice('Last ball undone.');
    }
  };

  const handleReopenDeclaredInnings = async () => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest) return { ok: false as const, reason: 'missing' as const };
        const targetInningsNumber: 1 | 2 = latest.inningsMeta[2] ? 2 : 1;
        const reopened = buildReopenDeclaredInningsMatch(latest, targetInningsNumber);
        if (!reopened.ok) return reopened;
        await db.matches.put(reopened.match);
        await refreshMatchSummary(match.id);
        return { ok: true as const };
      });
    }, 'Failed to reopen innings. Please try again.');

    if (!res.ok) return;
    if (!res.value.ok) {
      if (res.value.reason === 'abandoned') {
        flashNotice('This match is abandoned and read-only.', 'error');
      } else {
        flashNotice('This innings is not declared.');
      }
      return;
    }
    clearTransientCreaseState();
    flashNotice('Innings reopened — all balls preserved.');
  };

  const handleRollbackSecondInnings = async () => {
    if (isAbandoned) {
      setRollbackInn2Confirm(false);
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest) return { ok: false as const, reason: 'missing' as const };
        const inn2Count = await db.deliveries
          .where('[matchId+inningsNumber]')
          .equals([match.id, 2])
          .count();
        const rolledBack = buildSecondInningsRollbackResult(latest, inn2Count);
        if (!rolledBack.ok) return rolledBack;
        await db.matches.put(rolledBack.match);
        await refreshMatchSummary(match.id);
        return {
          ok: true as const,
          removedOpeners: rolledBack.removedOpeners,
        };
      });
    }, 'Failed to return to innings break. Please try again.');

    if (!res.ok) {
      setRollbackInn2Confirm(false);
      return;
    }
    setRollbackInn2Confirm(false);
    if (!res.value.ok) {
      if (res.value.reason === 'abandoned') {
        flashNotice('This match is abandoned and read-only.', 'error');
      } else if (res.value.reason === 'has-deliveries') {
        flashNotice(
          'Cannot return to innings break — 2nd innings already has deliveries.',
          'error'
        );
      } else {
        flashNotice('2nd innings is not active.');
      }
      return;
    }
    pendingRollbackOpenersRef.current = res.value.removedOpeners;
    clearTransientCreaseState();
    flashNotice('Returned to innings break. 1st innings and target preserved.');
  };

  const openRulesModal = () => {
    setDraftRulesConfig(getEffectiveMatchConfig(match.config));
    setRulesError('');
    setRulesModalOpen(true);
  };

  const handleSaveMatchRules = async () => {
    if (!draftRulesConfig) return;
    if (isAbandoned) {
      setRulesError('This match is abandoned and read-only.');
      return;
    }
    const validated = validateMatchRulesConfig(draftRulesConfig);
    if (!validated.ok) {
      setRulesError(validated.error);
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return { ok: false as const, error: 'This match is abandoned and read-only.' };
        }
        const deliveryCount = await db.deliveries
          .where('matchId')
          .equals(match.id)
          .count();
        if (isMatchRulesLocked(latest, deliveryCount)) {
          return {
            ok: false as const,
            error:
              getMatchRulesLockReason(latest, deliveryCount) ||
              'Match rules are locked and cannot be edited.',
          };
        }
        const minSquad = Math.max(
          latest.sideA.playerIds.length,
          latest.sideB.playerIds.length,
          1
        );
        if (validated.config.playersPerSide < minSquad) {
          return {
            ok: false as const,
            error: `Players per side (${validated.config.playersPerSide}) cannot be less than the squad size (${minSquad}).`,
          };
        }
        await db.matches.put({
          ...latest,
          config: validated.config,
          updatedAt: Date.now(),
        });
        await refreshMatchSummary(match.id);
        return { ok: true as const };
      });
    }, 'Failed to save match rules. Please try again.');

    if (!res.ok) {
      setRulesError('Failed to save match rules. Please try again.');
      return;
    }
    if (!res.value.ok) {
      setRulesError(res.value.error);
      flashNotice(res.value.error, 'error');
      return;
    }
    setRulesError('');
    setRulesModalOpen(false);
    flashNotice('Match rules updated.');
  };

  const openExtraSheet = (type: ExtraType) => {
    if (isAbandoned || isSaving) return;
    if (!isExtraAllowedByRules(type, match.config)) {
      flashNotice(`${type.replace('-', ' ')} extras are disabled by this match's rules.`);
      return;
    }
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
    const defaultType = getDefaultDismissalTypeForConfig(
      match.config,
      Boolean(activeInnings.nextBallIsFreeHit)
    );
    if (!defaultType) {
      flashNotice('No dismissal types are enabled by this match’s rules.', 'error');
      return;
    }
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
        config: match.config,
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
      return await startSecondInningsAtomically({
        matchId: match.id,
        openerStrikerId: s2Striker,
        openerNonStrikerId: s2NonStriker && s2NonStriker !== s2Striker ? s2NonStriker : '',
        openingBowlerId: s2Bowler,
        playerNameMap,
      });
    }, 'Failed to start 2nd innings. Please try again.');

    if (!res.ok) return;
    if (res.value.status === 'abandoned') {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (res.value.status === 'validation-blocked') {
      flashNotice(res.value.error, 'error');
      return;
    }
    clearTransientCreaseState();
  };

  const handleDeclareInnings = async () => {
    if (isAbandoned) {
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (!effectiveConfig.allowDeclarations) {
      setDeclareConfirm(false);
      flashNotice('Declarations are disabled by this match’s rules.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) return 'abandoned' as const;
        if (!getEffectiveMatchConfig(latest.config).allowDeclarations) {
          return 'disabled' as const;
        }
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
    if (res.value === 'disabled') {
      flashNotice('Declarations are disabled by this match’s rules.', 'error');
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
    if (!effectiveConfig.allowAbandonment) {
      setEndMatchConfirm(false);
      flashNotice('Match abandonment is disabled by this match’s rules.', 'error');
      return;
    }
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) return 'abandoned' as const;
        if (!getEffectiveMatchConfig(latest.config).allowAbandonment) {
          return 'disabled' as const;
        }
        await db.matches.update(match.id, {
          status: 'abandoned',
          result: { type: 'abandoned', summary: 'Match abandoned' },
          updatedAt: Date.now(),
        });
        return 'ok' as const;
      });
    }, 'Failed to abandon match. Please try again.');

    if (!res.ok) return;
    setEndMatchConfirm(false);
    if (res.value === 'disabled') {
      flashNotice('Match abandonment is disabled by this match’s rules.', 'error');
      return;
    }
    clearTransientCreaseState();
    onOpenScorecard();
  };

  const handleSaveEditedBall = async (
    candidate: DeliveryEvent,
    confirmedIssues: boolean
  ) => {
    if (isAbandoned) {
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const normalized = normalizeEditedDelivery(candidate, match.config);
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
          return { status: 'abandoned' as const };
        }
        const meta = latest.inningsMeta[ballToSave.inningsNumber];
        if (!meta) {
          return { status: 'error' as const, message: 'Innings metadata is missing.' };
        }
        const allLatest = await db.deliveries
          .where('matchId')
          .equals(match.id)
          .toArray();
        const oldInningsEvents = allLatest
          .filter((d) => d.inningsNumber === ballToSave.inningsNumber)
          .sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
        if (!oldInningsEvents.some((d) => d.id === ballToSave.id)) {
          return {
            status: 'error' as const,
            message: 'This delivery was changed or removed. Please reopen and retry.',
          };
        }
        const candidateEvents = oldInningsEvents.map((d) =>
          d.id === ballToSave.id ? ballToSave : d
        );
        const inn2Count = allLatest.filter((d) => d.inningsNumber === 2).length;
        const sides = getMatchSidesForInnings(latest, ballToSave.inningsNumber);
        const extPen = getExternalFieldingPenaltyRuns(allLatest, ballToSave.inningsNumber);
        const inn1Total =
          ballToSave.inningsNumber === 2
            ? computeInnings(
                latest.inningsMeta[1],
                allLatest,
                getMatchSidesForInnings(latest, 1).battingSide,
                latest.config,
                playerNameMap,
                undefined,
                getExternalFieldingPenaltyRuns(allLatest, 1),
                { match: latest }
              ).totalRuns
            : 0;

        const recon = reconstructInningsDeliveries(
          meta,
          oldInningsEvents,
          candidateEvents,
          sides.battingSide,
          latest.config,
          {
            match: latest,
            priorDeliveries:
              ballToSave.inningsNumber === 2
                ? allLatest.filter((d) => d.inningsNumber === 1)
                : undefined,
            playerNameMap,
            target: ballToSave.inningsNumber === 2 ? inn1Total + 1 : undefined,
            externalPenaltyRuns: extPen,
            editedSequence: ballToSave.sequence,
            explicitlyEditedIds: new Set([ballToSave.id]),
            innings2DeliveryCount: ballToSave.inningsNumber === 1 ? inn2Count : undefined,
          }
        );

        const blockingError = recon.issues.find((i) => i.severity === 'error');
        if (blockingError) {
          return { status: 'error' as const, message: blockingError.message };
        }
        const needsConfirm = recon.issues.some((i) => i.severity === 'confirm');
        if (needsConfirm && !confirmedIssues) {
          return {
            status: 'error' as const,
            message:
              'Please review and confirm the downstream impact checkbox before saving.',
          };
        }

        const cleanToPut = recon.events.map((ev) => stripDerivedDeliveryFields(ev));
        await db.deliveries.bulkPut(cleanToPut);
        await refreshMatchSummary(match.id);
        return {
          status: 'saved' as const,
          affectedCount: recon.changedDeliveryIds.length,
        };
      });
    }, 'Failed to save delivery correction. Please try again.');

    if (!res.ok) {
      setEditBallError('Failed to save delivery correction. Please try again.');
      return;
    }
    if (res.value.status === 'abandoned') {
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (res.value.status === 'error') {
      setEditBallError(res.value.message);
      flashNotice(res.value.message, 'error');
      return;
    }
    clearTransientCreaseState();
    setEditingBall(null);
    setEditBallError('');
    setDeleteConfirmConfirmedIssues(false);
    flashNotice(
      res.value.affectedCount > 1
        ? `Delivery updated (${res.value.affectedCount} events recalculated).`
        : 'Delivery updated & score recalculated.'
    );
  };

  const handleDeleteEditedBall = async () => {
    if (!editingBall) return;
    if (isAbandoned) {
      setDeleteBallConfirm(false);
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    const target = editingBall;
    const confirmedIssues = deleteConfirmConfirmedIssues;
    setEditBallError('');
    const res = await runExclusiveWrite(async () => {
      return await db.transaction('rw', [db.matches, db.deliveries], async () => {
        const latest = await db.matches.get(match.id);
        if (!latest || !isMatchWritable(latest.status)) {
          return { status: 'abandoned' as const };
        }
        const meta = latest.inningsMeta[target.inningsNumber];
        if (!meta) {
          return { status: 'error' as const, message: 'Innings metadata is missing.' };
        }
        const allLatest = await db.deliveries
          .where('matchId')
          .equals(match.id)
          .toArray();
        const oldInningsEvents = allLatest
          .filter((d) => d.inningsNumber === target.inningsNumber)
          .sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
        const candidateEvents = oldInningsEvents.filter((d) => d.id !== target.id);
        const inn2Count = allLatest.filter((d) => d.inningsNumber === 2).length;
        const sides = getMatchSidesForInnings(latest, target.inningsNumber);
        const extPen = getExternalFieldingPenaltyRuns(allLatest, target.inningsNumber);
        const inn1Total =
          target.inningsNumber === 2
            ? computeInnings(
                latest.inningsMeta[1],
                allLatest,
                getMatchSidesForInnings(latest, 1).battingSide,
                latest.config,
                playerNameMap,
                undefined,
                getExternalFieldingPenaltyRuns(allLatest, 1),
                { match: latest }
              ).totalRuns
            : 0;

        const recon = reconstructInningsDeliveries(
          meta,
          oldInningsEvents,
          candidateEvents,
          sides.battingSide,
          latest.config,
          {
            match: latest,
            priorDeliveries:
              target.inningsNumber === 2
                ? allLatest.filter((d) => d.inningsNumber === 1)
                : undefined,
            playerNameMap,
            target: target.inningsNumber === 2 ? inn1Total + 1 : undefined,
            externalPenaltyRuns: extPen,
            editedSequence: target.sequence,
            innings2DeliveryCount: target.inningsNumber === 1 ? inn2Count : undefined,
          }
        );

        const blockingError = recon.issues.find((i) => i.severity === 'error');
        if (blockingError) {
          return { status: 'error' as const, message: blockingError.message };
        }
        const needsConfirm = recon.issues.some((i) => i.severity === 'confirm');
        if (needsConfirm && !confirmedIssues) {
          return {
            status: 'error' as const,
            message:
              'Deleting this ball affects downstream deliveries. Confirm the downstream impact checkbox before deleting.',
          };
        }

        await db.deliveries.delete(target.id);
        const changedIds = new Set(recon.changedDeliveryIds);
        const changedDownstream = recon.events
          .filter((ev) => changedIds.has(ev.id))
          .map((ev) => stripDerivedDeliveryFields(ev));
        if (changedDownstream.length > 0) {
          await db.deliveries.bulkPut(changedDownstream);
        }

        const remainingCount = await db.deliveries
          .where('matchId')
          .equals(match.id)
          .count();
        const unlocked = maybeClearRulesLockedAt(latest, remainingCount);
        if (unlocked !== latest) {
          await db.matches.put(unlocked);
        }
        await refreshMatchSummary(match.id);
        return { status: 'deleted' as const };
      });
    }, 'Failed to delete delivery. Please try again.');

    if (!res.ok) {
      setDeleteBallConfirm(false);
      setEditBallError('Failed to delete delivery. Please try again.');
      return;
    }
    if (res.value.status === 'abandoned') {
      setDeleteBallConfirm(false);
      setEditBallError('This match is abandoned and read-only.');
      flashNotice('This match is abandoned and read-only.', 'error');
      return;
    }
    if (res.value.status === 'error') {
      setDeleteBallConfirm(false);
      setEditBallError(res.value.message);
      flashNotice(res.value.message, 'error');
      return;
    }
    clearTransientCreaseState();
    setDeleteBallConfirm(false);
    setDeleteConfirmConfirmedIssues(false);
    setEditingBall(null);
    setEditBallError('');
    flashNotice('Delivery removed & score recalculated.');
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

        <div className="flex items-center gap-2">
          {cpEnabled && !isAbandoned && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setMembershipSheetOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#0E6B47]/35 dark:border-[#22A06B]/40 bg-white dark:bg-[#131B17] text-xs font-semibold text-[#0E6B47] dark:text-[#6EE7B7] disabled:opacity-60"
            >
              <Users className="w-4 h-4" />
              <span>Squad / CP</span>
            </button>
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={openRulesModal}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-60"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Rules</span>
          </button>
          <button
            type="button"
            onClick={onOpenScorecard}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-xs font-medium text-[#111815] dark:text-[#F1F5F3]"
          >
            <ClipboardList className="w-4 h-4" />
            <span>Scorecard</span>
          </button>
        </div>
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
            <div className="mt-4 pt-3 border-t border-white/10 space-y-1.5 text-xs text-[#B7D6C8]">
              {activeInningsNumber === 2 && activeInnings.target !== undefined ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CC4B1]">
                    <span>
                      Extras: {activeInnings.extras.total} (wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}, b {activeInnings.extras.byes}, lb {activeInnings.extras.legByes}
                      {activeInnings.extras.penalties > 0 ? `, pen ${activeInnings.extras.penalties}` : ''})
                    </span>
                    <span className="font-mono-num">
                      {activeInnings.currentOverBalls.length > 0
                        ? `This ov: ${activeInnings.currentOverBalls.reduce((s, b) => s + b.totalRunsThisBall, 0)}`
                        : 'New over'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Extras: {activeInnings.extras.total} (wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}, b {activeInnings.extras.byes}, lb {activeInnings.extras.legByes}
                    {activeInnings.extras.penalties > 0 ? `, pen ${activeInnings.extras.penalties}` : ''})
                  </span>
                  <span className="font-mono-num">
                    {activeInnings.currentOverBalls.length > 0
                      ? `This ov: ${activeInnings.currentOverBalls.reduce((s, b) => s + b.totalRunsThisBall, 0)}`
                      : 'New over'}
                  </span>
                </div>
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
                      {effStrikerId
                        ? formatPlayerDisplayName(
                            playerMap.get(effStrikerId)?.name || 'Batter',
                            effStrikerId,
                            match,
                            currentBowledCount
                          )
                        : 'Select Batter'}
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
                      {effNonStrikerId
                        ? formatPlayerDisplayName(
                            playerMap.get(effNonStrikerId)?.name || 'Batter',
                            effNonStrikerId,
                            match,
                            currentBowledCount
                          )
                        : 'Waiting for batter'}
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
                    {effBowlerId
                      ? formatPlayerDisplayName(
                          playerMap.get(effBowlerId)?.name || 'Bowler',
                          effBowlerId,
                          match,
                          currentBowledCount
                        )
                      : 'Select Bowler'}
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

          {/* Compact Recent Balls Strip (Mobile trigger for drawer) */}
          {(activeInnings.deliveries.length > 0 || inn1.deliveries.length > 0) && (
            <div className="lg:hidden rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] px-3.5 py-2.5 flex items-center justify-between gap-2.5 min-w-0">
              <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
                <span className="text-xs font-semibold text-[#526059] dark:text-[#8FA098] shrink-0 mr-1">
                  Recent
                </span>
                {activeInnings.deliveries.length > 0 ? (
                  [...activeInnings.deliveries]
                    .reverse()
                    .slice(0, 4)
                    .map((d) => (
                      <span
                        key={d.event.id}
                        className={`min-w-[30px] text-center px-1.5 py-0.5 rounded-md border font-mono-num font-bold text-[11px] shrink-0 ${badgeClass(
                          d.badgeLabel
                        )}`}
                      >
                        {d.badgeLabel}
                      </span>
                    ))
                ) : (
                  <span className="text-xs text-[#526059] dark:text-[#8FA098] truncate">
                    1st Inn: {inn1.deliveries.length} balls
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setRecentDrawerOpen(true)}
                className="min-h-[34px] px-3 rounded-lg border border-[#DFE4E1] dark:border-[#23302A] bg-[#F4F6F5] dark:bg-[#0B110E] text-xs font-semibold text-[#0E6B47] dark:text-[#22A06B] shrink-0 disabled:opacity-60"
              >
                View all ({deliveries.length})
              </button>
            </div>
          )}

          {/* Recent Ball Log (Desktop inline + View all drawer trigger) */}
          {(activeInnings.deliveries.length > 0 || inn1.deliveries.length > 0) && (
            <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 hidden lg:block">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-xs font-semibold text-[#526059] dark:text-[#8FA098]">
                  {isAbandoned ? 'Recent Balls (read-only)' : 'Recent Balls (tap to edit or correct)'}
                </h3>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs text-[#526059] dark:text-[#8FA098]">
                    {activeInnings.deliveries.length} events saved
                  </span>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => setRecentDrawerOpen(true)}
                    className="text-xs font-semibold text-[#0E6B47] dark:text-[#22A06B] hover:underline disabled:opacity-60"
                  >
                    View all
                  </button>
                </div>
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
                {isActiveInningsDeclared ? (
                  <>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleReopenDeclaredInnings}
                      className="w-full min-h-[44px] rounded-xl border border-[#0E6B47]/40 dark:border-[#22A06B]/40 text-[#0E6B47] dark:text-[#22A06B] text-sm font-semibold disabled:opacity-60"
                    >
                      Reopen Innings (Keep Balls)
                    </button>
                    {activeInnings.deliveries.length > 0 && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={handleUndo}
                        className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-60"
                      >
                        Undo Last Ball &amp; Reopen
                      </button>
                    )}
                    {canRollbackInn2 && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => setRollbackInn2Confirm(true)}
                        className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#526059] dark:text-[#8FA098] disabled:opacity-60"
                      >
                        Return to Innings Break
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleUndo}
                    className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-60"
                  >
                    Undo Last Ball
                  </button>
                )}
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
                    {inn2EligibleBattingIds.map((id) => (
                      <option key={id} value={id}>
                        {formatPlayerDisplayName(
                          playerMap.get(id)?.name || id,
                          id,
                          match,
                          currentBowledCount
                        )}
                      </option>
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
                    {inn2EligibleBattingIds
                      .filter((id) => id !== s2Striker)
                      .map((id) => (
                        <option key={id} value={id}>
                          {formatPlayerDisplayName(
                            playerMap.get(id)?.name || id,
                            id,
                            match,
                            currentBowledCount
                          )}
                        </option>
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
                    {inn2EligibleBowlingIds.map((id) => (
                      <option key={id} value={id}>
                        {formatPlayerDisplayName(
                          playerMap.get(id)?.name || id,
                          id,
                          match,
                          currentBowledCount
                        )}
                      </option>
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
              {match.inningsMeta[1]?.declared ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleReopenDeclaredInnings}
                    className="w-full min-h-[42px] rounded-xl border border-[#0E6B47]/40 dark:border-[#22A06B]/40 text-[#0E6B47] dark:text-[#22A06B] text-xs font-semibold disabled:opacity-60"
                  >
                    Reopen Innings (Keep Balls)
                  </button>
                  {inn1.deliveries.length > 0 && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleUndo}
                      className="w-full min-h-[42px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#526059] dark:text-[#8FA098] disabled:opacity-60"
                    >
                      Undo Last Ball &amp; Reopen
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleUndo}
                  className="w-full min-h-[42px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#526059] dark:text-[#8FA098] disabled:opacity-60"
                >
                  Undo last ball of 1st innings
                </button>
              )}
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
                ).map((ext) => {
                  const allowed = isExtraAllowedByRules(ext.id, match.config);
                  return (
                    <button
                      key={ext.id}
                      type="button"
                      disabled={isSaving || !allowed}
                      title={!allowed ? `${ext.label} disabled by match rules` : undefined}
                      onClick={() => openExtraSheet(ext.id)}
                      className="min-h-[48px] rounded-xl bg-[#B45309]/10 hover:bg-[#B45309]/20 border border-[#B45309]/30 text-[#B45309] dark:text-[#F59E0B] text-xs font-semibold active:scale-[0.97] transition-transform disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {ext.label}
                    </button>
                  );
                })}
              </div>

              {/* Utility Controls */}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#DFE4E1] dark:border-[#23302A]">
                <button
                  type="button"
                  disabled={isSaving || !effStrikerId || !effNonStrikerId}
                  onClick={() => setManualSwapForSeq(isSwapped ? null : lastSeq)}
                  className="min-h-[44px] px-2 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] flex items-center justify-center gap-1.5 disabled:opacity-50"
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
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="flex items-center gap-2">
                  {effectiveConfig.allowDeclarations && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setDeclareConfirm(true)}
                      className="min-h-[36px] px-2 text-[#526059] dark:text-[#8FA098] hover:text-[#111815] dark:hover:text-[#F1F5F3] font-medium inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>End innings</span>
                    </button>
                  )}
                  {canRollbackInn2 && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setRollbackInn2Confirm(true)}
                      className="min-h-[36px] px-2 text-[#B45309] dark:text-[#F59E0B] hover:opacity-80 font-medium inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Return to Innings Break</span>
                    </button>
                  )}
                </div>
                {effectiveConfig.allowAbandonment && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => setEndMatchConfirm(true)}
                    className="min-h-[36px] px-2 text-[#526059] dark:text-[#8FA098] hover:text-[#C02E2E] dark:hover:text-[#EF5350] font-medium disabled:opacity-60"
                  >
                    Abandon match
                  </button>
                )}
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
                  {availableDismissals.map((dt) => (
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
                    {eligibleFielderIds.map((id) => (
                      <option key={id} value={id}>
                        {formatPlayerDisplayName(
                          playerMap.get(id)?.name || id,
                          id,
                          match,
                          currentBowledCount
                        )}
                      </option>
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
                        {effectiveConfig.allowByes && <option value="bye">Bye</option>}
                        {effectiveConfig.allowLegByes && <option value="leg-bye">Leg Bye</option>}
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
            if (!isSaving) closeBowlerSheet(requiresForcedReplacementReason);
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
                  if (!isSaving) closeBowlerSheet(requiresForcedReplacementReason);
                }}
                aria-label="Close bowler sheet"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {requiresForcedReplacementReason && (
              <div className="mb-3 rounded-xl border border-[#B45309]/35 bg-[#B45309]/8 dark:bg-[#F59E0B]/10 dark:border-[#F59E0B]/30 p-3 space-y-2">
                <div className="text-xs font-semibold text-[#92400E] dark:text-[#FDE68A]">
                  {departingBowlerEnteredBatting
                    ? 'Forced mid-over replacement reason required'
                    : 'Mid-over bowler replacement reason required'}
                </div>
                <p className="text-[11px] text-[#92400E]/85 dark:text-[#FDE68A]/80">
                  {departingBowlerEnteredBatting
                    ? 'The active unfinished-over bowler entered batting. Confirm sole remaining batter before picking the replacement bowler.'
                    : 'Replacing an active unfinished-over bowler requires selecting Injury or Unable to continue. Selecting the same bowler requires no reason.'}
                </p>
                <div className="grid grid-cols-1 gap-1.5" role="radiogroup" aria-label="Replacement reason">
                  {allowedReplacementReasons.map((opt) => {
                    const selected = draftReplacementReason === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setDraftReplacementReason(opt.value);
                          setBowlerSheetError('');
                        }}
                        className={`min-h-[40px] px-3 rounded-lg border text-left text-xs font-semibold transition-colors ${
                          selected
                            ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                            : 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] border-[#DFE4E1] dark:border-[#23302A]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {bowlerSheetError && (
                  <p role="alert" className="text-xs font-medium text-[#C02E2E] dark:text-[#FCA5A5]">
                    {bowlerSheetError}
                  </p>
                )}
              </div>
            )}

            <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-y-auto">
              {activeEligibleBowlingIds.map((id) => {
                const st = activeInnings.bowlingStats.find((b) => b.playerId === id);
                const bowledPrevOver =
                  activeInnings.awaitingNewBowler && activeInnings.lastOverBowlerId === id;
                const sideLegalBalls = cpEnabled
                  ? getBowlerLegalBallsForSide(
                      match,
                      orderedMatchDeliveries,
                      id,
                      activeSides.bowlingSide.id,
                      isLegalDelivery
                    )
                  : st?.legalBalls ?? 0;
                const hitCap = Boolean(
                  maxOversBowler && sideLegalBalls >= maxOversBowler * match.config.ballsPerOver
                );
                const isActiveBatter = Boolean(
                  cpEnabled && (id === effStrikerId || id === effNonStrikerId)
                );
                const isReplacementPick = Boolean(
                  unfinishedOverBowlerId && id !== unfinishedOverBowlerId
                );
                const isBlocked = isActiveBatter;
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={isBlocked}
                    onClick={() => {
                      if (isBlocked) return;
                      const isDraftAllowed = allowedReplacementReasons.some(
                        (opt) => opt.value === draftReplacementReason
                      );
                      if (
                        requiresForcedReplacementReason &&
                        isReplacementPick &&
                        !isDraftAllowed
                      ) {
                        setBowlerSheetError(
                          departingBowlerEnteredBatting
                            ? 'Select sole remaining batter before choosing the replacement bowler.'
                            : 'Select injury or unable to continue before choosing the replacement bowler.'
                        );
                        return;
                      }
                      setPendingBowlerId(id);
                      setPendingBowlerReplacementReason(
                        requiresForcedReplacementReason && isReplacementPick
                          ? draftReplacementReason
                          : ''
                      );
                      setDraftReplacementReason('');
                      setBowlerSheetError('');
                      setBowlerSheetOpen(false);
                    }}
                    className={`w-full min-h-[48px] py-2.5 flex items-center justify-between text-left disabled:cursor-not-allowed ${
                      isBlocked || bowledPrevOver || hitCap ? 'opacity-50' : ''
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold">
                        {formatPlayerDisplayName(
                          playerMap.get(id)?.name || id,
                          id,
                          match,
                          currentBowledCount
                        )}
                      </div>
                      <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">
                        {isActiveBatter
                          ? 'Currently batting'
                          : bowledPrevOver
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

            {requiresForcedReplacementReason && (
              <div className="pt-3 mt-3 border-t border-[#DFE4E1] dark:border-[#23302A]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => closeBowlerSheet(true)}
                  className="w-full min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3]"
                >
                  Cancel
                </button>
              </div>
            )}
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

      <RecentBallsDrawer
        open={recentDrawerOpen}
        defaultInnings={activeInningsNumber}
        inn1={inn1}
        inn2={inn2}
        inn1Label={inn1Sides.battingSide.shortCode}
        inn2Label={inn2 ? inn2Sides.battingSide.shortCode : undefined}
        match={match}
        priorBowledCountById={priorBowledCountById}
        playerNameMap={playerNameMap}
        isReadOnly={isAbandoned}
        isBusy={isSaving}
        badgeClass={badgeClass}
        onClose={() => setRecentDrawerOpen(false)}
        onEditBall={openEditBall}
        onDeleteBall={handleRequestDeleteFromDrawer}
      />

      <EditDeliveryModal
        open={Boolean(editingBall)}
        match={match}
        allDeliveries={deliveries}
        targetBall={editingBall}
        playerMap={playerMap}
        playerNameMap={playerNameMap}
        inn1TotalRuns={inn1.totalRuns}
        isSaving={isSaving}
        externalError={editBallError}
        onClose={() => {
          setEditingBall(null);
          setEditBallError('');
          setDeleteBallConfirm(false);
          setDeleteConfirmConfirmedIssues(false);
        }}
        onSave={handleSaveEditedBall}
        onRequestDelete={(ball, confirmedIssues) => {
          setEditingBall(ball);
          setDeleteConfirmConfirmedIssues(confirmedIssues);
          setDeleteBallConfirm(true);
        }}
      />

      <ConfirmModal
        open={deleteBallConfirm}
        title="Delete this delivery?"
        message={`Delivery #${editingBall?.sequence ?? ''} will be removed and downstream deliveries and match scores will be recalculated atomically.`}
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

      <ConfirmModal
        open={rollbackInn2Confirm}
        title="Return to innings break?"
        message="The 2nd innings has no deliveries yet. Returning to innings break will preserve the 1st innings and target, and let you edit the 2nd-innings openers and bowler."
        confirmLabel="Return to Innings Break"
        busy={isSaving}
        onConfirm={handleRollbackSecondInnings}
        onCancel={() => {
          if (!isSaving) setRollbackInn2Confirm(false);
        }}
      />

      {/* Match Rules Modal (editable only while unlocked pre-scoring) */}
      {rulesModalOpen && draftRulesConfig && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
          onClick={() => {
            if (!isSaving) setRulesModalOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden"
          >
            <div className="px-5 py-4 bg-white dark:bg-[#131B17] border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3] leading-none">
                  Match Rules
                </h3>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
                  {rulesLocked ? 'View-only' : 'Editable before the first ball is recorded'}
                </p>
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setRulesModalOpen(false);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
                aria-label="Close match rules"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {rulesError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#C02E2E]/10 border border-[#C02E2E]/25 px-3.5 py-2.5 text-xs font-medium text-[#C02E2E] dark:text-[#EF5350]"
                >
                  {rulesError}
                </div>
              )}
              <MatchRulesEditor
                value={rulesLocked ? getEffectiveMatchConfig(match.config) : draftRulesConfig}
                onChange={(next) => {
                  setRulesError('');
                  setDraftRulesConfig(next);
                }}
                readOnly={rulesLocked}
                disabled={isSaving}
                lockReason={rulesLockReason}
                minPlayersPerSide={maxSquadCount}
              />
            </div>

            <div className="px-5 py-3.5 bg-white dark:bg-[#131B17] border-t border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (!isSaving) setRulesModalOpen(false);
                }}
                className="min-h-[44px] px-4 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-60"
              >
                {rulesLocked ? 'Close' : 'Cancel'}
              </button>
              {!rulesLocked && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveMatchRules}
                  className="min-h-[44px] px-5 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {isSaving ? 'Saving...' : 'Save Rules'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {cpEnabled && (
        <MembershipSheet
          open={membershipSheetOpen}
          match={match}
          deliveries={orderedMatchDeliveries}
          players={players}
          activeBowlingSideId={activeSides.bowlingSide.id}
          activeBatterIds={[effStrikerId, effNonStrikerId].filter((id): id is string => Boolean(id))}
          lastOverBowlerId={activeInnings.lastOverBowlerId}
          awaitingNewBowler={activeInnings.awaitingNewBowler}
          activeFielderId={wicketSheetOpen && fielderId ? fielderId : null}
          playerNameMap={playerNameMap}
          isSaving={isSaving}
          onClose={() => setMembershipSheetOpen(false)}
          onRunWrite={runExclusiveWrite}
          onApplied={(msg, replacementBowlerId, forcedReason) => {
            if (replacementBowlerId) {
              setPendingBowlerId(replacementBowlerId);
              setPendingBowlerReplacementReason(forcedReason || '');
            }
            flashNotice(msg, 'info');
          }}
        />
      )}
    </div>
  );
};
