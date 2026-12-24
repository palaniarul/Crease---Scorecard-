import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, UserMinus, UserPlus, X } from 'lucide-react';
import type {
  DeliveryEvent,
  Match,
  Player,
} from '../types/cricket';
import {
  applyMembershipChangeAtomically,
  type MembershipChangeSpec,
} from '../db/database';
import {
  countBowledDeliveries,
  formatPlayerDisplayName,
  getBowlerLegalBallsForSide,
  getEligibleRosterForSideAtDeliveryCount,
  getMembershipStateAtDeliveryCount,
  isCommonPlayerEnabled,
  type ForcedMembershipExceptionReason,
} from '../engine/commonPlayer';
import {
  isLegalDelivery,
  isNonDeliveryMatchEvent,
} from '../engine/scoring';
import { ConfirmModal } from './ConfirmModal';

export const MEMBERSHIP_FORCED_EXCEPTION_OPTIONS: ReadonlyArray<{
  value: ForcedMembershipExceptionReason;
  label: string;
}> = [
  { value: 'sole-remaining-batter', label: 'Sole remaining batter' },
  { value: 'injury', label: 'Injury' },
  { value: 'unable-to-continue', label: 'Unable to continue' },
];

/**
 * Builds the exact append-only event spec(s) for sharing/adding a player onto a side.
 * Always pairs `promote-common` + `add-side` in one atomic array when the player is not
 * yet classified as a Common Player at the current delivery count.
 */
export function buildPromoteAndAddEvents(
  playerId: string,
  targetSideId: string,
  isAlreadyCommon: boolean
): MembershipChangeSpec[] {
  if (!isAlreadyCommon) {
    return [
      {
        playerId,
        action: 'promote-common',
        reason: 'mid-match-common-player',
      },
      {
        playerId,
        sideId: targetSideId,
        action: 'add-side',
        reason: 'mid-match-common-player',
      },
    ];
  }
  return [
    {
      playerId,
      sideId: targetSideId,
      action: 'add-side',
      reason: 'mid-match-common-player',
    },
  ];
}

interface PendingConfirmAction {
  title: string;
  message: string;
  confirmLabel: string;
  destructive: boolean;
  events: MembershipChangeSpec[];
  successMessage: string;
}

interface PendingForcedReplacement {
  events: MembershipChangeSpec[];
  errorMessage: string;
  successMessage: string;
}

interface MembershipSheetProps {
  open: boolean;
  match: Match;
  deliveries: DeliveryEvent[];
  players: Player[];
  activeBowlingSideId: string;
  activeBatterIds: readonly string[];
  lastOverBowlerId?: string | null;
  awaitingNewBowler: boolean;
  activeFielderId?: string | null;
  playerNameMap: Record<string, string>;
  isSaving: boolean;
  onClose: () => void;
  onRunWrite: <T>(
    fn: () => Promise<T>,
    fallbackError: string
  ) => Promise<{ ok: true; value: T } | { ok: false }>;
  onApplied: (
    message: string,
    replacementBowlerId?: string,
    forcedReason?: ForcedMembershipExceptionReason
  ) => void;
}

