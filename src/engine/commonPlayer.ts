import type {
  BowlerReplacementReason,
  DeliveryEvent,
  Match,
  MatchConfig,
  MatchMembershipEvent,
} from '../types/cricket';

/**
 * Pure CP-1 Common Player domain helpers.
 *
 * Strict invariants:
 * - Zero runtime imports (type-only import from '../types/cricket').
 * - Zero React, Dexie, storage, network, or scoring.ts imports.
 * - Pure, deterministic, side-effect free functions only.
 * - Dual team membership and dual match-time eligibility are allowed;
 *   only incompatible simultaneous active roles are prohibited.
 */

export interface SideMembershipState {
  memberIds: string[];
  eligibleIds: string[];
}

export type MembershipIssueSeverity = 'warning' | 'error';

export type MembershipIssueCode =
  | 'invalid-effective-delivery-count'
  | 'missing-side-id'
  | 'invalid-side-id'
  | 'duplicate-add-side'
  | 'remove-non-member'
  | 'deactivate-non-member'
  | 'duplicate-deactivate-side'
  | 'activate-non-member'
  | 'duplicate-activate-side'
  | 'duplicate-promote-common';

export interface MembershipValidationIssue {
  severity: MembershipIssueSeverity;
  code: MembershipIssueCode;
  eventId: string;
  playerId: string;
  sideId?: string;
  message: string;
}

export interface MembershipSnapshot {
  sideA: SideMembershipState;
  sideB: SideMembershipState;
  /** Effective Common Player IDs as of the requested delivery count (no retrospective leakage). */
  commonPlayerIds: string[];
  issues: MembershipValidationIssue[];
}

export type DeliverySideErrorCode =
  | 'partial-explicit-sides'
  | 'invalid-explicit-sides';

export type DeliverySideResolution =
  | {
      valid: true;
      battingSideId: string;
      bowlingSideId: string;
      source: 'explicit' | 'legacy-innings';
    }
  | {
      valid: false;
      errorCode: DeliverySideErrorCode;
      message: string;
    };

export type EligibilityIssueCode =
  | 'partial-explicit-sides'
  | 'invalid-explicit-sides'
  | 'batter-not-eligible-on-side'
  | 'pending-batter-not-eligible-on-side'
  | 'duplicate-crease-batter'
  | 'bowler-not-eligible-on-side'
  | 'fielder-not-eligible-on-side'
  | 'simultaneous-bat-and-bowl'
  | 'simultaneous-bat-and-field'
  | 'bowler-committed-to-unfinished-over'
  | 'sole-remaining-batter-requires-bowler-replacement'
  | 'bowler-bowled-previous-over'
  | 'bowler-team-quota-exceeded'
  | 'replacement-requires-explicit-selection';

export interface EligibilityIssue {
  code: EligibilityIssueCode;
  message: string;
  playerId?: string;
  sideId?: string;
}

export interface DeliveryEligibilityInput {
  match: Match;
  inningsNumber: 1 | 2;
  /** Count of bowled deliveries (incl. wides & no-balls; excl. non-delivery events) completed before this check. */
  deliveryCountBefore: number;
  battingSideId?: string;
  bowlingSideId?: string;
  /** Active batting role (striker). */
  strikerId: string;
  /** Active batting role (non-striker), optional for solo/last-man batting. */
  nonStrikerId?: string | null;
  /** Pending vacancy selection only — NEVER treated as an active batting appearance. */
  pendingIncomingBatterId?: string | null;
  /** Active bowling role for this delivery. */
  bowlerId: string;
  /** Optional credited fielder/keeper on this delivery. */
  fielderId?: string | null;
  isNewOver: boolean;
  isMidOverReplacement: boolean;
  explicitlySelectedByScorer?: boolean;
  lastOverBowlerIdForSide?: string | null;
  /** Pre-computed count of legal balls bowled by `bowlerId` specifically for `bowlingSideId`. */
  bowlerLegalBallsForSide: number;
  /** Player currently committed to bowling an unfinished over, if any. */
  currentUnfinishedOverBowlerId?: string | null;
  /** Optional snapshot of remaining eligible batters for sole-remaining-batter detection. */
  remainingEligibleBatters?: readonly string[];
  /** Explicit replacement reason supplied for a mid-over bowler handover, if any. */
  bowlerReplacementReason?: BowlerReplacementReason;
}

export interface EligibilityValidationResult {
  valid: boolean;
  requiresExplicitBowlerReplacement: boolean;
  issues: EligibilityIssue[];
}

export type ForcedMembershipExceptionReason = Extract<
  BowlerReplacementReason,
  'sole-remaining-batter' | 'injury' | 'unable-to-continue'
>;

export type MembershipChangeIssueCode =
  | 'invalid-side-id'
  | 'active-role-protected-batter'
  | 'active-role-protected-bowler'
  | 'active-role-protected-fielder'
  | 'unfinished-over-bowler-protected'
  | 'forced-exception-not-applicable'
  | 'replacement-requires-explicit-selection'
  | 'replacement-bowler-same-as-departing'
  | 'replacement-bowler-not-eligible-on-side'
  | 'replacement-bowler-simultaneous-batter'
  | 'replacement-bowler-bowled-previous-over'
  | 'replacement-bowler-quota-count-invalid'
  | 'replacement-bowler-team-quota-exceeded';

