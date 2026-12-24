import type {
  BowlerReplacementReason,
  ComputedDelivery,
  DeliveryEvent,
  DismissalType,
  ExtraType,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchStatus,
  OverSummary,
  WicketInfo,
} from '../types/cricket';
import {
  DEFAULT_DISMISSAL_RULES,
  DELIVERY_RUNS_MAX,
  DISMISSAL_LABELS,
  FREE_HIT_ALLOWED_DISMISSALS,
  NON_DELIVERY_MATCH_EVENTS,
  getEffectiveMatchConfig,
  isDismissalAllowedByRules,
  isDismissalAllowedOnBall,
  isDismissalAllowedOnFreeHit,
  isMatchRulesLocked,
  validateDeliveryExtras,
} from '../engine/scoring';

export const DISMISSAL_OPTIONS: DismissalType[] = [
  'caught',
  'bowled',
  'lbw',
  'run-out',
  'stumped',
  'caught-and-bowled',
  'hit-wicket',
  'retired-hurt',
  'retired-out',
  'obstructing-field',
  'timed-out',
];

/**
 * Technical safety ceiling for per-delivery bat runs, extra runs, and run-out completed runs.
 * Aligned with the existing backup validator (`src/utils/backup.ts`, 0..20) so saved deliveries
 * always pass backup/restore validation without imposing an artificial six-run cap.
 */
export const MAX_DELIVERY_RUNS = 20;

/** Maximum runs completed / overthrows accepted on a wicket delivery input. */
export const MAX_WICKET_RUNS = MAX_DELIVERY_RUNS;

/** Dismissals/events where the non-striker can legally be recorded as dismissed or retired. */
const NON_STRIKER_ALLOWED_DISMISSALS = new Set<DismissalType>([
  'run-out',
  'obstructing-field',
  'retired-hurt',
  'retired-out',
  'timed-out',
]);

/** Dismissals that support recording a fielder or wicket-keeper credit. */
const FIELDER_ALLOWED_DISMISSALS = new Set<DismissalType>([
  'caught',
  'stumped',
  'run-out',
]);

export interface WicketFormState {
  dismissalType: DismissalType;
  dismissedId: string;
  fielderId: string;
  wicketRuns: number;
  wicketExtraType: '' | ExtraType;
  wicketCrossed: boolean;
}

export interface WicketDeliveryPayload {
  batRuns: number;
  extraType?: ExtraType;
  extraRuns: number;
  wicket: WicketInfo;
}

export interface DeliveryDismissalDisplay {
  showActive: boolean;
  isDisallowedFreeHit: boolean;
  label: string | null;
}

export function canDismissNonStriker(dismissalType: DismissalType): boolean {
  return NON_STRIKER_ALLOWED_DISMISSALS.has(dismissalType);
}

export function supportsFielderSelection(dismissalType: DismissalType): boolean {
  return FIELDER_ALLOWED_DISMISSALS.has(dismissalType);
}

export function isNonDeliveryDismissal(dismissalType: DismissalType): boolean {
  return NON_DELIVERY_MATCH_EVENTS.has(dismissalType);
}

/**
 * Returns whether a dismissal type may be selected/submitted in the live Wicket sheet.
 * Delegates strictly to the Phase 1 engine exports so the whitelist is never duplicated.
 */
export function isDismissalSelectableOnFreeHit(
  dismissalType: DismissalType,
  isFreeHit: boolean
): boolean {
  if (!isFreeHit) return true;
  return (
    FREE_HIT_ALLOWED_DISMISSALS.has(dismissalType) &&
    isDismissalAllowedOnFreeHit(dismissalType)
  ) || NON_DELIVERY_MATCH_EVENTS.has(dismissalType);
}

export function getAvailableDismissalOptions(isFreeHit: boolean): DismissalType[] {
  return DISMISSAL_OPTIONS.filter((dt) => isDismissalSelectableOnFreeHit(dt, isFreeHit));
}

export function getDefaultDismissalType(isFreeHit: boolean): DismissalType {
  return isFreeHit ? 'run-out' : 'caught';
}

export function getFreeHitDisallowedMessage(dismissalType: DismissalType): string {
  return `${DISMISSAL_LABELS[dismissalType]} is not allowed on a Free Hit. Choose Run Out, Obstructing Field, or a retirement event.`;
}

