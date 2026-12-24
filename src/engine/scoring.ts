import type {
  BatsmanInningsStats,
  BowlerInningsStats,
  CareerStatsWithDiagnosticsResult,
  ComputedDelivery,
  ComputedInnings,
  DeliveryEvent,
  DismissalRuleSet,
  DismissalType,
  ExcludedCareerMatch,
  ExtrasBreakdown,
  FallOfWicket,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchResult,
  MatchSide,
  OverSummary,
  Partnership,
  PlayerCareerStats,
  PlayerTeamStats,
  WicketInfo,
} from '../types/cricket';
import {
  countBowledDeliveries,
  getBowlerLegalBallsForSide,
  getEligibleRosterForSideAtDeliveryCount,
  getMembershipStateAtDeliveryCount,
  isCommonPlayerEnabled,
  resolveDeliverySides,
  resolveFrozenMaxWickets,
  sortMembershipEvents,
  validateCommonPlayerDeliveryEligibility,
  type DeliverySideErrorCode,
  type DeliverySideResolution,
  type EligibilityIssueCode,
} from './commonPlayer';

/** Technical per-delivery run ceiling aligned across scoring engine, UI, and backup v3. */
export const DELIVERY_RUNS_MAX = 20;

export type CommonPlayerScoringIssueCode =
  | DeliverySideErrorCode
  | EligibilityIssueCode
  | 'membership-history-error'
  | 'missing-replacement-reason'
  | 'invalid-bowler-replacement-reason'
  | 'bowler-quota-exceeded-warning';

export interface CommonPlayerScoringIssue {
  severity: 'warning' | 'error';
  code: CommonPlayerScoringIssueCode;
  message: string;
  deliveryId?: string;
  sequence?: number;
  playerId?: string;
  sideId?: string;
}

export interface ComputeInningsCommonPlayerOptions {
  /** Optional parent Match context enabling CP-3A attribution, membership replay, frozen wickets & quota validation. */
  match?: Match;
  /** Optional prior-innings deliveries (e.g., Innings 1 deliveries when computing Innings 2) for cross-innings bowled-delivery count & per-side quota tracking. */
  priorDeliveries?: readonly DeliveryEvent[];
  /** Optional complete match deliveries stream used to resolve cross-innings continuity when `priorDeliveries` is omitted. */
  allMatchDeliveries?: readonly DeliveryEvent[];
}

export type ComputedInningsResult = ComputedInnings & {
  /** Structured Common Player / explicit side-attribution validation issues (present only when issues are detected). */
  validationIssues?: CommonPlayerScoringIssue[];
  /** True when one or more blocking `'error'` issues occurred in `validationIssues`. */
  hasBlockingValidationErrors?: boolean;
};

const VALID_BOWLER_REPLACEMENT_REASONS = new Set<string>([
  'common-player-switch',
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
  'manual',
]);

const FORCED_BOWLER_REPLACEMENT_REASONS = new Set<string>([
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
]);

const VALID_MEMBERSHIP_ACTIONS = new Set<string>([
  'add-side',
  'activate-side',
  'deactivate-side',
  'promote-common',
  'remove',
]);

interface MembershipHistoryShapeResult {
  canReplaySafely: boolean;
  issues: CommonPlayerScoringIssue[];
}

/**
 * Runtime shape guard for `match.membershipHistory` (M3).
 * - `undefined` (absent) and valid arrays are permitted to replay normally.
 * - Non-array values (including `null`, strings, numbers, plain objects) and
 *   arrays containing non-object entries fail closed with structured blocking
 *   errors and prevent `sortMembershipEvents` from throwing a TypeError.
 * - Object entries with missing/blank `id`/`playerId` or unknown `action` emit
 *   structured blocking errors while still letting CP-1 replay valid entries.
 */
function validateMembershipHistoryShape(
  rawHistory: unknown,
  delivery?: Pick<DeliveryEvent, 'id' | 'sequence'>
): MembershipHistoryShapeResult {
  if (rawHistory === undefined) {
    return { canReplaySafely: true, issues: [] };
  }

  if (!Array.isArray(rawHistory)) {
    return {
      canReplaySafely: false,
      issues: [
        {
          severity: 'error',
          code: 'membership-history-error',
          ...(delivery ? { deliveryId: delivery.id, sequence: delivery.sequence } : {}),
          message: `Match membershipHistory is malformed (expected an array, received ${
            rawHistory === null ? 'null' : typeof rawHistory
          }).`,
        },
      ],
    };
  }

  const issues: CommonPlayerScoringIssue[] = [];
  let canReplaySafely = true;

  for (let i = 0; i < rawHistory.length; i += 1) {
    const entry: unknown = rawHistory[i];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      canReplaySafely = false;
      issues.push({
        severity: 'error',
        code: 'membership-history-error',
        ...(delivery ? { deliveryId: delivery.id, sequence: delivery.sequence } : {}),
        message: `Match membershipHistory entry at index ${i} is malformed (expected an object).`,
      });
      continue;
    }

    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string' || rec.id.trim() === '') {
      issues.push({
        severity: 'error',
        code: 'membership-history-error',
        ...(delivery ? { deliveryId: delivery.id, sequence: delivery.sequence } : {}),
        message: `Match membershipHistory entry at index ${i} is missing a valid non-empty string id.`,
      });
    }
    if (typeof rec.playerId !== 'string' || rec.playerId.trim() === '') {
      issues.push({
        severity: 'error',
        code: 'membership-history-error',
        ...(delivery ? { deliveryId: delivery.id, sequence: delivery.sequence } : {}),
        message: `Match membershipHistory entry at index ${i} is missing a valid non-empty string playerId.`,
      });
    }
    if (typeof rec.action !== 'string' || !VALID_MEMBERSHIP_ACTIONS.has(rec.action)) {
      issues.push({
        severity: 'error',
        code: 'membership-history-error',
        ...(delivery ? { deliveryId: delivery.id, sequence: delivery.sequence } : {}),
        message: `Match membershipHistory entry at index ${i} has an invalid action "${String(
          rec.action
        )}".`,
      });
    }
  }

  return { canReplaySafely, issues };
}

/**
 * Runtime-safe wrapper around CP-1 `resolveDeliverySides`.
 * Guards against malformed non-string values (e.g., `null`, numbers, objects)
 * before delegating to `resolveDeliverySides`, so callers always receive a
 * structured failure instead of an unhandled TypeError.
 */
function resolveDeliverySidesSafely(
  match: Match,
  delivery: Pick<DeliveryEvent, 'inningsNumber' | 'battingSideId' | 'bowlingSideId'>
): DeliverySideResolution {
  const rawBat: unknown = delivery.battingSideId;
  const rawBowl: unknown = delivery.bowlingSideId;
  const hasBat = rawBat !== undefined;
  const hasBowl = rawBowl !== undefined;

  if ((hasBat && typeof rawBat !== 'string') || (hasBowl && typeof rawBowl !== 'string')) {
    return {
      valid: false,
      errorCode: 'invalid-explicit-sides',
      message:
        'Delivery has invalid explicit side attribution (null or non-string side IDs are rejected).',
    };
  }

  return resolveDeliverySides(match, delivery);
}

/**
 * Validates raw explicit side-attribution fields when `computeInnings` is called
 * without a parent `Match` context. Both `undefined` passes cleanly as legacy.
 */
function validateStructuralExplicitSides(
  delivery: Pick<DeliveryEvent, 'battingSideId' | 'bowlingSideId'>
): { valid: true } | { valid: false; errorCode: DeliverySideErrorCode; message: string } {
  const rawBat: unknown = delivery.battingSideId;
  const rawBowl: unknown = delivery.bowlingSideId;
  const hasBat = rawBat !== undefined;
  const hasBowl = rawBowl !== undefined;

  if (!hasBat && !hasBowl) {
    return { valid: true };
  }

  if ((hasBat && typeof rawBat !== 'string') || (hasBowl && typeof rawBowl !== 'string')) {
    return {
      valid: false,
      errorCode: 'invalid-explicit-sides',
      message:
        'Delivery has invalid explicit side attribution (null or non-string side IDs are rejected).',
    };
  }

  if (hasBat && hasBowl) {
    const bat = rawBat as string;
    const bowl = rawBowl as string;
    if (bat.trim() === '' || bowl.trim() === '' || bat === bowl) {
      return {
        valid: false,
        errorCode: 'invalid-explicit-sides',
        message: `Delivery has invalid explicit side attribution (battingSideId="${bat}", bowlingSideId="${bowl}").`,
      };
    }
    return { valid: true };
  }

  const supplied = (hasBat ? rawBat : rawBowl) as string;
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

function collectPriorInningsDeliveries(
  inningsNumber: 1 | 2,
  rawEvents: readonly DeliveryEvent[],
  options?: ComputeInningsCommonPlayerOptions
): DeliveryEvent[] {
  if (inningsNumber <= 1) return [];
  const source = options?.priorDeliveries ?? options?.allMatchDeliveries ?? rawEvents;
  const seenIds = new Set<string>();
  const prior: DeliveryEvent[] = [];
  for (const ev of source) {
    if (ev.inningsNumber < inningsNumber && !seenIds.has(ev.id)) {
      seenIds.add(ev.id);
      prior.push(ev);
    }
  }
  return prior.sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
}

export const DEFAULT_DISMISSAL_RULES: Readonly<DismissalRuleSet> = {
  bowled: true,
  caught: true,
  lbw: true,
  'run-out': true,
  stumped: true,
  'hit-wicket': true,
  'obstructing-field': true,
  'timed-out': true,
};

export interface EffectiveMatchConfig extends MatchConfig {
  allowByes: boolean;
  allowLegByes: boolean;
  allowOverthrows: boolean;
  allowPenaltyRuns: boolean;
  allowRetiredHurt: boolean;
  allowRetiredHurtReturn: boolean;
  allowRetiredOut: boolean;
  allowDeclarations: boolean;
  allowAbandonment: boolean;
  allowedDismissals: DismissalRuleSet;
}

/**
 * Resolves all optional Phase 4C/4D MatchConfig fields to safe backward-compatible defaults
 * without mutating historical match records.
 */
export function getEffectiveMatchConfig(config: MatchConfig): EffectiveMatchConfig {
  return {
    ...config,
    allowByes: config.allowByes ?? true,
    allowLegByes: config.allowLegByes ?? true,
    allowOverthrows: config.allowOverthrows ?? true,
    allowPenaltyRuns: config.allowPenaltyRuns ?? true,
    allowRetiredHurt: config.allowRetiredHurt ?? true,
    allowRetiredHurtReturn: config.allowRetiredHurtReturn ?? true,
    allowRetiredOut: config.allowRetiredOut ?? true,
    allowDeclarations: config.allowDeclarations ?? true,
    allowAbandonment: config.allowAbandonment ?? true,
    allowedDismissals: {
      bowled: config.allowedDismissals?.bowled ?? DEFAULT_DISMISSAL_RULES.bowled,
      caught: config.allowedDismissals?.caught ?? DEFAULT_DISMISSAL_RULES.caught,
      lbw: config.allowedDismissals?.lbw ?? DEFAULT_DISMISSAL_RULES.lbw,
      'run-out': config.allowedDismissals?.['run-out'] ?? DEFAULT_DISMISSAL_RULES['run-out'],
      stumped: config.allowedDismissals?.stumped ?? DEFAULT_DISMISSAL_RULES.stumped,
      'hit-wicket': config.allowedDismissals?.['hit-wicket'] ?? DEFAULT_DISMISSAL_RULES['hit-wicket'],
      'obstructing-field':
        config.allowedDismissals?.['obstructing-field'] ?? DEFAULT_DISMISSAL_RULES['obstructing-field'],
      'timed-out': config.allowedDismissals?.['timed-out'] ?? DEFAULT_DISMISSAL_RULES['timed-out'],
    },
  };
}

/**
 * Returns whether a dismissal/event type is permitted by per-match rules.
 * `caught-and-bowled` shares the `caught` toggle per approved Phase 4C/4D design.
 */
export function isDismissalAllowedByRules(dismissalType: DismissalType, config: MatchConfig): boolean {
  const effective = getEffectiveMatchConfig(config);
  if (dismissalType === 'retired-hurt') return effective.allowRetiredHurt;
  if (dismissalType === 'retired-out') return effective.allowRetiredOut;
  if (dismissalType === 'caught-and-bowled') return effective.allowedDismissals.caught;
  return effective.allowedDismissals[dismissalType];
}

/**
 * Effective dismissal availability on a delivery:
 * intersects Match Rules with the Free Hit whitelist for delivery dismissals.
 */
export function isDismissalAllowedOnBall(
  dismissalType: DismissalType,
  config: MatchConfig,
  isFreeHit: boolean
): boolean {
  if (!isDismissalAllowedByRules(dismissalType, config)) return false;
  if (!isFreeHit) return true;
  return (
    isDismissalAllowedOnFreeHit(dismissalType) ||
    NON_DELIVERY_MATCH_EVENTS.has(dismissalType)
  );
}

/**
 * Single lock predicate for Match Rules editing.
 * Rules remain locked during innings-break, completed, abandoned, declared innings 1,
 * initialized innings 2, or whenever any delivery exists.
 */
export function isMatchRulesLocked(
  match: Pick<Match, 'status' | 'inningsMeta'>,
  deliveryCount: number
): boolean {
  if (match.status !== 'live') return true;
  if (match.inningsMeta[1]?.declared) return true;
  if (match.inningsMeta[2] !== undefined) return true;
  return deliveryCount > 0;
}

/**
 * Pure validator enforcing 0..20 bounds, no-ball mutual exclusivity (batter runs OR bye/leg-bye,
 * never combined), overthrow boundary flags, and penalty-run recipient requirements.
 * Never silently clamps invalid values.
 */
export function validateDeliveryExtras(
  event: Pick<
    DeliveryEvent,
    | 'batRuns'
    | 'extraType'
    | 'extraRuns'
    | 'noBallExtraType'
    | 'noBallExtraRuns'
    | 'overthrowRuns'
    | 'overthrowIsBoundary'
    | 'crossedBeforeThrow'
    | 'penaltyRuns'
    | 'penaltyAwardedTo'
    | 'wicket'
  >
): { valid: boolean; error?: string } {
  const isIntInRange = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && Number.isInteger(n) && n >= 0 && n <= DELIVERY_RUNS_MAX;

  if (!isIntInRange(event.batRuns)) {
    return { valid: false, error: `batRuns must be a whole number between 0 and ${DELIVERY_RUNS_MAX}.` };
  }
  if (!isIntInRange(event.extraRuns)) {
    return { valid: false, error: `extraRuns must be a whole number between 0 and ${DELIVERY_RUNS_MAX}.` };
  }

  const isNonDelivery = Boolean(
    event.wicket && NON_DELIVERY_MATCH_EVENTS.has(event.wicket.dismissalType)
  );

  // No-ball bye/leg-bye classification checks (mutually exclusive with batter-hit runs)
  const hasNoBallExtraType = event.noBallExtraType !== undefined;
  const hasNoBallExtraRuns = event.noBallExtraRuns !== undefined;

  if (hasNoBallExtraType && event.noBallExtraType !== 'bye' && event.noBallExtraType !== 'leg-bye') {
    return { valid: false, error: 'noBallExtraType must be "bye" or "leg-bye".' };
  }
  if (hasNoBallExtraRuns && !isIntInRange(event.noBallExtraRuns)) {
    return { valid: false, error: `noBallExtraRuns must be a whole number between 0 and ${DELIVERY_RUNS_MAX}.` };
  }

  if (event.extraType === 'no-ball') {
    const nbExtra = event.noBallExtraRuns ?? 0;
    if (nbExtra > 0 && !hasNoBallExtraType) {
      return { valid: false, error: 'noBallExtraType ("bye" or "leg-bye") is required when noBallExtraRuns > 0.' };
    }
    if (nbExtra > 0 && event.extraRuns > 0) {
      return { valid: false, error: 'No-ball delivery cannot set both noBallExtraRuns and extraRuns.' };
    }
    if (event.batRuns > 0 && (nbExtra > 0 || event.extraRuns > 0)) {
      return {
        valid: false,
        error: 'No-ball delivery cannot combine batter-hit runs with byes or leg-byes.',
      };
    }
    if (event.batRuns > 0 && hasNoBallExtraType && nbExtra === 0) {
      return {
        valid: false,
        error: 'noBallExtraType must be omitted when batter-hit runs are scored off a no-ball.',
      };
    }
  } else {
    if (hasNoBallExtraType || hasNoBallExtraRuns) {
      return { valid: false, error: 'noBallExtraType and noBallExtraRuns are valid only on no-ball deliveries.' };
    }
  }

  // Overthrow validation
  if (event.overthrowRuns !== undefined && !isIntInRange(event.overthrowRuns)) {
    return { valid: false, error: `overthrowRuns must be a whole number between 0 and ${DELIVERY_RUNS_MAX}.` };
  }
  const overthrowRuns = event.overthrowRuns ?? 0;
  if (event.overthrowIsBoundary === true && overthrowRuns <= 0) {
    return { valid: false, error: 'overthrowIsBoundary cannot be true when overthrowRuns is 0.' };
  }
  if (event.crossedBeforeThrow !== undefined && event.overthrowIsBoundary !== true) {
    return { valid: false, error: 'crossedBeforeThrow is valid only when overthrowIsBoundary is true.' };
  }

  // Penalty-run validation
  if (event.penaltyRuns !== undefined && !isIntInRange(event.penaltyRuns)) {
    return { valid: false, error: `penaltyRuns must be a whole number between 0 and ${DELIVERY_RUNS_MAX}.` };
  }
  const penaltyRuns = event.penaltyRuns ?? 0;
  if (isNonDelivery && penaltyRuns > 0) {
    return { valid: false, error: 'Penalty runs cannot be attached to a non-delivery retirement/timed-out event.' };
  }
  if (penaltyRuns > 0) {
    if (event.penaltyAwardedTo !== 'batting' && event.penaltyAwardedTo !== 'fielding') {
      return { valid: false, error: 'penaltyAwardedTo ("batting" or "fielding") is required when penaltyRuns > 0.' };
    }
  } else if (event.penaltyAwardedTo !== undefined) {
    return { valid: false, error: 'penaltyAwardedTo must be omitted when penaltyRuns is 0.' };
  }

  return { valid: true };
}

/**
 * Computes penalty runs awarded to the fielding side during the OPPOSITE innings,
 * which are credited directly to `targetInningsNumber` (MCC Laws 41/42).
 */
export function getExternalFieldingPenaltyRuns(
  allDeliveries: DeliveryEvent[],
  targetInningsNumber: 1 | 2
): number {
  let total = 0;
  for (const d of allDeliveries) {
    if (isNonDeliveryMatchEvent(d)) continue;
    if (
      d.inningsNumber !== targetInningsNumber &&
      d.penaltyAwardedTo === 'fielding' &&
      typeof d.penaltyRuns === 'number' &&
      Number.isFinite(d.penaltyRuns) &&
      d.penaltyRuns > 0
    ) {
      total += d.penaltyRuns;
    }
  }
  return total;
}

/**
 * Computes exact delivery-level strike rotation under MCC Law 19.8.
 * - Penalty runs (widePenalty, noBallPenalty, penaltyRuns) never count as completed running runs.
 * - On a no-ball, batter-hit runs OR bye/leg-bye runs are mutually exclusive alternatives.
 * - On a boundary overthrow, only completed runs plus whether batters crossed at the instant
 *   of the throw determine whether ends swap.
 */
export function getDeliveryStrikeRotation(event: DeliveryEvent): {
  baseCompleted: number;
  positionRuns: number;
  shouldSwap: boolean;
} {
  if (isNonDeliveryMatchEvent(event)) {
    return { baseCompleted: 0, positionRuns: 0, shouldSwap: false };
  }

  const safeBatRuns = Math.max(0, event.batRuns || 0);
  const safeExtraRuns = Math.max(0, event.extraRuns || 0);
  const safeNoBallExtraRuns = Math.max(0, event.noBallExtraRuns || 0);
  const safeOverthrowRuns = Math.max(0, event.overthrowRuns || 0);

  let baseCompleted = 0;
  if (event.extraType === 'wide') {
    baseCompleted = safeExtraRuns;
  } else if (event.extraType === 'no-ball') {
    if (safeBatRuns > 0) {
      baseCompleted = safeBatRuns;
    } else if (event.noBallExtraRuns !== undefined) {
      baseCompleted = safeNoBallExtraRuns;
    } else {
      baseCompleted = safeExtraRuns;
    }
  } else if (event.extraType === 'bye' || event.extraType === 'leg-bye') {
    baseCompleted = safeExtraRuns;
  } else {
    baseCompleted = safeBatRuns;
  }

  let positionRuns = baseCompleted;
  if (safeOverthrowRuns > 0) {
    if (event.overthrowIsBoundary === true) {
      positionRuns = baseCompleted + (event.crossedBeforeThrow ? 1 : 0);
    } else {
      positionRuns = baseCompleted + safeOverthrowRuns;
    }
  }

  return {
    baseCompleted,
    positionRuns,
    shouldSwap: positionRuns % 2 === 1,
  };
}

export const DISMISSAL_LABELS: Record<DismissalType, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  'caught-and-bowled': 'Caught & Bowled',
  lbw: 'LBW',
  'run-out': 'Run Out',
  stumped: 'Stumped',
  'hit-wicket': 'Hit Wicket',
  'retired-hurt': 'Retired Hurt',
  'retired-out': 'Retired Out',
  'timed-out': 'Timed Out',
  'obstructing-field': 'Obstructing Field',
};