export const MembershipSheet: React.FC<MembershipSheetProps> = ({
  open,
  match,
  deliveries,
  players,
  activeBowlingSideId,
  activeBatterIds,
  lastOverBowlerId,
  awaitingNewBowler,
  activeFielderId,
  playerNameMap,
  isSaving,
  onClose,
  onRunWrite,
  onApplied,
}) => {
  const [error, setError] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [pendingForced, setPendingForced] = useState<PendingForcedReplacement | null>(null);
  const [forcedReason, setForcedReason] = useState<ForcedMembershipExceptionReason | ''>('');
  const [replacementBowlerId, setReplacementBowlerId] = useState('');
  const [addPlayerId, setAddPlayerId] = useState('');
  const [addSideId, setAddSideId] = useState<string>(match.sideA.id);
  const [promoteOnAdd, setPromoteOnAdd] = useState(false);

  const cpEnabled = isCommonPlayerEnabled(match);

  const { orderedDeliveries, currentBowledCount, snapshot } = useMemo(() => {
    const ordered = [...deliveries].sort(
      (a, b) =>
        a.inningsNumber - b.inningsNumber ||
        a.sequence - b.sequence ||
        a.timestamp - b.timestamp ||
        a.id.localeCompare(b.id)
    );
    const bowled = countBowledDeliveries(ordered, isNonDeliveryMatchEvent);
    return {
      orderedDeliveries: ordered,
      currentBowledCount: bowled,
      snapshot: getMembershipStateAtDeliveryCount(match, bowled),
    };
  }, [match, deliveries]);

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const commonSet = useMemo(
    () => new Set(snapshot.commonPlayerIds),
    [snapshot.commonPlayerIds]
  );

  const resetTransient = () => {
    setError('');
    setPendingConfirm(null);
    setPendingForced(null);
    setForcedReason('');
    setReplacementBowlerId('');
  };

  const handleClose = () => {
    if (isSaving) return;
    resetTransient();
    onClose();
  };

  const executeMembershipChange = async (
    events: MembershipChangeSpec[],
    successMessage: string,
    forcedException?: {
      reason: ForcedMembershipExceptionReason;
      replacementBowlerId: string;
      explicitlySelectedByScorer: true;
    }
  ) => {
    setError('');
    const res = await onRunWrite(async () => {
      return await applyMembershipChangeAtomically({
        matchId: match.id,
        events,
        forcedException,
        activeFielderId: activeFielderId || null,
        playerNameMap,
      });
    }, 'Failed to update match squad. Please try again.');

    if (!res.ok) return;

    if (res.value.status === 'abandoned') {
      setError('This match is read-only and cannot be modified.');
      return;
    }

    if (res.value.status === 'validation-blocked') {
      setPendingConfirm(null);
      if (res.value.requiresExplicitBowlerReplacement) {
        setPendingForced({
          events,
          errorMessage: res.value.error,
          successMessage,
        });
        setForcedReason(forcedException?.reason || '');
        setReplacementBowlerId(forcedException?.replacementBowlerId || '');
      }
      setError(res.value.error);
      return;
    }

    const repId = res.value.replacementBowlerId;
    const appliedReason = repId ? forcedException?.reason : undefined;
    resetTransient();
    onApplied(successMessage, repId, appliedReason);
  };

  if (!open || !cpEnabled) return null;

  const sideAMemberSet = new Set(snapshot.sideA.memberIds);
  const sideBMemberSet = new Set(snapshot.sideB.memberIds);
  const sideAEligibleSet = new Set(snapshot.sideA.eligibleIds);
  const sideBEligibleSet = new Set(snapshot.sideB.eligibleIds);

  const targetAddMemberSet = addSideId === match.sideA.id ? sideAMemberSet : sideBMemberSet;
  const addablePlayers = players.filter((p) => !targetAddMemberSet.has(p.id));
  const selectedAddPlayerOnOtherSide = Boolean(
    addPlayerId &&
      (addSideId === match.sideA.id ? sideBMemberSet.has(addPlayerId) : sideAMemberSet.has(addPlayerId))
  );

  // Candidate replacement bowlers for forced mid-over exception
  const departingIds = new Set(pendingForced?.events.map((e) => e.playerId) || []);
  const activeBatterSet = new Set(activeBatterIds);
  const maxOversBowler = match.config.maxOversPerBowler;
  const replacementCandidates = pendingForced
    ? getEligibleRosterForSideAtDeliveryCount(match, activeBowlingSideId, currentBowledCount).filter(
        (id) => !departingIds.has(id)
      )
    : [];

  const displayName = (id: string) =>
    formatPlayerDisplayName(playerMap.get(id)?.name || playerNameMap[id] || id, id, match, currentBowledCount);

  const renderSideList = (
    side: Match['sideA'],
    otherSide: Match['sideB'],
    memberIds: string[],
    eligibleSet: Set<string>,
    otherMemberSet: Set<string>
  ) => (
    <section className="rounded-xl border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden">
      <div className="px-3.5 py-2.5 bg-[#F4F6F5] dark:bg-[#0B110E] border-b border-[#DFE4E1] dark:border-[#23302A] flex items-center justify-between">
        <div className="font-display text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
          {side.name}
        </div>
        <span className="text-[11px] font-mono-num text-[#526059] dark:text-[#8FA098]">
          {eligibleSet.size} eligible
        </span>
      </div>
      <div className="divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
        {memberIds.map((id) => {
          const isEligible = eligibleSet.has(id);
          const isCommon = commonSet.has(id);
          const onOther = otherMemberSet.has(id);
          return (
            <div key={id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#111815] dark:text-[#F1F5F3] truncate">
                  {displayName(id)}
                </div>
                <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">
                  {isEligible ? 'Eligible' : 'Deactivated'}
                  {onOther ? ` · Also on ${otherSide.shortCode}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                {!onOther && isEligible && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      const events = buildPromoteAndAddEvents(id, otherSide.id, isCommon);
                      void executeMembershipChange(
                        events,
                        isCommon
                          ? `Added ${playerMap.get(id)?.name || id} to ${otherSide.name}.`
                          : `Promoted ${playerMap.get(id)?.name || id} to Common Player and added to ${otherSide.name}.`
                      );
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#0E6B47]/35 dark:border-[#22A06B]/40 text-[#0E6B47] dark:text-[#6EE7B7] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>+ {otherSide.shortCode}</span>
                  </button>
                )}
                {isEligible ? (
                  <>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Deactivate ${playerMap.get(id)?.name || id}?`,
                          message: `Marks this player unavailable on ${side.name} from delivery #${currentBowledCount + 1} onward. Past deliveries remain unchanged.`,
                          confirmLabel: 'Deactivate',
                          destructive: true,
                          events: [
                            {
                              playerId: id,
                              sideId: side.id,
                              action: 'deactivate-side',
                              reason: 'unavailable',
                            },
                          ],
                          successMessage: `Deactivated ${playerMap.get(id)?.name || id} on ${side.name}.`,
                        })
                      }
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#DFE4E1] dark:border-[#23302A] text-[11px] font-medium text-[#111815] dark:text-[#F1F5F3] disabled:opacity-50"
                    >
                      Deactivate
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      aria-label={`Remove ${playerMap.get(id)?.name || id} from ${side.name}`}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Remove ${playerMap.get(id)?.name || id}?`,
                          message: `Removes this player from ${side.name} from delivery #${currentBowledCount + 1} onward. Historical deliveries and attribution remain unchanged.`,
                          confirmLabel: 'Remove',
                          destructive: true,
                          events: [
                            {
                              playerId: id,
                              sideId: side.id,
                              action: 'remove',
                              reason: 'manual',
                            },
                          ],
                          successMessage: `Removed ${playerMap.get(id)?.name || id} from ${side.name}.`,
                        })
                      }
                      className="min-h-[36px] w-[36px] flex items-center justify-center rounded-lg border border-[#C02E2E]/30 text-[#C02E2E] dark:text-[#FCA5A5] disabled:opacity-50"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() =>
                      void executeMembershipChange(
                        [
                          {
                            playerId: id,
                            sideId: side.id,
                            action: 'activate-side',
                            reason: 'manual',
                          },
                        ],
                        `Reactivated ${playerMap.get(id)?.name || id} on ${side.name}.`
                      )
                    }
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#0E6B47] dark:bg-[#22A06B] text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    Reactivate
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {memberIds.length === 0 && (
          <div className="px-3.5 py-3 text-xs text-[#526059] dark:text-[#8FA098]">
            No active members.
          </div>
        )}
      </div>
    </section>
  );

  const history = Array.isArray(match.membershipHistory) ? match.membershipHistory : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Squad and Common Player management"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#DFE4E1] dark:border-[#23302A] flex items-start justify-between gap-3 shrink-0">
          <div>
            <h3 className="font-display text-2xl font-bold leading-none text-[#111815] dark:text-[#F1F5F3]">
              Squad &amp; Common Players
            </h3>
            <p className="text-[11px] text-[#526059] dark:text-[#8FA098] mt-1">
              Changes apply after {currentBowledCount} bowled{' '}
              {currentBowledCount === 1 ? 'delivery' : 'deliveries'}. Past deliveries and baseline Common Players stay immutable.
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            aria-label="Close squad sheet"
            onClick={handleClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl disabled:opacity-60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#C02E2E]/10 border border-[#C02E2E]/25 px-3.5 py-2.5 text-xs font-medium text-[#C02E2E] dark:text-[#FCA5A5]"
            >
              {error}
            </div>
          )}

          {/* Forced replacement bowler flow when required by active-role protection */}
          {pendingForced && (
            <section className="rounded-xl border border-[#B45309]/40 bg-[#B45309]/8 dark:bg-[#F59E0B]/10 dark:border-[#F59E0B]/30 p-3.5 space-y-3">
              <div>
                <div className="text-xs font-semibold text-[#92400E] dark:text-[#FDE68A]">
                  Explicit replacement bowler required
                </div>
                <p className="text-[11px] text-[#92400E]/85 dark:text-[#FDE68A]/80 mt-0.5">
                  Select the forced exception reason and replacement bowler to complete this change atomically.
                </p>
              </div>
              <div className="space-y-1.5" role="radiogroup" aria-label="Forced exception reason">
                {MEMBERSHIP_FORCED_EXCEPTION_OPTIONS.map((opt) => {
                  const selected = forcedReason === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setForcedReason(opt.value)}
                      className={`w-full min-h-[38px] px-3 rounded-lg border text-left text-xs font-semibold transition-colors ${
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
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-[#92400E] dark:text-[#FDE68A]">
                  Replacement bowler
                </label>
                <select
                  value={replacementBowlerId}
                  onChange={(e) => setReplacementBowlerId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-white dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-xs"
                >
                  <option value="">Select replacement bowler...</option>
                  {replacementCandidates.map((id) => {
                    const isBatting = activeBatterSet.has(id);
                    const prevOver = awaitingNewBowler && lastOverBowlerId === id;
                    const legalBalls = getBowlerLegalBallsForSide(
                      match,
                      orderedDeliveries,
                      id,
                      activeBowlingSideId,
                      isLegalDelivery
                    );
                    const hitCap = Boolean(
                      maxOversBowler && legalBalls >= maxOversBowler * match.config.ballsPerOver
                    );
                    return (
                      <option key={id} value={id} disabled={isBatting}>
                        {displayName(id)}
                        {isBatting
                          ? ' (currently batting)'
                          : prevOver
                            ? ' (bowled last over)'
                            : hitCap
                              ? ` (max ${maxOversBowler} ov reached)`
                              : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setPendingForced(null);
                    setForcedReason('');
                    setReplacementBowlerId('');
                    setError('');
                  }}
                  className="min-h-[38px] px-3 rounded-lg border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving || !forcedReason || !replacementBowlerId}
                  onClick={() => {
                    if (!forcedReason || !replacementBowlerId) return;
                    const taggedEvents = pendingForced.events.map((ev) =>
                      ev.action === 'remove' || ev.action === 'deactivate-side'
                        ? {
                            ...ev,
                            reason: 'forced-bowler-replacement' as const,
                            bowlerReplacementReason: forcedReason,
                          }
                        : ev
                    );
                    void executeMembershipChange(taggedEvents, pendingForced.successMessage, {
                      reason: forcedReason,
                      replacementBowlerId,
                      explicitlySelectedByScorer: true,
                    });
                  }}
                  className="min-h-[38px] px-3.5 rounded-lg bg-[#0E6B47] dark:bg-[#22A06B] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : 'Apply Replacement'}
                </button>
              </div>
            </section>
          )}

          {renderSideList(match.sideA, match.sideB, snapshot.sideA.memberIds, sideAEligibleSet, sideBMemberSet)}
          {renderSideList(match.sideB, match.sideA, snapshot.sideB.memberIds, sideBEligibleSet, sideAMemberSet)}

          {/* Add Player to Side */}
          <section className="rounded-xl border border-[#DFE4E1] dark:border-[#23302A] p-3.5 space-y-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#111815] dark:text-[#F1F5F3]">
              <UserPlus className="w-4 h-4 text-[#0E6B47] dark:text-[#22A06B]" />
              <span>Add player to side</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={addSideId}
                onChange={(e) => {
                  setAddSideId(e.target.value);
                  setAddPlayerId('');
                  setPromoteOnAdd(false);
                }}
                aria-label="Target side"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-xs"
              >
                <option value={match.sideA.id}>{match.sideA.name}</option>
                <option value={match.sideB.id}>{match.sideB.name}</option>
              </select>
              <select
                value={addPlayerId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setAddPlayerId(nextId);
                  const otherSet = addSideId === match.sideA.id ? sideBMemberSet : sideAMemberSet;
                  setPromoteOnAdd(Boolean(nextId && otherSet.has(nextId) && !commonSet.has(nextId)));
                }}
                aria-label="Player to add"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-xs"
              >
                <option value="">Select player...</option>
                {addablePlayers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {(addSideId === match.sideA.id ? sideBMemberSet.has(p.id) : sideAMemberSet.has(p.id))
                      ? ' (on other side)'
                      : ''}
                  </option>
                ))}
              </select>
            </div>
            {selectedAddPlayerOnOtherSide && !commonSet.has(addPlayerId) && (
              <label className="flex items-center gap-2 text-xs text-[#526059] dark:text-[#8FA098]">
                <input
                  type="checkbox"
                  checked={promoteOnAdd}
                  onChange={(e) => setPromoteOnAdd(e.target.checked)}
                  className="rounded border-[#DFE4E1] accent-[#0E6B47]"
                />
                Promote to Common Player atomically with adding to this side
              </label>
            )}
            <button
              type="button"
              disabled={isSaving || !addPlayerId}
              onClick={() => {
                if (!addPlayerId) return;
                const targetSide = addSideId === match.sideA.id ? match.sideA : match.sideB;
                const events: MembershipChangeSpec[] =
                  promoteOnAdd && !commonSet.has(addPlayerId)
                    ? buildPromoteAndAddEvents(addPlayerId, addSideId, false)
                    : [
                        {
                          playerId: addPlayerId,
                          sideId: addSideId,
                          action: 'add-side',
                          reason: selectedAddPlayerOnOtherSide
                            ? 'mid-match-common-player'
                            : 'manual',
                        },
                      ];
                void executeMembershipChange(
                  events,
                  `Added ${playerMap.get(addPlayerId)?.name || addPlayerId} to ${targetSide.name}.`
                );
                setAddPlayerId('');
                setPromoteOnAdd(false);
              }}
              className="w-full min-h-[42px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] text-white text-xs font-semibold disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Add to Side'}
            </button>
          </section>

          {history.length > 0 && (
            <details className="rounded-xl border border-[#DFE4E1] dark:border-[#23302A] px-3.5 py-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-[#526059] dark:text-[#8FA098]">
                Membership History ({history.length} {history.length === 1 ? 'event' : 'events'})
              </summary>
              <ul className="mt-2 space-y-1.5 text-[11px] text-[#526059] dark:text-[#8FA098]">
                {history.map((ev) => {
                  const sideLabel =
                    ev.sideId === match.sideA.id
                      ? match.sideA.shortCode
                      : ev.sideId === match.sideB.id
                        ? match.sideB.shortCode
                        : 'Match';
                  return (
                    <li key={ev.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {playerMap.get(ev.playerId)?.name || ev.playerId} · {ev.action} ({sideLabel})
                      </span>
                      <span className="font-mono-num shrink-0">
                        after #{ev.effectiveAfterDeliveryCount}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        message={pendingConfirm?.message || ''}
        confirmLabel={pendingConfirm?.confirmLabel}
        destructive={pendingConfirm?.destructive}
        busy={isSaving}
        onCancel={() => {
          if (!isSaving) setPendingConfirm(null);
        }}
        onConfirm={() => {
          if (!pendingConfirm || isSaving) return;
          const action = pendingConfirm;
          void executeMembershipChange(action.events, action.successMessage);
        }}
      />
    </div>
  );
};