export function validateDeliveryRunCount(
  raw: number,
  label: string,
  options?: { min?: number; max?: number }
): { ok: true; value: number } | { ok: false; error: string } {
  const min = options?.min ?? 0;
  const max = options?.max ?? MAX_DELIVERY_RUNS;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return { ok: false, error: `${label} must be a whole number.` };
  }
  if (raw < min || raw > max) {
    return { ok: false, error: `${label} must be between ${min} and ${max}.` };
  }
  return { ok: true, value: raw };
}

export function clampWicketRuns(raw: number | string, maxRuns = MAX_WICKET_RUNS): number {
  const numeric = typeof raw === 'string' ? Number(raw) : raw;
  if (!Number.isFinite(numeric)) return 0;
  const floored = Math.floor(numeric);
  if (floored < 0) return 0;
  return Math.min(floored, maxRuns);
}

/**
 * Normalizes dependent Wicket sheet fields when switching dismissal types so stale
 * run-out, fielder, or non-striker state never leaks into another dismissal type.
 */
export function normalizeWicketFormForDismissal(
  prev: WicketFormState,
  nextType: DismissalType,
  strikerId: string
): WicketFormState {
  const isRunOut = nextType === 'run-out';
  const keepFielder = supportsFielderSelection(nextType);
  const keepDismissed = canDismissNonStriker(nextType) && Boolean(prev.dismissedId);

  return {
    dismissalType: nextType,
    dismissedId: keepDismissed ? prev.dismissedId : strikerId,
    fielderId: keepFielder ? prev.fielderId : '',
    wicketRuns: isRunOut ? clampWicketRuns(prev.wicketRuns) : 0,
    wicketExtraType: isRunOut ? prev.wicketExtraType : '',
    wicketCrossed: isRunOut ? prev.wicketCrossed : false,
  };
}

/**
 * Validates Wicket sheet submission and produces the delivery payload to persist.
 * Preserves existing no-ball/wide/bye/leg-bye run-out semantics without changing
 * DeliveryEvent schema or scoring-engine calculations.
 */
export function buildWicketDeliveryPayload(
  form: WicketFormState,
  context: {
    isFreeHit: boolean;
    strikerId: string;
    nextBatterId?: string;
    config?: MatchConfig;
  }
): { ok: true; payload: WicketDeliveryPayload } | { ok: false; error: string } {
  const { dismissalType } = form;

  if (context.config && !isDismissalAllowedByRules(dismissalType, context.config)) {
    return {
      ok: false,
      error: `${DISMISSAL_LABELS[dismissalType]} is disabled by this match's rules.`,
    };
  }

  if (context.isFreeHit && !isDismissalSelectableOnFreeHit(dismissalType, true)) {
    return { ok: false, error: getFreeHitDisallowedMessage(dismissalType) };
  }

  const dismissedPlayerId = form.dismissedId || '';
  if (!dismissedPlayerId) {
    return { ok: false, error: 'Select the dismissed batter first.' };
  }

  if (
    !canDismissNonStriker(dismissalType) &&
    context.strikerId &&
    dismissedPlayerId !== context.strikerId
  ) {
    return {
      ok: false,
      error: `${DISMISSAL_LABELS[dismissalType]} can only dismiss the batter on strike.`,
    };
  }

  const isRunOut = dismissalType === 'run-out';
  let safeRuns = 0;
  if (isRunOut) {
    const validatedRuns = validateDeliveryRunCount(form.wicketRuns, 'Runs completed', {
      min: 0,
      max: MAX_WICKET_RUNS,
    });
    if (!validatedRuns.ok) {
      return validatedRuns;
    }
    safeRuns = validatedRuns.value;
  }
  const extraType: ExtraType | undefined =
    isRunOut && form.wicketExtraType ? form.wicketExtraType : undefined;

  const isExtraRunCarrier =
    extraType === 'wide' || extraType === 'bye' || extraType === 'leg-bye';

  const batRuns = isRunOut && !isExtraRunCarrier ? safeRuns : 0;
  const extraRuns = isRunOut && isExtraRunCarrier ? safeRuns : 0;

  return {
    ok: true,
    payload: {
      batRuns,
      extraType,
      extraRuns,
      wicket: {
        dismissalType,
        dismissedPlayerId,
        fielderId:
          supportsFielderSelection(dismissalType) && form.fielderId
            ? form.fielderId
            : undefined,
        crossed: isRunOut ? Boolean(form.wicketCrossed) : undefined,
        nextBatterId: context.nextBatterId || undefined,
      },
    },
  };
}