export interface MembershipChangeIssue {
  code: MembershipChangeIssueCode;
  message: string;
  playerId?: string;
  sideId?: string;
}

export interface ActiveRolesSnapshot {
  strikerId?: string | null;
  nonStrikerId?: string | null;
  activeBowlerId?: string | null;
  activeFielderId?: string | null;
  currentUnfinishedOverBowlerId?: string | null;
  bowlingSideId?: string | null;
}

export interface ForcedBowlerReplacementInput {
  reason: ForcedMembershipExceptionReason;
  replacementBowlerId?: string | null;
  explicitlySelectedByScorer?: boolean;
  replacementLastOverBowlerIdForSide?: string | null;
  replacementBowlerLegalBallsForSide?: number;
  remainingEligibleBatters?: readonly string[];
}

export interface MembershipChangeValidationInput {
  match: Match;
  deliveryCountBefore: number;
  event: Pick<
    MatchMembershipEvent,
    'playerId' | 'sideId' | 'action' | 'effectiveAfterDeliveryCount'
  >;
  activeRoles: ActiveRolesSnapshot;
  forcedException?: ForcedBowlerReplacementInput;
}

export interface MembershipChangeValidationResult {
  valid: boolean;
  requiresExplicitBowlerReplacement: boolean;
  issues: MembershipChangeIssue[];
}

function dedupePreserveOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function addToOrderedSet(list: string[], set: Set<string>, id: string): void {
  if (!set.has(id)) {
    set.add(id);
    list.push(id);
  }
}

function removeFromOrderedSet(list: string[], set: Set<string>, id: string): void {
  if (set.has(id)) {
    set.delete(id);
    const idx = list.indexOf(id);
    if (idx !== -1) list.splice(idx, 1);
  }
}

function isValidNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function getLegacyInningsSides(
  match: Match,
  inningsNumber: 1 | 2
): { battingSideId: string; bowlingSideId: string } {
  const firstIsA = match.battingFirstSideId === match.sideA.id;
  if (inningsNumber === 1) {
    return firstIsA
      ? { battingSideId: match.sideA.id, bowlingSideId: match.sideB.id }
      : { battingSideId: match.sideB.id, bowlingSideId: match.sideA.id };
  }
  return firstIsA
    ? { battingSideId: match.sideB.id, bowlingSideId: match.sideA.id }
    : { battingSideId: match.sideA.id, bowlingSideId: match.sideB.id };
}

/**
 * Returns true only when the match explicitly opts into Common Player mode.
 * Absent or 'none' preserves strict legacy behavior.
 */
export function isCommonPlayerEnabled(match: Match): boolean {
  return match.commonPlayerMode === 'explicit';
}

/**
 * Deterministic two-key sort for append-only membership history:
 * 1. `effectiveAfterDeliveryCount` ascending.
 * 2. Original array append index ascending.
 * `recordedAt` is never used for ordering.
 */
export function sortMembershipEvents(
  events: readonly MatchMembershipEvent[]
): MatchMembershipEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      if (a.event.effectiveAfterDeliveryCount !== b.event.effectiveAfterDeliveryCount) {
        return a.event.effectiveAfterDeliveryCount - b.event.effectiveAfterDeliveryCount;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.event);
}

/**
 * Counts ONLY bowled delivery events inside the chronological prefix supplied
 * by the caller (includes wides and no-balls; excludes non-delivery match events).
 * Never inspects or counts future deliveries beyond the supplied prefix.
 */
