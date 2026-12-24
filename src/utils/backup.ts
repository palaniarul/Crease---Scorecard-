import type {
  BackupPayload,
  BattingStyle,
  BowlerReplacementReason,
  BowlingStyle,
  CommonPlayerMode,
  DeliveryEvent,
  DismissalRuleSet,
  DismissalType,
  ExtraType,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchMembershipAction,
  MatchMembershipEvent,
  MatchMembershipReason,
  MatchMode,
  MatchResult,
  MatchSide,
  MatchStatus,
  NoBallExtraType,
  PenaltyRecipient,
  Player,
  PlayerRole,
  Team,
  TossDecision,
  WicketInfo,
} from '../types/cricket';
import {
  DELIVERY_RUNS_MAX,
  validateDeliveryExtras,
} from '../engine/scoring';
import { resolveDeliverySides } from '../engine/commonPlayer';

export const BACKUP_APP_ID = 'crease-cricket-scorecard';
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4] as const;
export const LATEST_BACKUP_SCHEMA_VERSION = 4;
export const MAX_BACKUP_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

const DISMISSAL_RULE_KEYS = new Set<keyof DismissalRuleSet>([
  'bowled',
  'caught',
  'lbw',
  'run-out',
  'stumped',
  'hit-wicket',
  'obstructing-field',
  'timed-out',
]);
const OPTIONAL_MATCH_RULE_BOOLEANS = [
  'allowByes',
  'allowLegByes',
  'allowOverthrows',
  'allowPenaltyRuns',
  'allowRetiredHurt',
  'allowRetiredHurtReturn',
  'allowRetiredOut',
  'allowDeclarations',
  'allowAbandonment',
] as const;
const NO_BALL_EXTRA_TYPES = new Set<NoBallExtraType>(['bye', 'leg-bye']);
const PENALTY_RECIPIENTS = new Set<PenaltyRecipient>(['batting', 'fielding']);
const INCOMING_BATTER_ENDS = new Set<'striker' | 'non-striker'>(['striker', 'non-striker']);

export type ConflictPolicy = 'skip' | 'newest' | 'overwrite';
export type RestoreMode = 'merge' | 'replace';

export interface BackupValidationResult {
  valid: boolean;
  error?: string;
  payload?: BackupPayload;
  sourceSchemaVersion?: number;
  migratedFrom?: number;
}

export interface ExistingDatabaseSnapshot {
  players: Player[];
  teams: Team[];
  matches: Match[];
  deliveries: DeliveryEvent[];
}

export interface RestorePreviewSummary {
  newPlayers: number;
  conflictingPlayers: number;
  playersToWrite: number;
  playersSkipped: number;
  newTeams: number;
  conflictingTeams: number;
  teamsToWrite: number;
  teamsSkipped: number;
  newMatches: number;
  conflictingMatches: number;
  matchesToWrite: number;
  matchesSkipped: number;
  matchChoices: {
    incoming: number;
    local: number;
  };
  newDeliveries: number;
  conflictingDeliveries: number;
  deliveriesToWrite: number;
  deliveriesSkipped: number;
  totalIncoming: {
    players: number;
    teams: number;
    matches: number;
    deliveries: number;
  };
}

export interface ResolvedRestorePlan {
  valid: boolean;
  error?: string;
  playersToPut: Player[];
  teamsToPut: Team[];
  matchesToPut: Match[];
  deliveriesToPut: DeliveryEvent[];
  matchIdsToDeleteDeliveries: string[];
  matchIdsToRefresh: string[];
  preview: RestorePreviewSummary;
}

const PLAYER_ROLES = new Set<PlayerRole>(['batter', 'bowler', 'all-rounder', 'wicket-keeper']);
const BATTING_STYLES = new Set<BattingStyle>(['right-hand', 'left-hand']);
const BOWLING_STYLES = new Set<BowlingStyle>([
  'right-arm-fast',
  'right-arm-medium',
  'right-arm-off-spin',
  'right-arm-leg-spin',
  'left-arm-fast',
  'left-arm-medium',
  'left-arm-orthodox',
  'left-arm-chinaman',
  'none',
]);
const MATCH_MODES = new Set<MatchMode>(['team', 'casual']);
const MATCH_STATUSES = new Set<MatchStatus>(['live', 'innings-break', 'completed', 'abandoned']);
const TOSS_DECISIONS = new Set<TossDecision>(['bat', 'bowl']);
const EXTRA_TYPES = new Set<ExtraType>(['wide', 'no-ball', 'bye', 'leg-bye']);
const DISMISSAL_TYPES = new Set<DismissalType>([
  'bowled',
  'caught',
  'caught-and-bowled',
  'lbw',
  'run-out',
  'stumped',
  'hit-wicket',
  'retired-hurt',
  'retired-out',
  'timed-out',
  'obstructing-field',
]);
const MATCH_RESULT_TYPES = new Set<MatchResult['type']>([
  'runs',
  'wickets',
  'tie',
  'no-result',
  'abandoned',
]);
const COMMON_PLAYER_MODES = new Set<CommonPlayerMode>(['none', 'explicit']);
const MATCH_MEMBERSHIP_ACTIONS = new Set<MatchMembershipAction>([
  'add-side',
  'activate-side',
  'deactivate-side',
  'promote-common',
  'remove',
]);
const SIDE_SCOPED_MEMBERSHIP_ACTIONS = new Set<MatchMembershipAction>([
  'add-side',
  'activate-side',
  'deactivate-side',
  'remove',
]);
const MATCH_MEMBERSHIP_REASONS = new Set<MatchMembershipReason>([
  'common-player-setup',
  'mid-match-common-player',
  'forced-bowler-replacement',
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
  'unavailable',
  'manual',
]);
const BOWLER_REPLACEMENT_REASONS = new Set<BowlerReplacementReason>([
  'common-player-switch',
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
  'manual',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readOwn(obj: Record<string, unknown>, key: string): unknown {
  return hasOwn(obj, key) ? obj[key] : undefined;
}

function isFiniteNonNegInt(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= max;
}

function isFiniteIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= min && value <= max;
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readNonEmptyString(obj: Record<string, unknown>, key: string): string | null {
  const value = readOwn(obj, key);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readString(obj: Record<string, unknown>, key: string): string | null {
  const value = readOwn(obj, key);
  return typeof value === 'string' ? value : null;
}

function readOptionalString(obj: Record<string, unknown>, key: string): { ok: true; value?: string } | { ok: false } {
  const value = readOwn(obj, key);
  if (value === undefined || value === null) return { ok: true };
  if (typeof value !== 'string') return { ok: false };
  return { ok: true, value };
}

function readOptionalBoolean(obj: Record<string, unknown>, key: string): { ok: true; value?: boolean } | { ok: false } {
  const value = readOwn(obj, key);
  if (value === undefined || value === null) return { ok: true };
  if (typeof value !== 'boolean') return { ok: false };
  return { ok: true, value };
}

function readPlayerIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      return null;
    }
    ids.push(item.trim());
  }
  return ids;
}

function validateCommonPlayerIds(
  raw: unknown,
  matchId: string
): { ok: true; value?: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (!Array.isArray(raw)) {
    return { ok: false, error: `Match "${matchId}" has an invalid commonPlayerIds array.` };
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      return {
        ok: false,
        error: `Match "${matchId}" has an invalid player ID at commonPlayerIds[${i}].`,
      };
    }
    const trimmed = item.trim();
    if (seen.has(trimmed)) {
      return {
        ok: false,
        error: `Match "${matchId}" contains duplicate player ID "${trimmed}" in commonPlayerIds.`,
      };
    }
    seen.add(trimmed);
    ids.push(trimmed);
  }
  return { ok: true, value: ids };
}