/**
 * Formats a delivery's dismissal label for ball-by-ball lists while suppressing active
 * wicket presentation for historical disallowed free-hit dismissals.
 */
export function getDeliveryDismissalDisplay(
  delivery: Pick<ComputedDelivery, 'event' | 'isWicketDisallowedOnFreeHit'>
): DeliveryDismissalDisplay {
  const w = delivery.event.wicket;
  if (!w) {
    return { showActive: false, isDisallowedFreeHit: false, label: null };
  }
  const baseLabel = DISMISSAL_LABELS[w.dismissalType];
  if (delivery.isWicketDisallowedOnFreeHit) {
    return {
      showActive: false,
      isDisallowedFreeHit: true,
      label: `${baseLabel} (not out — Free Hit)`,
    };
  }
  return {
    showActive: true,
    isDisallowedFreeHit: false,
    label: baseLabel,
  };
}

/**
 * Resolves unique bowler display names for an over summary, falling back to `bowlerId`
 * for legacy records without `bowlerIds`.
 */
export function getOverBowlerNames(
  over: Pick<OverSummary, 'bowlerId' | 'bowlerIds'>,
  resolveName: (id: string) => string
): string {
  const sourceIds =
    over.bowlerIds && over.bowlerIds.length > 0
      ? over.bowlerIds
      : over.bowlerId
      ? [over.bowlerId]
      : [];

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const names: string[] = [];

  for (const id of sourceIds) {
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const resolved = (resolveName(id) || '').trim() || 'Bowler';
    const key = resolved.toLowerCase();
    if (seenNames.has(key) && resolved !== 'Bowler') continue;
    if (resolved === 'Bowler' && names.includes('Bowler')) continue;
    seenNames.add(key);
    names.push(resolved);
  }

  return names.length > 0 ? names.join(' / ') : 'Bowler';
}

// ============================================================
// Phase 4B — Edit Ball Normalization, Safety & Sheet Gating
// ============================================================

export const MAX_EDIT_RUNS = MAX_DELIVERY_RUNS;

export type RecordDeliveryOutcome = 'saved' | 'blocked' | 'failed';

export function shouldCloseSheetAfterSave(outcome: RecordDeliveryOutcome): boolean {
  return outcome === 'saved';
}

export function isMatchWritable(status: MatchStatus): boolean {
  return status !== 'abandoned';
}

export function clampEditRuns(raw: number | string, maxRuns = MAX_EDIT_RUNS): number {
  return clampWicketRuns(raw, maxRuns);
}

const VALID_BOWLER_REPLACEMENT_REASONS = new Set<string>([
  'common-player-switch',
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
  'manual',
]);

/**
 * Strips computed/derived display properties (such as `isFreeHit`), rejects
 * empty/whitespace CP side strings, and normalizes zero/empty optional Phase 4C/4D
 * fields so persisted DeliveryEvent records stay compact and strictly pass backup validation.
 */
