import type {
  ComputedDelivery,
  DeliveryEvent,
  DismissalType,
  ExtraType,
  MatchStatus,
  OverSummary,
  WicketInfo,
} from '../types/cricket';
import {
  DISMISSAL_LABELS,
  FREE_HIT_ALLOWED_DISMISSALS,
  NON_DELIVERY_MATCH_EVENTS,
  isDismissalAllowedOnFreeHit,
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
  }
): { ok: true; payload: WicketDeliveryPayload } | { ok: false; error: string } {
  const { dismissalType } = form;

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

/**
 * Strips computed/derived display properties (such as `isFreeHit`) before storing
 * a `DeliveryEvent` back into IndexedDB.
 */
export function stripDerivedDeliveryFields(event: DeliveryEvent): DeliveryEvent {
  const { isFreeHit: _derivedFreeHit, ...raw } = event;
  return raw;
}

/**
 * Validates and normalizes an edited delivery event without changing the documented
 * no-ball model or silently discarding valid runs.
 */
export function normalizeEditedDelivery(
  event: DeliveryEvent
): { ok: true; event: DeliveryEvent } | { ok: false; error: string } {
  const clean = stripDerivedDeliveryFields(event);

  const batCheck = validateDeliveryRunCount(clean.batRuns, 'Bat runs', {
    min: 0,
    max: MAX_EDIT_RUNS,
  });
  if (!batCheck.ok) return batCheck;

  const extraCheck = validateDeliveryRunCount(clean.extraRuns, 'Extra runs', {
    min: 0,
    max: MAX_EDIT_RUNS,
  });
  if (!extraCheck.ok) return extraCheck;

  switch (clean.extraType) {
    case undefined: {
      if (clean.extraRuns > 0) {
        return { ok: false, error: 'Extra runs must be 0 when Extra type is None.' };
      }
      return { ok: true, event: { ...clean, extraType: undefined, extraRuns: 0 } };
    }
    case 'wide': {
      if (clean.batRuns > 0) {
        return { ok: false, error: 'Bat runs must be 0 on a wide delivery.' };
      }
      return { ok: true, event: { ...clean, batRuns: 0 } };
    }
    case 'bye':
    case 'leg-bye': {
      if (clean.batRuns > 0) {
        return {
          ok: false,
          error: `Bat runs must be 0 on a ${clean.extraType.replace('-', ' ')} delivery.`,
        };
      }
      if (clean.extraRuns < 1) {
        return {
          ok: false,
          error: `A ${clean.extraType.replace('-', ' ')} must record at least 1 extra run.`,
        };
      }
      return { ok: true, event: { ...clean, batRuns: 0 } };
    }
    case 'no-ball': {
      if (clean.batRuns > 0 && clean.extraRuns > 0) {
        return {
          ok: false,
          error:
            'On a no-ball, enter either bat runs or running bye extra runs, not both at once.',
        };
      }
      return { ok: true, event: clean };
    }
  }
}

/**
 * Adjusts Edit Ball form state cleanly when changing `extraType` so invalid leftover
 * fields are cleared without discarding valid no-ball runs.
 */
export function applyEditExtraTypeChange(
  prev: DeliveryEvent,
  nextExtraType: ExtraType | undefined
): DeliveryEvent {
  const base = stripDerivedDeliveryFields(prev);
  if (!nextExtraType) {
    return { ...base, extraType: undefined, extraRuns: 0 };
  }
  if (nextExtraType === 'wide') {
    return { ...base, extraType: 'wide', batRuns: 0 };
  }
  if (nextExtraType === 'bye' || nextExtraType === 'leg-bye') {
    return {
      ...base,
      extraType: nextExtraType,
      batRuns: 0,
      extraRuns: base.extraRuns >= 1 ? base.extraRuns : 1,
    };
  }
  // No-ball: preserve whichever valid run field is already present without discarding it.
  return { ...base, extraType: 'no-ball' };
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