function validateMembershipEvent(
  raw: unknown,
  index: number,
  matchId: string,
  validSideIds: ReadonlySet<string>
): { ok: true; value: MatchMembershipEvent } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: `Match "${matchId}" has an invalid membershipHistory[${index}] object.`,
    };
  }

  const id = readNonEmptyString(raw, 'id');
  if (!id) {
    return {
      ok: false,
      error: `Match "${matchId}" has a missing or empty id in membershipHistory[${index}].`,
    };
  }

  const playerId = readNonEmptyString(raw, 'playerId');
  if (!playerId) {
    return {
      ok: false,
      error: `Match "${matchId}" membership event "${id}" is missing a valid playerId.`,
    };
  }

  const action = readOwn(raw, 'action');
  if (typeof action !== 'string' || !MATCH_MEMBERSHIP_ACTIONS.has(action as MatchMembershipAction)) {
    return {
      ok: false,
      error: `Match "${matchId}" membership event "${id}" has an unsupported action.`,
    };
  }
  const typedAction = action as MatchMembershipAction;

  const effectiveAfterDeliveryCount = readOwn(raw, 'effectiveAfterDeliveryCount');
  if (!isFiniteNonNegInt(effectiveAfterDeliveryCount, Number.MAX_SAFE_INTEGER)) {
    return {
      ok: false,
      error: `Match "${matchId}" membership event "${id}" has an invalid effectiveAfterDeliveryCount (must be a finite integer >= 0).`,
    };
  }

  const recordedAt = readOwn(raw, 'recordedAt');
  if (!isFiniteTimestamp(recordedAt)) {
    return {
      ok: false,
      error: `Match "${matchId}" membership event "${id}" has an invalid recordedAt timestamp.`,
    };
  }

  const rawSideId = readOwn(raw, 'sideId');
  let sideId: string | undefined;
  if (SIDE_SCOPED_MEMBERSHIP_ACTIONS.has(typedAction)) {
    if (typeof rawSideId !== 'string' || rawSideId.trim().length === 0) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" with action "${typedAction}" requires a non-empty sideId.`,
      };
    }
    const trimmedSideId = rawSideId.trim();
    if (!validSideIds.has(trimmedSideId)) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" references unknown sideId "${trimmedSideId}".`,
      };
    }
    sideId = trimmedSideId;
  } else if (rawSideId !== undefined && rawSideId !== null) {
    if (typeof rawSideId !== 'string' || rawSideId.trim().length === 0) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" has an invalid empty sideId.`,
      };
    }
    const trimmedSideId = rawSideId.trim();
    if (!validSideIds.has(trimmedSideId)) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" references unknown sideId "${trimmedSideId}".`,
      };
    }
    sideId = trimmedSideId;
  }

  const rawReason = readOwn(raw, 'reason');
  let reason: MatchMembershipReason | undefined;
  if (rawReason !== undefined && rawReason !== null) {
    if (
      typeof rawReason !== 'string' ||
      !MATCH_MEMBERSHIP_REASONS.has(rawReason as MatchMembershipReason)
    ) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" has an unsupported reason.`,
      };
    }
    reason = rawReason as MatchMembershipReason;
  }

  const rawReplacementReason = readOwn(raw, 'bowlerReplacementReason');
  let bowlerReplacementReason: BowlerReplacementReason | undefined;
  if (rawReplacementReason !== undefined && rawReplacementReason !== null) {
    if (
      typeof rawReplacementReason !== 'string' ||
      !BOWLER_REPLACEMENT_REASONS.has(rawReplacementReason as BowlerReplacementReason)
    ) {
      return {
        ok: false,
        error: `Match "${matchId}" membership event "${id}" has an unsupported bowlerReplacementReason.`,
      };
    }
    bowlerReplacementReason = rawReplacementReason as BowlerReplacementReason;
  }

  const clean: MatchMembershipEvent = {
    id,
    playerId,
    action: typedAction,
    effectiveAfterDeliveryCount,
    recordedAt,
  };
  if (sideId !== undefined) clean.sideId = sideId;
  if (reason !== undefined) clean.reason = reason;
  if (bowlerReplacementReason !== undefined) {
    clean.bowlerReplacementReason = bowlerReplacementReason;
  }
  return { ok: true, value: clean };
}

export function validateBackupFileSize(byteSize: number): { valid: boolean; error?: string } {
  if (!Number.isFinite(byteSize) || byteSize < 0) {
    return { valid: false, error: 'Backup file size could not be verified.' };
  }
  if (byteSize > MAX_BACKUP_FILE_BYTES) {
    return { valid: false, error: 'Backup file exceeds the 20 MB size limit.' };
  }
  return { valid: true };
}

function validatePlayer(raw: unknown, index: number, isV1: boolean, now: number): { ok: true; value: Player } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Player record at index ${index} must be an object.` };
  }
  const id = readNonEmptyString(raw, 'id');
  const name = readNonEmptyString(raw, 'name');
  if (!id || !name) {
    return { ok: false, error: `Player record at index ${index} is missing a valid id or name.` };
  }

  const rawShortName = readOwn(raw, 'shortName');
  let shortName = name;
  if (rawShortName !== undefined && rawShortName !== null) {
    if (typeof rawShortName !== 'string') {
      return { ok: false, error: `Player "${name}" has an invalid shortName.` };
    }
    shortName = rawShortName.trim() || name;
  }

  const role = readOwn(raw, 'role');
  if (typeof role !== 'string' || !PLAYER_ROLES.has(role as PlayerRole)) {
    return { ok: false, error: `Player "${name}" has an unsupported role.` };
  }

  const battingStyle = readOwn(raw, 'battingStyle');
  if (typeof battingStyle !== 'string' || !BATTING_STYLES.has(battingStyle as BattingStyle)) {
    return { ok: false, error: `Player "${name}" has an unsupported battingStyle.` };
  }

  const bowlingStyle = readOwn(raw, 'bowlingStyle');
  if (typeof bowlingStyle !== 'string' || !BOWLING_STYLES.has(bowlingStyle as BowlingStyle)) {
    return { ok: false, error: `Player "${name}" has an unsupported bowlingStyle.` };
  }

  const rawJersey = readOwn(raw, 'jerseyNumber');
  let jerseyNumber: number | undefined;
  if (rawJersey !== undefined && rawJersey !== null) {
    if (!isFiniteIntInRange(rawJersey, 0, 999)) {
      return { ok: false, error: `Player "${name}" has an invalid jerseyNumber.` };
    }
    jerseyNumber = rawJersey;
  }

  const rawCreatedAt = readOwn(raw, 'createdAt');
  let createdAt: number;
  if (rawCreatedAt === undefined && isV1) {
    createdAt = now;
  } else if (isFiniteTimestamp(rawCreatedAt)) {
    createdAt = rawCreatedAt;
  } else {
    return { ok: false, error: `Player "${name}" has an invalid createdAt timestamp.` };
  }

  const rawUpdatedAt = readOwn(raw, 'updatedAt');
  let updatedAt: number;
  if ((rawUpdatedAt === undefined || rawUpdatedAt === null) && isV1) {
    updatedAt = createdAt || now;
  } else if (isFiniteTimestamp(rawUpdatedAt)) {
    updatedAt = rawUpdatedAt;
  } else {
    return { ok: false, error: `Player "${name}" has an invalid updatedAt timestamp.` };
  }

  const clean: Player = {
    id,
    name,
    shortName,
    role: role as PlayerRole,
    battingStyle: battingStyle as BattingStyle,
    bowlingStyle: bowlingStyle as BowlingStyle,
    createdAt,
    updatedAt,
  };
  if (jerseyNumber !== undefined) clean.jerseyNumber = jerseyNumber;
  return { ok: true, value: clean };
}

function validateTeam(raw: unknown, index: number, isV1: boolean, now: number): { ok: true; value: Team } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Team record at index ${index} must be an object.` };
  }
  const id = readNonEmptyString(raw, 'id');
  const name = readNonEmptyString(raw, 'name');
  if (!id || !name) {
    return { ok: false, error: `Team record at index ${index} is missing a valid id or name.` };
  }

  const shortCode = readNonEmptyString(raw, 'shortCode');
  if (!shortCode) {
    return { ok: false, error: `Team "${name}" is missing a valid shortCode.` };
  }

  const accentColor = readString(raw, 'accentColor');
  if (!accentColor || !accentColor.trim()) {
    return { ok: false, error: `Team "${name}" is missing a valid accentColor.` };
  }

  const playerIds = readPlayerIds(readOwn(raw, 'playerIds'));
  if (!playerIds) {
    return { ok: false, error: `Team "${name}" has an invalid playerIds array.` };
  }

  const rawCreatedAt = readOwn(raw, 'createdAt');
  let createdAt: number;
  if (rawCreatedAt === undefined && isV1) {
    createdAt = now;
  } else if (isFiniteTimestamp(rawCreatedAt)) {
    createdAt = rawCreatedAt;
  } else {
    return { ok: false, error: `Team "${name}" has an invalid createdAt timestamp.` };
  }

  const rawUpdatedAt = readOwn(raw, 'updatedAt');
  let updatedAt: number;
  if ((rawUpdatedAt === undefined || rawUpdatedAt === null) && isV1) {
    updatedAt = createdAt || now;
  } else if (isFiniteTimestamp(rawUpdatedAt)) {
    updatedAt = rawUpdatedAt;
  } else {
    return { ok: false, error: `Team "${name}" has an invalid updatedAt timestamp.` };
  }

  return {
    ok: true,
    value: {
      id,
      name,
      shortCode,
      accentColor: accentColor.trim(),
      playerIds,
      createdAt,
      updatedAt,
    },
  };
}