export function stripDerivedDeliveryFields(event: DeliveryEvent): DeliveryEvent {
  const { isFreeHit: _derivedFreeHit, ...raw } = event;
  const clean: DeliveryEvent = { ...raw };

  if (!clean.extraType) {
    delete clean.extraType;
  }
  if (!clean.noBallExtraRuns || clean.extraType !== 'no-ball') {
    delete clean.noBallExtraType;
    delete clean.noBallExtraRuns;
  }
  if (!clean.overthrowRuns) {
    delete clean.overthrowRuns;
    delete clean.overthrowIsBoundary;
    delete clean.crossedBeforeThrow;
  } else if (!clean.overthrowIsBoundary) {
    delete clean.overthrowIsBoundary;
    delete clean.crossedBeforeThrow;
  }
  if (!clean.penaltyRuns) {
    delete clean.penaltyRuns;
    delete clean.penaltyAwardedTo;
  }
  if (!clean.swapStrikeBefore) {
    delete clean.swapStrikeBefore;
  }
  if (!clean.manualBowler) {
    delete clean.manualBowler;
  }
  if (!clean.manualIncomingBatterId) {
    delete clean.manualIncomingBatterId;
    delete clean.manualIncomingBatterEnd;
  }
  if (typeof clean.battingSideId !== 'string' || clean.battingSideId.trim() === '') {
    delete clean.battingSideId;
  }
  if (typeof clean.bowlingSideId !== 'string' || clean.bowlingSideId.trim() === '') {
    delete clean.bowlingSideId;
  }
  if (
    typeof clean.bowlerReplacementReason !== 'string' ||
    !VALID_BOWLER_REPLACEMENT_REASONS.has(clean.bowlerReplacementReason)
  ) {
    delete clean.bowlerReplacementReason;
  }
  if (clean.wicket) {
    const w: WicketInfo = { ...clean.wicket };
    if (!supportsFielderSelection(w.dismissalType) || !w.fielderId) {
      delete w.fielderId;
    }
    if (w.dismissalType !== 'run-out') {
      delete w.crossed;
    } else {
      w.crossed = Boolean(w.crossed);
    }
    if (!w.nextBatterId) {
      delete w.nextBatterId;
    }
    clean.wicket = w;
  } else {
    delete clean.wicket;
  }

  return clean;
}

/**
 * Validates and normalizes an edited delivery event across runs, extras, no-ball
 * mutual exclusivity, MCC Law 19.8 overthrows, penalty runs, wicket fields, and
 * optional MatchConfig rules. Never silently discards invalid user input.
 */
export function normalizeEditedDelivery(
  event: DeliveryEvent,
  config?: MatchConfig
): { ok: true; event: DeliveryEvent } | { ok: false; error: string } {
  const { isFreeHit: _ignored, ...raw } = event;

  const batCheck = validateDeliveryRunCount(raw.batRuns, 'Bat runs', {
    min: 0,
    max: MAX_EDIT_RUNS,
  });
  if (!batCheck.ok) return batCheck;

  const extraCheck = validateDeliveryRunCount(raw.extraRuns, 'Extra runs', {
    min: 0,
    max: MAX_EDIT_RUNS,
  });
  if (!extraCheck.ok) return extraCheck;

  const extrasValidation = validateDeliveryExtras({
    batRuns: raw.batRuns,
    extraType: raw.extraType,
    extraRuns: raw.extraRuns,
    noBallExtraType: raw.noBallExtraType,
    noBallExtraRuns: raw.noBallExtraRuns,
    overthrowRuns: raw.overthrowRuns,
    overthrowIsBoundary: raw.overthrowIsBoundary,
    crossedBeforeThrow: raw.crossedBeforeThrow,
    penaltyRuns: raw.penaltyRuns,
    penaltyAwardedTo: raw.penaltyAwardedTo,
  });
  if (!extrasValidation.valid) {
    return { ok: false, error: extrasValidation.error || 'Invalid delivery extras.' };
  }

  if (config) {
    const effective = getEffectiveMatchConfig(config);
    if (raw.extraType && !isExtraAllowedByRules(raw.extraType, config)) {
      return {
        ok: false,
        error: `${raw.extraType.replace('-', ' ')} extras are disabled by this match's rules.`,
      };
    }
    if (raw.overthrowRuns && raw.overthrowRuns > 0 && !effective.allowOverthrows) {
      return { ok: false, error: 'Overthrows are disabled by this match’s rules.' };
    }
    if (raw.penaltyRuns && raw.penaltyRuns > 0 && !effective.allowPenaltyRuns) {
      return { ok: false, error: 'Penalty runs are disabled by this match’s rules.' };
    }
    if (raw.wicket && !isDismissalAllowedByRules(raw.wicket.dismissalType, config)) {
      return {
        ok: false,
        error: `${DISMISSAL_LABELS[raw.wicket.dismissalType]} is disabled by this match's rules.`,
      };
    }
  }

  if (raw.wicket) {
    if (!raw.wicket.dismissedPlayerId) {
      return { ok: false, error: 'Select the dismissed batter for this wicket.' };
    }
    if (
      !canDismissNonStriker(raw.wicket.dismissalType) &&
      raw.strikerId &&
      raw.wicket.dismissedPlayerId !== raw.strikerId
    ) {
      return {
        ok: false,
        error: `${DISMISSAL_LABELS[raw.wicket.dismissalType]} can only dismiss the batter on strike.`,
      };
    }
  }

  if (!raw.extraType && raw.extraRuns > 0) {
    return { ok: false, error: 'Extra runs cannot be recorded when Extra Type is None.' };
  }
  if (raw.extraType === 'wide' && raw.batRuns > 0) {
    return { ok: false, error: 'Bat runs cannot be recorded on a wide delivery.' };
  }
  if ((raw.extraType === 'bye' || raw.extraType === 'leg-bye') && raw.batRuns > 0) {
    const label = raw.extraType === 'bye' ? 'bye' : 'leg-bye';
    return { ok: false, error: `Bat runs cannot be recorded on a ${label} delivery.` };
  }
  if ((raw.extraType === 'bye' || raw.extraType === 'leg-bye') && raw.extraRuns < 1) {
    const label = raw.extraType === 'bye' ? 'Bye' : 'Leg-bye';
    return { ok: false, error: `${label} runs must be at least 1.` };
  }

  const clean = stripDerivedDeliveryFields(raw);
  return { ok: true, event: clean };
}