export function countBowledDeliveries(
  deliveriesPrefix: readonly DeliveryEvent[],
  isNonDeliveryEvent: (delivery: DeliveryEvent) => boolean
): number {
  let count = 0;
  for (const delivery of deliveriesPrefix) {
    if (!isNonDeliveryEvent(delivery)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Replays match-time membership, eligibility, and explicit Common Player
 * classification as of `deliveryCountBefore` (applying all events where
 * `effectiveAfterDeliveryCount <= deliveryCountBefore`).
 *
 * Dual membership and dual eligibility on both sides are permitted.
 * In legacy mode (`!isCommonPlayerEnabled(match)`), returns deduplicated base
 * rosters with empty `commonPlayerIds` and zero auto-promotion.
 */
export function getMembershipStateAtDeliveryCount(
  match: Match,
  deliveryCountBefore: number
): MembershipSnapshot {
  const baseSideA = dedupePreserveOrder(match.sideA.playerIds);
  const baseSideB = dedupePreserveOrder(match.sideB.playerIds);

  if (!isCommonPlayerEnabled(match)) {
    return {
      sideA: { memberIds: baseSideA, eligibleIds: [...baseSideA] },
      sideB: { memberIds: baseSideB, eligibleIds: [...baseSideB] },
      commonPlayerIds: [],
      issues: [],
    };
  }

  const sideAMembers = [...baseSideA];
  const sideAMemberSet = new Set(sideAMembers);
  const sideAEligible = [...baseSideA];
  const sideAEligibleSet = new Set(sideAEligible);

  const sideBMembers = [...baseSideB];
  const sideBMemberSet = new Set(sideBMembers);
  const sideBEligible = [...baseSideB];
  const sideBEligibleSet = new Set(sideBEligible);

  // Initial pre-match Common Player set only (effective from delivery count 0).
  const commonPlayerIds = dedupePreserveOrder(match.commonPlayerIds ?? []);
  const commonPlayerSet = new Set(commonPlayerIds);
  const issues: MembershipValidationIssue[] = [];

  const history = match.membershipHistory;
  if (!history || history.length === 0) {
    return {
      sideA: { memberIds: sideAMembers, eligibleIds: sideAEligible },
      sideB: { memberIds: sideBMembers, eligibleIds: sideBEligible },
      commonPlayerIds,
      issues,
    };
  }

  const ordered = sortMembershipEvents(history);

  for (const event of ordered) {
    if (!isValidNonNegativeInteger(event.effectiveAfterDeliveryCount)) {
      issues.push({
        severity: 'error',
        code: 'invalid-effective-delivery-count',
        eventId: event.id,
        playerId: event.playerId,
        sideId: event.sideId,
        message: `Event "${event.id}" has invalid effectiveAfterDeliveryCount: ${String(
          event.effectiveAfterDeliveryCount
        )}.`,
      });
      continue;
    }

    // Strictly ignore future events beyond the requested delivery boundary.
    if (event.effectiveAfterDeliveryCount > deliveryCountBefore) {
      continue;
    }

    if (event.action === 'promote-common') {
      if (commonPlayerSet.has(event.playerId)) {
        issues.push({
          severity: 'warning',
          code: 'duplicate-promote-common',
          eventId: event.id,
          playerId: event.playerId,
          sideId: event.sideId,
          message: `Player "${event.playerId}" is already classified as a Common Player.`,
        });
      } else {
        addToOrderedSet(commonPlayerIds, commonPlayerSet, event.playerId);
      }
      continue;
    }

    if (!event.sideId) {
      issues.push({
        severity: 'error',
        code: 'missing-side-id',
        eventId: event.id,
        playerId: event.playerId,
        message: `Membership action "${event.action}" requires a sideId.`,
      });
      continue;
    }

    const isSideA = event.sideId === match.sideA.id;
    const isSideB = event.sideId === match.sideB.id;
    if (!isSideA && !isSideB) {
      issues.push({
        severity: 'error',
        code: 'invalid-side-id',
        eventId: event.id,
        playerId: event.playerId,
        sideId: event.sideId,
        message: `Unknown sideId "${event.sideId}" for match "${match.id}".`,
      });
      continue;
    }

    const members = isSideA ? sideAMembers : sideBMembers;
    const memberSet = isSideA ? sideAMemberSet : sideBMemberSet;
    const eligible = isSideA ? sideAEligible : sideBEligible;
    const eligibleSet = isSideA ? sideAEligibleSet : sideBEligibleSet;

    switch (event.action) {
      case 'add-side': {
        if (memberSet.has(event.playerId)) {
          issues.push({
            severity: 'warning',
            code: 'duplicate-add-side',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Player "${event.playerId}" is already a member of side "${event.sideId}".`,
          });
        } else {
          // Never alters membership or eligibility on the opposing side.
          addToOrderedSet(members, memberSet, event.playerId);
          addToOrderedSet(eligible, eligibleSet, event.playerId);
        }
        break;
      }

      case 'remove': {
        if (!memberSet.has(event.playerId)) {
          issues.push({
            severity: 'warning',
            code: 'remove-non-member',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Cannot remove player "${event.playerId}" who is not a member of side "${event.sideId}".`,
          });
        } else {
          // Affects only the specified side going forward.
          removeFromOrderedSet(members, memberSet, event.playerId);
          removeFromOrderedSet(eligible, eligibleSet, event.playerId);
        }
        break;
      }

      case 'deactivate-side': {
        if (!memberSet.has(event.playerId)) {
          issues.push({
            severity: 'error',
            code: 'deactivate-non-member',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Cannot deactivate non-member "${event.playerId}" on side "${event.sideId}".`,
          });
        } else if (!eligibleSet.has(event.playerId)) {
          issues.push({
            severity: 'warning',
            code: 'duplicate-deactivate-side',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Player "${event.playerId}" is already ineligible on side "${event.sideId}".`,
          });
        } else {
          // Keeps roster membership intact; toggles match-time eligibility only.
          removeFromOrderedSet(eligible, eligibleSet, event.playerId);
        }
        break;
      }

      case 'activate-side': {
        if (!memberSet.has(event.playerId)) {
          issues.push({
            severity: 'error',
            code: 'activate-non-member',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Cannot activate non-member "${event.playerId}" on side "${event.sideId}".`,
          });
        } else if (eligibleSet.has(event.playerId)) {
          issues.push({
            severity: 'warning',
            code: 'duplicate-activate-side',
            eventId: event.id,
            playerId: event.playerId,
            sideId: event.sideId,
            message: `Player "${event.playerId}" is already eligible on side "${event.sideId}".`,
          });
        } else {
          // Never deactivates the opposing side.
          addToOrderedSet(eligible, eligibleSet, event.playerId);
        }
        break;
      }
    }
  }

  return {
    sideA: { memberIds: sideAMembers, eligibleIds: sideAEligible },
    sideB: { memberIds: sideBMembers, eligibleIds: sideBEligible },
    commonPlayerIds,
    issues,
  };
}

/**
 * Convenience wrapper returning the deduplicated eligible roster for `sideId`
 * as of `deliveryCountBefore`.
 */
export function getEligibleRosterForSideAtDeliveryCount(
  match: Match,
  sideId: string,
  deliveryCountBefore: number
): string[] {
  const snapshot = getMembershipStateAtDeliveryCount(match, deliveryCountBefore);
  if (sideId === match.sideA.id) return snapshot.sideA.eligibleIds;
  if (sideId === match.sideB.id) return snapshot.sideB.eligibleIds;
  return [];
}

/**
 * Returns true iff `match.commonPlayerMode === 'explicit'` AND `playerId` is
 * either in the initial pre-match `match.commonPlayerIds` set (effective from
 * delivery count 0) OR promoted via a `promote-common` event effective at or
 * before `atDeliveryCount`.
 *
 * - Pass exact `atDeliveryCount` for all historical/per-delivery views to
 *   prevent retrospective "(CP)" classification (D6.15).
 * - Omit `atDeliveryCount` only for final/latest match summary views.
 * - Legacy overlapping rosters never automatically become Common Players.
 */
export function isCommonPlayerInMatch(
  match: Match,
  playerId: string,
  atDeliveryCount?: number
): boolean {
  if (!isCommonPlayerEnabled(match)) return false;

  if (match.commonPlayerIds?.includes(playerId)) {
    return true;
  }

  const history = match.membershipHistory;
  if (!history || history.length === 0) return false;

  for (const event of history) {
    if (event.action !== 'promote-common' || event.playerId !== playerId) {
      continue;
    }
    if (!isValidNonNegativeInteger(event.effectiveAfterDeliveryCount)) {
      continue;
    }
    if (atDeliveryCount === undefined || event.effectiveAfterDeliveryCount <= atDeliveryCount) {
      return true;
    }
  }

  return false;
}

/**
 * Pure display-only formatter appending " (CP)" when explicit match-time
 * classification applies. Never mutates stored player names.
 */
export function formatPlayerDisplayName(
  name: string,
  playerId: string,
  match: Match,
  atDeliveryCount?: number
): string {
  return isCommonPlayerInMatch(match, playerId, atDeliveryCount) ? `${name} (CP)` : name;
}

/**
 * Resolves represented batting and bowling side IDs for a delivery.
 * - Both explicit fields present & non-empty & valid & distinct -> 'explicit' (takes precedence).
 * - Both fields genuinely absent (`undefined`) -> 'legacy-innings' fallback (never rewrites historical records).
 * - Either field explicitly supplied as empty/whitespace string -> explicit error ('invalid-explicit-sides').
 * - Only one non-empty field present -> explicit error ('partial-explicit-sides').
 * - Invalid/unknown/equal explicit IDs -> explicit error ('invalid-explicit-sides').
 */
export function resolveDeliverySides(
  match: Match,
  delivery: Pick<DeliveryEvent, 'inningsNumber' | 'battingSideId' | 'bowlingSideId'>
): DeliverySideResolution {
  const hasBattingProp = delivery.battingSideId !== undefined;
  const hasBowlingProp = delivery.bowlingSideId !== undefined;

  if (hasBattingProp && hasBowlingProp) {
    const validSideIds = new Set([match.sideA.id, match.sideB.id]);
    const battingSideId = delivery.battingSideId!;
    const bowlingSideId = delivery.bowlingSideId!;

    if (
      battingSideId.trim() === '' ||
      bowlingSideId.trim() === '' ||
      !validSideIds.has(battingSideId) ||
      !validSideIds.has(bowlingSideId) ||
      battingSideId === bowlingSideId
    ) {
      return {
        valid: false,
        errorCode: 'invalid-explicit-sides',
        message: `Delivery has invalid explicit side attribution (battingSideId="${battingSideId}", bowlingSideId="${bowlingSideId}").`,
      };
    }

    return {
      valid: true,
      battingSideId,
      bowlingSideId,
      source: 'explicit',
    };
  }

  if (hasBattingProp !== hasBowlingProp) {
    const supplied = hasBattingProp ? delivery.battingSideId! : delivery.bowlingSideId!;
    if (supplied.trim() === '') {
      return {
        valid: false,
        errorCode: 'invalid-explicit-sides',
        message:
          'Delivery has malformed empty explicit side attribution; empty strings are not treated as absent.',
      };
    }
    return {
      valid: false,
      errorCode: 'partial-explicit-sides',
      message:
        'Delivery has partial explicit side attribution; both battingSideId and bowlingSideId must be provided together.',
    };
  }

  const legacy = getLegacyInningsSides(match, delivery.inningsNumber);
  return {
    valid: true,
    battingSideId: legacy.battingSideId,
    bowlingSideId: legacy.bowlingSideId,
    source: 'legacy-innings',
  };
}

/**
 * Pure maximum-wickets formula matching existing `getMaxWickets` behavior
 * (`src/engine/scoring.ts:379–392`).
 */
export function computeMaxWicketsFromConfig(
  config: Pick<MatchConfig, 'playersPerSide' | 'lastManBatting' | 'maxWicketsOverride'>,
  uniqueEligibleBattingCount: number
): number {
  const activeCount = Math.max(1, Math.min(config.playersPerSide, uniqueEligibleBattingCount));
  if (
    typeof config.maxWicketsOverride === 'number' &&
    Number.isInteger(config.maxWicketsOverride) &&
    config.maxWicketsOverride >= 1
  ) {
    return Math.min(config.maxWicketsOverride, activeCount);
  }
  if (config.lastManBatting) {
    return activeCount;
  }
  return Math.max(1, activeCount - 1);
}

/**
 * Returns the frozen `maxWicketsAtStart` stored on `inningsMeta[inningsNumber]`
 * when valid (`1 <= maxWicketsAtStart <= Math.max(1, config.playersPerSide)`),
 * falling back cleanly to `computeMaxWicketsFromConfig` for legacy matches.
 */
export function resolveFrozenMaxWickets(
  match: Match,
  inningsNumber: 1 | 2,
  fallbackUniqueBattingCount: number
): number {
  const stored = match.inningsMeta[inningsNumber]?.maxWicketsAtStart;
  const maxAllowed = Math.max(1, match.config.playersPerSide);
  if (
    typeof stored === 'number' &&
    Number.isInteger(stored) &&
    stored >= 1 &&
    stored <= maxAllowed
  ) {
    return stored;
  }
  return computeMaxWicketsFromConfig(match.config, fallbackUniqueBattingCount);
}

/**
 * Counts legal deliveries bowled by `bowlerId` specifically for `bowlingSideId`.
 * Supports mixed histories (unattributed legacy deliveries resolved via innings
 * mapping plus explicitly attributed deliveries). Uses caller-injected
 * `isLegalDeliveryFn` to avoid any circular import with `scoring.ts`.
 *
 * Deliveries with invalid, empty-string, or partial explicit attribution are
 * skipped without misattribution. Because this helper preserves its plain
 * numeric return contract, CP-3 callers MUST separately validate delivery-side
 * attribution (via `resolveDeliverySides`) so malformed records cannot
 * silently hide from quota or accounting diagnostics.
 */
export function getBowlerLegalBallsForSide(
  match: Match,
  deliveries: readonly DeliveryEvent[],
  bowlerId: string,
  bowlingSideId: string,
  isLegalDeliveryFn: (delivery: DeliveryEvent, config: MatchConfig) => boolean
): number {
  let legalCount = 0;
  for (const delivery of deliveries) {
    if (delivery.bowlerId !== bowlerId) continue;
    const sides = resolveDeliverySides(match, delivery);
    if (!sides.valid || sides.bowlingSideId !== bowlingSideId) continue;
    if (isLegalDeliveryFn(delivery, match.config)) {
      legalCount += 1;
    }
  }
  return legalCount;
}

/**
 * Pure delivery and pending-selection eligibility validator operating strictly
 * on caller-supplied snapshots.
 *
 * Keeps active batting (`strikerId`, `nonStrikerId`), pending incoming-batter
 * selection (`pendingIncomingBatterId`), active bowling (`bowlerId` /
 * `currentUnfinishedOverBowlerId`), and active fielding (`fielderId`) strictly
 * distinct. Never auto-selects a replacement bowler.
 */
export function validateCommonPlayerDeliveryEligibility(
  input: DeliveryEligibilityInput
): EligibilityValidationResult {
  const issues: EligibilityIssue[] = [];
  let requiresExplicitBowlerReplacement = false;

  const sideResolution = resolveDeliverySides(input.match, {
    inningsNumber: input.inningsNumber,
    battingSideId: input.battingSideId,
    bowlingSideId: input.bowlingSideId,
  });

  if (!sideResolution.valid) {
    return {
      valid: false,
      requiresExplicitBowlerReplacement: false,
      issues: [
        {
          code: sideResolution.errorCode,
          message: sideResolution.message,
        },
      ],
    };
  }

  const { battingSideId, bowlingSideId } = sideResolution;
  const cpEnabled = isCommonPlayerEnabled(input.match);

  const battingEligibleSet = cpEnabled
    ? new Set(
        getEligibleRosterForSideAtDeliveryCount(
          input.match,
          battingSideId,
          input.deliveryCountBefore
        )
      )
    : null;
  const bowlingEligibleSet = cpEnabled
    ? new Set(
        getEligibleRosterForSideAtDeliveryCount(
          input.match,
          bowlingSideId,
          input.deliveryCountBefore
        )
      )
    : null;

  const activeBatters = new Set<string>();
  if (input.strikerId) activeBatters.add(input.strikerId);

  if (input.nonStrikerId) {
    if (input.nonStrikerId === input.strikerId) {
      issues.push({
        code: 'duplicate-crease-batter',
        playerId: input.nonStrikerId,
        sideId: battingSideId,
        message: `Striker and non-striker cannot be the same player ("${input.nonStrikerId}").`,
      });
    } else {
      activeBatters.add(input.nonStrikerId);
    }
  }

  // Active batting-role eligibility (explicit CP mode).
  if (battingEligibleSet) {
    if (!battingEligibleSet.has(input.strikerId)) {
      issues.push({
        code: 'batter-not-eligible-on-side',
        playerId: input.strikerId,
        sideId: battingSideId,
        message: `Striker "${input.strikerId}" is not eligible for batting side "${battingSideId}".`,
      });
    }
    if (input.nonStrikerId && !battingEligibleSet.has(input.nonStrikerId)) {
      issues.push({
        code: 'batter-not-eligible-on-side',
        playerId: input.nonStrikerId,
        sideId: battingSideId,
        message: `Non-striker "${input.nonStrikerId}" is not eligible for batting side "${battingSideId}".`,
      });
    }
  }

  // Pending incoming-batter selection (distinct from active batting appearance).
  if (input.pendingIncomingBatterId) {
    const pendingId = input.pendingIncomingBatterId;
    if (activeBatters.has(pendingId)) {
      issues.push({
        code: 'duplicate-crease-batter',
        playerId: pendingId,
        sideId: battingSideId,
        message: `Pending incoming batter "${pendingId}" is already occupying the crease.`,
      });
    }
    if (battingEligibleSet && !battingEligibleSet.has(pendingId)) {
      issues.push({
        code: 'pending-batter-not-eligible-on-side',
        playerId: pendingId,
        sideId: battingSideId,
        message: `Pending incoming batter "${pendingId}" is not eligible for batting side "${battingSideId}".`,
      });
    }
  }

  // Bowling & fielding eligibility (explicit CP mode).
  if (bowlingEligibleSet) {
    if (!bowlingEligibleSet.has(input.bowlerId)) {
      issues.push({
        code: 'bowler-not-eligible-on-side',
        playerId: input.bowlerId,
        sideId: bowlingSideId,
        message: `Bowler "${input.bowlerId}" is not eligible for bowling side "${bowlingSideId}".`,
      });
    }
    if (input.fielderId && !bowlingEligibleSet.has(input.fielderId)) {
      issues.push({
        code: 'fielder-not-eligible-on-side',
        playerId: input.fielderId,
        sideId: bowlingSideId,
        message: `Fielder "${input.fielderId}" is not eligible for bowling side "${bowlingSideId}".`,
      });
    }
  }

  // Incompatible simultaneous active roles on the same delivery.
  if (activeBatters.has(input.bowlerId)) {
    issues.push({
      code: 'simultaneous-bat-and-bowl',
      playerId: input.bowlerId,
      message: `Player "${input.bowlerId}" cannot bat and bowl on the same delivery.`,
    });
  } else if (input.pendingIncomingBatterId && input.pendingIncomingBatterId === input.bowlerId) {
    issues.push({
      code: 'simultaneous-bat-and-bowl',
      playerId: input.bowlerId,
      message: `Pending incoming batter "${input.bowlerId}" cannot enter batting while bowling the same delivery.`,
    });
  }

  if (input.fielderId && activeBatters.has(input.fielderId)) {
    issues.push({
      code: 'simultaneous-bat-and-field',
      playerId: input.fielderId,
      message: `Player "${input.fielderId}" cannot bat and field on the same delivery.`,
    });
  }

  // Unfinished-over bowler conflict & sole-remaining-batter exception.
  if (input.currentUnfinishedOverBowlerId) {
    const committedBowler = input.currentUnfinishedOverBowlerId;
    const conflictingCandidate =
      input.pendingIncomingBatterId === committedBowler
        ? committedBowler
        : activeBatters.has(committedBowler)
          ? committedBowler
          : null;

    if (conflictingCandidate) {
      const uniqueRemaining = dedupePreserveOrder(input.remainingEligibleBatters ?? []);
      const isSoleRemaining =
        uniqueRemaining.length === 1 && uniqueRemaining[0] === conflictingCandidate;

      // Approved sole-remaining-batter exception: resolves the unfinished-over commitment
      // only when the departing bowler is entering batting as the sole remaining eligible
      // batter with an explicit, distinct replacement bowler and exact reason.
      const isResolvedSoleRemainingReplacement = Boolean(
        input.isMidOverReplacement &&
          input.explicitlySelectedByScorer === true &&
          Boolean(input.bowlerId) &&
          input.bowlerId !== committedBowler &&
          !activeBatters.has(input.bowlerId) &&
          input.bowlerReplacementReason === 'sole-remaining-batter' &&
          isSoleRemaining &&
          input.pendingIncomingBatterId !== committedBowler
      );

      if (!isResolvedSoleRemainingReplacement) {
        requiresExplicitBowlerReplacement = true;
        issues.push({
          code: isSoleRemaining
            ? 'sole-remaining-batter-requires-bowler-replacement'
            : 'bowler-committed-to-unfinished-over',
          playerId: conflictingCandidate,
          sideId: bowlingSideId,
          message: isSoleRemaining
            ? `Player "${conflictingCandidate}" is the sole remaining eligible batter and is committed to an unfinished over; an explicit replacement bowler must be selected first.`
            : `Player "${conflictingCandidate}" is committed to an unfinished over and cannot enter batting until an explicit replacement bowler is selected.`,
        });
      }
    }
  }

  // Mid-over replacement requires explicit scorer selection (no auto-pick).
  if (input.isMidOverReplacement && input.explicitlySelectedByScorer !== true) {
    requiresExplicitBowlerReplacement = true;
    issues.push({
      code: 'replacement-requires-explicit-selection',
      playerId: input.bowlerId,
      sideId: bowlingSideId,
      message: 'Mid-over bowler replacement requires explicit scorer selection.',
    });
  }

  // Previous-over consecutive-bowler restriction.
  if (
    (input.isNewOver || input.isMidOverReplacement) &&
    input.lastOverBowlerIdForSide &&
    input.bowlerId === input.lastOverBowlerIdForSide
  ) {
    issues.push({
      code: 'bowler-bowled-previous-over',
      playerId: input.bowlerId,
      sideId: bowlingSideId,
      message: `Player "${input.bowlerId}" bowled the previous completed over and cannot bowl this over.`,
    });
  }

  // Per-team bowling quota (independent per bowlingSideId).
  const maxOvers = input.match.config.maxOversPerBowler;
  if (typeof maxOvers === 'number' && Number.isFinite(maxOvers) && maxOvers >= 0) {
    const ballsPerOver = Math.max(1, input.match.config.ballsPerOver);
    const maxLegalBalls = maxOvers * ballsPerOver;
    if (input.bowlerLegalBallsForSide >= maxLegalBalls) {
      issues.push({
        code: 'bowler-team-quota-exceeded',
        playerId: input.bowlerId,
        sideId: bowlingSideId,
        message: `Player "${input.bowlerId}" has reached the bowling quota (${maxOvers} overs) for side "${bowlingSideId}".`,
      });
    }
  }

  return {
    valid: issues.length === 0,
    requiresExplicitBowlerReplacement,
    issues,
  };
}

/**
 * Pure active-role protection helper for Section 7.1 (D2 & D4).
 * Evaluates a proposed `remove` or `deactivate-side` event ONLY against the
 * explicit snapshot supplied by its caller (CP-4 owns reading authoritative
 * Dexie state and committing the atomic transaction).
 *
 * - Both `currentUnfinishedOverBowlerId` and `activeBowlerId` are protected
 *   against ordinary removal/deactivation without a valid forced exception.
 * - When `forcedException` is supplied for an active bowler identified via
 *   `activeBowlerId` (without `currentUnfinishedOverBowlerId`), replacement
 *   validation still runs without inventing an unfinished-over state.
 * - Replacement roster eligibility is validated unconditionally in both legacy
 *   and explicit Common Player modes (without auto-classifying legacy players).
 * - When a finite bowling quota (`maxOversPerBowler >= 0`) is configured,
 *   `replacementBowlerLegalBallsForSide` must be a finite, non-negative integer;
 *   missing or invalid counts fail closed.
 * - Active fielding protection is independent: a forced bowling replacement
 *   never silently clears an `activeFielderId` role. If an injury or
 *   unavailability transition requires fielding-role removal too, the caller
 *   must represent and validate that fielding transition explicitly.
 */
export function validateMembershipChangeAgainstActiveRoles(
  input: MembershipChangeValidationInput
): MembershipChangeValidationResult {
  const { event, activeRoles, forcedException } = input;
  if (event.action !== 'remove' && event.action !== 'deactivate-side') {
    return { valid: true, requiresExplicitBowlerReplacement: false, issues: [] };
  }

  const issues: MembershipChangeIssue[] = [];
  let requiresExplicitBowlerReplacement = false;

  if (
    !event.sideId ||
    (event.sideId !== input.match.sideA.id && event.sideId !== input.match.sideB.id)
  ) {
    return {
      valid: false,
      requiresExplicitBowlerReplacement: false,
      issues: [
        {
          code: 'invalid-side-id',
          playerId: event.playerId,
          sideId: event.sideId,
          message: `Action "${event.action}" requires a valid match sideId.`,
        },
      ],
    };
  }

  const isTargetBowlingSide =
    !activeRoles.bowlingSideId || activeRoles.bowlingSideId === event.sideId;

  const isActiveBatter =
    event.playerId === activeRoles.strikerId ||
    event.playerId === activeRoles.nonStrikerId;

  if (isActiveBatter) {
    issues.push({
      code: 'active-role-protected-batter',
      playerId: event.playerId,
      sideId: event.sideId,
      message: `Cannot "${event.action}" player "${event.playerId}" during an active batting appearance.`,
    });
  }

  const isCommittedUnfinishedBowler =
    isTargetBowlingSide &&
    Boolean(activeRoles.currentUnfinishedOverBowlerId) &&
    event.playerId === activeRoles.currentUnfinishedOverBowlerId;

  const isActiveBowler =
    isTargetBowlingSide &&
    Boolean(activeRoles.activeBowlerId) &&
    event.playerId === activeRoles.activeBowlerId;

  const isActiveFielder =
    isTargetBowlingSide &&
    Boolean(activeRoles.activeFielderId) &&
    event.playerId === activeRoles.activeFielderId;

  if (isCommittedUnfinishedBowler || isActiveBowler) {
    if (!forcedException) {
      if (isCommittedUnfinishedBowler) {
        requiresExplicitBowlerReplacement = true;
        issues.push({
          code: 'unfinished-over-bowler-protected',
          playerId: event.playerId,
          sideId: event.sideId,
          message: `Player "${event.playerId}" is committed to an unfinished over and cannot be removed or deactivated without an approved forced exception and explicit replacement bowler.`,
        });
      } else {
        issues.push({
          code: 'active-role-protected-bowler',
          playerId: event.playerId,
          sideId: event.sideId,
          message: `Cannot "${event.action}" player "${event.playerId}" during active bowling participation.`,
        });
      }
    } else {
      if (forcedException.reason === 'sole-remaining-batter') {
        const uniqueRemaining = dedupePreserveOrder(
          forcedException.remainingEligibleBatters ?? []
        );
        if (uniqueRemaining.length !== 1 || uniqueRemaining[0] !== event.playerId) {
          issues.push({
            code: 'forced-exception-not-applicable',
            playerId: event.playerId,
            sideId: event.sideId,
            message:
              'The sole-remaining-batter forced exception applies only when the player is the sole remaining eligible batter.',
          });
        }
      }

      if (
        !forcedException.replacementBowlerId ||
        forcedException.explicitlySelectedByScorer !== true
      ) {
        requiresExplicitBowlerReplacement = true;
        issues.push({
          code: 'replacement-requires-explicit-selection',
          playerId: event.playerId,
          sideId: event.sideId,
          message: isCommittedUnfinishedBowler
            ? 'Forced removal/deactivation of an unfinished-over bowler requires an explicitly selected replacement bowler.'
            : 'Forced removal/deactivation of an active bowler requires an explicitly selected replacement bowler.',
        });
      } else {
        const replacementId = forcedException.replacementBowlerId;
        if (replacementId === event.playerId) {
          requiresExplicitBowlerReplacement = true;
          issues.push({
            code: 'replacement-bowler-same-as-departing',
            playerId: replacementId,
            sideId: event.sideId,
            message: 'Replacement bowler must be different from the departing bowler.',
          });
        }

        // Validate replacement roster eligibility unconditionally in both explicit CP and legacy modes.
        const bowlingEligible = new Set(
          getEligibleRosterForSideAtDeliveryCount(
            input.match,
            event.sideId,
            input.deliveryCountBefore
          )
        );
        if (!bowlingEligible.has(replacementId)) {
          requiresExplicitBowlerReplacement = true;
          issues.push({
            code: 'replacement-bowler-not-eligible-on-side',
            playerId: replacementId,
            sideId: event.sideId,
            message: `Replacement bowler "${replacementId}" is not eligible for bowling side "${event.sideId}".`,
          });
        }

        if (
          replacementId === activeRoles.strikerId ||
          replacementId === activeRoles.nonStrikerId
        ) {
          requiresExplicitBowlerReplacement = true;
          issues.push({
            code: 'replacement-bowler-simultaneous-batter',
            playerId: replacementId,
            sideId: event.sideId,
            message: `Replacement bowler "${replacementId}" cannot simultaneously occupy an active batting role.`,
          });
        }

        if (
          forcedException.replacementLastOverBowlerIdForSide &&
          replacementId === forcedException.replacementLastOverBowlerIdForSide
        ) {
          requiresExplicitBowlerReplacement = true;
          issues.push({
            code: 'replacement-bowler-bowled-previous-over',
            playerId: replacementId,
            sideId: event.sideId,
            message: isCommittedUnfinishedBowler
              ? `Replacement bowler "${replacementId}" bowled the previous completed over and cannot finish this over.`
              : `Replacement bowler "${replacementId}" bowled the previous completed over and cannot replace the active bowler.`,
          });
        }

        const maxOvers = input.match.config.maxOversPerBowler;
        if (typeof maxOvers === 'number' && Number.isFinite(maxOvers) && maxOvers >= 0) {
          const legalBallsCount = forcedException.replacementBowlerLegalBallsForSide;
          if (!isValidNonNegativeInteger(legalBallsCount)) {
            requiresExplicitBowlerReplacement = true;
            issues.push({
              code: 'replacement-bowler-quota-count-invalid',
              playerId: replacementId,
              sideId: event.sideId,
              message: `A finite, non-negative integer replacementBowlerLegalBallsForSide is required to validate bowling quota (${maxOvers} overs) for side "${event.sideId}".`,
            });
          } else {
            const ballsPerOver = Math.max(1, input.match.config.ballsPerOver);
            if (legalBallsCount >= maxOvers * ballsPerOver) {
              requiresExplicitBowlerReplacement = true;
              issues.push({
                code: 'replacement-bowler-team-quota-exceeded',
                playerId: replacementId,
                sideId: event.sideId,
                message: `Replacement bowler "${replacementId}" has reached the bowling quota (${maxOvers} overs) for side "${event.sideId}".`,
              });
            }
          }
        }
      }
    }
  }

  if (isActiveFielder) {
    issues.push({
      code: 'active-role-protected-fielder',
      playerId: event.playerId,
      sideId: event.sideId,
      message: `Cannot "${event.action}" player "${event.playerId}" during active fielding participation.`,
    });
  }

  return {
    valid: issues.length === 0,
    requiresExplicitBowlerReplacement,
    issues,
  };
}