function validateMatchConfig(raw: unknown, matchId: string): { ok: true; value: MatchConfig } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config object.` };
  }

  const mode = readOwn(raw, 'mode');
  if (typeof mode !== 'string' || !MATCH_MODES.has(mode as MatchMode)) {
    return { ok: false, error: `Match "${matchId}" has an unsupported config.mode.` };
  }

  const oversPerInnings = readOwn(raw, 'oversPerInnings');
  if (!isFiniteIntInRange(oversPerInnings, 1, 999)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config.oversPerInnings.` };
  }

  const ballsPerOver = readOwn(raw, 'ballsPerOver');
  if (!isFiniteIntInRange(ballsPerOver, 1, 20)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config.ballsPerOver.` };
  }

  const playersPerSide = readOwn(raw, 'playersPerSide');
  if (!isFiniteIntInRange(playersPerSide, 1, 30)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config.playersPerSide (must be 1..30).` };
  }

  const lastManBatting = readOwn(raw, 'lastManBatting');
  if (typeof lastManBatting !== 'boolean') {
    return { ok: false, error: `Match "${matchId}" has an invalid config.lastManBatting.` };
  }

  const widePenalty = readOwn(raw, 'widePenalty');
  if (!isFiniteIntInRange(widePenalty, 0, DELIVERY_RUNS_MAX)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config.widePenalty.` };
  }

  const noBallPenalty = readOwn(raw, 'noBallPenalty');
  if (!isFiniteIntInRange(noBallPenalty, 0, DELIVERY_RUNS_MAX)) {
    return { ok: false, error: `Match "${matchId}" has an invalid config.noBallPenalty.` };
  }

  const reballWides = readOwn(raw, 'reballWides');
  if (typeof reballWides !== 'boolean') {
    return { ok: false, error: `Match "${matchId}" has an invalid config.reballWides.` };
  }

  const reballNoBalls = readOwn(raw, 'reballNoBalls');
  if (typeof reballNoBalls !== 'boolean') {
    return { ok: false, error: `Match "${matchId}" has an invalid config.reballNoBalls.` };
  }

  const freeHitOnNoBall = readOwn(raw, 'freeHitOnNoBall');
  if (typeof freeHitOnNoBall !== 'boolean') {
    return { ok: false, error: `Match "${matchId}" has an invalid config.freeHitOnNoBall.` };
  }

  const rawMaxOvers = readOwn(raw, 'maxOversPerBowler');
  let maxOversPerBowler: number | undefined;
  if (rawMaxOvers !== undefined && rawMaxOvers !== null) {
    if (!isFiniteIntInRange(rawMaxOvers, 1, oversPerInnings)) {
      return { ok: false, error: `Match "${matchId}" has an invalid config.maxOversPerBowler.` };
    }
    maxOversPerBowler = rawMaxOvers;
  }

  const rawMaxWicketsOverride = readOwn(raw, 'maxWicketsOverride');
  let maxWicketsOverride: number | undefined;
  if (rawMaxWicketsOverride !== undefined && rawMaxWicketsOverride !== null) {
    if (!isFiniteIntInRange(rawMaxWicketsOverride, 1, playersPerSide)) {
      return {
        ok: false,
        error: `Match "${matchId}" has an invalid config.maxWicketsOverride (must be 1..${playersPerSide}).`,
      };
    }
    maxWicketsOverride = rawMaxWicketsOverride;
  }

  const rawRulesLockedAt = readOwn(raw, 'rulesLockedAt');
  let rulesLockedAt: number | undefined;
  if (rawRulesLockedAt !== undefined && rawRulesLockedAt !== null) {
    if (!isFiniteTimestamp(rawRulesLockedAt)) {
      return { ok: false, error: `Match "${matchId}" has an invalid config.rulesLockedAt timestamp.` };
    }
    rulesLockedAt = rawRulesLockedAt;
  }

  const clean: MatchConfig = {
    mode: mode as MatchMode,
    oversPerInnings,
    ballsPerOver,
    playersPerSide,
    lastManBatting,
    widePenalty,
    noBallPenalty,
    reballWides,
    reballNoBalls,
    freeHitOnNoBall,
  };
  if (maxOversPerBowler !== undefined) clean.maxOversPerBowler = maxOversPerBowler;
  if (maxWicketsOverride !== undefined) clean.maxWicketsOverride = maxWicketsOverride;
  if (rulesLockedAt !== undefined) clean.rulesLockedAt = rulesLockedAt;

  for (const key of OPTIONAL_MATCH_RULE_BOOLEANS) {
    const res = readOptionalBoolean(raw, key);
    if (!res.ok) {
      return { ok: false, error: `Match "${matchId}" has an invalid config.${key} value.` };
    }
    if (res.value !== undefined) {
      clean[key] = res.value;
    }
  }

  const rawAllowedDismissals = readOwn(raw, 'allowedDismissals');
  if (rawAllowedDismissals !== undefined && rawAllowedDismissals !== null) {
    if (!isPlainObject(rawAllowedDismissals)) {
      return { ok: false, error: `Match "${matchId}" has an invalid config.allowedDismissals object.` };
    }
    const cleanDismissals: Partial<DismissalRuleSet> = {};
    for (const key of Object.keys(rawAllowedDismissals)) {
      if (!DISMISSAL_RULE_KEYS.has(key as keyof DismissalRuleSet)) {
        return {
          ok: false,
          error: `Match "${matchId}" has an unsupported dismissal rule key "${key}" in config.allowedDismissals.`,
        };
      }
      const val = readOwn(rawAllowedDismissals, key);
      if (typeof val !== 'boolean') {
        return {
          ok: false,
          error: `Match "${matchId}" has a non-boolean value for config.allowedDismissals.${key}.`,
        };
      }
      cleanDismissals[key as keyof DismissalRuleSet] = val;
    }
    if (Object.keys(cleanDismissals).length > 0) {
      clean.allowedDismissals = cleanDismissals;
    }
  }

  return { ok: true, value: clean };
}

function validateMatchSide(raw: unknown, label: string, matchId: string): { ok: true; value: MatchSide } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Match "${matchId}" has an invalid ${label} object.` };
  }
  const id = readNonEmptyString(raw, 'id');
  const name = readNonEmptyString(raw, 'name');
  const shortCode = readNonEmptyString(raw, 'shortCode');
  const accentColor = readString(raw, 'accentColor');
  const playerIds = readPlayerIds(readOwn(raw, 'playerIds'));

  if (!id || !name || !shortCode || !accentColor || !accentColor.trim() || !playerIds) {
    return { ok: false, error: `Match "${matchId}" has invalid fields in ${label}.` };
  }

  return {
    ok: true,
    value: {
      id,
      name,
      shortCode,
      accentColor: accentColor.trim(),
      playerIds,
    },
  };
}