/**
 * Adjusts Edit Ball form state cleanly when changing `extraType` so invalid leftover
 * fields are cleared without discarding valid no-ball runs.
 */
export function applyEditExtraTypeChange(
  prev: DeliveryEvent,
  nextExtraType: ExtraType | undefined
): DeliveryEvent {
  const { isFreeHit: _ignored, ...base } = prev;
  if (!nextExtraType) {
    return {
      ...base,
      extraType: undefined,
      extraRuns: 0,
      noBallExtraType: undefined,
      noBallExtraRuns: undefined,
    };
  }
  if (nextExtraType === 'wide') {
    return {
      ...base,
      extraType: 'wide',
      batRuns: 0,
      noBallExtraType: undefined,
      noBallExtraRuns: undefined,
    };
  }
  if (nextExtraType === 'bye' || nextExtraType === 'leg-bye') {
    return {
      ...base,
      extraType: nextExtraType,
      batRuns: 0,
      extraRuns: base.extraRuns >= 1 ? base.extraRuns : 1,
      noBallExtraType: undefined,
      noBallExtraRuns: undefined,
    };
  }
  // No-ball: preserve whichever valid run field is already present without discarding it.
  return { ...base, extraType: 'no-ball' };
}

/**
 * Builds a live DeliveryEvent with explicit scorer intent metadata:
 * - When `isSwapped` is true, stores PRE-SWAP `strikerId` / `nonStrikerId` together
 *   with `swapStrikeBefore: true` so replay flips ends exactly once.
 * - Marks `manualBowler: true` when the scorer explicitly picked a bowler.
 * - Marks `manualIncomingBatterId` / `manualIncomingBatterEnd` when filling a vacancy.
 */
export function buildRecordedDeliveryEvent(params: {
  id: string;
  matchId: string;
  inningsNumber: 1 | 2;
  sequence: number;
  timestamp: number;
  effStrikerId: string;
  effNonStrikerId: string;
  effBowlerId: string;
  isSwapped: boolean;
  manualBowler: boolean;
  manualIncomingBatterId?: string;
  manualIncomingBatterEnd?: 'striker' | 'non-striker';
  batRuns: number;
  extraType?: ExtraType;
  extraRuns: number;
  wicket?: DeliveryEvent['wicket'];
  note?: string;
  battingSideId?: string;
  bowlingSideId?: string;
  bowlerReplacementReason?: BowlerReplacementReason;
}): DeliveryEvent {
  const canSwap = Boolean(params.isSwapped && params.effStrikerId && params.effNonStrikerId);
  const storedStrikerId = canSwap ? params.effNonStrikerId : params.effStrikerId;
  const storedNonStrikerId = canSwap ? params.effStrikerId : params.effNonStrikerId;

  const event: DeliveryEvent = {
    id: params.id,
    matchId: params.matchId,
    inningsNumber: params.inningsNumber,
    sequence: params.sequence,
    timestamp: params.timestamp,
    strikerId: storedStrikerId,
    nonStrikerId: storedNonStrikerId || '',
    bowlerId: params.effBowlerId,
    batRuns: params.batRuns,
    extraType: params.extraType,
    extraRuns: params.extraRuns,
    wicket: params.wicket,
    note: params.note,
  };

  if (canSwap) {
    event.swapStrikeBefore = true;
  }
  if (params.manualBowler) {
    event.manualBowler = true;
  }
  if (params.manualIncomingBatterId) {
    event.manualIncomingBatterId = params.manualIncomingBatterId;
    event.manualIncomingBatterEnd = params.manualIncomingBatterEnd || 'striker';
  }
  if (typeof params.battingSideId === 'string' && params.battingSideId.trim() !== '') {
    event.battingSideId = params.battingSideId;
  }
  if (typeof params.bowlingSideId === 'string' && params.bowlingSideId.trim() !== '') {
    event.bowlingSideId = params.bowlingSideId;
  }
  if (
    typeof params.bowlerReplacementReason === 'string' &&
    VALID_BOWLER_REPLACEMENT_REASONS.has(params.bowlerReplacementReason)
  ) {
    event.bowlerReplacementReason = params.bowlerReplacementReason;
  }
  return event;
}