const BOWLER_CREDITED_DISMISSALS = new Set<DismissalType>([
  'bowled',
  'caught',
  'caught-and-bowled',
  'lbw',
  'stumped',
  'hit-wicket',
]);

const NON_WICKET_RETIREMENTS = new Set<DismissalType>(['retired-hurt']);

/** Match events that occur between/outside deliveries rather than off a bowled ball. */
export const NON_DELIVERY_MATCH_EVENTS = new Set<DismissalType>([
  'retired-hurt',
  'retired-out',
  'timed-out',
]);

/** Valid delivery dismissals allowed on a free-hit ball under standard cricket laws. */
export const FREE_HIT_ALLOWED_DISMISSALS = new Set<DismissalType>([
  'run-out',
  'obstructing-field',
]);

export function isNonDeliveryMatchEvent(event: DeliveryEvent): boolean {
  return Boolean(event.wicket && NON_DELIVERY_MATCH_EVENTS.has(event.wicket.dismissalType));
}

export function isDismissalAllowedOnFreeHit(dismissalType: DismissalType): boolean {
  return FREE_HIT_ALLOWED_DISMISSALS.has(dismissalType);
}

export function formatOvers(legalBalls: number, ballsPerOver = 6): string {
  const safeBalls = Math.max(0, legalBalls);
  const bpo = Math.max(1, ballsPerOver);
  const completedOvers = Math.floor(safeBalls / bpo);
  const remainingBalls = safeBalls % bpo;
  return `${completedOvers}.${remainingBalls}`;
}

export function calculateRunRate(runs: number, legalBalls: number, ballsPerOver = 6): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / Math.max(1, ballsPerOver);
  return round2(runs / overs);
}

export function calculateStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return round2((runs / balls) * 100);
}