function validateInningsMeta(
  raw: unknown,
  expectedInningsNumber: 1 | 2,
  matchId: string,
  playersPerSide: number
): { ok: true; value: InningsStateMeta } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Match "${matchId}" has invalid inningsMeta[${expectedInningsNumber}].` };
  }

  const inningsNumber = readOwn(raw, 'inningsNumber');
  if (inningsNumber !== expectedInningsNumber) {
    return {
      ok: false,
      error: `Match "${matchId}" has mismatched inningsMeta[${expectedInningsNumber}].inningsNumber.`,
    };
  }

  const battingSideId = readNonEmptyString(raw, 'battingSideId');
  const bowlingSideId = readNonEmptyString(raw, 'bowlingSideId');
  const openerStrikerId = readString(raw, 'openerStrikerId');
  const openerNonStrikerId = readString(raw, 'openerNonStrikerId');
  const openingBowlerId = readString(raw, 'openingBowlerId');

  if (!battingSideId || !bowlingSideId || openerStrikerId === null || openerNonStrikerId === null || openingBowlerId === null) {
    return {
      ok: false,
      error: `Match "${matchId}" has missing side or opener fields in inningsMeta[${expectedInningsNumber}].`,
    };
  }

  const declaredRes = readOptionalBoolean(raw, 'declared');
  if (!declaredRes.ok) {
    return { ok: false, error: `Match "${matchId}" has invalid declared flag in inningsMeta[${expectedInningsNumber}].` };
  }

  const rawMaxWicketsAtStart = readOwn(raw, 'maxWicketsAtStart');
  let maxWicketsAtStart: number | undefined;
  if (rawMaxWicketsAtStart !== undefined && rawMaxWicketsAtStart !== null) {
    const maxAllowed = Math.max(1, playersPerSide);
    if (!isFiniteIntInRange(rawMaxWicketsAtStart, 1, maxAllowed)) {
      return {
        ok: false,
        error: `Match "${matchId}" has invalid maxWicketsAtStart in inningsMeta[${expectedInningsNumber}] (must be an integer 1..${maxAllowed}).`,
      };
    }
    maxWicketsAtStart = rawMaxWicketsAtStart;
  }

  const rawTarget = readOwn(raw, 'target');
  let target: number | undefined;
  if (rawTarget !== undefined && rawTarget !== null) {
    if (!isFiniteIntInRange(rawTarget, 1, 100000)) {
      return { ok: false, error: `Match "${matchId}" has invalid target in inningsMeta[${expectedInningsNumber}].` };
    }
    target = rawTarget;
  }

  const startedAt = readOwn(raw, 'startedAt');
  if (!isFiniteTimestamp(startedAt)) {
    return { ok: false, error: `Match "${matchId}" has invalid startedAt in inningsMeta[${expectedInningsNumber}].` };
  }

  const rawEndedAt = readOwn(raw, 'endedAt');
  let endedAt: number | undefined;
  if (rawEndedAt !== undefined && rawEndedAt !== null) {
    if (!isFiniteTimestamp(rawEndedAt)) {
      return { ok: false, error: `Match "${matchId}" has invalid endedAt in inningsMeta[${expectedInningsNumber}].` };
    }
    endedAt = rawEndedAt;
  }

  const clean: InningsStateMeta = {
    inningsNumber: expectedInningsNumber,
    battingSideId,
    bowlingSideId,
    openerStrikerId: openerStrikerId.trim(),
    openerNonStrikerId: openerNonStrikerId.trim(),
    openingBowlerId: openingBowlerId.trim(),
    startedAt,
  };
  if (declaredRes.value !== undefined) clean.declared = declaredRes.value;
  if (maxWicketsAtStart !== undefined) clean.maxWicketsAtStart = maxWicketsAtStart;
  if (target !== undefined) clean.target = target;
  if (endedAt !== undefined) clean.endedAt = endedAt;
  return { ok: true, value: clean };
}

function validateMatchResult(raw: unknown, matchId: string): { ok: true; value?: MatchResult } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Match "${matchId}" has an invalid result object.` };
  }
  const type = readOwn(raw, 'type');
  if (typeof type !== 'string' || !MATCH_RESULT_TYPES.has(type as MatchResult['type'])) {
    return { ok: false, error: `Match "${matchId}" has an unsupported result.type.` };
  }
  const summary = readString(raw, 'summary');
  if (summary === null) {
    return { ok: false, error: `Match "${matchId}" has an invalid result.summary.` };
  }
  const winnerSideId = readOptionalString(raw, 'winnerSideId');
  const winnerName = readOptionalString(raw, 'winnerName');
  if (!winnerSideId.ok || !winnerName.ok) {
    return { ok: false, error: `Match "${matchId}" has invalid winner fields in result.` };
  }
  const rawMargin = readOwn(raw, 'margin');
  let margin: number | undefined;
  if (rawMargin !== undefined && rawMargin !== null) {
    if (!isFiniteNonNegInt(rawMargin, 100000)) {
      return { ok: false, error: `Match "${matchId}" has an invalid result.margin.` };
    }
    margin = rawMargin;
  }

  const clean: MatchResult = {
    type: type as MatchResult['type'],
    summary,
  };
  if (winnerSideId.value !== undefined) clean.winnerSideId = winnerSideId.value;
  if (winnerName.value !== undefined) clean.winnerName = winnerName.value;
  if (margin !== undefined) clean.margin = margin;
  return { ok: true, value: clean };
}

function validateMatch(raw: unknown, index: number, isV1: boolean, now: number): { ok: true; value: Match } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Match record at index ${index} must be an object.` };
  }
  const id = readNonEmptyString(raw, 'id');
  if (!id) {
    return { ok: false, error: `Match record at index ${index} is missing a valid id.` };
  }

  const title = readString(raw, 'title');
  const venue = readString(raw, 'venue');
  const date = readString(raw, 'date');
  if (title === null || venue === null || date === null) {
    return { ok: false, error: `Match "${id}" has invalid title, venue, or date.` };
  }

  const mode = readOwn(raw, 'mode');
  if (typeof mode !== 'string' || !MATCH_MODES.has(mode as MatchMode)) {
    return { ok: false, error: `Match "${id}" has an unsupported mode.` };
  }

  const status = readOwn(raw, 'status');
  if (typeof status !== 'string' || !MATCH_STATUSES.has(status as MatchStatus)) {
    return { ok: false, error: `Match "${id}" has an unsupported status.` };
  }

  const configRes = validateMatchConfig(readOwn(raw, 'config'), id);
  if (!configRes.ok) return configRes;

  const sideARes = validateMatchSide(readOwn(raw, 'sideA'), 'sideA', id);
  if (!sideARes.ok) return sideARes;

  const sideBRes = validateMatchSide(readOwn(raw, 'sideB'), 'sideB', id);
  if (!sideBRes.ok) return sideBRes;

  const tossWinnerSideId = readNonEmptyString(raw, 'tossWinnerSideId');
  const battingFirstSideId = readNonEmptyString(raw, 'battingFirstSideId');
  const tossDecision = readOwn(raw, 'tossDecision');
  if (!tossWinnerSideId || !battingFirstSideId || typeof tossDecision !== 'string' || !TOSS_DECISIONS.has(tossDecision as TossDecision)) {
    return { ok: false, error: `Match "${id}" has invalid toss fields.` };
  }

  const currentInningsNumber = readOwn(raw, 'currentInningsNumber');
  if (currentInningsNumber !== 1 && currentInningsNumber !== 2) {
    return { ok: false, error: `Match "${id}" has an invalid currentInningsNumber.` };
  }

  const rawInningsMeta = readOwn(raw, 'inningsMeta');
  if (!isPlainObject(rawInningsMeta)) {
    return { ok: false, error: `Match "${id}" is missing inningsMeta.` };
  }
  const inn1Res = validateInningsMeta(
    readOwn(rawInningsMeta, '1'),
    1,
    id,
    configRes.value.playersPerSide
  );
  if (!inn1Res.ok) return inn1Res;

  const rawInn2 = readOwn(rawInningsMeta, '2');
  let inn2: InningsStateMeta | undefined;
  if (rawInn2 !== undefined && rawInn2 !== null) {
    const inn2Res = validateInningsMeta(
      rawInn2,
      2,
      id,
      configRes.value.playersPerSide
    );
    if (!inn2Res.ok) return inn2Res;
    inn2 = inn2Res.value;
  }

  const resultRes = validateMatchResult(readOwn(raw, 'result'), id);
  if (!resultRes.ok) return resultRes;

  // Structurally validate CP-1 fields whenever present on v1–v4 backups.
  // Never infer or activate Common Player status from overlapping rosters.
  const rawCommonPlayerMode = readOwn(raw, 'commonPlayerMode');
  let commonPlayerMode: CommonPlayerMode | undefined;
  if (rawCommonPlayerMode !== undefined && rawCommonPlayerMode !== null) {
    if (
      typeof rawCommonPlayerMode !== 'string' ||
      !COMMON_PLAYER_MODES.has(rawCommonPlayerMode as CommonPlayerMode)
    ) {
      return { ok: false, error: `Match "${id}" has an unsupported commonPlayerMode.` };
    }
    commonPlayerMode = rawCommonPlayerMode as CommonPlayerMode;
  }

  const commonPlayerIdsRes = validateCommonPlayerIds(readOwn(raw, 'commonPlayerIds'), id);
  if (!commonPlayerIdsRes.ok) return commonPlayerIdsRes;

  const rawMembershipHistory = readOwn(raw, 'membershipHistory');
  let membershipHistory: MatchMembershipEvent[] | undefined;
  if (rawMembershipHistory !== undefined && rawMembershipHistory !== null) {
    if (!Array.isArray(rawMembershipHistory)) {
      return { ok: false, error: `Match "${id}" has an invalid membershipHistory array.` };
    }
    const validSideIds = new Set([sideARes.value.id, sideBRes.value.id]);
    const seenEventIds = new Set<string>();
    const validatedEvents: MatchMembershipEvent[] = [];
    // Strictly preserve array append order — never sort by effectiveAfterDeliveryCount or recordedAt.
    for (let i = 0; i < rawMembershipHistory.length; i++) {
      const evRes = validateMembershipEvent(rawMembershipHistory[i], i, id, validSideIds);
      if (!evRes.ok) return evRes;
      if (seenEventIds.has(evRes.value.id)) {
        return {
          ok: false,
          error: `Match "${id}" contains duplicate membershipHistory event id "${evRes.value.id}".`,
        };
      }
      seenEventIds.add(evRes.value.id);
      validatedEvents.push(evRes.value);
    }
    membershipHistory = validatedEvents;
  }

  const rawCreatedAt = readOwn(raw, 'createdAt');
  let createdAt: number;
  if (rawCreatedAt === undefined && isV1) {
    createdAt = inn1Res.value.startedAt || now;
  } else if (isFiniteTimestamp(rawCreatedAt)) {
    createdAt = rawCreatedAt;
  } else {
    return { ok: false, error: `Match "${id}" has an invalid createdAt timestamp.` };
  }

  const rawUpdatedAt = readOwn(raw, 'updatedAt');
  let updatedAt: number;
  if ((rawUpdatedAt === undefined || rawUpdatedAt === null) && isV1) {
    updatedAt = createdAt || now;
  } else if (isFiniteTimestamp(rawUpdatedAt)) {
    updatedAt = rawUpdatedAt;
  } else {
    return { ok: false, error: `Match "${id}" has an invalid updatedAt timestamp.` };
  }

  const inningsMeta: Match['inningsMeta'] = { 1: inn1Res.value };
  if (inn2) inningsMeta[2] = inn2;

  const clean: Match = {
    id,
    title,
    venue,
    date,
    mode: mode as MatchMode,
    status: status as MatchStatus,
    config: configRes.value,
    sideA: sideARes.value,
    sideB: sideBRes.value,
    tossWinnerSideId,
    tossDecision: tossDecision as TossDecision,
    battingFirstSideId,
    currentInningsNumber,
    inningsMeta,
    createdAt,
    updatedAt,
  };
  if (resultRes.value !== undefined) clean.result = resultRes.value;
  if (commonPlayerMode !== undefined) clean.commonPlayerMode = commonPlayerMode;
  if (commonPlayerIdsRes.value !== undefined) clean.commonPlayerIds = commonPlayerIdsRes.value;
  if (membershipHistory !== undefined) clean.membershipHistory = membershipHistory;
  return { ok: true, value: clean };
}

function validateWicketInfo(raw: unknown, deliveryId: string): { ok: true; value?: WicketInfo } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Delivery "${deliveryId}" has an invalid wicket object.` };
  }
  const dismissalType = readOwn(raw, 'dismissalType');
  if (typeof dismissalType !== 'string' || !DISMISSAL_TYPES.has(dismissalType as DismissalType)) {
    return { ok: false, error: `Delivery "${deliveryId}" has an unsupported dismissalType.` };
  }
  const dismissedPlayerId = readString(raw, 'dismissedPlayerId');
  if (dismissedPlayerId === null) {
    return { ok: false, error: `Delivery "${deliveryId}" has an invalid dismissedPlayerId.` };
  }
  const fielderId = readOptionalString(raw, 'fielderId');
  const nextBatterId = readOptionalString(raw, 'nextBatterId');
  const crossed = readOptionalBoolean(raw, 'crossed');
  const isStrikeEnd = readOptionalBoolean(raw, 'isStrikeEnd');
  if (!fielderId.ok || !nextBatterId.ok || !crossed.ok || !isStrikeEnd.ok) {
    return { ok: false, error: `Delivery "${deliveryId}" has invalid optional wicket fields.` };
  }

  const clean: WicketInfo = {
    dismissalType: dismissalType as DismissalType,
    dismissedPlayerId,
  };
  if (fielderId.value !== undefined) clean.fielderId = fielderId.value;
  if (nextBatterId.value !== undefined) clean.nextBatterId = nextBatterId.value;
  if (crossed.value !== undefined) clean.crossed = crossed.value;
  if (isStrikeEnd.value !== undefined) clean.isStrikeEnd = isStrikeEnd.value;
  return { ok: true, value: clean };
}