export function getInitialInningsBreakSelection(
  battingPlayerIds: string[],
  bowlingPlayerIds: string[]
): { strikerId: string; nonStrikerId: string; bowlerId: string } {
  const strikerId = battingPlayerIds[0] || '';
  const nonStrikerId = battingPlayerIds.find((id) => id && id !== strikerId) || '';
  const bowlerId = bowlingPlayerIds[0] || '';
  return { strikerId, nonStrikerId, bowlerId };
}

// ============================================================
// Phase 4D — Declared Innings Reopen, Empty 2nd-Innings Rollback & Polish
// ============================================================

export function clearInningsDeclarationMeta(meta: InningsStateMeta): InningsStateMeta {
  const { declared: _declared, endedAt: _endedAt, ...rest } = meta;
  return rest;
}

export type ReopenDeclaredInningsResult =
  | { ok: true; match: Match }
  | { ok: false; reason: 'abandoned' | 'missing' | 'not-declared' };

export function buildReopenDeclaredInningsMatch(
  latest: Match,
  inningsNumber: 1 | 2,
  now = Date.now()
): ReopenDeclaredInningsResult {
  if (!isMatchWritable(latest.status)) {
    return { ok: false, reason: 'abandoned' };
  }
  const meta = latest.inningsMeta[inningsNumber];
  if (!meta) {
    return { ok: false, reason: 'missing' };
  }
  if (!meta.declared) {
    return { ok: false, reason: 'not-declared' };
  }

  return {
    ok: true,
    match: {
      ...latest,
      inningsMeta: {
        ...latest.inningsMeta,
        [inningsNumber]: clearInningsDeclarationMeta(meta),
      },
      result: inningsNumber === 2 ? undefined : latest.result,
      updatedAt: now,
    },
  };
}

export function canRollbackSecondInnings(
  match: Pick<Match, 'status' | 'inningsMeta'>,
  inn2DeliveryCount: number
): boolean {
  return (
    isMatchWritable(match.status) &&
    Boolean(match.inningsMeta[2]) &&
    inn2DeliveryCount === 0
  );
}

export interface SecondInningsDraftOpeners {
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
}

export type SecondInningsRollbackResult =
  | { ok: true; match: Match; removedOpeners: SecondInningsDraftOpeners }
  | { ok: false; reason: 'abandoned' | 'missing' | 'has-deliveries' };

export function buildSecondInningsRollbackResult(
  latest: Match,
  inn2DeliveryCount: number,
  now = Date.now()
): SecondInningsRollbackResult {
  if (!isMatchWritable(latest.status)) {
    return { ok: false, reason: 'abandoned' };
  }
  const meta2 = latest.inningsMeta[2];
  if (!meta2) {
    return { ok: false, reason: 'missing' };
  }
  if (inn2DeliveryCount > 0) {
    return { ok: false, reason: 'has-deliveries' };
  }

  const { 2: _removedInn2, ...remainingInningsMeta } = latest.inningsMeta;
  return {
    ok: true,
    match: {
      ...latest,
      inningsMeta: remainingInningsMeta,
      currentInningsNumber: 1,
      result: undefined,
      updatedAt: now,
    },
    removedOpeners: {
      strikerId: meta2.openerStrikerId || '',
      nonStrikerId: meta2.openerNonStrikerId || '',
      bowlerId: meta2.openingBowlerId || '',
    },
  };
}