export function calculateEconomy(runsConceded: number, legalBalls: number, ballsPerOver = 6): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / Math.max(1, ballsPerOver);
  return round2(runsConceded / overs);
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getMaxWickets(config: MatchConfig, battingSideCount: number): number {
  const activeCount = Math.max(1, Math.min(config.playersPerSide, battingSideCount));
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

export function isLegalDelivery(event: DeliveryEvent, config: MatchConfig): boolean {
  if (isNonDeliveryMatchEvent(event)) {
    return false;
  }
  if (event.extraType === 'wide' && config.reballWides) return false;
  if (event.extraType === 'no-ball' && config.reballNoBalls) return false;
  return true;
}

export function isBatterBallFaced(event: DeliveryEvent): boolean {
  if (isNonDeliveryMatchEvent(event)) {
    return false;
  }
  // Standard cricket laws: wides do NOT count as balls faced; no-balls, byes, leg-byes DO count.
  return event.extraType !== 'wide';
}

export function isWicketCounted(event: DeliveryEvent, isFreeHit = false): boolean {
  if (!event.wicket) return false;
  if (NON_WICKET_RETIREMENTS.has(event.wicket.dismissalType)) return false;
  if (
    isFreeHit &&
    !isNonDeliveryMatchEvent(event) &&
    !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
  ) {
    return false;
  }
  return true;
}

export function isWicketCreditedToBowler(event: DeliveryEvent, isFreeHit = false): boolean {
  if (!event.wicket) return false;
  if (
    isFreeHit &&
    !isNonDeliveryMatchEvent(event) &&
    !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
  ) {
    return false;
  }
  return BOWLER_CREDITED_DISMISSALS.has(event.wicket.dismissalType);
}

export function getDeliveryRuns(
  event: DeliveryEvent,
  config: MatchConfig
): {
  totalRuns: number;
  bowlerRuns: number;
  wideAdd: number;
  noBallAdd: number;
  byeAdd: number;
  legByeAdd: number;
  overthrowAdd: number;
  batOverthrowAdd: number;
  battingPenaltyAdd: number;
  fieldingPenaltyAdd: number;
} {
  if (isNonDeliveryMatchEvent(event)) {
    return {
      totalRuns: 0,
      bowlerRuns: 0,
      wideAdd: 0,
      noBallAdd: 0,
      byeAdd: 0,
      legByeAdd: 0,
      overthrowAdd: 0,
      batOverthrowAdd: 0,
      battingPenaltyAdd: 0,
      fieldingPenaltyAdd: 0,
    };
  }

  let wideAdd = 0;
  let noBallAdd = 0;
  let byeAdd = 0;
  let legByeAdd = 0;
  let bowlerRuns = 0;
  let batOverthrowAdd = 0;
  const rawBatRuns = Math.max(0, event.batRuns || 0);
  const batRuns =
    event.extraType === 'wide' ||
    event.extraType === 'bye' ||
    event.extraType === 'leg-bye'
      ? 0
      : rawBatRuns;
  const extraRuns = Math.max(0, event.extraRuns || 0);
  const overthrowAdd = Math.max(0, event.overthrowRuns || 0);
  const rawPenaltyRuns = Math.max(0, event.penaltyRuns || 0);
  const battingPenaltyAdd = event.penaltyAwardedTo === 'batting' ? rawPenaltyRuns : 0;
  const fieldingPenaltyAdd = event.penaltyAwardedTo === 'fielding' ? rawPenaltyRuns : 0;

  switch (event.extraType) {
    case 'wide': {
      wideAdd = config.widePenalty + extraRuns + overthrowAdd;
      bowlerRuns = wideAdd;
      break;
    }
    case 'no-ball': {
      noBallAdd = config.noBallPenalty;
      // Mutually exclusive classification: batter-hit runs OR bye/leg-bye extras (never combined).
      if (batRuns > 0) {
        batOverthrowAdd = overthrowAdd;
        bowlerRuns = noBallAdd + batRuns + overthrowAdd;
      } else {
        const runningExtra =
          event.noBallExtraRuns !== undefined ? Math.max(0, event.noBallExtraRuns) : extraRuns;
        const extraTotal = runningExtra + overthrowAdd;
        if (event.noBallExtraType === 'leg-bye') {
          legByeAdd = extraTotal;
        } else {
          byeAdd = extraTotal;
        }
        bowlerRuns = noBallAdd;
      }
      break;
    }
    case 'bye': {
      byeAdd = extraRuns + overthrowAdd;
      bowlerRuns = 0;
      break;
    }
    case 'leg-bye': {
      legByeAdd = extraRuns + overthrowAdd;
      bowlerRuns = 0;
      break;
    }
    default: {
      batOverthrowAdd = overthrowAdd;
      bowlerRuns = batRuns + overthrowAdd;
      break;
    }
  }

  // `totalRuns` represents runs added to the CURRENT delivery's innings.
  // Fielding-side penalties are added to the opposite innings via `externalPenaltyRuns`.
  const totalRuns = batRuns + batOverthrowAdd + wideAdd + noBallAdd + byeAdd + legByeAdd + battingPenaltyAdd;
  return {
    totalRuns,
    bowlerRuns,
    wideAdd,
    noBallAdd,
    byeAdd,
    legByeAdd,
    overthrowAdd,
    batOverthrowAdd,
    battingPenaltyAdd,
    fieldingPenaltyAdd,
  };
}

export function getBadgeLabel(
  event: DeliveryEvent,
  config: MatchConfig,
  effectiveWicketOverride?: WicketInfo | null
): string {
  const {
    totalRuns,
    wideAdd,
    noBallAdd,
    byeAdd,
    legByeAdd,
    overthrowAdd,
    batOverthrowAdd,
    battingPenaltyAdd,
    fieldingPenaltyAdd,
  } = getDeliveryRuns(event, config);
  const activeWicket =
    effectiveWicketOverride === undefined ? event.wicket : effectiveWicketOverride || undefined;
  const effectiveBatRuns =
    event.extraType === 'wide' ||
    event.extraType === 'bye' ||
    event.extraType === 'leg-bye'
      ? 0
      : Math.max(0, event.batRuns || 0);
  const penaltySuffix =
    battingPenaltyAdd > 0
      ? `+${battingPenaltyAdd}p`
      : fieldingPenaltyAdd > 0
        ? `+${fieldingPenaltyAdd}pf`
        : '';

  if (activeWicket) {
    if (activeWicket.dismissalType === 'retired-hurt') return 'RH';
    if (activeWicket.dismissalType === 'retired-out') return 'RO';
    if (event.extraType === 'wide') return `W+${wideAdd}wd${penaltySuffix}`;
    if (event.extraType === 'no-ball') {
      const nbOtherRuns = totalRuns - noBallAdd - battingPenaltyAdd;
      return `${nbOtherRuns > 0 ? `W+${nbOtherRuns}nb` : 'W+nb'}${penaltySuffix}`;
    }
    if (event.extraType === 'bye') return `${byeAdd > 0 ? `W+${byeAdd}b` : 'W'}${penaltySuffix}`;
    if (event.extraType === 'leg-bye') return `${legByeAdd > 0 ? `W+${legByeAdd}lb` : 'W'}${penaltySuffix}`;
    const wicketRunPart = totalRuns - battingPenaltyAdd;
    return `${wicketRunPart > 0 ? `W+${wicketRunPart}` : 'W'}${penaltySuffix}`;
  }
  switch (event.extraType) {
    case 'wide': {
      const base = event.extraRuns > 0 || overthrowAdd > 0 ? `${wideAdd}wd` : 'wd';
      return `${base}${penaltySuffix}`;
    }
    case 'no-ball': {
      let base = 'nb';
      if (effectiveBatRuns > 0) base = `${effectiveBatRuns + batOverthrowAdd}nb`;
      else if (legByeAdd > 0) base = `${legByeAdd}lb+nb`;
      else if (byeAdd > 0) base = `${byeAdd}b+nb`;
      return `${base}${penaltySuffix}`;
    }
    case 'bye':
      return `${byeAdd}b${penaltySuffix}`;
    case 'leg-bye':
      return `${legByeAdd}lb${penaltySuffix}`;
    default: {
      const totalBat = effectiveBatRuns + batOverthrowAdd;
      if (totalBat === 0) return penaltySuffix ? penaltySuffix.slice(1) : '•';
      return `${totalBat}${overthrowAdd > 0 ? 'ot' : ''}${penaltySuffix}`;
    }
  }
}

export function formatDismissalText(
  dismissalType: DismissalType,
  bowlerName: string,
  fielderName?: string
): string {
  switch (dismissalType) {
    case 'bowled':
      return `b ${bowlerName}`;
    case 'caught':
      return fielderName ? `c ${fielderName} b ${bowlerName}` : `c sub b ${bowlerName}`;
    case 'caught-and-bowled':
      return `c & b ${bowlerName}`;
    case 'lbw':
      return `lbw b ${bowlerName}`;
    case 'stumped':
      return fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
    case 'hit-wicket':
      return `hit wkt b ${bowlerName}`;
    case 'run-out':
      return fielderName ? `run out (${fielderName})` : 'run out';
    case 'retired-hurt':
      return 'retired hurt';
    case 'retired-out':
      return 'retired out';
    case 'timed-out':
      return 'timed out';
    case 'obstructing-field':
      return 'obstructing field';
  }
}

/**
 * Pure deterministic replay of an innings from its metadata and ordered DeliveryEvents.
 * Guarantees 100% consistency across live scoring, undo, edit/correction, and reload recovery.
 */
export function computeInnings(
  meta: InningsStateMeta,
  rawEvents: DeliveryEvent[],
  battingSide: MatchSide,
  config: MatchConfig,
  playerNameMap: Record<string, string> = {},
  target?: number,
  externalPenaltyRuns = 0,
  options?: ComputeInningsCommonPlayerOptions
): ComputedInningsResult {
  const bpo = Math.max(1, config.ballsPerOver);
  const events = [...rawEvents]
    .filter((e) => e.inningsNumber === meta.inningsNumber)
    .sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
  const match = options?.match;
  const cpEnabled = Boolean(match && isCommonPlayerEnabled(match));
  const effectiveConfig = getEffectiveMatchConfig(config);
  const priorInningsEvents = match
    ? collectPriorInningsDeliveries(meta.inningsNumber, rawEvents, options)
    : [];
  const inningsStartDeliveryCount = match
    ? countBowledDeliveries(priorInningsEvents, isNonDeliveryMatchEvent)
    : 0;
  const validationIssues: CommonPlayerScoringIssue[] = [];
  const seenMembershipIssueKeys = new Set<string>();
  const membershipShape =
    match && (cpEnabled || (match.membershipHistory !== undefined && !Array.isArray(match.membershipHistory)))
      ? validateMembershipHistoryShape(match.membershipHistory)
      : { canReplaySafely: true, issues: [] as CommonPlayerScoringIssue[] };
  for (const shapeIssue of membershipShape.issues) {
    const key = `shape:${shapeIssue.message}`;
    if (seenMembershipIssueKeys.has(key)) continue;
    seenMembershipIssueKeys.add(key);
    validationIssues.push(shapeIssue);
  }
  const validatedPriorDeliveries: DeliveryEvent[] = [];
  if (match && priorInningsEvents.length > 0) {
    for (const priorEv of priorInningsEvents) {
      const priorSideRes = resolveDeliverySidesSafely(match, priorEv);
      if (priorSideRes.valid) {
        validatedPriorDeliveries.push(priorEv);
      } else {
        validationIssues.push({
          severity: 'error',
          code: priorSideRes.errorCode,
          deliveryId: priorEv.id,
          sequence: priorEv.sequence,
          message: priorSideRes.message,
        });
      }
    }
  }

  const battingOrder: string[] = [];
  const batterMap = new Map<string, BatsmanInningsStats>();
  const bowlerOrder: string[] = [];
  const bowlerMap = new Map<string, BowlerInningsStats>();

  const ensureBatter = (id: string | null | undefined): BatsmanInningsStats | null => {
    if (!id) return null;
    let stat = batterMap.get(id);
    if (!stat) {
      battingOrder.push(id);
      stat = {
        playerId: id,
        order: battingOrder.length,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        dotBalls: 0,
        strikeRate: 0,
        isOut: false,
        isRetiredHurt: false,
        didBat: true,
        dismissalText: 'not out',
      };
      batterMap.set(id, stat);
    }
    return stat;
  };

  const ensureBowler = (id: string | null | undefined): BowlerInningsStats | null => {
    if (!id) return null;
    let stat = bowlerMap.get(id);
    if (!stat) {
      bowlerOrder.push(id);
      stat = {
        playerId: id,
        order: bowlerOrder.length,
        legalBalls: 0,
        oversDisplay: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        dotBalls: 0,
        economy: 0,
      };
      bowlerMap.set(id, stat);
    }
    return stat;
  };

  const safeExternalPenalties = Math.max(0, Number.isFinite(externalPenaltyRuns) ? externalPenaltyRuns : 0);
  const extras: ExtrasBreakdown = {
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: safeExternalPenalties,
    total: safeExternalPenalties,
  };

  const uniqueBattingPlayerIds = Array.from(new Set(battingSide.playerIds));
  const maxWickets = match
    ? resolveFrozenMaxWickets(match, meta.inningsNumber, uniqueBattingPlayerIds.length)
    : getMaxWickets(config, uniqueBattingPlayerIds.length);
  const maxLegalBalls = Math.max(1, config.oversPerInnings * bpo);

  let strikerId: string | null = meta.openerStrikerId || null;
  let nonStrikerId: string | null = meta.openerNonStrikerId || null;
  let currentBowlerId: string | null = meta.openingBowlerId || null;
  let lastOverBowlerId: string | null = null;
  let awaitingNewBowler = false;
  let awaitingNewBatter = false;
  let awaitingBatterEnd: 'striker' | 'non-striker' | undefined = undefined;
  let nextBallIsFreeHit = false;

  const outPlayers = new Set<string>();
  const retiredHurtPlayers = new Set<string>();

  if (strikerId) ensureBatter(strikerId);
  if (nonStrikerId) ensureBatter(nonStrikerId);

  let totalRuns = safeExternalPenalties;
  let wickets = 0;
  let legalBalls = 0;

  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];
  let activePartnership: Partnership = {
    batter1Id: strikerId || '',
    batter2Id: nonStrikerId || '',
    runs: 0,
    balls: 0,
    wicketNumber: 1,
  };

  const computedDeliveries: ComputedDelivery[] = [];
  const overMap = new Map<number, OverSummary>();
  let overCompletedFlag = false;
  let bowledCountSoFar = inningsStartDeliveryCount;
  const validatedCurrentInningsDeliveries: DeliveryEvent[] = [];
  const legacyBowlerLegalBallsBySide = new Map<string, number>();

  for (const event of events) {
    const isRetirementOnly = isNonDeliveryMatchEvent(event);
    const deliveryCountBefore = bowledCountSoFar;
    const enteringStrikerId = strikerId;
    const enteringNonStrikerId = nonStrikerId;
    const enteringBowlerId = currentBowlerId;
    const wasAwaitingNewBowler = awaitingNewBowler;
    const wasAwaitingNewBatter = awaitingNewBatter;

    // Validate delivery-side attribution (fail closed on malformed/partial explicit attribution).
    const sideRes: DeliverySideResolution | null = match
      ? resolveDeliverySidesSafely(match, event)
      : null;
    if (match && sideRes && !sideRes.valid) {
      validationIssues.push({
        severity: 'error',
        code: sideRes.errorCode,
        deliveryId: event.id,
        sequence: event.sequence,
        message: sideRes.message,
      });
    } else if (!match) {
      const structural = validateStructuralExplicitSides(event);
      if (!structural.valid) {
        validationIssues.push({
          severity: 'error',
          code: structural.errorCode,
          deliveryId: event.id,
          sequence: event.sequence,
          message: structural.message,
        });
      }
    }

    // Validate bowlerReplacementReason metadata if explicitly supplied.
    if (
      event.bowlerReplacementReason !== undefined &&
      (typeof event.bowlerReplacementReason !== 'string' ||
        !VALID_BOWLER_REPLACEMENT_REASONS.has(event.bowlerReplacementReason))
    ) {
      validationIssues.push({
        severity: 'error',
        code: 'invalid-bowler-replacement-reason',
        deliveryId: event.id,
        sequence: event.sequence,
        playerId: event.bowlerId || undefined,
        message: `Delivery "${event.id}" has an invalid bowlerReplacementReason "${String(
          event.bowlerReplacementReason
        )}".`,
      });
    }

    // CP-3A membership replay & delivery eligibility validation (read-only; never mutates match or events).
    if (match && cpEnabled) {
      if (membershipShape.canReplaySafely) {
        const snapshot = getMembershipStateAtDeliveryCount(match, deliveryCountBefore);
        for (const mIssue of snapshot.issues) {
          const key = `${mIssue.eventId}:${mIssue.code}`;
          if (seenMembershipIssueKeys.has(key)) continue;
          seenMembershipIssueKeys.add(key);
          validationIssues.push({
            severity: mIssue.severity,
            code: 'membership-history-error',
            deliveryId: event.id,
            sequence: event.sequence,
            playerId: mIssue.playerId,
            sideId: mIssue.sideId,
            message: mIssue.message,
          });
        }

        if (sideRes && sideRes.valid) {
        const candidateStrikerId =
          event.strikerId && !outPlayers.has(event.strikerId)
            ? event.strikerId
            : enteringStrikerId || '';
        const candidateNonStrikerId =
          event.nonStrikerId &&
          event.nonStrikerId !== candidateStrikerId &&
          !outPlayers.has(event.nonStrikerId)
            ? event.nonStrikerId
            : config.lastManBatting && !event.nonStrikerId
              ? ''
              : enteringNonStrikerId || '';
        const effCandidateStriker =
          event.swapStrikeBefore === true && candidateStrikerId && candidateNonStrikerId
            ? candidateNonStrikerId
            : candidateStrikerId;
        const effCandidateNonStriker =
          event.swapStrikeBefore === true && candidateStrikerId && candidateNonStrikerId
            ? candidateStrikerId
            : candidateNonStrikerId;

        const isMidOverReplacement = Boolean(
          !isRetirementOnly &&
            !wasAwaitingNewBowler &&
            enteringBowlerId &&
            event.bowlerId &&
            event.bowlerId !== enteringBowlerId
        );
        const effCandidateBowler = !isRetirementOnly
          ? event.bowlerId || enteringBowlerId || ''
          : '';
        const hasValidForcedReason = Boolean(
          event.bowlerReplacementReason &&
            FORCED_BOWLER_REPLACEMENT_REASONS.has(event.bowlerReplacementReason)
        );
        const enteringBowlerEnteredBatting = Boolean(
          enteringBowlerId &&
            (effCandidateStriker === enteringBowlerId ||
              effCandidateNonStriker === enteringBowlerId)
        );

        // Enforce required reason metadata for forced mid-over replacement where engine has full context.
        if (
          isMidOverReplacement &&
          enteringBowlerEnteredBatting &&
          event.manualBowler === true &&
          !hasValidForcedReason
        ) {
          validationIssues.push({
            severity: 'error',
            code: 'missing-replacement-reason',
            deliveryId: event.id,
            sequence: event.sequence,
            playerId: effCandidateBowler || undefined,
            sideId: sideRes.bowlingSideId,
            message:
              'Forced mid-over bowler replacement requires a valid bowlerReplacementReason (sole-remaining-batter, injury, or unable-to-continue).',
          });
        }

        const isPendingManualBatter = Boolean(
          event.manualIncomingBatterId &&
            event.manualIncomingBatterId !== effCandidateStriker &&
            event.manualIncomingBatterId !== effCandidateNonStriker
        );
        const pendingIncomingBatterId =
          event.wicket?.nextBatterId ||
          (isPendingManualBatter ? event.manualIncomingBatterId : undefined);

        const battingEligibleIds =
          sideRes.battingSideId === match.sideA.id
            ? snapshot.sideA.eligibleIds
            : snapshot.sideB.eligibleIds;
        const excludedForRemaining = new Set<string>([...outPlayers]);
        if (!effectiveConfig.allowRetiredHurtReturn) {
          for (const rh of retiredHurtPlayers) excludedForRemaining.add(rh);
        }
        if (effCandidateStriker) excludedForRemaining.add(effCandidateStriker);
        if (effCandidateNonStriker) excludedForRemaining.add(effCandidateNonStriker);
        if (event.wicket?.dismissedPlayerId) {
          excludedForRemaining.add(event.wicket.dismissedPlayerId);
        }
        const remainingEligibleBatters = battingEligibleIds.filter(
          (id) => !excludedForRemaining.has(id)
        );

        // Only treat enteringBowlerId as still committed when no valid explicit forced replacement occurred on this ball.
        // When the departing bowler enters batting, require exact 'sole-remaining-batter' and no other remaining eligible batter.
        const isValidSoleRemainingHandover = Boolean(
          isMidOverReplacement &&
            event.manualBowler === true &&
            effCandidateBowler !== enteringBowlerId &&
            event.bowlerReplacementReason === 'sole-remaining-batter' &&
            remainingEligibleBatters.length === 0
        );
        const forcedReplacementCommitted = Boolean(
          isMidOverReplacement &&
            event.manualBowler === true &&
            effCandidateBowler !== enteringBowlerId &&
            (enteringBowlerEnteredBatting
              ? isValidSoleRemainingHandover
              : hasValidForcedReason)
        );
        const isOverEndingOnThisBall =
          !isRetirementOnly && isLegalDelivery(event, config) && (legalBalls + 1) % bpo === 0;
        const currentOverInProgress = overMap.has(Math.floor(legalBalls / bpo) + 1);
        const currentUnfinishedOverBowlerId =
          forcedReplacementCommitted || isOverEndingOnThisBall
            ? null
            : !isRetirementOnly && pendingIncomingBatterId && effCandidateBowler
              ? effCandidateBowler
              : !wasAwaitingNewBowler && currentOverInProgress && enteringBowlerId
                ? enteringBowlerId
                : null;

        if (!isRetirementOnly) {
          const priorValidatedForQuota = [
            ...validatedPriorDeliveries,
            ...validatedCurrentInningsDeliveries,
          ];
          const bowlerLegalBallsForSide = effCandidateBowler
            ? getBowlerLegalBallsForSide(
                match,
                priorValidatedForQuota,
                effCandidateBowler,
                sideRes.bowlingSideId,
                isLegalDelivery
              )
            : 0;
          const isNewOver = wasAwaitingNewBowler && legalBalls > 0;
          const eligResult = validateCommonPlayerDeliveryEligibility({
            match,
            inningsNumber: meta.inningsNumber,
            deliveryCountBefore,
            battingSideId: event.battingSideId,
            bowlingSideId: event.bowlingSideId,
            strikerId: effCandidateStriker,
            nonStrikerId: effCandidateNonStriker || undefined,
            pendingIncomingBatterId: pendingIncomingBatterId || undefined,
            bowlerId: effCandidateBowler,
            fielderId: event.wicket?.fielderId || undefined,
            isNewOver,
            isMidOverReplacement,
            explicitlySelectedByScorer: event.manualBowler === true,
            lastOverBowlerIdForSide: isNewOver || isMidOverReplacement ? lastOverBowlerId : null,
            bowlerLegalBallsForSide,
            currentUnfinishedOverBowlerId,
            remainingEligibleBatters,
            bowlerReplacementReason: event.bowlerReplacementReason,
          });
          for (const issue of eligResult.issues) {
            validationIssues.push({
              severity: 'error',
              code: issue.code,
              deliveryId: event.id,
              sequence: event.sequence,
              playerId: issue.playerId,
              sideId: issue.sideId,
              message: issue.message,
            });
          }
        } else {
          // Pure non-delivery event (retired-hurt / retired-out / timed-out):
          // validate batting eligibility and any pending incoming batter against unfinished-over commitments
          // without imposing active-bowler or quota checks on a zero-ball event.
          const battingEligibleSet = new Set(battingEligibleIds);
          if (effCandidateStriker && !battingEligibleSet.has(effCandidateStriker)) {
            validationIssues.push({
              severity: 'error',
              code: 'batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              playerId: effCandidateStriker,
              sideId: sideRes.battingSideId,
              message: `Striker "${effCandidateStriker}" is not eligible for batting side "${sideRes.battingSideId}".`,
            });
          }
          if (effCandidateNonStriker && !battingEligibleSet.has(effCandidateNonStriker)) {
            validationIssues.push({
              severity: 'error',
              code: 'batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              playerId: effCandidateNonStriker,
              sideId: sideRes.battingSideId,
              message: `Non-striker "${effCandidateNonStriker}" is not eligible for batting side "${sideRes.battingSideId}".`,
            });
          }
          if (pendingIncomingBatterId && !battingEligibleSet.has(pendingIncomingBatterId)) {
            validationIssues.push({
              severity: 'error',
              code: 'pending-batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              playerId: pendingIncomingBatterId,
              sideId: sideRes.battingSideId,
              message: `Pending incoming batter "${pendingIncomingBatterId}" is not eligible for batting side "${sideRes.battingSideId}".`,
            });
          }
          if (
            pendingIncomingBatterId &&
            currentUnfinishedOverBowlerId &&
            pendingIncomingBatterId === currentUnfinishedOverBowlerId
          ) {
            const isSoleRemaining =
              remainingEligibleBatters.length === 1 &&
              remainingEligibleBatters[0] === pendingIncomingBatterId;
            validationIssues.push({
              severity: 'error',
              code: isSoleRemaining
                ? 'sole-remaining-batter-requires-bowler-replacement'
                : 'bowler-committed-to-unfinished-over',
              deliveryId: event.id,
              sequence: event.sequence,
              playerId: pendingIncomingBatterId,
              sideId: sideRes.bowlingSideId,
              message: isSoleRemaining
                ? `Player "${pendingIncomingBatterId}" is the sole remaining eligible batter and is committed to an unfinished over; an explicit replacement bowler must be selected first.`
                : `Player "${pendingIncomingBatterId}" is committed to an unfinished over and cannot enter batting until an explicit replacement bowler is selected.`,
            });
          }
        }
        }
      }
      void wasAwaitingNewBatter;
    } else if (
      match &&
      !cpEnabled &&
      !isRetirementOnly &&
      sideRes &&
      sideRes.valid &&
      typeof config.maxOversPerBowler === 'number' &&
      Number.isFinite(config.maxOversPerBowler) &&
      config.maxOversPerBowler >= 0
    ) {
      // Preserve legacy warning-only behavior for non-CP matches.
      const legacyBowler = event.bowlerId || enteringBowlerId || '';
      if (legacyBowler && isLegalDelivery(event, config)) {
        const key = `${sideRes.bowlingSideId}:${legacyBowler}`;
        const nextLegal = (legacyBowlerLegalBallsBySide.get(key) ?? 0) + 1;
        legacyBowlerLegalBallsBySide.set(key, nextLegal);
        if (nextLegal > config.maxOversPerBowler * bpo) {
          validationIssues.push({
            severity: 'warning',
            code: 'bowler-quota-exceeded-warning',
            deliveryId: event.id,
            sequence: event.sequence,
            playerId: legacyBowler,
            sideId: sideRes.bowlingSideId,
            message: `Bowler exceeds maxOversPerBowler (${config.maxOversPerBowler}) at ball #${event.sequence}.`,
          });
        }
      }
    }

    // Track ONLY verified valid-attribution deliveries for subsequent quota calculations
    // so malformed attribution can never be misattributed to either team.
    if (match && sideRes && sideRes.valid) {
      validatedCurrentInningsDeliveries.push(event);
    }

    // Allow explicit lineup sync from event when user swapped strike or picked next batter/bowler
    // Guard against already-dismissed batters re-entering via lineup override (B5.4).
    if (event.strikerId && !outPlayers.has(event.strikerId)) {
      strikerId = event.strikerId;
      ensureBatter(strikerId);
      // If a retired-hurt player returns, clear their retiredHurt status and tag stand resumed (Option A/C)
      if (retiredHurtPlayers.has(strikerId)) {
        retiredHurtPlayers.delete(strikerId);
        activePartnership.resumed = true;
        const s = batterMap.get(strikerId);
        if (s && !s.isOut) {
          s.isRetiredHurt = false;
          s.dismissalText = 'not out';
        }
      }
    }
    if (
      event.nonStrikerId &&
      event.nonStrikerId !== strikerId &&
      !outPlayers.has(event.nonStrikerId)
    ) {
      nonStrikerId = event.nonStrikerId;
      ensureBatter(nonStrikerId);
      if (retiredHurtPlayers.has(nonStrikerId)) {
        retiredHurtPlayers.delete(nonStrikerId);
        activePartnership.resumed = true;
        const ns = batterMap.get(nonStrikerId);
        if (ns && !ns.isOut) {
          ns.isRetiredHurt = false;
          ns.dismissalText = 'not out';
        }
      }
    } else if (config.lastManBatting && !event.nonStrikerId) {
      nonStrikerId = null;
    }

    // Apply explicit manual strike swap recorded BEFORE this delivery (distinct from post-ball rotation).
    if (event.swapStrikeBefore === true && strikerId && nonStrikerId) {
      const tmp = strikerId;
      strikerId = nonStrikerId;
      nonStrikerId = tmp;
    }

    // Backfill empty partnership slot when an incoming batter enters on a later delivery (B5.1).
    if (activePartnership.batter1Id === '' && strikerId && strikerId !== activePartnership.batter2Id) {
      activePartnership.batter1Id = strikerId;
    } else if (activePartnership.batter2Id === '' && strikerId && strikerId !== activePartnership.batter1Id) {
      activePartnership.batter2Id = strikerId;
    }
    if (activePartnership.batter1Id === '' && nonStrikerId && nonStrikerId !== activePartnership.batter2Id) {
      activePartnership.batter1Id = nonStrikerId;
    } else if (activePartnership.batter2Id === '' && nonStrikerId && nonStrikerId !== activePartnership.batter1Id) {
      activePartnership.batter2Id = nonStrikerId;
    }

    if (!isRetirementOnly && event.bowlerId) {
      currentBowlerId = event.bowlerId;
      awaitingNewBowler = false;
    }
    awaitingNewBatter = false;
    awaitingBatterEnd = undefined;
    overCompletedFlag = false;

    const strikerStats = ensureBatter(strikerId);
    const bowlerStats = !isRetirementOnly ? ensureBowler(currentBowlerId) : null;

    const legal = isLegalDelivery(event, config);
    const {
      totalRuns: ballTotal,
      bowlerRuns: ballBowler,
      wideAdd,
      noBallAdd,
      byeAdd,
      legByeAdd,
      batOverthrowAdd,
      battingPenaltyAdd,
    } = getDeliveryRuns(event, config);
    const nonPenaltyBallRuns = ballTotal - battingPenaltyAdd;

    const prevLegalBalls = legalBalls;
    const overNumber = Math.floor(prevLegalBalls / bpo) + 1;
    const ballInOver = legal ? (prevLegalBalls % bpo) + 1 : 0;

    // Update totals
    totalRuns += ballTotal;
    extras.wides += wideAdd;
    extras.noBalls += noBallAdd;
    extras.byes += byeAdd;
    extras.legByes += legByeAdd;
    extras.penalties += battingPenaltyAdd;
    extras.total = extras.wides + extras.noBalls + extras.byes + extras.legByes + extras.penalties;

    if (legal) {
      legalBalls += 1;
    }

    // Batter stats (overthrow runs on bat-hit deliveries credit batter runs without incrementing 4s/6s)
    if (strikerStats && !isRetirementOnly) {
      if (isBatterBallFaced(event)) {
        strikerStats.balls += 1;
      }
      if (event.extraType !== 'wide' && event.extraType !== 'bye' && event.extraType !== 'leg-bye') {
        if (event.batRuns > 0 || batOverthrowAdd > 0) {
          strikerStats.runs += Math.max(0, event.batRuns || 0) + batOverthrowAdd;
          if (event.batRuns === 4) strikerStats.fours += 1;
          if (event.batRuns === 6) strikerStats.sixes += 1;
        } else if (legal && event.batRuns === 0 && !event.extraType) {
          strikerStats.dotBalls += 1;
        }
      }
    }

    // Bowler stats
    if (bowlerStats) {
      if (legal) bowlerStats.legalBalls += 1;
      bowlerStats.runsConceded += ballBowler;
      if (wideAdd > 0) bowlerStats.wides += 1;
      if (noBallAdd > 0) bowlerStats.noBalls += 1;
      if (legal && ballBowler === 0) {
        bowlerStats.dotBalls += 1;
      }
    }

    // Partnership update (penalty runs are excluded so sum(partnerships) + extras.penalties === totalRuns)
    if (!isRetirementOnly) {
      activePartnership.runs += nonPenaltyBallRuns;
      if (isBatterBallFaced(event)) {
        activePartnership.balls += 1;
      }
    }

    // Free-hit tracking: preserve across illegal deliveries (including wides & no-balls)
    // and non-delivery match events until a valid delivery is completed, independent of reballWides/reballNoBalls.
    const wasFreeHit = nextBallIsFreeHit;
    const isIllegalOrMatchEvent =
      isRetirementOnly ||
      event.extraType === 'wide' ||
      event.extraType === 'no-ball';
    if (config.freeHitOnNoBall) {
      if (event.extraType === 'no-ball') {
        nextBallIsFreeHit = true;
      } else if (!isIllegalOrMatchEvent) {
        nextBallIsFreeHit = false;
      }
    } else {
      nextBallIsFreeHit = false;
    }

    // Free-hit dismissal enforcement (B1.2):
    // Non-delivery match events (retired-hurt, retired-out, timed-out) are processed separately
    // and do not belong to the free-hit delivery dismissal whitelist.
    const isWicketDisallowedOnFreeHit = Boolean(
      event.wicket &&
        wasFreeHit &&
        !isRetirementOnly &&
        !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
    );
    const effectiveWicket = isWicketDisallowedOnFreeHit ? undefined : event.wicket;
    const effectiveWicketCounted = Boolean(
      effectiveWicket && !NON_WICKET_RETIREMENTS.has(effectiveWicket.dismissalType)
    );

    // Wicket handling
    const bowlerCredit = isWicketCreditedToBowler(event, wasFreeHit);
    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      const dismissedStats = ensureBatter(dismissedId);
      const bowlerName = playerNameMap[currentBowlerId || ''] || 'Bowler';
      const fielderName = effectiveWicket.fielderId ? playerNameMap[effectiveWicket.fielderId] || 'Fielder' : undefined;

      if (effectiveWicket.dismissalType === 'retired-hurt') {
        retiredHurtPlayers.add(dismissedId);
        if (dismissedStats) {
          dismissedStats.isRetiredHurt = true;
          dismissedStats.dismissalText = 'retired hurt';
          dismissedStats.dismissalType = 'retired-hurt';
        }
        // Option A/C (F4-D4): Close the current stand as unbroken (retired hurt) without incrementing
        // wicket count or fallOfWickets, and start a fresh pairing for the surviving + incoming batter.
        partnerships.push({
          ...activePartnership,
          batter1Id: activePartnership.batter1Id || strikerId || '',
          batter2Id: activePartnership.batter2Id || nonStrikerId || '',
          wicketNumber: wickets,
          endedReason: 'retired-hurt',
          retiredHurtPlayerId: dismissedId,
          isUnbroken: true,
        });
        const rawNextBatter = effectiveWicket.nextBatterId || '';
        const returningOnNext = Boolean(rawNextBatter && retiredHurtPlayers.has(rawNextBatter));
        activePartnership = {
          batter1Id: dismissedId === strikerId ? (nonStrikerId || '') : (strikerId || ''),
          batter2Id: rawNextBatter && !outPlayers.has(rawNextBatter) ? rawNextBatter : '',
          runs: 0,
          balls: 0,
          wicketNumber: wickets + 1,
          ...(returningOnNext ? { resumed: true } : {}),
        };
      } else {
        wickets += 1;
        outPlayers.add(dismissedId);
        retiredHurtPlayers.delete(dismissedId);
        if (dismissedStats) {
          dismissedStats.isOut = true;
          dismissedStats.isRetiredHurt = false;
          dismissedStats.dismissalType = effectiveWicket.dismissalType;
          dismissedStats.bowlerId = bowlerCredit ? (currentBowlerId || undefined) : undefined;
          dismissedStats.fielderId = effectiveWicket.fielderId;
          dismissedStats.dismissalText = formatDismissalText(
            effectiveWicket.dismissalType,
            bowlerName,
            fielderName
          );
        }
        if (bowlerStats && bowlerCredit) {
          bowlerStats.wickets += 1;
        }
        fallOfWickets.push({
          wicketNumber: wickets,
          runs: totalRuns,
          legalBalls,
          oversDisplay: formatOvers(legalBalls, bpo),
          playerId: dismissedId,
          dismissalType: effectiveWicket.dismissalType,
        });
        const endedReason: Partnership['endedReason'] =
          effectiveWicket.dismissalType === 'retired-out'
            ? 'retired-out'
            : effectiveWicket.dismissalType === 'timed-out'
              ? 'timed-out'
              : 'wicket';
        partnerships.push({
          ...activePartnership,
          wicketNumber: wickets,
          endedReason,
          isUnbroken: false,
        });
        const rawNextBatter = effectiveWicket.nextBatterId || '';
        const returningOnNext = Boolean(rawNextBatter && retiredHurtPlayers.has(rawNextBatter));
        activePartnership = {
          batter1Id: dismissedId === strikerId ? (nonStrikerId || '') : (strikerId || ''),
          batter2Id: rawNextBatter && !outPlayers.has(rawNextBatter) ? rawNextBatter : '',
          runs: 0,
          balls: 0,
          wicketNumber: wickets + 1,
          ...(returningOnNext ? { resumed: true } : {}),
        };
      }
    }

    // Strike rotation based on runs completed on this ball (MCC Law 19.8 for boundary overthrows)
    const { shouldSwap: shouldRotateStrike } = getDeliveryStrikeRotation(event);

    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      const isStrikerOut = dismissedId === strikerId;
      const isNonStrikerOut = dismissedId === nonStrikerId;
      const isRunOutCrossed = effectiveWicket.dismissalType === 'run-out' && Boolean(effectiveWicket.crossed);

      const rawIncomingId = effectiveWicket.nextBatterId || null;
      const incomingId = rawIncomingId && !outPlayers.has(rawIncomingId) ? rawIncomingId : null;
      const clearRetiredHurtOnReturn = (id: string) => {
        if (retiredHurtPlayers.delete(id)) {
          activePartnership.resumed = true;
          const stats = batterMap.get(id);
          if (stats && !stats.isOut) {
            stats.isRetiredHurt = false;
            stats.dismissalText = 'not out';
            stats.dismissalType = undefined;
          }
        }
      };
      if (isRunOutCrossed) {
        const survivor = isStrikerOut ? nonStrikerId : strikerId;
        if (incomingId) {
          ensureBatter(incomingId);
          clearRetiredHurtOnReturn(incomingId);
          if (isStrikerOut) {
            // Batters crossed before striker was run out: survivor reached the striker's end, incoming batter takes the non-striker's end.
            strikerId = survivor;
            nonStrikerId = incomingId;
          } else {
            // Batters crossed before non-striker was run out: survivor remains at the non-striker's end, incoming batter takes the striker's end.
            nonStrikerId = survivor;
            strikerId = incomingId;
          }
          if (activePartnership.batter2Id === '') {
            activePartnership.batter2Id = incomingId;
          }
        } else {
          if (isStrikerOut) {
            strikerId = survivor;
            nonStrikerId = null;
            awaitingNewBatter = true;
            awaitingBatterEnd = 'non-striker';
          } else {
            nonStrikerId = survivor;
            strikerId = null;
            awaitingNewBatter = true;
            awaitingBatterEnd = 'striker';
          }
        }
      } else if (incomingId) {
        ensureBatter(incomingId);
        clearRetiredHurtOnReturn(incomingId);
        if (isStrikerOut) {
          strikerId = incomingId;
        } else if (isNonStrikerOut) {
          nonStrikerId = incomingId;
        }
        if (activePartnership.batter2Id === '') {
          activePartnership.batter2Id = incomingId;
        }
      } else {
        if (isStrikerOut) {
          strikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'striker';
        } else if (isNonStrikerOut) {
          nonStrikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'non-striker';
        }
      }
    } else if (shouldRotateStrike) {
      if (strikerId && nonStrikerId) {
        const tmp = strikerId;
        strikerId = nonStrikerId;
        nonStrikerId = tmp;
      }
    }

    // Record computed delivery for ball-by-ball and over summaries
    // Illegal deliveries use the completed ball index with a '+' suffix so labels never collide (B5.7).
    const overBallLabel = legal
      ? `${Math.floor(prevLegalBalls / bpo)}.${ballInOver}`
      : `${Math.floor(prevLegalBalls / bpo)}.${prevLegalBalls % bpo}+`;
    const computed: ComputedDelivery = {
      event: { ...event, isFreeHit: wasFreeHit },
      overNumber,
      ballInOver,
      overBallLabel,
      badgeLabel: getBadgeLabel(event, config, effectiveWicket ?? null),
      isLegal: legal,
      totalRunsThisBall: ballTotal,
      bowlerRunsThisBall: ballBowler,
      isWicketCreditToBowler: bowlerCredit,
      isWicketCounted: effectiveWicketCounted,
      isWicketDisallowedOnFreeHit,
      scoreAfter: {
        runs: totalRuns,
        wickets,
        legalBalls,
        oversDisplay: formatOvers(legalBalls, bpo),
      },
    };
    computedDeliveries.push(computed);

    // Update over summary (skip pure retirement zero-ball events)
    if (!isRetirementOnly) {
      let over = overMap.get(overNumber);
      if (!over) {
        over = {
          overNumber,
          bowlerId: currentBowlerId || '',
          bowlerIds: currentBowlerId ? [currentBowlerId] : [],
          runs: 0,
          bowlerRuns: 0,
          wickets: 0,
          legalBalls: 0,
          isMaiden: false,
          balls: [],
        };
        overMap.set(overNumber, over);
      }
      if (!over.bowlerIds) over.bowlerIds = over.bowlerId ? [over.bowlerId] : [];
      if (currentBowlerId && !over.bowlerIds.includes(currentBowlerId)) {
        over.bowlerIds.push(currentBowlerId);
      }
      over.runs += nonPenaltyBallRuns;
      over.bowlerRuns += ballBowler;
      if (effectiveWicketCounted) over.wickets += 1;
      if (legal) over.legalBalls += 1;
      over.balls.push(computed);
      // Neither bowler receives a maiden when multiple bowlers share an over (B5.2).
      over.isMaiden =
        over.legalBalls === bpo &&
        over.bowlerRuns === 0 &&
        over.bowlerIds.length === 1;
    }

    // End of over handling
    if (legal && legalBalls % bpo === 0) {
      overCompletedFlag = true;
      lastOverBowlerId = currentBowlerId;
      awaitingNewBowler = true;
      // Rotate strike at end of over
      if (strikerId || nonStrikerId) {
        if (strikerId && nonStrikerId) {
          const tmp = strikerId;
          strikerId = nonStrikerId;
          nonStrikerId = tmp;
        }
        if (awaitingBatterEnd === 'striker') awaitingBatterEnd = 'non-striker';
        else if (awaitingBatterEnd === 'non-striker') awaitingBatterEnd = 'striker';
      }
    }

    // Advance bowled-delivery ordinal count strictly AFTER processing this event
    // (wides & no-balls increment count; non-delivery retirement/timed-out events do not).
    if (!isRetirementOnly) {
      bowledCountSoFar += 1;
    }
  }

  // Handle last-man batting: if only 1 batter remains on crease and no one left to bat, clear awaitingNewBatter
  const battedOrOutOrRetired = new Set<string>([...outPlayers, ...retiredHurtPlayers]);
  if (strikerId) battedOrOutOrRetired.add(strikerId);
  if (nonStrikerId) battedOrOutOrRetired.add(nonStrikerId);
  const availableBattingRoster =
    match && cpEnabled && membershipShape.canReplaySafely
      ? getEligibleRosterForSideAtDeliveryCount(match, meta.battingSideId, bowledCountSoFar)
      : uniqueBattingPlayerIds;
  const availableFreshBatters = availableBattingRoster.filter((id) => !battedOrOutOrRetired.has(id));
  const returnableRetiredHurt = effectiveConfig.allowRetiredHurtReturn
    ? Array.from(retiredHurtPlayers)
    : [];
  const availableBatters = [...availableFreshBatters, ...returnableRetiredHurt];

  if (config.lastManBatting && awaitingNewBatter && availableBatters.length === 0) {
    // Only one batter left standing: slide them to striker and keep going
    awaitingNewBatter = false;
    awaitingBatterEnd = undefined;
    if (!strikerId && nonStrikerId) {
      strikerId = nonStrikerId;
      nonStrikerId = null;
    }
  }

  // Compute finalized batting stats
  const battingStats: BatsmanInningsStats[] = battingOrder.map((id) => {
    const s = batterMap.get(id)!;
    return {
      ...s,
      strikeRate: calculateStrikeRate(s.runs, s.balls),
    };
  });

  // Compute maidens & finalized bowling stats
  const overs = Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber);
  const maidensByBowler = new Map<string, number>();
  for (const ov of overs) {
    if (ov.isMaiden && ov.bowlerId && (!ov.bowlerIds || ov.bowlerIds.length === 1)) {
      maidensByBowler.set(ov.bowlerId, (maidensByBowler.get(ov.bowlerId) || 0) + 1);
    }
  }

  const bowlingStats: BowlerInningsStats[] = bowlerOrder.map((id) => {
    const b = bowlerMap.get(id)!;
    return {
      ...b,
      oversDisplay: formatOvers(b.legalBalls, bpo),
      maidens: maidensByBowler.get(id) || 0,
      economy: calculateEconomy(b.runsConceded, b.legalBalls, bpo),
    };
  });

  // Completion checks
  let isComplete = false;
  let completionReason: ComputedInnings['completionReason'];
  if (meta.declared) {
    isComplete = true;
    completionReason = 'declared';
  } else if (target !== undefined && totalRuns >= target) {
    isComplete = true;
    completionReason = 'target-chased';
  } else if (wickets >= maxWickets) {
    isComplete = true;
    completionReason = 'all-out';
  } else if (legalBalls >= maxLegalBalls) {
    isComplete = true;
    completionReason = 'overs-completed';
  }

  // Current active partnership appended if has runs/balls or batters still batting
  const allPartnerships = [...partnerships];
  if (activePartnership.runs > 0 || activePartnership.balls > 0 || (strikerId && nonStrikerId)) {
    allPartnerships.push({
      ...activePartnership,
      batter1Id: activePartnership.batter1Id || strikerId || '',
      batter2Id: activePartnership.batter2Id || nonStrikerId || '',
      endedReason: isComplete ? 'innings-end' : undefined,
      isUnbroken: true,
    });
  }

  if (isComplete) {
    awaitingNewBowler = false;
    awaitingNewBatter = false;
  }

  const currentOverNumber = Math.floor(legalBalls / bpo) + 1;
  const currentOver = overCompletedFlag
    ? overMap.get(Math.floor(Math.max(0, legalBalls - 1) / bpo) + 1)
    : overMap.get(currentOverNumber);
  const currentOverBalls = currentOver ? currentOver.balls : [];

  const requiredRuns = target !== undefined ? Math.max(0, target - totalRuns) : undefined;
  const requiredBalls = target !== undefined ? Math.max(0, maxLegalBalls - legalBalls) : undefined;
  const requiredRunRate =
    requiredRuns !== undefined && requiredBalls !== undefined && requiredBalls > 0
      ? calculateRunRate(requiredRuns, requiredBalls, bpo)
      : 0;

  return {
    inningsNumber: meta.inningsNumber,
    battingSideId: meta.battingSideId,
    bowlingSideId: meta.bowlingSideId,
    totalRuns,
    wickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls, bpo),
    runRate: calculateRunRate(totalRuns, legalBalls, bpo),
    requiredRuns,
    requiredBalls,
    requiredRunRate,
    target,
    isComplete,
    completionReason,
    strikerId,
    nonStrikerId,
    currentBowlerId,
    nextBallIsFreeHit,
    awaitingNewBowler,
    awaitingNewBatter,
    awaitingBatterEnd,
    lastOverBowlerId,
    battingStats,
    bowlingStats,
    extras,
    fallOfWickets,
    partnerships: allPartnerships,
    overs,
    currentOverBalls,
    deliveries: computedDeliveries,
    availableBatters,
    retiredHurtBatters: Array.from(retiredHurtPlayers),
    battingOrder,
    ...(validationIssues.length > 0
      ? {
          validationIssues,
          hasBlockingValidationErrors: validationIssues.some((i) => i.severity === 'error'),
        }
      : {}),
  };
}