function validateDelivery(raw: unknown, index: number): { ok: true; value: DeliveryEvent } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `Delivery record at index ${index} must be an object.` };
  }
  const id = readNonEmptyString(raw, 'id');
  const matchId = readNonEmptyString(raw, 'matchId');
  if (!id || !matchId) {
    return { ok: false, error: `Delivery record at index ${index} is missing a valid id or matchId.` };
  }

  const inningsNumber = readOwn(raw, 'inningsNumber');
  if (inningsNumber !== 1 && inningsNumber !== 2) {
    return { ok: false, error: `Delivery "${id}" has an invalid inningsNumber (must be 1 or 2).` };
  }

  const sequence = readOwn(raw, 'sequence');
  if (!isFiniteIntInRange(sequence, 1, Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: `Delivery "${id}" has an invalid sequence number.` };
  }

  const timestamp = readOwn(raw, 'timestamp');
  if (!isFiniteTimestamp(timestamp)) {
    return { ok: false, error: `Delivery "${id}" has an invalid timestamp.` };
  }

  const strikerId = readString(raw, 'strikerId');
  const nonStrikerId = readString(raw, 'nonStrikerId');
  const bowlerId = readString(raw, 'bowlerId');
  if (strikerId === null || nonStrikerId === null || bowlerId === null) {
    return { ok: false, error: `Delivery "${id}" has invalid strikerId, nonStrikerId, or bowlerId.` };
  }

  const batRuns = readOwn(raw, 'batRuns');
  if (!isFiniteIntInRange(batRuns, 0, DELIVERY_RUNS_MAX)) {
    return { ok: false, error: `Delivery "${id}" has invalid batRuns (must be 0..${DELIVERY_RUNS_MAX}).` };
  }

  const extraRuns = readOwn(raw, 'extraRuns');
  if (!isFiniteIntInRange(extraRuns, 0, DELIVERY_RUNS_MAX)) {
    return { ok: false, error: `Delivery "${id}" has invalid extraRuns (must be 0..${DELIVERY_RUNS_MAX}).` };
  }

  const rawExtraType = readOwn(raw, 'extraType');
  let extraType: ExtraType | undefined;
  if (rawExtraType !== undefined && rawExtraType !== null) {
    if (typeof rawExtraType !== 'string' || !EXTRA_TYPES.has(rawExtraType as ExtraType)) {
      return { ok: false, error: `Delivery "${id}" has an unsupported extraType.` };
    }
    extraType = rawExtraType as ExtraType;
  }

  const wicketRes = validateWicketInfo(readOwn(raw, 'wicket'), id);
  if (!wicketRes.ok) return wicketRes;

  const noteRes = readOptionalString(raw, 'note');
  const swapRes = readOptionalBoolean(raw, 'swapStrikeBefore');
  // Accept legacy boolean `isFreeHit` in incoming v1/v2 backups, but DO NOT persist/emit it.
  const freeHitRes = readOptionalBoolean(raw, 'isFreeHit');
  const manualBowlerRes = readOptionalBoolean(raw, 'manualBowler');
  const manualIncomingBatterRes = readOptionalString(raw, 'manualIncomingBatterId');
  const overthrowIsBoundaryRes = readOptionalBoolean(raw, 'overthrowIsBoundary');
  const crossedBeforeThrowRes = readOptionalBoolean(raw, 'crossedBeforeThrow');
  if (
    !noteRes.ok ||
    !swapRes.ok ||
    !freeHitRes.ok ||
    !manualBowlerRes.ok ||
    !manualIncomingBatterRes.ok ||
    !overthrowIsBoundaryRes.ok ||
    !crossedBeforeThrowRes.ok
  ) {
    return { ok: false, error: `Delivery "${id}" has invalid optional delivery fields.` };
  }

  const rawManualIncomingEnd = readOwn(raw, 'manualIncomingBatterEnd');
  let manualIncomingBatterEnd: 'striker' | 'non-striker' | undefined;
  if (rawManualIncomingEnd !== undefined && rawManualIncomingEnd !== null) {
    if (
      typeof rawManualIncomingEnd !== 'string' ||
      !INCOMING_BATTER_ENDS.has(rawManualIncomingEnd as 'striker' | 'non-striker')
    ) {
      return { ok: false, error: `Delivery "${id}" has an invalid manualIncomingBatterEnd.` };
    }
    manualIncomingBatterEnd = rawManualIncomingEnd as 'striker' | 'non-striker';
  }

  const rawNoBallExtraType = readOwn(raw, 'noBallExtraType');
  let noBallExtraType: NoBallExtraType | undefined;
  if (rawNoBallExtraType !== undefined && rawNoBallExtraType !== null) {
    if (
      typeof rawNoBallExtraType !== 'string' ||
      !NO_BALL_EXTRA_TYPES.has(rawNoBallExtraType as NoBallExtraType)
    ) {
      return { ok: false, error: `Delivery "${id}" has an unsupported noBallExtraType.` };
    }
    noBallExtraType = rawNoBallExtraType as NoBallExtraType;
  }

  const rawNoBallExtraRuns = readOwn(raw, 'noBallExtraRuns');
  let noBallExtraRuns: number | undefined;
  if (rawNoBallExtraRuns !== undefined && rawNoBallExtraRuns !== null) {
    if (!isFiniteIntInRange(rawNoBallExtraRuns, 0, DELIVERY_RUNS_MAX)) {
      return { ok: false, error: `Delivery "${id}" has invalid noBallExtraRuns.` };
    }
    noBallExtraRuns = rawNoBallExtraRuns;
  }

  const rawOverthrowRuns = readOwn(raw, 'overthrowRuns');
  let overthrowRuns: number | undefined;
  if (rawOverthrowRuns !== undefined && rawOverthrowRuns !== null) {
    if (!isFiniteIntInRange(rawOverthrowRuns, 0, DELIVERY_RUNS_MAX)) {
      return { ok: false, error: `Delivery "${id}" has invalid overthrowRuns.` };
    }
    overthrowRuns = rawOverthrowRuns;
  }

  const rawPenaltyRuns = readOwn(raw, 'penaltyRuns');
  let penaltyRuns: number | undefined;
  if (rawPenaltyRuns !== undefined && rawPenaltyRuns !== null) {
    if (!isFiniteIntInRange(rawPenaltyRuns, 0, DELIVERY_RUNS_MAX)) {
      return { ok: false, error: `Delivery "${id}" has invalid penaltyRuns.` };
    }
    penaltyRuns = rawPenaltyRuns;
  }

  const rawPenaltyAwardedTo = readOwn(raw, 'penaltyAwardedTo');
  let penaltyAwardedTo: PenaltyRecipient | undefined;
  if (rawPenaltyAwardedTo !== undefined && rawPenaltyAwardedTo !== null) {
    if (
      typeof rawPenaltyAwardedTo !== 'string' ||
      !PENALTY_RECIPIENTS.has(rawPenaltyAwardedTo as PenaltyRecipient)
    ) {
      return { ok: false, error: `Delivery "${id}" has an unsupported penaltyAwardedTo.` };
    }
    penaltyAwardedTo = rawPenaltyAwardedTo as PenaltyRecipient;
  }

  // Strict fail-closed explicit delivery-side attribution (CP-1 / v4).
  // Only both fields genuinely absent (undefined) permit legacy fallback.
  // Reject null, empty, whitespace-only, non-string, partial, or identical side IDs.
  const rawBattingSideId = readOwn(raw, 'battingSideId');
  const rawBowlingSideId = readOwn(raw, 'bowlingSideId');
  const hasBattingSide = rawBattingSideId !== undefined;
  const hasBowlingSide = rawBowlingSideId !== undefined;
  let battingSideId: string | undefined;
  let bowlingSideId: string | undefined;
  if (hasBattingSide || hasBowlingSide) {
    if (hasBattingSide && hasBowlingSide) {
      if (
        typeof rawBattingSideId !== 'string' ||
        typeof rawBowlingSideId !== 'string' ||
        rawBattingSideId.trim().length === 0 ||
        rawBowlingSideId.trim().length === 0
      ) {
        return {
          ok: false,
          error: `Delivery "${id}" has invalid explicit battingSideId or bowlingSideId (null, empty, whitespace-only, or non-string values are rejected).`,
        };
      }
      const trimmedBatting = rawBattingSideId.trim();
      const trimmedBowling = rawBowlingSideId.trim();
      if (trimmedBatting === trimmedBowling) {
        return {
          ok: false,
          error: `Delivery "${id}" has identical explicit battingSideId and bowlingSideId ("${trimmedBatting}").`,
        };
      }
      battingSideId = trimmedBatting;
      bowlingSideId = trimmedBowling;
    } else {
      const supplied = hasBattingSide ? rawBattingSideId : rawBowlingSideId;
      if (typeof supplied !== 'string' || supplied.trim().length === 0) {
        return {
          ok: false,
          error: `Delivery "${id}" has invalid explicit side attribution (null, empty, whitespace-only, or non-string values are rejected).`,
        };
      }
      return {
        ok: false,
        error: `Delivery "${id}" has partial explicit side attribution; both battingSideId and bowlingSideId must be provided together.`,
      };
    }
  }

  const rawBowlerReplacementReason = readOwn(raw, 'bowlerReplacementReason');
  let bowlerReplacementReason: BowlerReplacementReason | undefined;
  if (rawBowlerReplacementReason !== undefined && rawBowlerReplacementReason !== null) {
    if (
      typeof rawBowlerReplacementReason !== 'string' ||
      !BOWLER_REPLACEMENT_REASONS.has(rawBowlerReplacementReason as BowlerReplacementReason)
    ) {
      return { ok: false, error: `Delivery "${id}" has an unsupported bowlerReplacementReason.` };
    }
    bowlerReplacementReason = rawBowlerReplacementReason as BowlerReplacementReason;
  }

  const clean: DeliveryEvent = {
    id,
    matchId,
    inningsNumber,
    sequence,
    timestamp,
    strikerId,
    nonStrikerId,
    bowlerId,
    batRuns,
    extraRuns,
  };
  if (extraType !== undefined) clean.extraType = extraType;
  if (wicketRes.value !== undefined) clean.wicket = wicketRes.value;
  if (noteRes.value !== undefined) clean.note = noteRes.value;
  if (swapRes.value !== undefined) clean.swapStrikeBefore = swapRes.value;
  if (manualBowlerRes.value !== undefined) clean.manualBowler = manualBowlerRes.value;
  if (manualIncomingBatterRes.value !== undefined) {
    clean.manualIncomingBatterId = manualIncomingBatterRes.value;
  }
  if (manualIncomingBatterEnd !== undefined) {
    clean.manualIncomingBatterEnd = manualIncomingBatterEnd;
  }
  if (noBallExtraType !== undefined) clean.noBallExtraType = noBallExtraType;
  if (noBallExtraRuns !== undefined) clean.noBallExtraRuns = noBallExtraRuns;
  if (overthrowRuns !== undefined) clean.overthrowRuns = overthrowRuns;
  if (overthrowIsBoundaryRes.value !== undefined) {
    clean.overthrowIsBoundary = overthrowIsBoundaryRes.value;
  }
  if (crossedBeforeThrowRes.value !== undefined) {
    clean.crossedBeforeThrow = crossedBeforeThrowRes.value;
  }
  if (penaltyRuns !== undefined) clean.penaltyRuns = penaltyRuns;
  if (penaltyAwardedTo !== undefined) clean.penaltyAwardedTo = penaltyAwardedTo;
  if (battingSideId !== undefined) clean.battingSideId = battingSideId;
  if (bowlingSideId !== undefined) clean.bowlingSideId = bowlingSideId;
  if (bowlerReplacementReason !== undefined) {
    clean.bowlerReplacementReason = bowlerReplacementReason;
  }

  const extrasCheck = validateDeliveryExtras(clean);
  if (!extrasCheck.valid) {
    return { ok: false, error: `Delivery "${id}": ${extrasCheck.error}` };
  }

  return { ok: true, value: clean };
}