/**
 * Clears informational `config.rulesLockedAt` when a match returns to zero recorded
 * deliveries while still live with no declarations or 2nd innings started.
 */
export function maybeClearRulesLockedAt(
  match: Match,
  remainingDeliveryCount: number
): Match {
  if (
    remainingDeliveryCount === 0 &&
    isMatchWritable(match.status) &&
    !match.inningsMeta[1]?.declared &&
    !match.inningsMeta[2] &&
    match.config.rulesLockedAt !== undefined
  ) {
    const { rulesLockedAt: _clearedLock, ...restConfig } = match.config;
    return {
      ...match,
      config: restConfig,
    };
  }
  return match;
}

/**
 * Returns unique batting-side player IDs who have not yet batted (F4-D7).
 */
export function getDeduplicatedDidNotBat(
  playerIds: string[],
  battingOrder: string[]
): string[] {
  const batted = new Set(battingOrder);
  const uniqueIds = Array.from(new Set(playerIds));
  return uniqueIds.filter((id) => Boolean(id) && !batted.has(id));
}

// ============================================================
// CP4 — Match Rules Validation, Dismissal Intersections & Locking
// ============================================================

export const DEFAULT_NEW_MATCH_NO_BALL_PENALTY = 0;
export const MAX_PLAYERS_PER_SIDE = 30;
export const MAX_OVERS_PER_INNINGS = 999;
export const MAX_BALLS_PER_OVER = 20;

export function getEffectiveAvailableDismissals(
  config: MatchConfig,
  isFreeHit: boolean
): DismissalType[] {
  return DISMISSAL_OPTIONS.filter((dt) => isDismissalAllowedOnBall(dt, config, isFreeHit));
}

export function getDefaultDismissalTypeForConfig(
  config: MatchConfig,
  isFreeHit: boolean
): DismissalType | null {
  const available = getEffectiveAvailableDismissals(config, isFreeHit);
  if (available.length === 0) return null;
  const preferred = getDefaultDismissalType(isFreeHit);
  return available.includes(preferred) ? preferred : available[0];
}

export function getMatchRulesLockReason(
  match: Pick<Match, 'status' | 'inningsMeta'>,
  deliveryCount: number
): string | null {
  if (!isMatchRulesLocked(match, deliveryCount)) return null;
  if (match.status === 'abandoned') {
    return 'Match is abandoned and read-only.';
  }
  if (match.status === 'completed') {
    return 'Match is completed. Rules cannot be changed.';
  }
  if (match.status === 'innings-break' || match.inningsMeta[1]?.declared) {
    return 'Rules are locked once the 1st innings has ended or been declared.';
  }
  if (match.inningsMeta[2] !== undefined) {
    return 'Rules are locked because the 2nd innings has been initialized. Return to innings break (if empty) to undo.';
  }
  return 'Rules are locked after the first recorded delivery. Undo all balls to unlock.';
}