export function getMatchSidesForInnings(
  match: Match,
  inningsNumber: 1 | 2
): { battingSide: MatchSide; bowlingSide: MatchSide } {
  const firstIsA = match.battingFirstSideId === match.sideA.id;
  if (inningsNumber === 1) {
    return firstIsA
      ? { battingSide: match.sideA, bowlingSide: match.sideB }
      : { battingSide: match.sideB, bowlingSide: match.sideA };
  }
  return firstIsA
    ? { battingSide: match.sideB, bowlingSide: match.sideA }
    : { battingSide: match.sideA, bowlingSide: match.sideB };
}

export function computeMatchResult(
  match: Match,
  inn1: ComputedInnings,
  inn2?: ComputedInnings
): MatchResult | undefined {
  if (!inn2) return undefined;
  if (!inn2.isComplete) return undefined;

  const { battingSide: inn1Bat, bowlingSide: inn1Bowl } = getMatchSidesForInnings(match, 1);

  if (inn2.totalRuns >= inn1.totalRuns + 1) {
    const uniqueInn2PlayerCount = new Set(inn1Bowl.playerIds).size;
    const maxWkts = resolveFrozenMaxWickets(match, 2, uniqueInn2PlayerCount);
    const wicketsLeft = Math.max(0, maxWkts - inn2.wickets);
    return {
      winnerSideId: inn1Bowl.id,
      winnerName: inn1Bowl.name,
      type: 'wickets',
      margin: wicketsLeft,
      summary: `${inn1Bowl.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`,
    };
  }

  if (inn2.totalRuns === inn1.totalRuns) {
    return {
      type: 'tie',
      summary: 'Match tied',
    };
  }

  const runMargin = inn1.totalRuns - inn2.totalRuns;
  return {
    winnerSideId: inn1Bat.id,
    winnerName: inn1Bat.name,
    type: 'runs',
    margin: runMargin,
    summary: `${inn1Bat.name} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
  };
}

function createEmptyCareerStats(playerId: string): PlayerCareerStats {
  return {
    playerId,
    matches: 0,
    inningsBatted: 0,
    runs: 0,
    ballsFaced: 0,
    notOuts: 0,
    dismissals: 0,
    highestScore: 0,
    highestScoreNotOut: false,
    average: 0,
    strikeRate: 0,
    fours: 0,
    sixes: 0,
    thirties: 0,
    fifties: 0,
    hundreds: 0,
    ducks: 0,
    inningsBowled: 0,
    legalBallsBowled: 0,
    equivalentOvers: 0,
    hasMixedOversFormat: false,
    oversBowled: '0.0',
    maidens: 0,
    runsConceded: 0,
    wickets: 0,
    economy: 0,
    bowlingAverage: 0,
    bowlingStrikeRate: 0,
    bestWickets: 0,
    bestRuns: 0,
    threeWicketHauls: 0,
    fiveWicketHauls: 0,
    catches: 0,
    stumpings: 0,
    runOuts: 0,
  };
}

function applyBattingAppearance(
  st: PlayerCareerStats,
  b: Pick<BatsmanInningsStats, 'runs' | 'balls' | 'fours' | 'sixes' | 'isOut'>
): void {
  if (b.balls <= 0 && !b.isOut) return;
  st.inningsBatted += 1;
  st.runs += b.runs;
  st.ballsFaced += b.balls;
  st.fours += b.fours;
  st.sixes += b.sixes;
  if (!b.isOut) st.notOuts += 1;
  if (b.runs > st.highestScore || (b.runs === st.highestScore && !b.isOut)) {
    st.highestScore = b.runs;
    st.highestScoreNotOut = !b.isOut;
  }
  if (b.runs >= 100) st.hundreds += 1;
  else if (b.runs >= 50) st.fifties += 1;
  else if (b.runs >= 30) st.thirties += 1;
  if (b.runs === 0 && b.isOut) st.ducks += 1;
}

function applyBowlingAppearance(
  st: PlayerCareerStats,
  bw: Pick<BowlerInningsStats, 'legalBalls' | 'wides' | 'noBalls' | 'maidens' | 'runsConceded' | 'wickets'>,
  matchBpo: number,
  bpoSet: Set<number>
): void {
  if (bw.legalBalls === 0 && bw.wides === 0 && bw.noBalls === 0) return;
  st.inningsBowled += 1;
  st.legalBallsBowled += bw.legalBalls;
  st.equivalentOvers = (st.equivalentOvers ?? 0) + bw.legalBalls / matchBpo;
  bpoSet.add(matchBpo);

  st.maidens += bw.maidens;
  st.runsConceded += bw.runsConceded;
  st.wickets += bw.wickets;
  if (bw.wickets >= 5) st.fiveWicketHauls += 1;
  else if (bw.wickets >= 3) st.threeWicketHauls += 1;

  if (
    st.inningsBowled === 1 ||
    bw.wickets > st.bestWickets ||
    (bw.wickets === st.bestWickets && bw.runsConceded < st.bestRuns)
  ) {
    st.bestWickets = bw.wickets;
    st.bestRuns = bw.runsConceded;
  }
}

function finalizeCareerStatsEntry(st: PlayerCareerStats, bpoSet?: Set<number>): void {
  const dismissals = st.inningsBatted - st.notOuts;
  st.dismissals = dismissals;
  st.average = dismissals > 0 ? round2(st.runs / dismissals) : 0;
  st.strikeRate = calculateStrikeRate(st.runs, st.ballsFaced);

  const eqOvers = st.equivalentOvers ?? 0;
  if (bpoSet && bpoSet.size > 1) {
    st.hasMixedOversFormat = true;
    st.oversBowled = round2(eqOvers).toFixed(1);
  } else {
    const singleBpo = bpoSet && bpoSet.size === 1 ? Array.from(bpoSet)[0] : 6;
    st.hasMixedOversFormat = false;
    st.oversBowled = formatOvers(st.legalBallsBowled, singleBpo);
  }

  st.economy = eqOvers > 0 ? round2(st.runsConceded / eqOvers) : 0;
  st.bowlingAverage = st.wickets > 0 ? round2(st.runsConceded / st.wickets) : 0;
  st.bowlingStrikeRate = st.wickets > 0 ? round2(st.legalBallsBowled / st.wickets) : 0;
}

function collectMatchParticipation(
  match: Match,
  matchDeliveries: readonly DeliveryEvent[]
): { unifiedPlayers: Set<string>; sidePlayers: Map<string, Set<string>> } {
  const unifiedPlayers = new Set<string>();
  const sidePlayers = new Map<string, Set<string>>();

  const addForSide = (sideId: string, playerId: string) => {
    if (!playerId || !sideId) return;
    unifiedPlayers.add(playerId);
    let set = sidePlayers.get(sideId);
    if (!set) {
      set = new Set<string>();
      sidePlayers.set(sideId, set);
    }
    set.add(playerId);
  };

  for (const pid of match.sideA.playerIds) {
    addForSide(match.sideA.id, pid);
  }
  for (const pid of match.sideB.playerIds) {
    addForSide(match.sideB.id, pid);
  }

  // Only explicit effective `add-side` membership events add non-base players
  // to match-played counts. Mere eligibility, `commonPlayerIds`, or future
  // events beyond the match's bowled-delivery count do not grant match credit.
  if (isCommonPlayerEnabled(match) && Array.isArray(match.membershipHistory)) {
    const totalBowledDeliveries = countBowledDeliveries(matchDeliveries, isNonDeliveryMatchEvent);
    const validSideIds = new Set<string>([match.sideA.id, match.sideB.id]);
    const orderedEvents = sortMembershipEvents(match.membershipHistory);
    for (const ev of orderedEvents) {
      if (!ev || typeof ev !== 'object') continue;
      if (ev.action !== 'add-side') continue;
      if (
        typeof ev.effectiveAfterDeliveryCount !== 'number' ||
        !Number.isInteger(ev.effectiveAfterDeliveryCount) ||
        ev.effectiveAfterDeliveryCount < 0 ||
        ev.effectiveAfterDeliveryCount > totalBowledDeliveries
      ) {
        continue;
      }
      if (typeof ev.playerId !== 'string' || ev.playerId.trim() === '') continue;
      if (typeof ev.sideId !== 'string' || !validSideIds.has(ev.sideId)) continue;
      addForSide(ev.sideId, ev.playerId);
    }
  }

  return { unifiedPlayers, sidePlayers };
}

/**
 * Authoritative career statistics engine returning unified player totals,
 * per-represented-side (`MatchSide.id`) team-wise breakdowns (including casual
 * matches), and diagnostics for any matches excluded due to blocking validation
 * errors in either innings.
 */
export function computeAllPlayerCareerStatsWithDiagnostics(
  matches: Match[],
  deliveries: DeliveryEvent[],
  playerNameMap: Record<string, string> = {}
): CareerStatsWithDiagnosticsResult {
  const deliveriesByMatch = new Map<string, DeliveryEvent[]>();
  for (const d of deliveries) {
    let arr = deliveriesByMatch.get(d.matchId);
    if (!arr) {
      arr = [];
      deliveriesByMatch.set(d.matchId, arr);
    }
    arr.push(d);
  }

  const statsMap = new Map<string, PlayerCareerStats>();
  const teamStatsMap = new Map<string, Map<string, PlayerTeamStats>>();
  const excludedMatches: ExcludedCareerMatch[] = [];
  const bowlerBallsPerOverSet = new Map<string, Set<number>>();
  const teamBowlerBallsPerOverSet = new Map<string, Set<number>>();

  const ensureUnified = (playerId: string): PlayerCareerStats => {
    let st = statsMap.get(playerId);
    if (!st) {
      st = createEmptyCareerStats(playerId);
      statsMap.set(playerId, st);
    }
    return st;
  };

  const ensureTeam = (
    playerId: string,
    sideId: string,
    sideMeta?: Pick<MatchSide, 'name' | 'shortCode'>
  ): PlayerTeamStats => {
    let perSide = teamStatsMap.get(playerId);
    if (!perSide) {
      perSide = new Map<string, PlayerTeamStats>();
      teamStatsMap.set(playerId, perSide);
    }
    let st = perSide.get(sideId);
    if (!st) {
      st = {
        ...createEmptyCareerStats(playerId),
        sideId,
        ...(sideMeta?.name !== undefined ? { sideName: sideMeta.name } : {}),
        ...(sideMeta?.shortCode !== undefined ? { sideShortCode: sideMeta.shortCode } : {}),
      };
      perSide.set(sideId, st);
    } else if (sideMeta) {
      st.sideName = sideMeta.name;
      st.sideShortCode = sideMeta.shortCode;
    }
    return st;
  };

  const ensureUnifiedBpoSet = (playerId: string): Set<number> => {
    let set = bowlerBallsPerOverSet.get(playerId);
    if (!set) {
      set = new Set<number>();
      bowlerBallsPerOverSet.set(playerId, set);
    }
    return set;
  };

  const ensureTeamBpoSet = (playerId: string, sideId: string): Set<number> => {
    const key = `${playerId}\0${sideId}`;
    let set = teamBowlerBallsPerOverSet.get(key);
    if (!set) {
      set = new Set<number>();
      teamBowlerBallsPerOverSet.set(key, set);
    }
    return set;
  };

  for (const match of matches) {
    if (match.status === 'abandoned') continue;
    const matchDeliveries = deliveriesByMatch.get(match.id) || [];
    if (matchDeliveries.length === 0) continue;

    const matchBpo =
      Number.isFinite(match.config.ballsPerOver) && match.config.ballsPerOver >= 1
        ? match.config.ballsPerOver
        : 6;

    const inn1Meta = match.inningsMeta[1];
    const inn1Computed = inn1Meta
      ? computeInnings(
          inn1Meta,
          matchDeliveries,
          getMatchSidesForInnings(match, 1).battingSide,
          match.config,
          playerNameMap,
          undefined,
          getExternalFieldingPenaltyRuns(matchDeliveries, 1),
          { match }
        )
      : undefined;

    const inn2Meta = match.inningsMeta[2];
    const inn2Computed = inn2Meta
      ? computeInnings(
          inn2Meta,
          matchDeliveries,
          getMatchSidesForInnings(match, 2).battingSide,
          match.config,
          playerNameMap,
          inn1Computed ? inn1Computed.totalRuns + 1 : undefined,
          getExternalFieldingPenaltyRuns(matchDeliveries, 2),
          { match }
        )
      : undefined;

    // Exclude the entire match from authoritative unified & team-wise stats
    // whenever either innings contains blocking validation errors.
    const blockingInnings: (1 | 2)[] = [];
    const reasonsSet = new Set<string>();
    const issueCodesSet = new Set<string>();
    let errorCount = 0;

    for (const [innNum, innRes] of [
      [1, inn1Computed],
      [2, inn2Computed],
    ] as const) {
      if (!innRes?.hasBlockingValidationErrors) continue;
      blockingInnings.push(innNum);
      const blockingIssues = (innRes.validationIssues ?? []).filter(
        (issue) => issue.severity === 'error'
      );
      errorCount += blockingIssues.length;
      for (const issue of blockingIssues) {
        issueCodesSet.add(issue.code);
        reasonsSet.add(`Innings ${innNum}: ${issue.message}`);
      }
      if (blockingIssues.length === 0) {
        reasonsSet.add(`Innings ${innNum}: Blocking validation error detected.`);
      }
    }

    if (blockingInnings.length > 0) {
      excludedMatches.push({
        matchId: match.id,
        title: match.title,
        date: match.date,
        inningsNumbers: blockingInnings,
        reasons: Array.from(reasonsSet),
        issueCodes: Array.from(issueCodesSet),
        errorCount: Math.max(1, errorCount),
      });
      continue;
    }

    const sideMetaById = new Map<string, MatchSide>([
      [match.sideA.id, match.sideA],
      [match.sideB.id, match.sideB],
    ]);

    const { unifiedPlayers, sidePlayers } = collectMatchParticipation(match, matchDeliveries);
    for (const pid of unifiedPlayers) {
      ensureUnified(pid).matches += 1;
    }
    for (const [sideId, playerSet] of sidePlayers.entries()) {
      const sideMeta = sideMetaById.get(sideId);
      for (const pid of playerSet) {
        ensureTeam(pid, sideId, sideMeta).matches += 1;
      }
    }

    const computedInningsList = [inn1Computed, inn2Computed].filter(
      (x): x is ComputedInningsResult => Boolean(x)
    );

    for (const inn of computedInningsList) {
      // Unified totals (derived directly from valid ComputedInningsResult)
      for (const b of inn.battingStats) {
        if (!b.didBat) continue;
        applyBattingAppearance(ensureUnified(b.playerId), b);
      }

      for (const bw of inn.bowlingStats) {
        applyBowlingAppearance(ensureUnified(bw.playerId), bw, matchBpo, ensureUnifiedBpoSet(bw.playerId));
      }

      for (const d of inn.deliveries) {
        if (d.isWicketDisallowedOnFreeHit) continue;
        const w = d.event.wicket;
        if (!w) continue;
        if (w.dismissalType === 'caught-and-bowled' && d.event.bowlerId) {
          ensureUnified(d.event.bowlerId).catches += 1;
        } else if (w.fielderId) {
          if (w.dismissalType === 'caught') ensureUnified(w.fielderId).catches += 1;
          if (w.dismissalType === 'stumped') ensureUnified(w.fielderId).stumpings += 1;
          if (w.dismissalType === 'run-out') ensureUnified(w.fielderId).runOuts += 1;
        }
      }

      // Team-wise breakdowns attributed per delivery via resolveDeliverySidesSafely.
      const distinctBatSides = new Set<string>();
      const distinctBowlSides = new Set<string>();
      const resolvedDeliveries: Array<{ d: ComputedDelivery; battingSideId: string; bowlingSideId: string }> = [];
      for (const d of inn.deliveries) {
        const res = resolveDeliverySidesSafely(match, d.event);
        if (!res.valid) continue;
        distinctBatSides.add(res.battingSideId);
        distinctBowlSides.add(res.bowlingSideId);
        resolvedDeliveries.push({
          d,
          battingSideId: res.battingSideId,
          bowlingSideId: res.bowlingSideId,
        });
      }

      if (distinctBatSides.size === 1) {
        const batSideId = Array.from(distinctBatSides)[0];
        const batSideMeta = sideMetaById.get(batSideId);
        for (const b of inn.battingStats) {
          if (!b.didBat) continue;
          applyBattingAppearance(ensureTeam(b.playerId, batSideId, batSideMeta), b);
        }
      } else if (distinctBatSides.size > 1) {
        const sideBatAcc = new Map<string, { playerId: string; sideId: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>();
        const ensureBatAcc = (playerId: string, sideId: string) => {
          const key = `${playerId}\0${sideId}`;
          let acc = sideBatAcc.get(key);
          if (!acc) {
            acc = { playerId, sideId, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false };
            sideBatAcc.set(key, acc);
          }
          return acc;
        };
        let lastStrikerId = '';
        for (const { d, battingSideId } of resolvedDeliveries) {
          const ev = d.event;
          const isRetirementOnly = isNonDeliveryMatchEvent(ev);
          const rawStriker = ev.strikerId || lastStrikerId;
          const effectiveStriker =
            ev.swapStrikeBefore === true && rawStriker && ev.nonStrikerId
              ? ev.nonStrikerId
              : rawStriker;
          if (effectiveStriker) lastStrikerId = effectiveStriker;

          if (effectiveStriker && !isRetirementOnly) {
            const acc = ensureBatAcc(effectiveStriker, battingSideId);
            if (isBatterBallFaced(ev)) acc.balls += 1;
            const runsInfo = getDeliveryRuns(ev, match.config);
            if (ev.extraType !== 'wide' && ev.extraType !== 'bye' && ev.extraType !== 'leg-bye') {
              if (ev.batRuns > 0 || runsInfo.batOverthrowAdd > 0) {
                acc.runs += Math.max(0, ev.batRuns || 0) + runsInfo.batOverthrowAdd;
                if (ev.batRuns === 4) acc.fours += 1;
                if (ev.batRuns === 6) acc.sixes += 1;
              }
            }
          }
          if (!d.isWicketDisallowedOnFreeHit && ev.wicket && ev.wicket.dismissalType !== 'retired-hurt') {
            const dismissedId = ev.wicket.dismissedPlayerId || effectiveStriker;
            if (dismissedId) {
              ensureBatAcc(dismissedId, battingSideId).isOut = true;
            }
          }
        }
        for (const acc of sideBatAcc.values()) {
          applyBattingAppearance(
            ensureTeam(acc.playerId, acc.sideId, sideMetaById.get(acc.sideId)),
            acc
          );
        }
      }

      if (distinctBowlSides.size === 1) {
        const bowlSideId = Array.from(distinctBowlSides)[0];
        const bowlSideMeta = sideMetaById.get(bowlSideId);
        for (const bw of inn.bowlingStats) {
          applyBowlingAppearance(
            ensureTeam(bw.playerId, bowlSideId, bowlSideMeta),
            bw,
            matchBpo,
            ensureTeamBpoSet(bw.playerId, bowlSideId)
          );
        }
      } else if (distinctBowlSides.size > 1) {
        const sideBowlAcc = new Map<string, { playerId: string; sideId: string; legalBalls: number; wides: number; noBalls: number; maidens: number; runsConceded: number; wickets: number }>();
        const ensureBowlAcc = (playerId: string, sideId: string) => {
          const key = `${playerId}\0${sideId}`;
          let acc = sideBowlAcc.get(key);
          if (!acc) {
            acc = { playerId, sideId, legalBalls: 0, wides: 0, noBalls: 0, maidens: 0, runsConceded: 0, wickets: 0 };
            sideBowlAcc.set(key, acc);
          }
          return acc;
        };
        const overSideByNumber = new Map<number, Set<string>>();
        let lastBowlerId = '';
        for (const { d, bowlingSideId } of resolvedDeliveries) {
          const ev = d.event;
          if (isNonDeliveryMatchEvent(ev)) continue;
          const bowlerId = ev.bowlerId || lastBowlerId;
          if (!bowlerId) continue;
          lastBowlerId = bowlerId;
          const acc = ensureBowlAcc(bowlerId, bowlingSideId);
          const runsInfo = getDeliveryRuns(ev, match.config);
          if (d.isLegal) acc.legalBalls += 1;
          acc.runsConceded += d.bowlerRunsThisBall;
          if (runsInfo.wideAdd > 0) acc.wides += 1;
          if (runsInfo.noBallAdd > 0) acc.noBalls += 1;
          if (d.isWicketCreditToBowler) acc.wickets += 1;
          let sides = overSideByNumber.get(d.overNumber);
          if (!sides) {
            sides = new Set<string>();
            overSideByNumber.set(d.overNumber, sides);
          }
          sides.add(bowlingSideId);
        }
        for (const ov of inn.overs) {
          const ovSides = overSideByNumber.get(ov.overNumber);
          if (
            ov.isMaiden &&
            ov.bowlerId &&
            (!ov.bowlerIds || ov.bowlerIds.length === 1) &&
            ovSides &&
            ovSides.size === 1
          ) {
            const ovSideId = Array.from(ovSides)[0];
            ensureBowlAcc(ov.bowlerId, ovSideId).maidens += 1;
          }
        }
        for (const acc of sideBowlAcc.values()) {
          applyBowlingAppearance(
            ensureTeam(acc.playerId, acc.sideId, sideMetaById.get(acc.sideId)),
            acc,
            matchBpo,
            ensureTeamBpoSet(acc.playerId, acc.sideId)
          );
        }
      }

      // Fielding events attributed to actual delivery bowling side
      for (const { d, bowlingSideId } of resolvedDeliveries) {
        if (d.isWicketDisallowedOnFreeHit) continue;
        const w = d.event.wicket;
        if (!w) continue;
        const bowlSideMeta = sideMetaById.get(bowlingSideId);
        if (w.dismissalType === 'caught-and-bowled' && d.event.bowlerId) {
          ensureTeam(d.event.bowlerId, bowlingSideId, bowlSideMeta).catches += 1;
        } else if (w.fielderId) {
          if (w.dismissalType === 'caught') {
            ensureTeam(w.fielderId, bowlingSideId, bowlSideMeta).catches += 1;
          }
          if (w.dismissalType === 'stumped') {
            ensureTeam(w.fielderId, bowlingSideId, bowlSideMeta).stumpings += 1;
          }
          if (w.dismissalType === 'run-out') {
            ensureTeam(w.fielderId, bowlingSideId, bowlSideMeta).runOuts += 1;
          }
        }
      }
    }
  }

  for (const st of statsMap.values()) {
    finalizeCareerStatsEntry(st, bowlerBallsPerOverSet.get(st.playerId));
  }

  for (const [playerId, perSide] of teamStatsMap.entries()) {
    for (const [sideId, st] of perSide.entries()) {
      finalizeCareerStatsEntry(st, teamBowlerBallsPerOverSet.get(`${playerId}\0${sideId}`));
    }
  }

  return {
    stats: statsMap,
    teamStats: teamStatsMap,
    excludedMatches,
  };
}

export function computeAllPlayerCareerStats(
  matches: Match[],
  deliveries: DeliveryEvent[],
  playerNameMap: Record<string, string> = {}
): Map<string, PlayerCareerStats> {
  return computeAllPlayerCareerStatsWithDiagnostics(matches, deliveries, playerNameMap).stats;
}

export function buildMatchTextSummary(
  match: Match,
  inn1: ComputedInnings,
  inn2: ComputedInnings | undefined,
  playerNameMap: Record<string, string>
): string {
  const { battingSide: b1 } = getMatchSidesForInnings(match, 1);
  const { battingSide: b2 } = getMatchSidesForInnings(match, 2);
  const lines: string[] = [];
  lines.push(`${match.title} (${match.config.oversPerInnings} ov)`);
  lines.push(`${match.date}${match.venue ? ` · ${match.venue}` : ''}`);
  lines.push('');
  lines.push(`${b1.name}: ${inn1.totalRuns}/${inn1.wickets} (${inn1.oversDisplay} ov, RR ${inn1.runRate.toFixed(2)})`);
  const topBat1 = [...inn1.battingStats].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
  for (const bt of topBat1) {
    lines.push(`  ${playerNameMap[bt.playerId] || 'Player'} ${bt.runs}${bt.isOut ? '' : '*'} (${bt.balls})`);
  }
  if (inn2) {
    lines.push('');
    lines.push(`${b2.name}: ${inn2.totalRuns}/${inn2.wickets} (${inn2.oversDisplay} ov, RR ${inn2.runRate.toFixed(2)})`);
    const topBat2 = [...inn2.battingStats].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
    for (const bt of topBat2) {
      lines.push(`  ${playerNameMap[bt.playerId] || 'Player'} ${bt.runs}${bt.isOut ? '' : '*'} (${bt.balls})`);
    }
  }
  if (match.result) {
    lines.push('');
    lines.push(`Result: ${match.result.summary}`);
  }
  return lines.join('\n');
}

export type ReconstructionIssueCode =
  | 'ambiguous-legacy-swap'
  | 'ambiguous-legacy-bowler-change'
  | 'orphaned-incoming-batter'
  | 'dismissed-batter-reappears'
  | 'free-hit-invalidates-downstream-wicket'
  | 'over-boundary-bowler-conflict'
  | 'bowler-consecutive-overs'
  | 'bowler-max-overs-exceeded'
  | 'delivery-after-innings-complete'
  | 'innings-1-incomplete-with-innings-2'
  | 'missing-batter-or-bowler'
  | 'disallowed-rule-violation'
  | Exclude<CommonPlayerScoringIssueCode, 'bowler-quota-exceeded-warning'>
  | 'invalid-baseline-snapshot';

export interface ReconstructionIssue {
  code: ReconstructionIssueCode;
  deliveryId: string;
  sequence: number;
  message: string;
  severity: 'warning' | 'confirm' | 'error';
  suggestedResolution?: string;
}

export interface ReconstructInningsOptions {
  playerNameMap?: Record<string, string>;
  target?: number;
  externalPenaltyRuns?: number;
  /** Sequence number being edited or deleted (ambiguity checks focus strictly after this point). */
  editedSequence?: number;
  /** Delivery IDs whose player/wicket fields were explicitly modified by the scorer. */
  explicitlyEditedIds?: ReadonlySet<string>;
  /** For Innings 1 edits/deletes: number of persisted deliveries already in Innings 2. */
  innings2DeliveryCount?: number;
  /** Optional parent Match context for frozen max-wickets resolution (CP-3A). */
  match?: Match;
  /** Optional prior-innings deliveries (e.g., Innings 1 deliveries when reconstructing Innings 2) for cross-innings continuity & per-side quota tracking. */
  priorDeliveries?: readonly DeliveryEvent[];
  /** Optional complete match deliveries stream used to derive prior-innings context when `priorDeliveries` is omitted. */
  allMatchDeliveries?: readonly DeliveryEvent[];
}

export interface ReconstructionResult {
  events: DeliveryEvent[];
  changedDeliveryIds: string[];
  computed: ComputedInningsResult;
  issues: ReconstructionIssue[];
  canAutoApply: boolean;
}

interface BaselineSnapshot {
  enteringStriker: string | null;
  enteringNonStriker: string | null;
  enteringBowler: string | null;
  legacyIsOverStart: boolean;
  legacyAwaitingNewBatter: boolean;
  legacyManualSwap: boolean;
  legacyMidOverBowlerChange: boolean;
  legacyIncomingBatter?: string;
}

function stripDerivedFreeHit(event: DeliveryEvent): DeliveryEvent {
  const { isFreeHit: _ignored, ...clean } = event;
  return clean;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidMatchForReplay(match: Match | undefined): match is Match {
  if (!match) return true;
  if (!isRecordObject(match)) return false;
  if (!isRecordObject(match.sideA) || !Array.isArray(match.sideA.playerIds)) return false;
  if (!isRecordObject(match.sideB) || !Array.isArray(match.sideB.playerIds)) return false;
  if (!isRecordObject(match.config)) return false;
  return true;
}

function sanitizeDeliveryArrayForReplay(
  rawEvents: unknown,
  label: string,
  inningsNumber: 1 | 2,
  issues: ReconstructionIssue[],
  seenKeys: Set<string>
): DeliveryEvent[] {
  if (!Array.isArray(rawEvents)) {
    pushUniqueReconIssue(issues, seenKeys, {
      code: 'invalid-baseline-snapshot',
      deliveryId: '',
      sequence: 0,
      severity: 'error',
      message: `${label} delivery stream is malformed (expected an array, received ${
        rawEvents === null ? 'null' : typeof rawEvents
      }).`,
    });
    return [];
  }
  const safe: DeliveryEvent[] = [];
  for (let i = 0; i < rawEvents.length; i += 1) {
    const entry: unknown = rawEvents[i];
    if (!isRecordObject(entry)) {
      pushUniqueReconIssue(issues, seenKeys, {
        code: 'invalid-baseline-snapshot',
        deliveryId: '',
        sequence: 0,
        severity: 'error',
        message: `${label} delivery entry at index ${i} is malformed (expected an object).`,
      });
      continue;
    }
    const ev = entry as unknown as DeliveryEvent;
    if (ev.inningsNumber === inningsNumber) {
      safe.push(ev);
    }
  }
  return safe.sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
}

function buildReconIssueDedupKey(
  issue: Pick<ReconstructionIssue, 'code' | 'deliveryId' | 'sequence' | 'message'>,
  playerId?: string,
  sideId?: string
): string {
  if (issue.code === 'membership-history-error' || issue.code === 'invalid-baseline-snapshot') {
    return `${issue.code}|${issue.deliveryId}|${issue.message}`;
  }
  if (playerId !== undefined || sideId !== undefined) {
    return `${issue.code}|${issue.deliveryId}|${issue.sequence}|${playerId ?? ''}|${sideId ?? ''}`;
  }
  return `${issue.code}|${issue.deliveryId}|${issue.sequence}`;
}

function pushUniqueReconIssue(
  issues: ReconstructionIssue[],
  seenKeys: Set<string>,
  issue: ReconstructionIssue,
  playerId?: string,
  sideId?: string
): void {
  const key = buildReconIssueDedupKey(issue, playerId, sideId);
  if (seenKeys.has(key)) return;
  seenKeys.add(key);
  if (playerId !== undefined || sideId !== undefined) {
    // Also record delivery+code key when no player/side specificity collides so later
    // mirrors from computeInnings without matching player/side metadata never duplicate.
    seenKeys.add(`${issue.code}|${issue.deliveryId}|${issue.sequence}`);
  }
  issues.push(issue);
}

function mapCommonPlayerIssueToReconIssue(
  issue: CommonPlayerScoringIssue
): ReconstructionIssue | null {
  if (issue.code === 'bowler-quota-exceeded-warning') {
    return null;
  }
  return {
    code: issue.code,
    deliveryId: issue.deliveryId ?? '',
    sequence: issue.sequence ?? 0,
    severity: issue.severity,
    message: issue.message,
  };
}

const BOWLER_CP_ERROR_CODES = new Set<ReconstructionIssueCode>([
  'bowler-not-eligible-on-side',
  'simultaneous-bat-and-bowl',
  'bowler-committed-to-unfinished-over',
  'sole-remaining-batter-requires-bowler-replacement',
  'bowler-bowled-previous-over',
  'bowler-team-quota-exceeded',
  'replacement-requires-explicit-selection',
  'missing-replacement-reason',
  'invalid-bowler-replacement-reason',
]);

const BATTER_CP_ERROR_CODES = new Set<ReconstructionIssueCode>([
  'batter-not-eligible-on-side',
  'pending-batter-not-eligible-on-side',
  'duplicate-crease-batter',
  'simultaneous-bat-and-bowl',
  'simultaneous-bat-and-field',
]);

interface ReplayCpDeliveryValidationResult {
  sideRes: DeliverySideResolution | null;
  hasBlockingError: boolean;
  hasBlockingBowlerError: boolean;
  hasBlockingBatterError: boolean;
  forcedReplacementCommitted: boolean;
}

function validateCommonPlayerDeliveryForReplay(params: {
  match?: Match;
  matchValid: boolean;
  cpEnabled: boolean;
  membershipCanReplaySafely: boolean;
  meta: InningsStateMeta;
  config: MatchConfig;
  effectiveConfig: EffectiveMatchConfig;
  event: DeliveryEvent;
  isRetirementOnly: boolean;
  deliveryCountBefore: number;
  enteringStrikerId: string | null;
  enteringNonStrikerId: string | null;
  enteringBowlerId: string | null;
  facingStriker: string | null;
  facingNonStriker: string | null;
  candidateBowlerId: string;
  wasAwaitingNewBowler: boolean;
  lastOverBowlerId: string | null;
  legalBalls: number;
  bpo: number;
  currentOverInProgress: boolean;
  outPlayers: ReadonlySet<string>;
  retiredHurtPlayers: ReadonlySet<string>;
  validatedPriorForQuota: readonly DeliveryEvent[];
  issues: ReconstructionIssue[];
  seenIssueKeys: Set<string>;
  seenMembershipIssueKeys: Set<string>;
}): ReplayCpDeliveryValidationResult {
  const {
    match,
    matchValid,
    cpEnabled,
    membershipCanReplaySafely,
    meta,
    config,
    effectiveConfig,
    event,
    isRetirementOnly,
    deliveryCountBefore,
    enteringBowlerId,
    facingStriker,
    facingNonStriker,
    candidateBowlerId,
    wasAwaitingNewBowler,
    lastOverBowlerId,
    legalBalls,
    bpo,
    currentOverInProgress,
    outPlayers,
    retiredHurtPlayers,
    validatedPriorForQuota,
    issues,
    seenIssueKeys,
    seenMembershipIssueKeys,
  } = params;

  let hasBlockingError = false;
  let hasBlockingBowlerError = false;
  let hasBlockingBatterError = false;
  let forcedReplacementCommitted = false;

  const sideRes: DeliverySideResolution | null =
    match && matchValid ? resolveDeliverySidesSafely(match, event) : null;

  if (match && matchValid && sideRes && !sideRes.valid) {
    hasBlockingError = true;
    pushUniqueReconIssue(issues, seenIssueKeys, {
      code: sideRes.errorCode,
      deliveryId: event.id,
      sequence: event.sequence,
      severity: 'error',
      message: sideRes.message,
    });
  } else if (!match) {
    const structural = validateStructuralExplicitSides(event);
    if (!structural.valid) {
      hasBlockingError = true;
      pushUniqueReconIssue(issues, seenIssueKeys, {
        code: structural.errorCode,
        deliveryId: event.id,
        sequence: event.sequence,
        severity: 'error',
        message: structural.message,
      });
    }
  }

  if (
    event.bowlerReplacementReason !== undefined &&
    (typeof event.bowlerReplacementReason !== 'string' ||
      !VALID_BOWLER_REPLACEMENT_REASONS.has(event.bowlerReplacementReason))
  ) {
    hasBlockingError = true;
    hasBlockingBowlerError = true;
    pushUniqueReconIssue(
      issues,
      seenIssueKeys,
      {
        code: 'invalid-bowler-replacement-reason',
        deliveryId: event.id,
        sequence: event.sequence,
        severity: 'error',
        message: `Delivery "${event.id}" has an invalid bowlerReplacementReason "${String(
          event.bowlerReplacementReason
        )}".`,
      },
      candidateBowlerId || event.bowlerId || undefined
    );
  }

  if (match && matchValid && cpEnabled && membershipCanReplaySafely) {
    const snapshot = getMembershipStateAtDeliveryCount(match, deliveryCountBefore);
    for (const mIssue of snapshot.issues) {
      const mKey = `${mIssue.eventId}:${mIssue.code}`;
      if (seenMembershipIssueKeys.has(mKey)) continue;
      seenMembershipIssueKeys.add(mKey);
      if (mIssue.severity === 'error') {
        hasBlockingError = true;
      }
      pushUniqueReconIssue(
        issues,
        seenIssueKeys,
        {
          code: 'membership-history-error',
          deliveryId: event.id,
          sequence: event.sequence,
          severity: mIssue.severity,
          message: mIssue.message,
        },
        mIssue.playerId,
        mIssue.sideId
      );
    }

    if (sideRes && sideRes.valid) {
      const effCandidateStriker = facingStriker || '';
      const effCandidateNonStriker = facingNonStriker || '';
      const effCandidateBowler = !isRetirementOnly ? candidateBowlerId : '';

      const isMidOverReplacement = Boolean(
        !isRetirementOnly &&
          !wasAwaitingNewBowler &&
          enteringBowlerId &&
          event.bowlerId &&
          event.bowlerId !== enteringBowlerId
      );
      const hasValidForcedReason = Boolean(
        event.bowlerReplacementReason &&
          FORCED_BOWLER_REPLACEMENT_REASONS.has(event.bowlerReplacementReason)
      );
      const enteringBowlerEnteredBatting = Boolean(
        enteringBowlerId &&
          (effCandidateStriker === enteringBowlerId ||
            effCandidateNonStriker === enteringBowlerId)
      );

      if (
        isMidOverReplacement &&
        enteringBowlerEnteredBatting &&
        event.manualBowler === true &&
        !hasValidForcedReason
      ) {
        hasBlockingError = true;
        hasBlockingBowlerError = true;
        pushUniqueReconIssue(
          issues,
          seenIssueKeys,
          {
            code: 'missing-replacement-reason',
            deliveryId: event.id,
            sequence: event.sequence,
            severity: 'error',
            message:
              'Forced mid-over bowler replacement requires a valid bowlerReplacementReason (sole-remaining-batter, injury, or unable-to-continue).',
          },
          effCandidateBowler || undefined,
          sideRes.bowlingSideId
        );
      }

      const isPendingManualBatter = Boolean(
        event.manualIncomingBatterId &&
          event.manualIncomingBatterId !== effCandidateStriker &&
          event.manualIncomingBatterId !== effCandidateNonStriker
      );
      const pendingIncomingBatterId =
        event.wicket?.nextBatterId ||
        (isPendingManualBatter ? event.manualIncomingBatterId : undefined);

      const battingEligibleIds =
        sideRes.battingSideId === match.sideA.id
          ? snapshot.sideA.eligibleIds
          : snapshot.sideB.eligibleIds;
      const excludedForRemaining = new Set<string>([...outPlayers]);
      if (!effectiveConfig.allowRetiredHurtReturn) {
        for (const rh of retiredHurtPlayers) excludedForRemaining.add(rh);
      }
      if (effCandidateStriker) excludedForRemaining.add(effCandidateStriker);
      if (effCandidateNonStriker) excludedForRemaining.add(effCandidateNonStriker);
      if (event.wicket?.dismissedPlayerId) {
        excludedForRemaining.add(event.wicket.dismissedPlayerId);
      }
      const remainingEligibleBatters = battingEligibleIds.filter(
        (id) => !excludedForRemaining.has(id)
      );

      const isValidSoleRemainingHandover = Boolean(
        isMidOverReplacement &&
          event.manualBowler === true &&
          effCandidateBowler !== enteringBowlerId &&
          event.bowlerReplacementReason === 'sole-remaining-batter' &&
          remainingEligibleBatters.length === 0
      );
      forcedReplacementCommitted = Boolean(
        isMidOverReplacement &&
          event.manualBowler === true &&
          effCandidateBowler !== enteringBowlerId &&
          (enteringBowlerEnteredBatting
            ? isValidSoleRemainingHandover
            : hasValidForcedReason)
      );
      const isOverEndingOnThisBall =
        !isRetirementOnly && isLegalDelivery(event, config) && (legalBalls + 1) % bpo === 0;
      const currentUnfinishedOverBowlerId =
        forcedReplacementCommitted || isOverEndingOnThisBall
          ? null
          : !isRetirementOnly && pendingIncomingBatterId && effCandidateBowler
            ? effCandidateBowler
            : !wasAwaitingNewBowler && currentOverInProgress && enteringBowlerId
              ? enteringBowlerId
              : null;

      if (!isRetirementOnly) {
        const bowlerLegalBallsForSide = effCandidateBowler
          ? getBowlerLegalBallsForSide(
              match,
              validatedPriorForQuota,
              effCandidateBowler,
              sideRes.bowlingSideId,
              isLegalDelivery
            )
          : 0;
        const isNewOver = wasAwaitingNewBowler && legalBalls > 0;
        const eligResult = validateCommonPlayerDeliveryEligibility({
          match,
          inningsNumber: meta.inningsNumber,
          deliveryCountBefore,
          battingSideId: event.battingSideId,
          bowlingSideId: event.bowlingSideId,
          strikerId: effCandidateStriker,
          nonStrikerId: effCandidateNonStriker || undefined,
          pendingIncomingBatterId: pendingIncomingBatterId || undefined,
          bowlerId: effCandidateBowler,
          fielderId: event.wicket?.fielderId || undefined,
          isNewOver,
          isMidOverReplacement,
          explicitlySelectedByScorer: event.manualBowler === true,
          lastOverBowlerIdForSide: isNewOver || isMidOverReplacement ? lastOverBowlerId : null,
          bowlerLegalBallsForSide,
          currentUnfinishedOverBowlerId,
          remainingEligibleBatters,
          bowlerReplacementReason: event.bowlerReplacementReason,
        });
        for (const eligIssue of eligResult.issues) {
          hasBlockingError = true;
          if (BOWLER_CP_ERROR_CODES.has(eligIssue.code)) {
            hasBlockingBowlerError = true;
          }
          if (BATTER_CP_ERROR_CODES.has(eligIssue.code)) {
            hasBlockingBatterError = true;
          }
          pushUniqueReconIssue(
            issues,
            seenIssueKeys,
            {
              code: eligIssue.code,
              deliveryId: event.id,
              sequence: event.sequence,
              severity: 'error',
              message: eligIssue.message,
            },
            eligIssue.playerId,
            eligIssue.sideId
          );
        }
      } else {
        const battingEligibleSet = new Set(battingEligibleIds);
        if (effCandidateStriker && !battingEligibleSet.has(effCandidateStriker)) {
          hasBlockingError = true;
          hasBlockingBatterError = true;
          pushUniqueReconIssue(
            issues,
            seenIssueKeys,
            {
              code: 'batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              severity: 'error',
              message: `Striker "${effCandidateStriker}" is not eligible for batting side "${sideRes.battingSideId}".`,
            },
            effCandidateStriker,
            sideRes.battingSideId
          );
        }
        if (effCandidateNonStriker && !battingEligibleSet.has(effCandidateNonStriker)) {
          hasBlockingError = true;
          hasBlockingBatterError = true;
          pushUniqueReconIssue(
            issues,
            seenIssueKeys,
            {
              code: 'batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              severity: 'error',
              message: `Non-striker "${effCandidateNonStriker}" is not eligible for batting side "${sideRes.battingSideId}".`,
            },
            effCandidateNonStriker,
            sideRes.battingSideId
          );
        }
        if (pendingIncomingBatterId && !battingEligibleSet.has(pendingIncomingBatterId)) {
          hasBlockingError = true;
          hasBlockingBatterError = true;
          pushUniqueReconIssue(
            issues,
            seenIssueKeys,
            {
              code: 'pending-batter-not-eligible-on-side',
              deliveryId: event.id,
              sequence: event.sequence,
              severity: 'error',
              message: `Pending incoming batter "${pendingIncomingBatterId}" is not eligible for batting side "${sideRes.battingSideId}".`,
            },
            pendingIncomingBatterId,
            sideRes.battingSideId
          );
        }
        if (
          pendingIncomingBatterId &&
          currentUnfinishedOverBowlerId &&
          pendingIncomingBatterId === currentUnfinishedOverBowlerId
        ) {
          hasBlockingError = true;
          hasBlockingBowlerError = true;
          const isSoleRemaining =
            remainingEligibleBatters.length === 1 &&
            remainingEligibleBatters[0] === pendingIncomingBatterId;
          pushUniqueReconIssue(
            issues,
            seenIssueKeys,
            {
              code: isSoleRemaining
                ? 'sole-remaining-batter-requires-bowler-replacement'
                : 'bowler-committed-to-unfinished-over',
              deliveryId: event.id,
              sequence: event.sequence,
              severity: 'error',
              message: isSoleRemaining
                ? `Player "${pendingIncomingBatterId}" is the sole remaining eligible batter and is committed to an unfinished over; an explicit replacement bowler must be selected first.`
                : `Player "${pendingIncomingBatterId}" is committed to an unfinished over and cannot enter batting until an explicit replacement bowler is selected.`,
            },
            pendingIncomingBatterId,
            sideRes.bowlingSideId
          );
        }
      }
    }
  }

  return {
    sideRes,
    hasBlockingError,
    hasBlockingBowlerError,
    hasBlockingBatterError,
    forcedReplacementCommitted,
  };
}