export function validateAndNormalizeBackup(
  raw: unknown,
  now: number = Date.now()
): BackupValidationResult {
  if (!isPlainObject(raw)) {
    return { valid: false, error: 'Backup file must be a valid JSON object.' };
  }

  if (readOwn(raw, 'app') !== BACKUP_APP_ID) {
    return { valid: false, error: 'This JSON file is not a Crease Cricket Scorecard backup.' };
  }

  const rawSchemaVersion = readOwn(raw, 'schemaVersion');
  if (typeof rawSchemaVersion !== 'number' || !Number.isFinite(rawSchemaVersion) || !Number.isInteger(rawSchemaVersion)) {
    return { valid: false, error: 'Backup schemaVersion is missing or not a valid integer.' };
  }

  if (!(SUPPORTED_BACKUP_SCHEMA_VERSIONS as readonly number[]).includes(rawSchemaVersion)) {
    return {
      valid: false,
      error:
        rawSchemaVersion > LATEST_BACKUP_SCHEMA_VERSION
          ? `Backup schema version v${rawSchemaVersion} is newer than this app supports (v${LATEST_BACKUP_SCHEMA_VERSION}).`
          : `Backup schema version v${rawSchemaVersion} is not supported.`,
    };
  }

  const isV1 = rawSchemaVersion === 1;

  const exportedAt = readOwn(raw, 'exportedAt');
  if (typeof exportedAt !== 'string' || exportedAt.trim().length === 0 || !Number.isFinite(Date.parse(exportedAt))) {
    return { valid: false, error: 'Backup is missing a valid exportedAt timestamp.' };
  }

  const rawPlayers = readOwn(raw, 'players');
  const rawTeams = readOwn(raw, 'teams');
  const rawMatches = readOwn(raw, 'matches');
  const rawDeliveries = readOwn(raw, 'deliveries');

  if (!Array.isArray(rawPlayers) || !Array.isArray(rawTeams) || !Array.isArray(rawMatches) || !Array.isArray(rawDeliveries)) {
    return {
      valid: false,
      error: 'Backup is missing required collections (players, teams, matches, deliveries).',
    };
  }

  const players: Player[] = [];
  const playerIds = new Set<string>();
  for (let i = 0; i < rawPlayers.length; i++) {
    const res = validatePlayer(rawPlayers[i], i, isV1, now);
    if (!res.ok) return { valid: false, error: res.error };
    if (playerIds.has(res.value.id)) {
      return { valid: false, error: `Backup contains duplicate player id "${res.value.id}".` };
    }
    playerIds.add(res.value.id);
    players.push(res.value);
  }

  const teams: Team[] = [];
  const teamIds = new Set<string>();
  for (let i = 0; i < rawTeams.length; i++) {
    const res = validateTeam(rawTeams[i], i, isV1, now);
    if (!res.ok) return { valid: false, error: res.error };
    if (teamIds.has(res.value.id)) {
      return { valid: false, error: `Backup contains duplicate team id "${res.value.id}".` };
    }
    teamIds.add(res.value.id);
    teams.push(res.value);
  }

  const matches: Match[] = [];
  const matchIds = new Set<string>();
  for (let i = 0; i < rawMatches.length; i++) {
    const res = validateMatch(rawMatches[i], i, isV1, now);
    if (!res.ok) return { valid: false, error: res.error };
    if (matchIds.has(res.value.id)) {
      return { valid: false, error: `Backup contains duplicate match id "${res.value.id}".` };
    }
    matchIds.add(res.value.id);
    matches.push(res.value);
  }

  const deliveries: DeliveryEvent[] = [];
  const deliveryIds = new Set<string>();
  const sequenceKeys = new Set<string>();
  for (let i = 0; i < rawDeliveries.length; i++) {
    const res = validateDelivery(rawDeliveries[i], i);
    if (!res.ok) return { valid: false, error: res.error };
    if (deliveryIds.has(res.value.id)) {
      return { valid: false, error: `Backup contains duplicate delivery id "${res.value.id}".` };
    }
    const seqKey = `${res.value.matchId}::${res.value.sequence}`;
    if (sequenceKeys.has(seqKey)) {
      return {
        valid: false,
        error: `Backup contains overlapping delivery sequence ${res.value.sequence} for match "${res.value.matchId}".`,
      };
    }
    deliveryIds.add(res.value.id);
    sequenceKeys.add(seqKey);
    deliveries.push(res.value);
  }

  // Validate explicit delivery-side attribution against in-payload parent matches.
  // Deliveries targeting local-only matches in merge mode are checked in buildRestorePlan.
  const matchById = new Map(matches.map((m) => [m.id, m]));
  for (const delivery of deliveries) {
    const parentMatch = matchById.get(delivery.matchId);
    if (!parentMatch) continue;
    const sideCheck = resolveDeliverySides(parentMatch, delivery);
    if (!sideCheck.valid) {
      return {
        valid: false,
        error: `Delivery "${delivery.id}" in match "${delivery.matchId}": ${sideCheck.message}`,
      };
    }
  }

  return {
    valid: true,
    sourceSchemaVersion: rawSchemaVersion,
    migratedFrom:
      rawSchemaVersion < LATEST_BACKUP_SCHEMA_VERSION ? rawSchemaVersion : undefined,
    payload: {
      schemaVersion: LATEST_BACKUP_SCHEMA_VERSION,
      app: BACKUP_APP_ID,
      exportedAt: exportedAt.trim(),
      players,
      teams,
      matches,
      deliveries,
    },
  };
}