export function validateMatchRulesConfig(
  config: MatchConfig
): { ok: true; config: MatchConfig } | { ok: false; error: string } {
  const oversCheck = validateDeliveryRunCount(config.oversPerInnings, 'Overs per innings', {
    min: 1,
    max: MAX_OVERS_PER_INNINGS,
  });
  if (!oversCheck.ok) return oversCheck;

  const bpoCheck = validateDeliveryRunCount(config.ballsPerOver, 'Balls per over', {
    min: 1,
    max: MAX_BALLS_PER_OVER,
  });
  if (!bpoCheck.ok) return bpoCheck;

  const playersCheck = validateDeliveryRunCount(config.playersPerSide, 'Players per side', {
    min: 1,
    max: MAX_PLAYERS_PER_SIDE,
  });
  if (!playersCheck.ok) return playersCheck;

  if (!config.lastManBatting && config.playersPerSide < 2) {
    return {
      ok: false,
      error: 'Players per side must be at least 2 unless Last Man Batting is enabled.',
    };
  }

  const wideCheck = validateDeliveryRunCount(config.widePenalty, 'Wide penalty', {
    min: 0,
    max: DELIVERY_RUNS_MAX,
  });
  if (!wideCheck.ok) return wideCheck;

  const nbCheck = validateDeliveryRunCount(config.noBallPenalty, 'No-ball penalty', {
    min: 0,
    max: DELIVERY_RUNS_MAX,
  });
  if (!nbCheck.ok) return nbCheck;

  if (config.maxOversPerBowler !== undefined) {
    const capCheck = validateDeliveryRunCount(config.maxOversPerBowler, 'Max overs per bowler', {
      min: 1,
      max: oversCheck.value,
    });
    if (!capCheck.ok) return capCheck;
  }

  if (config.maxWicketsOverride !== undefined) {
    const wkCheck = validateDeliveryRunCount(config.maxWicketsOverride, 'Max wickets override', {
      min: 1,
      max: playersCheck.value,
    });
    if (!wkCheck.ok) return wkCheck;
  }

  const effective = getEffectiveMatchConfig(config);
  const allowedDismissals = {
    bowled: Boolean(effective.allowedDismissals.bowled),
    caught: Boolean(effective.allowedDismissals.caught),
    lbw: Boolean(effective.allowedDismissals.lbw),
    'run-out': Boolean(effective.allowedDismissals['run-out']),
    stumped: Boolean(effective.allowedDismissals.stumped),
    'hit-wicket': Boolean(effective.allowedDismissals['hit-wicket']),
    'obstructing-field': Boolean(effective.allowedDismissals['obstructing-field']),
    'timed-out': Boolean(effective.allowedDismissals['timed-out']),
  };

  for (const key of Object.keys(DEFAULT_DISMISSAL_RULES) as Array<keyof typeof DEFAULT_DISMISSAL_RULES>) {
    if (
      config.allowedDismissals &&
      Object.prototype.hasOwnProperty.call(config.allowedDismissals, key) &&
      typeof config.allowedDismissals[key] !== 'boolean'
    ) {
      return { ok: false, error: `Dismissal rule "${key}" must be on or off.` };
    }
  }

  const clean: MatchConfig = {
    mode: config.mode,
    oversPerInnings: oversCheck.value,
    ballsPerOver: bpoCheck.value,
    playersPerSide: playersCheck.value,
    lastManBatting: Boolean(config.lastManBatting),
    widePenalty: wideCheck.value,
    noBallPenalty: nbCheck.value,
    reballWides: Boolean(config.reballWides),
    reballNoBalls: Boolean(config.reballNoBalls),
    freeHitOnNoBall: Boolean(config.freeHitOnNoBall),
    allowByes: Boolean(effective.allowByes),
    allowLegByes: Boolean(effective.allowLegByes),
    allowOverthrows: Boolean(effective.allowOverthrows),
    allowPenaltyRuns: Boolean(effective.allowPenaltyRuns),
    allowRetiredHurt: Boolean(effective.allowRetiredHurt),
    allowRetiredHurtReturn: Boolean(effective.allowRetiredHurt)
      ? Boolean(effective.allowRetiredHurtReturn)
      : false,
    allowRetiredOut: Boolean(effective.allowRetiredOut),
    allowDeclarations: Boolean(effective.allowDeclarations),
    allowAbandonment: Boolean(effective.allowAbandonment),
    allowedDismissals,
  };

  if (config.maxOversPerBowler !== undefined) {
    clean.maxOversPerBowler = config.maxOversPerBowler;
  }
  if (config.maxWicketsOverride !== undefined) {
    clean.maxWicketsOverride = config.maxWicketsOverride;
  }

  return { ok: true, config: clean };
}

export function isExtraAllowedByRules(extraType: ExtraType, config: MatchConfig): boolean {
  const effective = getEffectiveMatchConfig(config);
  if (extraType === 'bye') return effective.allowByes;
  if (extraType === 'leg-bye') return effective.allowLegByes;
  return true;
}

export function createDefaultMatchRulesConfig(mode: MatchConfig['mode']): MatchConfig {
  return {
    mode,
    oversPerInnings: 10,
    ballsPerOver: 6,
    playersPerSide: 11,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: DEFAULT_NEW_MATCH_NO_BALL_PENALTY,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    allowByes: true,
    allowLegByes: true,
    allowOverthrows: true,
    allowPenaltyRuns: true,
    allowRetiredHurt: true,
    allowRetiredHurtReturn: true,
    allowRetiredOut: true,
    allowDeclarations: true,
    allowAbandonment: true,
    allowedDismissals: { ...DEFAULT_DISMISSAL_RULES },
  };
}