function captureBaselineSnapshots(
  meta: InningsStateMeta,
  sortedOldEvents: DeliveryEvent[],
  battingSide: MatchSide,
  config: MatchConfig,
  target: number | undefined,
  externalPenaltyRuns: number,
  match?: Match
): Map<string, BaselineSnapshot> {
  const snapshots = new Map<string, BaselineSnapshot>();
  const bpo = Math.max(1, config.ballsPerOver);
  const safeBattingPlayerIds = Array.isArray(battingSide?.playerIds) ? battingSide.playerIds : [];
  const uniqueBaselineBattingCount = Array.from(new Set(safeBattingPlayerIds)).length;
  const maxWickets = match && isValidMatchForReplay(match)
    ? resolveFrozenMaxWickets(match, meta.inningsNumber, uniqueBaselineBattingCount)
    : getMaxWickets(config, uniqueBaselineBattingCount);

  let strikerId: string | null = meta.openerStrikerId || null;
  let nonStrikerId: string | null = meta.openerNonStrikerId || null;
  let currentBowlerId: string | null = meta.openingBowlerId || null;
  let awaitingNewBowler = false;
  let awaitingNewBatter = false;
  let nextBallIsFreeHit = false;
  const outPlayers = new Set<string>();
  const retiredHurtPlayers = new Set<string>();
  let legalBalls = 0;
  let wickets = 0;
  let totalRuns = externalPenaltyRuns;
  void maxWickets;
  void totalRuns;

  for (const event of sortedOldEvents) {
    const isRetirementOnly = isNonDeliveryMatchEvent(event);
    const enteringStriker = strikerId;
    const enteringNonStriker = nonStrikerId;
    const enteringBowler = currentBowlerId;

    const legacyManualSwap = Boolean(
      event.swapStrikeBefore === undefined &&
        event.strikerId &&
        event.nonStrikerId &&
        enteringStriker &&
        enteringNonStriker &&
        event.strikerId === enteringNonStriker &&
        event.nonStrikerId === enteringStriker
    );
    const legacyMidOverBowlerChange = Boolean(
      !isRetirementOnly &&
        !awaitingNewBowler &&
        event.bowlerId &&
        enteringBowler &&
        event.bowlerId !== enteringBowler
    );

    let legacyIncomingBatter: string | undefined;
    if (awaitingNewBatter) {
      const survivor = enteringStriker || enteringNonStriker || null;
      const candidates = [event.strikerId, event.nonStrikerId].filter(
        (id): id is string =>
          Boolean(id) && id !== survivor && !outPlayers.has(id)
      );
      if (candidates.length > 0) {
        legacyIncomingBatter = candidates[0];
      }
    }

    snapshots.set(event.id, {
      enteringStriker,
      enteringNonStriker,
      enteringBowler,
      legacyIsOverStart: awaitingNewBowler,
      legacyAwaitingNewBatter: awaitingNewBatter,
      legacyManualSwap,
      legacyMidOverBowlerChange,
      legacyIncomingBatter,
    });

    // Advance state matching computeInnings
    if (event.strikerId && !outPlayers.has(event.strikerId)) {
      strikerId = event.strikerId;
      retiredHurtPlayers.delete(strikerId);
    }
    if (
      event.nonStrikerId &&
      event.nonStrikerId !== strikerId &&
      !outPlayers.has(event.nonStrikerId)
    ) {
      nonStrikerId = event.nonStrikerId;
      retiredHurtPlayers.delete(nonStrikerId);
    } else if (config.lastManBatting && !event.nonStrikerId) {
      nonStrikerId = null;
    }

    if (event.swapStrikeBefore === true && strikerId && nonStrikerId) {
      const tmp = strikerId;
      strikerId = nonStrikerId;
      nonStrikerId = tmp;
    }

    if (!isRetirementOnly && event.bowlerId) {
      currentBowlerId = event.bowlerId;
      awaitingNewBowler = false;
    }
    awaitingNewBatter = false;

    const legal = isLegalDelivery(event, config);
    totalRuns += getDeliveryRuns(event, config).totalRuns;
    if (legal) legalBalls += 1;

    const wasFreeHit = nextBallIsFreeHit;
    const isIllegalOrMatchEvent =
      isRetirementOnly || event.extraType === 'wide' || event.extraType === 'no-ball';
    if (config.freeHitOnNoBall) {
      if (event.extraType === 'no-ball') nextBallIsFreeHit = true;
      else if (!isIllegalOrMatchEvent) nextBallIsFreeHit = false;
    } else {
      nextBallIsFreeHit = false;
    }

    const isDisallowed = Boolean(
      event.wicket &&
        wasFreeHit &&
        !isRetirementOnly &&
        !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
    );
    const effectiveWicket = isDisallowed ? undefined : event.wicket;

    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      if (effectiveWicket.dismissalType === 'retired-hurt') {
        retiredHurtPlayers.add(dismissedId);
      } else {
        wickets += 1;
        outPlayers.add(dismissedId);
        retiredHurtPlayers.delete(dismissedId);
      }

      const isStrikerOut = dismissedId === strikerId;
      const isNonStrikerOut = dismissedId === nonStrikerId;
      const isRunOutCrossed =
        effectiveWicket.dismissalType === 'run-out' && Boolean(effectiveWicket.crossed);
      const rawNext = effectiveWicket.nextBatterId || null;
      const incomingId = rawNext && !outPlayers.has(rawNext) ? rawNext : null;

      if (isRunOutCrossed) {
        const survivor = isStrikerOut ? nonStrikerId : strikerId;
        if (incomingId) {
          retiredHurtPlayers.delete(incomingId);
          if (isStrikerOut) {
            strikerId = survivor;
            nonStrikerId = incomingId;
          } else {
            nonStrikerId = survivor;
            strikerId = incomingId;
          }
        } else if (isStrikerOut) {
          strikerId = survivor;
          nonStrikerId = null;
          awaitingNewBatter = true;
        } else {
          nonStrikerId = survivor;
          strikerId = null;
          awaitingNewBatter = true;
        }
      } else if (incomingId) {
        retiredHurtPlayers.delete(incomingId);
        if (isStrikerOut) strikerId = incomingId;
        else if (isNonStrikerOut) nonStrikerId = incomingId;
      } else if (isStrikerOut) {
        strikerId = null;
        awaitingNewBatter = true;
      } else if (isNonStrikerOut) {
        nonStrikerId = null;
        awaitingNewBatter = true;
      }
    } else if (getDeliveryStrikeRotation(event).shouldSwap && strikerId && nonStrikerId) {
      const tmp = strikerId;
      strikerId = nonStrikerId;
      nonStrikerId = tmp;
    }

    if (legal && legalBalls % bpo === 0) {
      awaitingNewBowler = true;
      if (strikerId && nonStrikerId) {
        const tmp = strikerId;
        strikerId = nonStrikerId;
        nonStrikerId = tmp;
      }
    }
  }

  void target;
  void wickets;
  return snapshots;
}