export function validateDeliveryReferences(
  payload: BackupPayload,
  mode: RestoreMode,
  existingMatchIds: ReadonlySet<string> = new Set()
): { valid: boolean; error?: string } {
  const payloadMatchIds = new Set(payload.matches.map((m) => m.id));
  for (const d of payload.deliveries) {
    const inPayload = payloadMatchIds.has(d.matchId);
    const inExisting = mode === 'merge' && existingMatchIds.has(d.matchId);
    if (!inPayload && !inExisting) {
      return {
        valid: false,
        error:
          mode === 'replace'
            ? `Delivery "${d.id}" references match "${d.matchId}", which is missing from this backup.`
            : `Delivery "${d.id}" references match "${d.matchId}", which does not exist in this backup or local database.`,
      };
    }
  }
  return { valid: true };
}

function shouldTakeIncoming(
  incomingUpdatedAt: number,
  localUpdatedAt: number,
  policy: ConflictPolicy
): boolean {
  if (policy === 'overwrite') return true;
  if (policy === 'skip') return false;
  return incomingUpdatedAt > localUpdatedAt;
}

export function buildRestorePlan(
  payload: BackupPayload,
  existing: ExistingDatabaseSnapshot,
  mode: RestoreMode,
  policy: ConflictPolicy = 'newest'
): ResolvedRestorePlan {
  const existingMatchMap = new Map(existing.matches.map((m) => [m.id, m]));
  const existingMatchIds = new Set(existingMatchMap.keys());

  const refCheck = validateDeliveryReferences(payload, mode, existingMatchIds);
  const emptyPreview: RestorePreviewSummary = {
    newPlayers: 0,
    conflictingPlayers: 0,
    playersToWrite: 0,
    playersSkipped: 0,
    newTeams: 0,
    conflictingTeams: 0,
    teamsToWrite: 0,
    teamsSkipped: 0,
    newMatches: 0,
    conflictingMatches: 0,
    matchesToWrite: 0,
    matchesSkipped: 0,
    matchChoices: { incoming: 0, local: 0 },
    newDeliveries: 0,
    conflictingDeliveries: 0,
    deliveriesToWrite: 0,
    deliveriesSkipped: 0,
    totalIncoming: {
      players: payload.players.length,
      teams: payload.teams.length,
      matches: payload.matches.length,
      deliveries: payload.deliveries.length,
    },
  };

  if (!refCheck.valid) {
    return {
      valid: false,
      error: refCheck.error,
      playersToPut: [],
      teamsToPut: [],
      matchesToPut: [],
      deliveriesToPut: [],
      matchIdsToDeleteDeliveries: [],
      matchIdsToRefresh: [],
      preview: emptyPreview,
    };
  }

  if (mode === 'replace') {
    const preview: RestorePreviewSummary = {
      newPlayers: payload.players.length,
      conflictingPlayers: 0,
      playersToWrite: payload.players.length,
      playersSkipped: 0,
      newTeams: payload.teams.length,
      conflictingTeams: 0,
      teamsToWrite: payload.teams.length,
      teamsSkipped: 0,
      newMatches: payload.matches.length,
      conflictingMatches: 0,
      matchesToWrite: payload.matches.length,
      matchesSkipped: 0,
      matchChoices: { incoming: payload.matches.length, local: 0 },
      newDeliveries: payload.deliveries.length,
      conflictingDeliveries: 0,
      deliveriesToWrite: payload.deliveries.length,
      deliveriesSkipped: 0,
      totalIncoming: emptyPreview.totalIncoming,
    };
    return {
      valid: true,
      playersToPut: payload.players,
      teamsToPut: payload.teams,
      matchesToPut: payload.matches,
      deliveriesToPut: payload.deliveries,
      matchIdsToDeleteDeliveries: [],
      matchIdsToRefresh: payload.matches.map((m) => m.id),
      preview,
    };
  }

  const existingPlayers = new Map(existing.players.map((p) => [p.id, p]));
  const existingTeams = new Map(existing.teams.map((t) => [t.id, t]));
  const existingDeliveriesById = new Map(existing.deliveries.map((d) => [d.id, d]));

  const incomingDeliveriesByMatch = new Map<string, DeliveryEvent[]>();
  for (const d of payload.deliveries) {
    const list = incomingDeliveriesByMatch.get(d.matchId);
    if (list) list.push(d);
    else incomingDeliveriesByMatch.set(d.matchId, [d]);
  }

  const localDeliveriesByMatch = new Map<string, DeliveryEvent[]>();
  for (const d of existing.deliveries) {
    const list = localDeliveriesByMatch.get(d.matchId);
    if (list) list.push(d);
    else localDeliveriesByMatch.set(d.matchId, [d]);
  }

  const playersToPut: Player[] = [];
  let newPlayers = 0;
  let conflictingPlayers = 0;
  let playersSkipped = 0;
  for (const player of payload.players) {
    const local = existingPlayers.get(player.id);
    if (!local) {
      newPlayers += 1;
      playersToPut.push(player);
    } else {
      conflictingPlayers += 1;
      if (shouldTakeIncoming(player.updatedAt, local.updatedAt, policy)) {
        playersToPut.push(player);
      } else {
        playersSkipped += 1;
      }
    }
  }

  const teamsToPut: Team[] = [];
  let newTeams = 0;
  let conflictingTeams = 0;
  let teamsSkipped = 0;
  for (const team of payload.teams) {
    const local = existingTeams.get(team.id);
    if (!local) {
      newTeams += 1;
      teamsToPut.push(team);
    } else {
      conflictingTeams += 1;
      if (shouldTakeIncoming(team.updatedAt, local.updatedAt, policy)) {
        teamsToPut.push(team);
      } else {
        teamsSkipped += 1;
      }
    }
  }

  const matchesToPut: Match[] = [];
  const deliveriesToPut: DeliveryEvent[] = [];
  const matchIdsToDeleteDeliveries: string[] = [];
  const matchIdsToRefresh = new Set<string>();
  const handledMatchIds = new Set<string>();

  let newMatches = 0;
  let conflictingMatches = 0;
  let matchesSkipped = 0;
  let incomingMatchChoices = 0;
  let localMatchChoices = 0;
  let newDeliveries = 0;
  let conflictingDeliveries = 0;
  let deliveriesSkipped = 0;

  // Match-level atomic stream selection (never mix local and incoming streams for the same matchId)
  for (const match of payload.matches) {
    handledMatchIds.add(match.id);
    const incomingStream = incomingDeliveriesByMatch.get(match.id) ?? [];
    const localMatch = existingMatchMap.get(match.id);

    if (!localMatch) {
      newMatches += 1;
      incomingMatchChoices += 1;
      matchesToPut.push(match);
      newDeliveries += incomingStream.length;
      deliveriesToPut.push(...incomingStream);
      matchIdsToRefresh.add(match.id);
    } else {
      conflictingMatches += 1;
      const takeIncoming = shouldTakeIncoming(match.updatedAt, localMatch.updatedAt, policy);
      if (takeIncoming) {
        incomingMatchChoices += 1;
        matchesToPut.push(match);
        matchIdsToDeleteDeliveries.push(match.id);
        deliveriesToPut.push(...incomingStream);
        matchIdsToRefresh.add(match.id);
        conflictingDeliveries += incomingStream.length;
      } else {
        localMatchChoices += 1;
        matchesSkipped += 1;
        conflictingDeliveries += incomingStream.length;
        deliveriesSkipped += incomingStream.length;
      }
    }
  }

  const deletedMatchIds = new Set(matchIdsToDeleteDeliveries);

  // Incoming deliveries referencing local-only matches (strict batch-level pure-append semantics)
  for (const [matchId, incomingStream] of incomingDeliveriesByMatch.entries()) {
    if (handledMatchIds.has(matchId)) continue;
    const localMatch = existingMatchMap.get(matchId);
    const localStream = localDeliveriesByMatch.get(matchId) ?? [];
    const localSequences = new Map(localStream.map((d) => [d.sequence, d]));
    const maxLocalSequence = localStream.reduce((max, d) => Math.max(max, d.sequence), 0);

    // Explicit delivery-side attribution errors are hard validation failures even under 'skip' policy.
    if (localMatch) {
      for (const d of incomingStream) {
        const sideCheck = resolveDeliverySides(localMatch, d);
        if (!sideCheck.valid) {
          return {
            valid: false,
            error: `Delivery "${d.id}" targeting local-only match "${matchId}": ${sideCheck.message}`,
            playersToPut: [],
            teamsToPut: [],
            matchesToPut: [],
            deliveriesToPut: [],
            matchIdsToDeleteDeliveries: [],
            matchIdsToRefresh: [],
            preview: emptyPreview,
          };
        }
      }
    }

    let batchConflictError: string | null = null;
    for (const d of incomingStream) {
      const localById = existingDeliveriesById.get(d.id);
      if (localById && localById.matchId !== d.matchId) {
        batchConflictError =
          `Delivery "${d.id}" in match "${d.matchId}" conflicts with an existing delivery ` +
          `belonging to match "${localById.matchId}". Restore aborted to protect both matches.`;
        break;
      }
      if (localById) {
        batchConflictError =
          `Delivery "${d.id}" targets local-only match "${matchId}" and attempts to update an existing ` +
          `historical delivery without including the parent match record.`;
        break;
      }
      const localBySeq = localSequences.get(d.sequence);
      if (localBySeq) {
        batchConflictError =
          `Delivery "${d.id}" (sequence ${d.sequence}) overlaps an existing delivery "${localBySeq.id}" ` +
          `in local-only match "${matchId}". Include the full match record to resolve the conflict safely.`;
        break;
      }
      if (d.sequence <= maxLocalSequence) {
        batchConflictError =
          `Delivery "${d.id}" (sequence ${d.sequence}) would backfill history before existing sequence ` +
          `${maxLocalSequence} in local-only match "${matchId}". Include the full match record to restore safely.`;
        break;
      }
    }

    if (batchConflictError) {
      if (policy === 'skip') {
        conflictingDeliveries += incomingStream.length;
        deliveriesSkipped += incomingStream.length;
        continue;
      }
      return {
        valid: false,
        error: batchConflictError,
        playersToPut: [],
        teamsToPut: [],
        matchesToPut: [],
        deliveriesToPut: [],
        matchIdsToDeleteDeliveries: [],
        matchIdsToRefresh: [],
        preview: emptyPreview,
      };
    }

    newDeliveries += incomingStream.length;
    deliveriesToPut.push(...incomingStream);
    matchIdsToRefresh.add(matchId);
  }

  // Scenario A pre-flight check: ensure no delivery write steals an ID from another retained local match
  for (const d of deliveriesToPut) {
    const localById = existingDeliveriesById.get(d.id);
    if (localById && localById.matchId !== d.matchId && !deletedMatchIds.has(localById.matchId)) {
      return {
        valid: false,
        error:
          `Delivery "${d.id}" in match "${d.matchId}" conflicts with an existing delivery ` +
          `belonging to match "${localById.matchId}". Restore aborted to protect both matches.`,
        playersToPut: [],
        teamsToPut: [],
        matchesToPut: [],
        deliveriesToPut: [],
        matchIdsToDeleteDeliveries: [],
        matchIdsToRefresh: [],
        preview: emptyPreview,
      };
    }
  }

  return {
    valid: true,
    playersToPut,
    teamsToPut,
    matchesToPut,
    deliveriesToPut,
    matchIdsToDeleteDeliveries,
    matchIdsToRefresh: Array.from(matchIdsToRefresh),
    preview: {
      newPlayers,
      conflictingPlayers,
      playersToWrite: playersToPut.length,
      playersSkipped,
      newTeams,
      conflictingTeams,
      teamsToWrite: teamsToPut.length,
      teamsSkipped,
      newMatches,
      conflictingMatches,
      matchesToWrite: matchesToPut.length,
      matchesSkipped,
      matchChoices: {
        incoming: incomingMatchChoices,
        local: localMatchChoices,
      },
      newDeliveries,
      conflictingDeliveries,
      deliveriesToWrite: deliveriesToPut.length,
      deliveriesSkipped,
      totalIncoming: emptyPreview.totalIncoming,
    },
  };
}