/**
 * Pure deterministic delivery reconstruction engine (F4-B1).
 * - Guarantees zero diffs and zero issues for untouched valid legacy innings.
 * - Preserves explicit durable intent flags (`swapStrikeBefore`, `manualBowler`, `manualIncomingBatter*`).
 * - Never silently guesses ambiguous legacy swaps, mid-over bowler changes, over-boundary shifts,
 *   orphaned incoming batters, or Free Hit invalidations.
 * - Hard-blocks edits/deletions that make Innings 1 incomplete while Innings 2 has deliveries.
 * - Strips derived `isFreeHit` from every returned event.
 */
export function reconstructInningsDeliveries(
  meta: InningsStateMeta,
  oldRawEvents: DeliveryEvent[],
  candidateRawEvents: DeliveryEvent[],
  battingSide: MatchSide,
  config: MatchConfig,
  options: ReconstructInningsOptions = {}
): ReconstructionResult {
  const issues: ReconstructionIssue[] = [];
  const seenIssueKeys = new Set<string>();
  const seenMembershipIssueKeys = new Set<string>();
  const reconstructedEvents: DeliveryEvent[] = [];
  const changedDeliveryIds: string[] = [];

  const effectiveConfig = getEffectiveMatchConfig(config);
  const matchValid = isValidMatchForReplay(options.match);
  if (options.match && !matchValid) {
    pushUniqueReconIssue(issues, seenIssueKeys, {
      code: 'invalid-baseline-snapshot',
      deliveryId: '',
      sequence: 0,
      severity: 'error',
      message: 'Match baseline context is malformed (expected valid sideA, sideB, and config).',
    });
  }
  const safeMatch = options.match && matchValid ? options.match : undefined;
  const cpEnabled = Boolean(safeMatch && isCommonPlayerEnabled(safeMatch));

  const membershipShape =
    safeMatch &&
    (cpEnabled ||
      (safeMatch.membershipHistory !== undefined && !Array.isArray(safeMatch.membershipHistory)))
      ? validateMembershipHistoryShape(safeMatch.membershipHistory)
      : { canReplaySafely: true, issues: [] as CommonPlayerScoringIssue[] };
  for (const shapeIssue of membershipShape.issues) {
    const mapped = mapCommonPlayerIssueToReconIssue(shapeIssue);
    if (!mapped) continue;
    pushUniqueReconIssue(issues, seenIssueKeys, mapped, shapeIssue.playerId, shapeIssue.sideId);
  }

  const safeBattingSide: MatchSide =
    isRecordObject(battingSide) && Array.isArray(battingSide.playerIds)
      ? battingSide
      : (() => {
          pushUniqueReconIssue(issues, seenIssueKeys, {
            code: 'invalid-baseline-snapshot',
            deliveryId: '',
            sequence: 0,
            severity: 'error',
            message: 'Batting side baseline snapshot is malformed (expected playerIds array).',
          });
          return {
            id: isRecordObject(battingSide) && typeof battingSide.id === 'string' ? battingSide.id : '',
            name: isRecordObject(battingSide) && typeof battingSide.name === 'string' ? battingSide.name : '',
            shortCode:
              isRecordObject(battingSide) && typeof battingSide.shortCode === 'string'
                ? battingSide.shortCode
                : '',
            accentColor:
              isRecordObject(battingSide) && typeof battingSide.accentColor === 'string'
                ? battingSide.accentColor
                : '',
            playerIds: [],
          };
        })();

  const bpo = Math.max(1, config.ballsPerOver);
  const maxLegalBalls = Math.max(1, config.oversPerInnings * bpo);
  const uniqueReconBattingCount = Array.from(new Set(safeBattingSide.playerIds)).length;
  const maxWickets = safeMatch
    ? resolveFrozenMaxWickets(safeMatch, meta.inningsNumber, uniqueReconBattingCount)
    : getMaxWickets(config, uniqueReconBattingCount);
  const safeExternalPenalties = Math.max(
    0,
    options.externalPenaltyRuns && Number.isFinite(options.externalPenaltyRuns)
      ? options.externalPenaltyRuns
      : 0
  );
  const playerNameMap = options.playerNameMap ?? {};
  const editedIds = options.explicitlyEditedIds ?? new Set<string>();

  const oldSorted = sanitizeDeliveryArrayForReplay(
    oldRawEvents,
    'Baseline',
    meta.inningsNumber,
    issues,
    seenIssueKeys
  );
  const candidateSorted = sanitizeDeliveryArrayForReplay(
    candidateRawEvents,
    'Candidate',
    meta.inningsNumber,
    issues,
    seenIssueKeys
  );

  // Derive prior-innings context BEFORE filtering old/candidate streams to `meta.inningsNumber` (H1).
  const safeOldArrayForPrior = Array.isArray(oldRawEvents)
    ? oldRawEvents.filter((entry): entry is DeliveryEvent => isRecordObject(entry))
    : [];
  const safePriorOptions: ComputeInningsCommonPlayerOptions | undefined =
    options.priorDeliveries !== undefined || options.allMatchDeliveries !== undefined
      ? {
          ...(Array.isArray(options.priorDeliveries)
            ? {
                priorDeliveries: options.priorDeliveries.filter((entry): entry is DeliveryEvent =>
                  isRecordObject(entry)
                ),
              }
            : {}),
          ...(Array.isArray(options.allMatchDeliveries)
            ? {
                allMatchDeliveries: options.allMatchDeliveries.filter(
                  (entry): entry is DeliveryEvent => isRecordObject(entry)
                ),
              }
            : {}),
        }
      : undefined;
  const priorInningsDeliveries =
    meta.inningsNumber > 1
      ? collectPriorInningsDeliveries(meta.inningsNumber, safeOldArrayForPrior, safePriorOptions)
      : [];
  if (
    meta.inningsNumber > 1 &&
    options.priorDeliveries !== undefined &&
    !Array.isArray(options.priorDeliveries)
  ) {
    pushUniqueReconIssue(issues, seenIssueKeys, {
      code: 'invalid-baseline-snapshot',
      deliveryId: '',
      sequence: 0,
      severity: 'error',
      message: 'Prior-innings delivery context is malformed (expected an array).',
    });
  }

  const validatedPriorDeliveries: DeliveryEvent[] = [];
  if (safeMatch && priorInningsDeliveries.length > 0) {
    for (const priorEv of priorInningsDeliveries) {
      const priorSideRes = resolveDeliverySidesSafely(safeMatch, priorEv);
      if (priorSideRes.valid) {
        validatedPriorDeliveries.push(priorEv);
      } else {
        pushUniqueReconIssue(issues, seenIssueKeys, {
          code: priorSideRes.errorCode,
          deliveryId: priorEv.id,
          sequence: priorEv.sequence,
          severity: 'error',
          message: priorSideRes.message,
        });
      }
    }
  }

  const reconComputeOptions: ComputeInningsCommonPlayerOptions | undefined =
    safeMatch || priorInningsDeliveries.length > 0
      ? {
          ...(safeMatch ? { match: safeMatch } : {}),
          ...(meta.inningsNumber > 1 ? { priorDeliveries: priorInningsDeliveries } : {}),
        }
      : undefined;

  const oldComputed = computeInnings(
    meta,
    oldSorted,
    safeBattingSide,
    config,
    playerNameMap,
    options.target,
    safeExternalPenalties,
    reconComputeOptions
  );

  const baselineById = captureBaselineSnapshots(
    meta,
    oldSorted,
    safeBattingSide,
    config,
    options.target,
    safeExternalPenalties,
    safeMatch
  );

  // Determine whether this is an untouched replay (for ambiguity gating)
  const hasStreamChange =
    oldSorted.length !== candidateSorted.length ||
    editedIds.size > 0 ||
    options.editedSequence !== undefined ||
    oldSorted.some((oldEv, i) => {
      const c = candidateSorted[i];
      if (!c || oldEv.id !== c.id || oldEv.sequence !== c.sequence) return true;
      return (
        oldEv.matchId !== c.matchId ||
        oldEv.batRuns !== c.batRuns ||
        oldEv.extraType !== c.extraType ||
        oldEv.extraRuns !== c.extraRuns ||
        oldEv.noBallExtraType !== c.noBallExtraType ||
        oldEv.noBallExtraRuns !== c.noBallExtraRuns ||
        oldEv.overthrowRuns !== c.overthrowRuns ||
        oldEv.overthrowIsBoundary !== c.overthrowIsBoundary ||
        oldEv.crossedBeforeThrow !== c.crossedBeforeThrow ||
        oldEv.penaltyRuns !== c.penaltyRuns ||
        oldEv.penaltyAwardedTo !== c.penaltyAwardedTo ||
        oldEv.swapStrikeBefore !== c.swapStrikeBefore ||
        oldEv.manualBowler !== c.manualBowler ||
        oldEv.manualIncomingBatterId !== c.manualIncomingBatterId ||
        oldEv.manualIncomingBatterEnd !== c.manualIncomingBatterEnd ||
        oldEv.battingSideId !== c.battingSideId ||
        oldEv.bowlingSideId !== c.bowlingSideId ||
        oldEv.bowlerReplacementReason !== c.bowlerReplacementReason ||
        oldEv.strikerId !== c.strikerId ||
        oldEv.nonStrikerId !== c.nonStrikerId ||
        oldEv.bowlerId !== c.bowlerId ||
        JSON.stringify(oldEv.wicket ?? null) !== JSON.stringify(c.wicket ?? null)
      );
    });

  let strikerId: string | null = meta.openerStrikerId || null;
  let nonStrikerId: string | null = meta.openerNonStrikerId || null;
  let currentBowlerId: string | null = meta.openingBowlerId || null;
  let lastOverBowlerId: string | null = null;
  let awaitingNewBowler = false;
  let awaitingNewBatter = false;
  let awaitingBatterEnd: 'striker' | 'non-striker' | undefined = undefined;
  let nextBallIsFreeHit = false;
  let legalBalls = 0;
  let wickets = 0;
  let totalRuns = safeExternalPenalties;
  const outPlayers = new Set<string>();
  const retiredHurtPlayers = new Set<string>();
  const bowlerLegalBalls = new Map<string, number>();
  const validatedCurrentInningsDeliveries: DeliveryEvent[] = [];
  let bowledCountSoFar = safeMatch
    ? countBowledDeliveries(priorInningsDeliveries, isNonDeliveryMatchEvent)
    : 0;
  const seenLegalOverNumbers = new Set<number>();

  for (const ev of candidateSorted) {
    const nextEv = stripDerivedFreeHit(ev);
    const isRetirementOnly = isNonDeliveryMatchEvent(nextEv);
    const deliveryCountBefore = bowledCountSoFar;
    const enteringStrikerId = strikerId;
    const enteringNonStrikerId = nonStrikerId;
    const enteringBowlerId = currentBowlerId;
    const wasAwaitingNewBowler: boolean = awaitingNewBowler;
    const currentOverInProgress = seenLegalOverNumbers.has(Math.floor(legalBalls / bpo) + 1);
    const base = baselineById.get(nextEv.id);
    const isEditedTarget =
      editedIds.has(nextEv.id) ||
      (options.editedSequence !== undefined && nextEv.sequence === options.editedSequence);
    const isAfterEdit =
      hasStreamChange &&
      (options.editedSequence === undefined ? !isEditedTarget : nextEv.sequence > options.editedSequence);

    const extrasValidation = validateDeliveryExtras(nextEv);
    if (!extrasValidation.valid) {
      pushUniqueReconIssue(issues, seenIssueKeys, {
        code: 'disallowed-rule-violation',
        deliveryId: nextEv.id,
        sequence: nextEv.sequence,
        severity: 'error',
        message: extrasValidation.error || 'Delivery violates scoring validation rules.',
      });
    }

    const isCompleteBeforeBall =
      (options.target !== undefined && totalRuns >= options.target) ||
      wickets >= maxWickets ||
      legalBalls >= maxLegalBalls;
    if (hasStreamChange && isCompleteBeforeBall) {
      pushUniqueReconIssue(issues, seenIssueKeys, {
        code: 'delivery-after-innings-complete',
        deliveryId: nextEv.id,
        sequence: nextEv.sequence,
        severity: 'confirm',
        message: `Ball #${nextEv.sequence} falls after the innings would already be complete.`,
        suggestedResolution: 'Review trailing deliveries before confirming.',
      });
    }

    const creaseShifted = base
      ? strikerId !== base.enteringStriker || nonStrikerId !== base.enteringNonStriker
      : false;

    let facingStriker = strikerId;
    let facingNonStriker = nonStrikerId;

    if (isEditedTarget || !hasStreamChange) {
      // Explicit edit target OR untouched legacy zero-diff replay: apply event's own valid IDs.
      if (nextEv.strikerId && !outPlayers.has(nextEv.strikerId)) {
        facingStriker = nextEv.strikerId;
        retiredHurtPlayers.delete(facingStriker);
      }
      if (
        nextEv.nonStrikerId &&
        nextEv.nonStrikerId !== facingStriker &&
        !outPlayers.has(nextEv.nonStrikerId)
      ) {
        facingNonStriker = nextEv.nonStrikerId;
        retiredHurtPlayers.delete(facingNonStriker);
      } else if (config.lastManBatting && !nextEv.nonStrikerId) {
        facingNonStriker = null;
      }

      if (nextEv.swapStrikeBefore === true && facingStriker && facingNonStriker) {
        const tmp = facingStriker;
        facingStriker = facingNonStriker;
        facingNonStriker = tmp;
      }

      if (!isRetirementOnly && nextEv.bowlerId) {
        currentBowlerId = nextEv.bowlerId;
        awaitingNewBowler = false;
      }
      awaitingNewBatter = false;
      awaitingBatterEnd = undefined;
    } else {
      // Downstream reconstruction after an edit or deletion
      if (awaitingNewBatter) {
        if (nextEv.manualIncomingBatterId) {
          if (outPlayers.has(nextEv.manualIncomingBatterId)) {
            issues.push({
              code: 'orphaned-incoming-batter',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Ball #${nextEv.sequence} assigns an incoming batter who is already dismissed.`,
              suggestedResolution: 'Select a valid available batter.',
            });
          } else {
            const end = nextEv.manualIncomingBatterEnd ?? awaitingBatterEnd ?? 'striker';
            if (end === 'non-striker') {
              nonStrikerId = nextEv.manualIncomingBatterId;
            } else {
              strikerId = nextEv.manualIncomingBatterId;
            }
            retiredHurtPlayers.delete(nextEv.manualIncomingBatterId);
            awaitingNewBatter = false;
            awaitingBatterEnd = undefined;
          }
        } else if (
          base?.legacyIncomingBatter &&
          !outPlayers.has(base.legacyIncomingBatter) &&
          base.legacyIncomingBatter !== strikerId &&
          base.legacyIncomingBatter !== nonStrikerId
        ) {
          const end = awaitingBatterEnd ?? 'striker';
          if (end === 'non-striker') nonStrikerId = base.legacyIncomingBatter;
          else strikerId = base.legacyIncomingBatter;
          retiredHurtPlayers.delete(base.legacyIncomingBatter);
          awaitingNewBatter = false;
          awaitingBatterEnd = undefined;
        } else {
          issues.push({
            code: 'missing-batter-or-bowler',
            deliveryId: nextEv.id,
            sequence: nextEv.sequence,
            severity: 'confirm',
            message: `Ball #${nextEv.sequence} needs an incoming batter selected after an earlier wicket/retirement.`,
            suggestedResolution: 'Choose the incoming batter before saving.',
          });
        }
      } else if (
        nextEv.manualIncomingBatterId &&
        nextEv.manualIncomingBatterId !== strikerId &&
        nextEv.manualIncomingBatterId !== nonStrikerId
      ) {
        issues.push({
          code: 'orphaned-incoming-batter',
          deliveryId: nextEv.id,
          sequence: nextEv.sequence,
          severity: 'confirm',
          message: `Ball #${nextEv.sequence} introduces an incoming batter, but no wicket vacancy exists anymore.`,
          suggestedResolution: 'Continue with the surviving batters or reassign explicitly.',
        });
      } else if (
        isAfterEdit &&
        base?.legacyIncomingBatter &&
        base.legacyIncomingBatter !== strikerId &&
        base.legacyIncomingBatter !== nonStrikerId
      ) {
        issues.push({
          code: 'orphaned-incoming-batter',
          deliveryId: nextEv.id,
          sequence: nextEv.sequence,
          severity: 'confirm',
          message: `Ball #${nextEv.sequence} previously brought in a new batter, but no vacancy exists after this edit.`,
          suggestedResolution: 'Continue with the surviving batters or confirm the lineup.',
        });
      }

      const preSwapStriker = strikerId;
      const preSwapNonStriker = nonStrikerId;

      if (nextEv.swapStrikeBefore === true) {
        // Store pre-swap ends so computeInnings applies swapStrikeBefore exactly once.
        facingStriker = nonStrikerId && strikerId ? nonStrikerId : strikerId;
        facingNonStriker = nonStrikerId && strikerId ? strikerId : nonStrikerId;
        nextEv.strikerId = preSwapStriker || '';
        nextEv.nonStrikerId = preSwapNonStriker || '';
      } else if (nextEv.swapStrikeBefore === false) {
        facingStriker = strikerId;
        facingNonStriker = nonStrikerId;
        nextEv.strikerId = facingStriker || '';
        nextEv.nonStrikerId = facingNonStriker || '';
      } else if (base?.legacyManualSwap) {
        facingStriker = nonStrikerId && strikerId ? nonStrikerId : strikerId;
        facingNonStriker = nonStrikerId && strikerId ? strikerId : nonStrikerId;
        nextEv.strikerId = facingStriker || '';
        nextEv.nonStrikerId = facingNonStriker || '';
        if (isAfterEdit && creaseShifted) {
          issues.push({
            code: 'ambiguous-legacy-swap',
            deliveryId: nextEv.id,
            sequence: nextEv.sequence,
            severity: 'confirm',
            message: `Ball #${nextEv.sequence} appears to have had a manual strike swap before the edit.`,
            suggestedResolution: 'Confirm whether to keep the manual swap on this delivery.',
          });
        }
      } else {
        facingStriker = strikerId;
        facingNonStriker = nonStrikerId;
        nextEv.strikerId = facingStriker || '';
        nextEv.nonStrikerId = facingNonStriker || '';
      }

      // Bowler reconstruction (never alter bowler state on pure retirement/timed-out events)
      if (!isRetirementOnly) {
        if (nextEv.manualBowler === true && nextEv.bowlerId) {
          if (isAfterEdit && base && awaitingNewBowler !== base.legacyIsOverStart) {
            issues.push({
              code: 'over-boundary-bowler-conflict',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Ball #${nextEv.sequence} shifted across an over boundary and has a manual bowler assignment.`,
              suggestedResolution: 'Confirm or update the bowler for this delivery.',
            });
          }
          if (awaitingNewBowler && lastOverBowlerId && nextEv.bowlerId === lastOverBowlerId) {
            issues.push({
              code: 'bowler-consecutive-overs',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'warning',
              message: `Bowler would bowl consecutive overs at ball #${nextEv.sequence}.`,
            });
          }
          currentBowlerId = nextEv.bowlerId;
          awaitingNewBowler = false;
        } else if (base?.legacyMidOverBowlerChange && nextEv.bowlerId) {
          if (isAfterEdit && awaitingNewBowler !== base.legacyIsOverStart) {
            issues.push({
              code: 'over-boundary-bowler-conflict',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Legacy mid-over bowler change at ball #${nextEv.sequence} shifted across an over boundary.`,
              suggestedResolution: 'Confirm the bowler for this delivery.',
            });
          } else if (isAfterEdit && (creaseShifted || nextEv.bowlerId !== base.enteringBowler)) {
            issues.push({
              code: 'ambiguous-legacy-bowler-change',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Ball #${nextEv.sequence} contains a legacy mid-over bowler change.`,
              suggestedResolution: 'Confirm whether to retain this bowler change.',
            });
          }
          currentBowlerId = nextEv.bowlerId;
          awaitingNewBowler = false;
        } else if (awaitingNewBowler) {
          if (nextEv.bowlerId && nextEv.bowlerId === lastOverBowlerId) {
            issues.push({
              code: 'over-boundary-bowler-conflict',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Ball #${nextEv.sequence} is now the first ball of a new over, assigned to the previous over's bowler.`,
              suggestedResolution: 'Select the new over bowler before saving.',
            });
            currentBowlerId = nextEv.bowlerId;
          } else if (base?.legacyIsOverStart && nextEv.bowlerId) {
            currentBowlerId = nextEv.bowlerId;
          } else if (nextEv.bowlerId) {
            currentBowlerId = nextEv.bowlerId;
          } else {
            issues.push({
              code: 'missing-batter-or-bowler',
              deliveryId: nextEv.id,
              sequence: nextEv.sequence,
              severity: 'confirm',
              message: `Ball #${nextEv.sequence} starts a new over without a selected bowler.`,
              suggestedResolution: 'Select the opening bowler for the new over.',
            });
          }
          awaitingNewBowler = false;
        } else {
          // Mid-over unflagged delivery continues the simulated bowler.
          nextEv.bowlerId = currentBowlerId || '';
        }
      }
    }

    // Per-delivery Common Player / explicit side attribution / membership / replacement / per-side quota validation.
    const candidateBowlerForValidation = !isRetirementOnly
      ? nextEv.bowlerId || currentBowlerId || enteringBowlerId || ''
      : '';
    const cpReplayCheck = validateCommonPlayerDeliveryForReplay({
      match: safeMatch,
      matchValid,
      cpEnabled,
      membershipCanReplaySafely: membershipShape.canReplaySafely,
      meta,
      config,
      effectiveConfig,
      event: nextEv,
      isRetirementOnly,
      deliveryCountBefore,
      enteringStrikerId,
      enteringNonStrikerId,
      enteringBowlerId,
      facingStriker,
      facingNonStriker,
      candidateBowlerId: candidateBowlerForValidation,
      wasAwaitingNewBowler,
      lastOverBowlerId,
      legalBalls,
      bpo,
      currentOverInProgress,
      outPlayers,
      retiredHurtPlayers,
      validatedPriorForQuota: [...validatedPriorDeliveries, ...validatedCurrentInningsDeliveries],
      issues,
      seenIssueKeys,
      seenMembershipIssueKeys,
    });

    // Do not allow an invalid edited bowler/batter to propagate as valid into subsequent deliveries.
    if (cpReplayCheck.hasBlockingBowlerError && !isRetirementOnly) {
      currentBowlerId = enteringBowlerId;
      awaitingNewBowler = wasAwaitingNewBowler;
    }

    // Legacy warning-only quota tracking for non-CP matches (keyed per bowling side when known).
    if (
      !cpEnabled &&
      !isRetirementOnly &&
      isLegalDelivery(nextEv, config) &&
      currentBowlerId &&
      config.maxOversPerBowler !== undefined
    ) {
      const legacyQuotaKey =
        cpReplayCheck.sideRes && cpReplayCheck.sideRes.valid
          ? `${cpReplayCheck.sideRes.bowlingSideId}:${currentBowlerId}`
          : currentBowlerId;
      const nextCount = (bowlerLegalBalls.get(legacyQuotaKey) || 0) + 1;
      if (hasStreamChange && nextCount > config.maxOversPerBowler * bpo) {
        pushUniqueReconIssue(
          issues,
          seenIssueKeys,
          {
            code: 'bowler-max-overs-exceeded',
            deliveryId: nextEv.id,
            sequence: nextEv.sequence,
            severity: 'warning',
            message: `Bowler exceeds maxOversPerBowler (${config.maxOversPerBowler}) at ball #${nextEv.sequence}.`,
          },
          currentBowlerId,
          cpReplayCheck.sideRes && cpReplayCheck.sideRes.valid
            ? cpReplayCheck.sideRes.bowlingSideId
            : undefined
        );
      }
      bowlerLegalBalls.set(legacyQuotaKey, nextCount);
    }

    // Track ONLY verified valid-attribution deliveries for subsequent per-side quota calculations.
    if (safeMatch && cpReplayCheck.sideRes && cpReplayCheck.sideRes.valid) {
      validatedCurrentInningsDeliveries.push(nextEv);
    }

    // Track Free Hit & wicket consistency
    const wasFreeHit = nextBallIsFreeHit;
    const isIllegalOrMatchEvent =
      isRetirementOnly || nextEv.extraType === 'wide' || nextEv.extraType === 'no-ball';
    if (config.freeHitOnNoBall) {
      if (nextEv.extraType === 'no-ball') nextBallIsFreeHit = true;
      else if (!isIllegalOrMatchEvent) nextBallIsFreeHit = false;
    } else {
      nextBallIsFreeHit = false;
    }

    const isWicketDisallowedOnFreeHit = Boolean(
      nextEv.wicket &&
        wasFreeHit &&
        !isRetirementOnly &&
        !isDismissalAllowedOnFreeHit(nextEv.wicket.dismissalType)
    );
    if (hasStreamChange && isWicketDisallowedOnFreeHit) {
      issues.push({
        code: 'free-hit-invalidates-downstream-wicket',
        deliveryId: nextEv.id,
        sequence: nextEv.sequence,
        severity: 'confirm',
        message: `Ball #${nextEv.sequence} is now a Free Hit, which invalidates its recorded ${DISMISSAL_LABELS[nextEv.wicket!.dismissalType]} dismissal.`,
        suggestedResolution: 'Review or edit the downstream wicket before saving.',
      });
    }

    const effectiveWicket = isWicketDisallowedOnFreeHit ? undefined : nextEv.wicket;
    if (nextEv.wicket && hasStreamChange) {
      const dismissedId = nextEv.wicket.dismissedPlayerId;
      if (
        !dismissedId ||
        outPlayers.has(dismissedId) ||
        (dismissedId !== facingStriker && dismissedId !== facingNonStriker)
      ) {
        issues.push({
          code: 'dismissed-batter-reappears',
          deliveryId: nextEv.id,
          sequence: nextEv.sequence,
          severity: 'error',
          message: `Wicket on ball #${nextEv.sequence} references a batter who is not currently on the crease or is already out.`,
          suggestedResolution: 'Update the dismissed batter on this delivery before saving.',
        });
      }
      if (nextEv.wicket.nextBatterId && outPlayers.has(nextEv.wicket.nextBatterId)) {
        issues.push({
          code: 'orphaned-incoming-batter',
          deliveryId: nextEv.id,
          sequence: nextEv.sequence,
          severity: 'confirm',
          message: `Incoming batter on ball #${nextEv.sequence} is already dismissed.`,
          suggestedResolution: 'Choose a valid incoming batter.',
        });
      }
    }

    if (
      nextEv.strikerId !== ev.strikerId ||
      nextEv.nonStrikerId !== ev.nonStrikerId ||
      nextEv.bowlerId !== ev.bowlerId ||
      nextEv.battingSideId !== ev.battingSideId ||
      nextEv.bowlingSideId !== ev.bowlingSideId ||
      nextEv.bowlerReplacementReason !== ev.bowlerReplacementReason
    ) {
      changedDeliveryIds.push(nextEv.id);
    }
    reconstructedEvents.push(nextEv);

    // Advance crease/match state using facing batters (unless rejected by CP batter eligibility check).
    if (!cpReplayCheck.hasBlockingBatterError) {
      strikerId = facingStriker;
      nonStrikerId = facingNonStriker;
    }

    const legal = isLegalDelivery(nextEv, config);
    totalRuns += getDeliveryRuns(nextEv, config).totalRuns;
    if (!isRetirementOnly) {
      seenLegalOverNumbers.add(Math.floor(legalBalls / bpo) + 1);
      bowledCountSoFar += 1;
    }
    if (legal) legalBalls += 1;

    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      if (effectiveWicket.dismissalType === 'retired-hurt') {
        retiredHurtPlayers.add(dismissedId);
      } else {
        wickets += 1;
        outPlayers.add(dismissedId);
        retiredHurtPlayers.delete(dismissedId);
      }

      const isStrikerOut = dismissedId === strikerId;
      const isNonStrikerOut = dismissedId === nonStrikerId;
      const isRunOutCrossed =
        effectiveWicket.dismissalType === 'run-out' && Boolean(effectiveWicket.crossed);
      const rawNext = effectiveWicket.nextBatterId || null;
      const incomingId = rawNext && !outPlayers.has(rawNext) ? rawNext : null;

      if (isRunOutCrossed) {
        const survivor = isStrikerOut ? nonStrikerId : strikerId;
        if (incomingId) {
          retiredHurtPlayers.delete(incomingId);
          if (isStrikerOut) {
            strikerId = survivor;
            nonStrikerId = incomingId;
          } else {
            nonStrikerId = survivor;
            strikerId = incomingId;
          }
        } else if (isStrikerOut) {
          strikerId = survivor;
          nonStrikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'non-striker';
        } else {
          nonStrikerId = survivor;
          strikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'striker';
        }
      } else if (incomingId) {
        retiredHurtPlayers.delete(incomingId);
        if (isStrikerOut) strikerId = incomingId;
        else if (isNonStrikerOut) nonStrikerId = incomingId;
      } else if (isStrikerOut) {
        strikerId = null;
        awaitingNewBatter = true;
        awaitingBatterEnd = 'striker';
      } else if (isNonStrikerOut) {
        nonStrikerId = null;
        awaitingNewBatter = true;
        awaitingBatterEnd = 'non-striker';
      }
    } else if (getDeliveryStrikeRotation(nextEv).shouldSwap && strikerId && nonStrikerId) {
      const tmp = strikerId;
      strikerId = nonStrikerId;
      nonStrikerId = tmp;
    }

    if (legal && legalBalls % bpo === 0) {
      lastOverBowlerId = currentBowlerId;
      awaitingNewBowler = true;
      if (strikerId || nonStrikerId) {
        if (strikerId && nonStrikerId) {
          const tmp = strikerId;
          strikerId = nonStrikerId;
          nonStrikerId = tmp;
        }
        if (awaitingBatterEnd === 'striker') awaitingBatterEnd = 'non-striker';
        else if (awaitingBatterEnd === 'non-striker') awaitingBatterEnd = 'striker';
      }
    }
  }

  const computed = computeInnings(
    meta,
    reconstructedEvents,
    safeBattingSide,
    config,
    playerNameMap,
    options.target,
    safeExternalPenalties,
    reconComputeOptions
  );

  // Deterministically surface any blocking CP / attribution validation issues from computeInnings
  // inside recon.issues so callers inspecting recon.issues never miss them (no duplicate reporting).
  if (computed.validationIssues) {
    for (const vIssue of computed.validationIssues) {
      const mapped = mapCommonPlayerIssueToReconIssue(vIssue);
      if (!mapped) continue;
      pushUniqueReconIssue(issues, seenIssueKeys, mapped, vIssue.playerId, vIssue.sideId);
    }
  }

  // Hard-block edits/deletions making Innings 1 incomplete while Innings 2 already contains deliveries
  if (
    meta.inningsNumber === 1 &&
    (options.innings2DeliveryCount ?? 0) > 0 &&
    oldComputed.isComplete &&
    !computed.isComplete
  ) {
    pushUniqueReconIssue(issues, seenIssueKeys, {
      code: 'innings-1-incomplete-with-innings-2',
      deliveryId: '',
      sequence: options.editedSequence ?? 0,
      severity: 'error',
      message: `This change makes Innings 1 incomplete (${computed.oversDisplay}/${config.oversPerInnings} ov, ${computed.wickets} wkts) while Innings 2 already has ${options.innings2DeliveryCount} delivery record(s). Roll back Innings 2 first before making Innings 1 incomplete.`,
    });
  }

  const canAutoApply =
    !issues.some((i) => i.severity === 'error' || i.severity === 'confirm') &&
    !computed.hasBlockingValidationErrors;
  return {
    events: reconstructedEvents,
    changedDeliveryIds,
    computed,
    issues,
    canAutoApply,
  };
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
