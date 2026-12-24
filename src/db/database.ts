import Dexie, { type Table } from 'dexie';
import type {
  BackupPayload,
  BowlerReplacementReason,
  DeliveryEvent,
  ExtraType,
  Match,
  MatchMembershipAction,
  MatchMembershipEvent,
  MatchMembershipReason,
  Player,
  Team,
} from '../types/cricket';
import {
  computeMaxWicketsFromConfig,
  countBowledDeliveries,
  getBowlerLegalBallsForSide,
  getEligibleRosterForSideAtDeliveryCount,
  getMembershipStateAtDeliveryCount,
  isCommonPlayerEnabled,
  resolveDeliverySides,
  validateCommonPlayerDeliveryEligibility,
  validateMembershipChangeAgainstActiveRoles,
  type EligibilityIssue,
  type ForcedMembershipExceptionReason,
  type MembershipChangeIssue,
} from '../engine/commonPlayer';
import {
  computeInnings,
  computeMatchResult,
  DISMISSAL_LABELS,
  generateId,
  getEffectiveMatchConfig,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
  isDismissalAllowedByRules,
  isLegalDelivery,
  isNonDeliveryMatchEvent,
} from '../engine/scoring';
import {
  buildRecordedDeliveryEvent,
  isExtraAllowedByRules,
  isMatchWritable,
  stripDerivedDeliveryFields,
} from '../utils/scoringUi';
import {
  buildRestorePlan,
  LATEST_BACKUP_SCHEMA_VERSION,
  validateAndNormalizeBackup,
  type BackupValidationResult,
  type ConflictPolicy,
  type RestoreMode,
  type RestorePreviewSummary,
} from '../utils/backup';

export const CURRENT_BACKUP_SCHEMA_VERSION = LATEST_BACKUP_SCHEMA_VERSION;

export interface AppSetting {
  key: string;
  value: string;
}

export interface StorageIssue {
  type: 'blocked' | 'versionchange' | 'open-error';
  message: string;
}

const storageIssueListeners = new Set<(issue: StorageIssue | null) => void>();
let currentStorageIssue: StorageIssue | null = null;

function emitStorageIssue(issue: StorageIssue | null): void {
  currentStorageIssue = issue;
  for (const listener of storageIssueListeners) {
    listener(issue);
  }
}

export function subscribeStorageIssue(listener: (issue: StorageIssue | null) => void): () => void {
  storageIssueListeners.add(listener);
  listener(currentStorageIssue);
  return () => {
    storageIssueListeners.delete(listener);
  };
}

export function clearStorageIssue(): void {
  emitStorageIssue(null);
}

export function getDatabaseErrorMessage(
  error: unknown,
  fallback = 'Could not save to local storage. Please try again.'
): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = String((error as { name: unknown }).name);
    if (name === 'QuotaExceededError') {
      return 'Device storage is full. Export a backup or delete old matches.';
    }
    if (name === 'VersionError') {
      return 'A newer database version is stored on this device. Please reload the app.';
    }
    if (name === 'DatabaseClosedError' || name === 'InvalidStateError') {
      return 'Local database was closed. Please reload the app.';
    }
    if (name === 'OpenFailedError') {
      return 'Local database could not be opened. Check browser storage settings and reload.';
    }
  }
  return fallback;
}

class CreaseDatabase extends Dexie {
  players!: Table<Player, string>;
  teams!: Table<Team, string>;
  matches!: Table<Match, string>;
  deliveries!: Table<DeliveryEvent, string>;
  settings!: Table<AppSetting, string>;

  constructor() {
    super('CreaseCricketDB');

    // Schema v1: Core tables
    this.version(1).stores({
      players: 'id, name, role, createdAt',
      teams: 'id, name, shortCode, createdAt',
      matches: 'id, status, mode, date, updatedAt',
      deliveries: 'id, matchId, [matchId+inningsNumber], sequence, timestamp',
    });

    // Schema v2: Add compound index for fast bowler/striker lookups & local settings table
    this.version(2)
      .stores({
        players: 'id, name, role, createdAt, updatedAt',
        teams: 'id, name, shortCode, createdAt, updatedAt',
        matches: 'id, status, mode, date, createdAt, updatedAt',
        deliveries: 'id, matchId, [matchId+inningsNumber], [matchId+inningsNumber+sequence], strikerId, bowlerId, timestamp',
        settings: 'key',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        await tx
          .table('players')
          .toCollection()
          .modify((p: Player) => {
            if (!p.updatedAt) p.updatedAt = p.createdAt || now;
          });
        await tx
          .table('teams')
          .toCollection()
          .modify((t: Team) => {
            if (!t.updatedAt) t.updatedAt = t.createdAt || now;
          });
      });

    this.on('blocked', () => {
      emitStorageIssue({
        type: 'blocked',
        message: 'Local database update is blocked by another open Crease tab. Close other tabs and reload.',
      });
    });

    this.on('versionchange', () => {
      this.close();
      emitStorageIssue({
        type: 'versionchange',
        message: 'Local database was updated in another tab. Reload this page to continue safely.',
      });
    });
  }
}

export const db = new CreaseDatabase();

if (typeof indexedDB !== 'undefined') {
  db.open().catch((err) => {
    emitStorageIssue({
      type: 'open-error',
      message: getDatabaseErrorMessage(
        err,
        'Local storage is unavailable in this browser session. Check private browsing or storage permissions.'
      ),
    });
  });
}

/**
 * Allocates the next monotonic sequence number for a match from IndexedDB.
 * Call inside a `db.transaction('rw', [db.matches, db.deliveries], ...)` block
 * to avoid duplicate sequences from rapid double-taps or stale React props.
 */
export async function getNextMatchDeliverySequence(matchId: string): Promise<number> {
  const existing = await db.deliveries
    .where('matchId')
    .equals(matchId)
    .toArray();
  const maxSeq = existing.reduce((max, d) => Math.max(max, d.sequence), 0);
  return maxSeq + 1;
}

export async function refreshMatchSummary(
  matchId: string,
  options?: { preserveUpdatedAt?: boolean }
): Promise<Match | undefined> {
  const match = await db.matches.get(matchId);
  if (!match) return undefined;

  const allDeliveries = await db.deliveries
    .where('matchId')
    .equals(matchId)
    .toArray();

  const { battingSide: b1 } = getMatchSidesForInnings(match, 1);
  const inn1ExternalPenalties = getExternalFieldingPenaltyRuns(allDeliveries, 1);
  const inn1 = computeInnings(
    match.inningsMeta[1],
    allDeliveries,
    b1,
    match.config,
    {},
    undefined,
    inn1ExternalPenalties,
    { match }
  );

  const summary: Match['summary'] = {
    innings1: {
      runs: inn1.totalRuns,
      wickets: inn1.wickets,
      overs: inn1.oversDisplay,
      sideName: b1.name,
      shortCode: b1.shortCode,
    },
  };

  let inn2;
  if (match.inningsMeta[2]) {
    const { battingSide: b2 } = getMatchSidesForInnings(match, 2);
    const inn2ExternalPenalties = getExternalFieldingPenaltyRuns(allDeliveries, 2);
    inn2 = computeInnings(
      match.inningsMeta[2],
      allDeliveries,
      b2,
      match.config,
      {},
      inn1.totalRuns + 1,
      inn2ExternalPenalties,
      { match }
    );
    summary.innings2 = {
      runs: inn2.totalRuns,
      wickets: inn2.wickets,
      overs: inn2.oversDisplay,
      sideName: b2.name,
      shortCode: b2.shortCode,
    };
  }

  // M1 safety policy: never overwrite the last valid stored summary, status, result,
  // or target when either innings fails validation with blocking errors.
  if (inn1.hasBlockingValidationErrors || inn2?.hasBlockingValidationErrors) {
    return match;
  }

  let status = match.status;
  let result = match.result;

  if (status !== 'abandoned') {
    if (inn2 && inn2.isComplete) {
      status = 'completed';
      result = computeMatchResult(match, inn1, inn2);
    } else if (inn2) {
      status = 'live';
      result = undefined;
    } else if (inn1.isComplete && !match.inningsMeta[2]) {
      status = 'innings-break';
      result = undefined;
    } else {
      status = 'live';
      result = undefined;
    }
  }

  let inningsMeta = match.inningsMeta;
  if (match.inningsMeta[2]) {
    const syncedTarget = inn1.totalRuns + 1;
    if (match.inningsMeta[2].target !== syncedTarget) {
      inningsMeta = {
        ...match.inningsMeta,
        2: {
          ...match.inningsMeta[2],
          target: syncedTarget,
        },
      };
    }
  }

  const updated: Match = {
    ...match,
    inningsMeta,
    status,
    result,
    summary,
    updatedAt: options?.preserveUpdatedAt ? match.updatedAt : Date.now(),
  };

  await db.matches.put(updated);
  return updated;
}

export async function exportBackupPayload(): Promise<BackupPayload> {
  const [players, teams, matches, rawDeliveries] = await Promise.all([
    db.players.toArray(),
    db.teams.toArray(),
    db.matches.toArray(),
    db.deliveries.toArray(),
  ]);

  // Never export derived/computed `isFreeHit` flags
  const deliveries: DeliveryEvent[] = rawDeliveries.map(({ isFreeHit: _ignored, ...rest }) => rest);

  return {
    schemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
    app: 'crease-cricket-scorecard',
    exportedAt: new Date().toISOString(),
    players,
    teams,
    matches,
    deliveries,
  };
}

export function validateBackupPayload(raw: unknown): BackupValidationResult {
  return validateAndNormalizeBackup(raw);
}

export async function previewBackupRestore(
  payload: BackupPayload,
  mode: RestoreMode,
  policy: ConflictPolicy = 'newest'
): Promise<{ valid: boolean; error?: string; preview?: RestorePreviewSummary }> {
  const validation = validateAndNormalizeBackup(payload);
  if (!validation.valid || !validation.payload) {
    return { valid: false, error: validation.error || 'Invalid backup payload.' };
  }

  return await db.transaction('r', [db.players, db.teams, db.matches, db.deliveries], async () => {
    const [players, teams, matches, deliveries] = await Promise.all([
      db.players.toArray(),
      db.teams.toArray(),
      db.matches.toArray(),
      db.deliveries.toArray(),
    ]);
    const plan = buildRestorePlan(
      validation.payload!,
      { players, teams, matches, deliveries },
      mode,
      policy
    );
    if (!plan.valid) {
      return { valid: false, error: plan.error };
    }
    return { valid: true, preview: plan.preview };
  });
}

export async function restoreBackupPayload(
  payload: BackupPayload,
  mode: RestoreMode,
  policy: ConflictPolicy = 'newest'
): Promise<RestorePreviewSummary> {
  const validation = validateAndNormalizeBackup(payload);
  if (!validation.valid || !validation.payload) {
    throw new Error(validation.error || 'Invalid backup payload.');
  }
  const normalized = validation.payload;

  return await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
    const [players, teams, matches, deliveries] = await Promise.all([
      db.players.toArray(),
      db.teams.toArray(),
      db.matches.toArray(),
      db.deliveries.toArray(),
    ]);

    const plan = buildRestorePlan(
      normalized,
      { players, teams, matches, deliveries },
      mode,
      policy
    );
    if (!plan.valid) {
      throw new Error(plan.error || 'Backup restore failed referential integrity checks.');
    }

    if (mode === 'replace') {
      await Promise.all([
        db.players.clear(),
        db.teams.clear(),
        db.matches.clear(),
        db.deliveries.clear(),
      ]);
    } else if (plan.matchIdsToDeleteDeliveries.length > 0) {
      await db.deliveries.where('matchId').anyOf(plan.matchIdsToDeleteDeliveries).delete();
    }

    if (plan.playersToPut.length > 0) {
      await db.players.bulkPut(plan.playersToPut);
    }
    if (plan.teamsToPut.length > 0) {
      await db.teams.bulkPut(plan.teamsToPut);
    }
    if (plan.matchesToPut.length > 0) {
      await db.matches.bulkPut(plan.matchesToPut);
    }
    if (plan.deliveriesToPut.length > 0) {
      await db.deliveries.bulkPut(plan.deliveriesToPut);
    }

    for (const matchId of plan.matchIdsToRefresh) {
      await refreshMatchSummary(matchId, { preserveUpdatedAt: true });
    }

    return plan.preview;
  });
}

export async function clearAllData(): Promise<void> {
  await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
    await Promise.all([
      db.players.clear(),
      db.teams.clear(),
      db.matches.clear(),
      db.deliveries.clear(),
    ]);
  });
}

// ============================================================================
// CP-4 Transactional Runtime Integration Helpers
// ============================================================================

const CP4_VALID_BOWLER_REPLACEMENT_REASONS = new Set<string>([
  'common-player-switch',
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
  'manual',
]);

const CP4_FORCED_BOWLER_REPLACEMENT_REASONS = new Set<string>([
  'sole-remaining-batter',
  'injury',
  'unable-to-continue',
]);

const CP4_VALID_MEMBERSHIP_ACTIONS = new Set<string>([
  'add-side',
  'activate-side',
  'deactivate-side',
  'promote-common',
  'remove',
]);

function sortDeliveriesChronologically(deliveries: readonly DeliveryEvent[]): DeliveryEvent[] {
  return [...deliveries].sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
}

function getUnfinishedOverBowlerId(
  inn: ReturnType<typeof computeInnings>
): string | null {
  // End-of-over sets awaitingNewBowler=true WITHOUT clearing currentBowlerId.
  // Only treat currentBowlerId as committed when the current over is genuinely unfinished.
  return !inn.awaitingNewBowler && inn.currentOverBalls.length > 0
    ? inn.currentBowlerId
    : null;
}

function computeAuthoritativeMatchInnings(
  match: Match,
  allDeliveries: DeliveryEvent[],
  playerNameMap: Record<string, string> = {}
) {
  const inn1Sides = getMatchSidesForInnings(match, 1);
  const inn1 = computeInnings(
    match.inningsMeta[1],
    allDeliveries,
    inn1Sides.battingSide,
    match.config,
    playerNameMap,
    undefined,
    getExternalFieldingPenaltyRuns(allDeliveries, 1),
    { match }
  );

  let inn2: ReturnType<typeof computeInnings> | undefined;
  let inn2Sides: ReturnType<typeof getMatchSidesForInnings> | undefined;
  if (match.inningsMeta[2]) {
    inn2Sides = getMatchSidesForInnings(match, 2);
    inn2 = computeInnings(
      match.inningsMeta[2],
      allDeliveries,
      inn2Sides.battingSide,
      match.config,
      playerNameMap,
      inn1.totalRuns + 1,
      getExternalFieldingPenaltyRuns(allDeliveries, 2),
      { match }
    );
  }

  const activeInningsNumber: 1 | 2 = match.inningsMeta[2] ? 2 : 1;
  const activeInnings = activeInningsNumber === 2 && inn2 ? inn2 : inn1;
  const activeSides = activeInningsNumber === 2 && inn2Sides ? inn2Sides : inn1Sides;

  return { inn1, inn2, inn1Sides, inn2Sides, activeInningsNumber, activeInnings, activeSides };
}

function getRemainingEligibleBattersAtCount(
  match: Match,
  battingSideId: string,
  activeInnings: ReturnType<typeof computeInnings>,
  deliveryCountBefore: number
): string[] {
  const roster = isCommonPlayerEnabled(match)
    ? getEligibleRosterForSideAtDeliveryCount(match, battingSideId, deliveryCountBefore)
    : activeInnings.availableBatters;
  const effCfg = getEffectiveMatchConfig(match.config);
  const excluded = new Set<string>();
  for (const b of activeInnings.battingStats) {
    if (b.isOut) excluded.add(b.playerId);
    if (!effCfg.allowRetiredHurtReturn && b.isRetiredHurt) excluded.add(b.playerId);
  }
  // Exclude active, non-out batters currently occupying the crease.
  if (activeInnings.strikerId) excluded.add(activeInnings.strikerId);
  if (activeInnings.nonStrikerId) excluded.add(activeInnings.nonStrikerId);
  return Array.from(new Set(roster)).filter((id) => !excluded.has(id));
}

/**
 * Returns any membership events in `match.membershipHistory` whose
 * `effectiveAfterDeliveryCount` strictly exceeds `deliveryCount`.
 * Used to detect undo operations crossing a membership-event boundary
 * without deleting or rewriting append-only history.
 */
export function getMembershipEventsBeyondDeliveryCount(
  match: Match,
  deliveryCount: number
): MatchMembershipEvent[] {
  if (!isCommonPlayerEnabled(match) || !Array.isArray(match.membershipHistory)) {
    return [];
  }
  return match.membershipHistory.filter(
    (ev) =>
      ev &&
      typeof ev.effectiveAfterDeliveryCount === 'number' &&
      Number.isInteger(ev.effectiveAfterDeliveryCount) &&
      ev.effectiveAfterDeliveryCount > deliveryCount
  );
}

export interface RecordDeliveryAtomicallyInput {
  matchId: string;
  /** Optional expected active innings from UI; mismatched value is rejected as stale. */
  expectedInningsNumber?: 1 | 2;
  deliveryId?: string;
  strikerId: string;
  nonStrikerId?: string | null;
  bowlerId: string;
  isSwapped?: boolean;
  manualBowler?: boolean;
  manualIncomingBatterId?: string;
  manualIncomingBatterEnd?: 'striker' | 'non-striker';
  batRuns: number;
  extraType?: ExtraType;
  extraRuns: number;
  wicket?: DeliveryEvent['wicket'];
  note?: string;
  /** Optional explicit side attribution. Validated strictly if provided; auto-populated in CP mode. */
  battingSideId?: string;
  bowlingSideId?: string;
  /** Optional structured replacement reason; persisted only when applicable and valid. */
  bowlerReplacementReason?: BowlerReplacementReason;
  playerNameMap?: Record<string, string>;
  now?: number;
}

export type RecordDeliveryAtomicallyResult =
  | { status: 'saved'; delivery: DeliveryEvent; match: Match }
  | { status: 'abandoned' }
  | { status: 'rule-blocked'; error: string }
  | { status: 'validation-blocked'; error: string; issues: EligibilityIssue[] };

/**
 * Atomically reads the latest match and deliveries inside a single Dexie read-write
 * transaction, recomputes authoritative innings state, validates match rules and
 * Common Player eligibility BEFORE any write, persists the delivery, sets
 * `rulesLockedAt` on the first delivery, and refreshes the match summary.
 */
export async function recordDeliveryAtomically(
  input: RecordDeliveryAtomicallyInput
): Promise<RecordDeliveryAtomicallyResult> {
  return await db.transaction('rw', [db.matches, db.deliveries], async () => {
    const latest = await db.matches.get(input.matchId);
    if (!latest || !isMatchWritable(latest.status)) {
      return { status: 'abandoned' as const };
    }

    if (input.extraType && !isExtraAllowedByRules(input.extraType, latest.config)) {
      return {
        status: 'rule-blocked' as const,
        error: `${input.extraType.replace('-', ' ')} extras are disabled by this match's rules.`,
      };
    }
    if (
      input.wicket &&
      !isDismissalAllowedByRules(input.wicket.dismissalType, latest.config)
    ) {
      return {
        status: 'rule-blocked' as const,
        error: `${DISMISSAL_LABELS[input.wicket.dismissalType]} is disabled by this match's rules.`,
      };
    }

    const allLatest = await db.deliveries.where('matchId').equals(input.matchId).toArray();
    const allOrdered = sortDeliveriesChronologically(allLatest);
    const {
      inn1,
      activeInningsNumber,
      activeInnings,
      activeSides,
    } = computeAuthoritativeMatchInnings(latest, allOrdered, input.playerNameMap);

    if (
      input.expectedInningsNumber !== undefined &&
      input.expectedInningsNumber !== activeInningsNumber
    ) {
      return {
        status: 'validation-blocked' as const,
        error: 'The active innings changed since this screen loaded. Please refresh and retry.',
        issues: [],
      };
    }

    if (activeInnings.hasBlockingValidationErrors) {
      const firstError = activeInnings.validationIssues?.find((i) => i.severity === 'error');
      return {
        status: 'validation-blocked' as const,
        error:
          firstError?.message ||
          'Cannot record delivery because existing match state has blocking validation errors.',
        issues: [],
      };
    }

    if (activeInnings.isComplete) {
      return {
        status: 'validation-blocked' as const,
        error: 'This innings is already complete.',
        issues: [],
      };
    }

    // Validate explicit side attribution strictly in BOTH explicit CP and legacy modes.
    const sideRes = resolveDeliverySides(latest, {
      inningsNumber: activeInningsNumber,
      battingSideId: input.battingSideId,
      bowlingSideId: input.bowlingSideId,
    });
    if (!sideRes.valid) {
      return {
        status: 'validation-blocked' as const,
        error: sideRes.message,
        issues: [
          {
            code: sideRes.errorCode,
            message: sideRes.message,
          },
        ],
      };
    }

    const cpEnabled = isCommonPlayerEnabled(latest);
    const deliveryCountBefore = countBowledDeliveries(allOrdered, isNonDeliveryMatchEvent);
    const currentUnfinishedOverBowlerId = getUnfinishedOverBowlerId(activeInnings);
    const isRetirementOnly = Boolean(
      input.wicket && isNonDeliveryMatchEvent({ wicket: input.wicket } as DeliveryEvent)
    );
    const effNonStrikerId = input.nonStrikerId ?? '';

    const isMidOverReplacement = Boolean(
      !isRetirementOnly &&
        !activeInnings.awaitingNewBowler &&
        currentUnfinishedOverBowlerId &&
        input.bowlerId &&
        input.bowlerId !== currentUnfinishedOverBowlerId
    );
    const enteringBowlerEnteredBatting = Boolean(
      currentUnfinishedOverBowlerId &&
        (input.strikerId === currentUnfinishedOverBowlerId ||
          effNonStrikerId === currentUnfinishedOverBowlerId)
    );

    // Reject malformed bowlerReplacementReason if explicitly supplied.
    if (
      input.bowlerReplacementReason !== undefined &&
      (typeof input.bowlerReplacementReason !== 'string' ||
        !CP4_VALID_BOWLER_REPLACEMENT_REASONS.has(input.bowlerReplacementReason))
    ) {
      return {
        status: 'validation-blocked' as const,
        error: `Invalid bowler replacement reason "${String(input.bowlerReplacementReason)}".`,
        issues: [],
      };
    }

    let persistedReplacementReason: BowlerReplacementReason | undefined;
    if (isMidOverReplacement && input.bowlerReplacementReason) {
      persistedReplacementReason = input.bowlerReplacementReason;
    }

    if (cpEnabled) {
      // On retirement-only events, still validate batting side eligibility and explicit sides,
      // without falsely blocking on bowling quota/previous-over restrictions.
      const remainingEligibleBatters = getRemainingEligibleBattersAtCount(
        latest,
        sideRes.battingSideId,
        activeInnings,
        deliveryCountBefore
      );

      if (isRetirementOnly) {
        const snapshot = getMembershipStateAtDeliveryCount(latest, deliveryCountBefore);
        const batEligibleSet = new Set(
          sideRes.battingSideId === latest.sideA.id
            ? snapshot.sideA.eligibleIds
            : snapshot.sideB.eligibleIds
        );
        const retIssues: EligibilityIssue[] = [];
        if (input.strikerId && !batEligibleSet.has(input.strikerId)) {
          retIssues.push({
            code: 'batter-not-eligible-on-side',
            playerId: input.strikerId,
            sideId: sideRes.battingSideId,
            message: `Striker "${input.strikerId}" is not eligible for batting side "${sideRes.battingSideId}".`,
          });
        }
        if (effNonStrikerId && !batEligibleSet.has(effNonStrikerId)) {
          retIssues.push({
            code: 'batter-not-eligible-on-side',
            playerId: effNonStrikerId,
            sideId: sideRes.battingSideId,
            message: `Non-striker "${effNonStrikerId}" is not eligible for batting side "${sideRes.battingSideId}".`,
          });
        }
        if (input.wicket?.nextBatterId && !batEligibleSet.has(input.wicket.nextBatterId)) {
          retIssues.push({
            code: 'pending-batter-not-eligible-on-side',
            playerId: input.wicket.nextBatterId,
            sideId: sideRes.battingSideId,
            message: `Pending incoming batter "${input.wicket.nextBatterId}" is not eligible for batting side "${sideRes.battingSideId}".`,
          });
        }
        if (retIssues.length > 0) {
          return {
            status: 'validation-blocked' as const,
            error: retIssues[0].message,
            issues: retIssues,
          };
        }
      } else {
        if (!input.strikerId || !input.bowlerId) {
          return {
            status: 'validation-blocked' as const,
            error: 'Assign striker and bowler first.',
            issues: [],
          };
        }

        // Enforce required reason for forced mid-over replacement where departing bowler enters batting.
        if (
          isMidOverReplacement &&
          enteringBowlerEnteredBatting &&
          input.manualBowler === true &&
          (!persistedReplacementReason ||
            !CP4_FORCED_BOWLER_REPLACEMENT_REASONS.has(persistedReplacementReason))
        ) {
          return {
            status: 'validation-blocked' as const,
            error:
              'Forced mid-over bowler replacement requires a valid bowlerReplacementReason (sole-remaining-batter, injury, or unable-to-continue).',
            issues: [],
          };
        }
        if (
          isMidOverReplacement &&
          enteringBowlerEnteredBatting &&
          input.manualBowler === true &&
          persistedReplacementReason !== 'sole-remaining-batter'
        ) {
          return {
            status: 'validation-blocked' as const,
            error:
              'Entering batting while committed to an unfinished over requires bowlerReplacementReason "sole-remaining-batter" and an explicit replacement bowler.',
            issues: [
              {
                code: 'bowler-committed-to-unfinished-over',
                playerId: currentUnfinishedOverBowlerId || undefined,
                sideId: sideRes.bowlingSideId,
                message:
                  'Entering batting while committed to an unfinished over requires bowlerReplacementReason "sole-remaining-batter" and an explicit replacement bowler.',
              },
            ],
          };
        }

        const isPendingManualBatter = Boolean(
          input.manualIncomingBatterId &&
            input.manualIncomingBatterId !== input.strikerId &&
            input.manualIncomingBatterId !== effNonStrikerId
        );
        const pendingIncomingBatterId =
          input.wicket?.nextBatterId ||
          (isPendingManualBatter ? input.manualIncomingBatterId : undefined);

        const bowlerLegalBallsForSide = getBowlerLegalBallsForSide(
          latest,
          allOrdered,
          input.bowlerId,
          sideRes.bowlingSideId,
          isLegalDelivery
        );

        const eligResult = validateCommonPlayerDeliveryEligibility({
          match: latest,
          inningsNumber: activeInningsNumber,
          deliveryCountBefore,
          battingSideId: sideRes.battingSideId,
          bowlingSideId: sideRes.bowlingSideId,
          strikerId: input.strikerId,
          nonStrikerId: effNonStrikerId || null,
          pendingIncomingBatterId,
          bowlerId: input.bowlerId,
          fielderId: input.wicket?.fielderId || null,
          isNewOver: activeInnings.awaitingNewBowler,
          isMidOverReplacement,
          explicitlySelectedByScorer: input.manualBowler === true,
          lastOverBowlerIdForSide: activeInnings.lastOverBowlerId,
          bowlerLegalBallsForSide,
          currentUnfinishedOverBowlerId,
          remainingEligibleBatters,
          bowlerReplacementReason: persistedReplacementReason,
        });

        if (!eligResult.valid) {
          return {
            status: 'validation-blocked' as const,
            error: eligResult.issues[0]?.message || 'Delivery failed Common Player eligibility validation.',
            issues: eligResult.issues,
          };
        }
      }
    }

    const sequence = await getNextMatchDeliverySequence(input.matchId);
    const now = input.now ?? Date.now();
    const rawEvent = buildRecordedDeliveryEvent({
      id: input.deliveryId || generateId('d'),
      matchId: input.matchId,
      inningsNumber: activeInningsNumber,
      sequence,
      timestamp: now,
      effStrikerId: input.strikerId,
      effNonStrikerId,
      effBowlerId: input.bowlerId,
      isSwapped: Boolean(input.isSwapped),
      manualBowler: Boolean(input.manualBowler),
      manualIncomingBatterId: input.manualIncomingBatterId,
      manualIncomingBatterEnd: input.manualIncomingBatterId
        ? input.manualIncomingBatterEnd || activeInnings.awaitingBatterEnd || 'striker'
        : undefined,
      batRuns: input.batRuns,
      extraType: input.extraType,
      extraRuns: input.extraRuns,
      wicket: input.wicket,
      note: input.note,
      // Explicitly persist side attribution for CP deliveries (or caller-validated explicit legacy sides).
      battingSideId:
        cpEnabled || input.battingSideId !== undefined ? sideRes.battingSideId : undefined,
      bowlingSideId:
        cpEnabled || input.bowlingSideId !== undefined ? sideRes.bowlingSideId : undefined,
      bowlerReplacementReason: cpEnabled ? persistedReplacementReason : undefined,
    });
    const event = stripDerivedDeliveryFields(rawEvent);

    // Pre-write safety verification in explicit CP mode: NEVER persist a delivery that
    // triggers blocking validation errors inside computeInnings (do not rely on refreshMatchSummary).
    if (cpEnabled) {
      const candidateAll = [...allOrdered, event];
      const verifyInn = computeInnings(
        latest.inningsMeta[activeInningsNumber]!,
        candidateAll,
        activeSides.battingSide,
        latest.config,
        input.playerNameMap,
        activeInningsNumber === 2 ? inn1.totalRuns + 1 : undefined,
        getExternalFieldingPenaltyRuns(candidateAll, activeInningsNumber),
        { match: latest }
      );
      if (verifyInn.hasBlockingValidationErrors) {
        const firstError = verifyInn.validationIssues?.find((i) => i.severity === 'error');
        return {
          status: 'validation-blocked' as const,
          error:
            firstError?.message ||
            'Delivery failed innings validation and was not saved.',
          issues: [],
        };
      }
    }

    await db.deliveries.put(event);
    if (allOrdered.length === 0 && latest.config.rulesLockedAt === undefined) {
      await db.matches.put({
        ...latest,
        config: { ...latest.config, rulesLockedAt: now },
        updatedAt: now,
      });
    }
    const refreshed = await refreshMatchSummary(input.matchId);
    return { status: 'saved' as const, delivery: event, match: refreshed || latest };
  });
}

export interface MembershipChangeSpec {
  id?: string;
  playerId: string;
  sideId?: string;
  action: MatchMembershipAction;
  reason?: MatchMembershipReason;
  bowlerReplacementReason?: BowlerReplacementReason;
}

export interface ApplyMembershipChangeAtomicallyInput {
  matchId: string;
  /** One event or an ordered atomic group (e.g. ['promote-common', 'add-side']). */
  events: MembershipChangeSpec[];
  /** Required when removing/deactivating an active or unfinished-over bowler via forced exception. */
  forcedException?: {
    reason: ForcedMembershipExceptionReason;
    replacementBowlerId?: string | null;
    explicitlySelectedByScorer?: boolean;
    /** Optional override for fail-closed tests; defaults to computed legal balls for side. */
    replacementBowlerLegalBallsForSide?: number;
  };
  /** Optional active fielder ID for independent fielding-role protection (never silently cleared). */
  activeFielderId?: string | null;
  playerNameMap?: Record<string, string>;
  now?: number;
}

export type ApplyMembershipChangeAtomicallyResult =
  | {
      status: 'saved';
      match: Match;
      appendedEvents: MatchMembershipEvent[];
      effectiveAfterDeliveryCount: number;
      replacementBowlerId?: string;
      unfinishedOverNumber?: number;
      unfinishedOverLegalBalls?: number;
    }
  | { status: 'abandoned' }
  | {
      status: 'validation-blocked';
      error: string;
      issues: MembershipChangeIssue[];
      requiresExplicitBowlerReplacement?: boolean;
    };

/**
 * Atomically validates and appends one or more match-time membership events inside a
 * single Dexie read-write transaction over `matches` and `deliveries`.
 *
 * - Never mutates `match.commonPlayerIds` or rewrites existing `membershipHistory`.
 * - Never modifies completed deliveries or restarts unfinished overs.
 * - Derives `effectiveAfterDeliveryCount` via `countBowledDeliveries` (wides/no-balls
 *   included; non-delivery retirement/timed-out events excluded).
 * - Derives `currentUnfinishedOverBowlerId` strictly when
 *   `!inn.awaitingNewBowler && inn.currentOverBalls.length > 0`.
 * - Fails closed when validation fails or replacement quota count is missing/invalid.
 */
export async function applyMembershipChangeAtomically(
  input: ApplyMembershipChangeAtomicallyInput
): Promise<ApplyMembershipChangeAtomicallyResult> {
  return await db.transaction('rw', [db.matches, db.deliveries], async () => {
    const latest = await db.matches.get(input.matchId);
    if (!latest || !isMatchWritable(latest.status)) {
      return { status: 'abandoned' as const };
    }

    if (!isCommonPlayerEnabled(latest)) {
      return {
        status: 'validation-blocked' as const,
        error: 'Common Player mode is not enabled for this match.',
        issues: [],
      };
    }

    if (!Array.isArray(input.events) || input.events.length === 0) {
      return {
        status: 'validation-blocked' as const,
        error: 'At least one membership change event is required.',
        issues: [],
      };
    }

    const allLatest = await db.deliveries.where('matchId').equals(input.matchId).toArray();
    const allOrdered = sortDeliveriesChronologically(allLatest);
    const effectiveAfterDeliveryCount = countBowledDeliveries(allOrdered, isNonDeliveryMatchEvent);

    const { activeInnings } = computeAuthoritativeMatchInnings(
      latest,
      allOrdered,
      input.playerNameMap
    );

    if (activeInnings.hasBlockingValidationErrors) {
      const firstError = activeInnings.validationIssues?.find((i) => i.severity === 'error');
      return {
        status: 'validation-blocked' as const,
        error:
          firstError?.message ||
          'Cannot change membership because existing match state has blocking validation errors.',
        issues: [],
      };
    }

    // End-of-over leaves currentBowlerId populated while awaitingNewBowler=true.
    // Only treat the bowler as committed/active when NOT awaiting a new over bowler.
    const currentUnfinishedOverBowlerId = getUnfinishedOverBowlerId(activeInnings);
    const activeBowlerId = activeInnings.awaitingNewBowler ? null : activeInnings.currentBowlerId;

    const remainingEligibleBatters = getRemainingEligibleBattersAtCount(
      latest,
      activeInnings.battingSideId,
      activeInnings,
      effectiveAfterDeliveryCount
    );

    let forcedExceptionInput:
      | {
          reason: ForcedMembershipExceptionReason;
          replacementBowlerId?: string | null;
          explicitlySelectedByScorer?: boolean;
          replacementLastOverBowlerIdForSide?: string | null;
          replacementBowlerLegalBallsForSide?: number;
          remainingEligibleBatters?: readonly string[];
        }
      | undefined;

    if (input.forcedException) {
      const repId = input.forcedException.replacementBowlerId ?? undefined;
      const computedLegalBalls =
        input.forcedException.replacementBowlerLegalBallsForSide !== undefined
          ? input.forcedException.replacementBowlerLegalBallsForSide
          : repId
            ? getBowlerLegalBallsForSide(
                latest,
                allOrdered,
                repId,
                activeInnings.bowlingSideId,
                isLegalDelivery
              )
            : undefined;
      forcedExceptionInput = {
        reason: input.forcedException.reason,
        replacementBowlerId: repId,
        explicitlySelectedByScorer: input.forcedException.explicitlySelectedByScorer,
        replacementLastOverBowlerIdForSide: activeInnings.lastOverBowlerId,
        replacementBowlerLegalBallsForSide: computedLegalBalls,
        remainingEligibleBatters,
      };
    }

    const activeRoles = {
      strikerId: activeInnings.strikerId,
      nonStrikerId: activeInnings.nonStrikerId,
      activeBowlerId,
      activeFielderId: input.activeFielderId ?? null,
      currentUnfinishedOverBowlerId,
      bowlingSideId: activeInnings.bowlingSideId,
    };

    const existingHistory = Array.isArray(latest.membershipHistory)
      ? latest.membershipHistory
      : [];
    if (latest.membershipHistory !== undefined && !Array.isArray(latest.membershipHistory)) {
      return {
        status: 'validation-blocked' as const,
        error: 'Existing match membershipHistory is malformed and cannot be modified safely.',
        issues: [],
      };
    }

    const now = input.now ?? Date.now();
    const appendedEvents: MatchMembershipEvent[] = [];
    const seenEventIds = new Set(existingHistory.map((ev) => ev.id));
    let simulatedHistory = [...existingHistory];
    let simulatedMatch: Match = { ...latest, membershipHistory: simulatedHistory };
    let usedForcedReplacement = false;

    for (const spec of input.events) {
      if (!spec || typeof spec.playerId !== 'string' || spec.playerId.trim() === '') {
        return {
          status: 'validation-blocked' as const,
          error: 'Membership change requires a valid non-empty playerId.',
          issues: [],
        };
      }
      if (!CP4_VALID_MEMBERSHIP_ACTIONS.has(spec.action)) {
        return {
          status: 'validation-blocked' as const,
          error: `Invalid membership action "${String(spec.action)}".`,
          issues: [],
        };
      }
      if (
        spec.bowlerReplacementReason !== undefined &&
        !CP4_VALID_BOWLER_REPLACEMENT_REASONS.has(spec.bowlerReplacementReason)
      ) {
        return {
          status: 'validation-blocked' as const,
          error: `Invalid bowlerReplacementReason "${String(spec.bowlerReplacementReason)}".`,
          issues: [],
        };
      }

      if (spec.action !== 'promote-common') {
        if (
          typeof spec.sideId !== 'string' ||
          (spec.sideId !== latest.sideA.id && spec.sideId !== latest.sideB.id)
        ) {
          return {
            status: 'validation-blocked' as const,
            error: `Membership action "${spec.action}" requires a valid match sideId.`,
            issues: [
              {
                code: 'invalid-side-id',
                playerId: spec.playerId,
                sideId: spec.sideId,
                message: `Action "${spec.action}" requires a valid match sideId.`,
              },
            ],
          };
        }
      }

      if (spec.action === 'remove' || spec.action === 'deactivate-side') {
        const check = validateMembershipChangeAgainstActiveRoles({
          match: simulatedMatch,
          deliveryCountBefore: effectiveAfterDeliveryCount,
          event: {
            playerId: spec.playerId,
            sideId: spec.sideId,
            action: spec.action,
            effectiveAfterDeliveryCount,
          },
          activeRoles,
          forcedException: forcedExceptionInput,
        });
        if (!check.valid) {
          return {
            status: 'validation-blocked' as const,
            error: check.issues[0]?.message || 'Membership change violates active-role protection.',
            issues: check.issues,
            requiresExplicitBowlerReplacement: check.requiresExplicitBowlerReplacement,
          };
        }
        if (
          forcedExceptionInput &&
          (spec.playerId === currentUnfinishedOverBowlerId || spec.playerId === activeBowlerId)
        ) {
          usedForcedReplacement = true;
        }
      }

      let id = spec.id && spec.id.trim() !== '' ? spec.id.trim() : generateId('mem');
      while (seenEventIds.has(id)) {
        id = generateId('mem');
      }
      seenEventIds.add(id);

      const newEvent: MatchMembershipEvent = {
        id,
        playerId: spec.playerId,
        ...(spec.action !== 'promote-common' && spec.sideId ? { sideId: spec.sideId } : {}),
        action: spec.action,
        effectiveAfterDeliveryCount,
        ...(spec.reason ? { reason: spec.reason } : {}),
        ...(spec.bowlerReplacementReason
          ? { bowlerReplacementReason: spec.bowlerReplacementReason }
          : {}),
        recordedAt: now,
      };
      appendedEvents.push(newEvent);
      simulatedHistory = [...simulatedHistory, newEvent];
      simulatedMatch = { ...latest, membershipHistory: simulatedHistory };

      // Replay check on the evolving match snapshot to ensure no error-severity membership issue is introduced.
      const replayCheck = getMembershipStateAtDeliveryCount(
        simulatedMatch,
        effectiveAfterDeliveryCount
      );
      const replayError = replayCheck.issues.find(
        (iss) => iss.severity === 'error' && iss.eventId === newEvent.id
      );
      if (replayError) {
        return {
          status: 'validation-blocked' as const,
          error: replayError.message,
          issues: [],
        };
      }
    }

    const updatedMatch: Match = {
      ...latest,
      membershipHistory: simulatedHistory,
      updatedAt: now,
    };
    await db.matches.put(updatedMatch);
    const refreshed = await refreshMatchSummary(input.matchId);

    const currentOverBall = activeInnings.currentOverBalls[0];
    const currentOverLegalBalls = activeInnings.currentOverBalls.filter((b) => b.isLegal).length;

    return {
      status: 'saved' as const,
      match: refreshed || updatedMatch,
      appendedEvents,
      effectiveAfterDeliveryCount,
      ...(usedForcedReplacement && forcedExceptionInput?.replacementBowlerId
        ? {
            replacementBowlerId: forcedExceptionInput.replacementBowlerId,
            unfinishedOverNumber: currentOverBall?.overNumber,
            unfinishedOverLegalBalls: currentOverLegalBalls,
          }
        : {}),
    };
  });
}

export interface StartSecondInningsAtomicallyInput {
  matchId: string;
  openerStrikerId: string;
  openerNonStrikerId?: string;
  openingBowlerId: string;
  playerNameMap?: Record<string, string>;
  now?: number;
}

export type StartSecondInningsAtomicallyResult =
  | { status: 'started'; match: Match; maxWicketsAtStart: number; target: number }
  | { status: 'abandoned' }
  | { status: 'exists' }
  | { status: 'validation-blocked'; error: string };

/**
 * Atomically starts the 2nd innings inside a Dexie read-write transaction by
 * recomputing authoritative 1st-innings totals from IndexedDB and freezing
 * `inningsMeta[2].maxWicketsAtStart`.
 */
export async function startSecondInningsAtomically(
  input: StartSecondInningsAtomicallyInput
): Promise<StartSecondInningsAtomicallyResult> {
  return await db.transaction('rw', [db.matches, db.deliveries], async () => {
    const latest = await db.matches.get(input.matchId);
    if (!latest || !isMatchWritable(latest.status)) {
      return { status: 'abandoned' as const };
    }
    if (latest.inningsMeta[2]) {
      return { status: 'exists' as const };
    }

    const allLatest = await db.deliveries.where('matchId').equals(input.matchId).toArray();
    const allOrdered = sortDeliveriesChronologically(allLatest);
    const { inn1 } = computeAuthoritativeMatchInnings(latest, allOrdered, input.playerNameMap);

    if (inn1.hasBlockingValidationErrors) {
      const firstError = inn1.validationIssues?.find((i) => i.severity === 'error');
      return {
        status: 'validation-blocked' as const,
        error:
          firstError?.message ||
          'Cannot start 2nd innings while 1st innings has blocking validation errors.',
      };
    }

    const inn2Sides = getMatchSidesForInnings(latest, 2);
    const nonStrikerId =
      input.openerNonStrikerId && input.openerNonStrikerId !== input.openerStrikerId
        ? input.openerNonStrikerId
        : '';

    const deliveryCountBeforeInn2 = countBowledDeliveries(allOrdered, isNonDeliveryMatchEvent);
    const cpEnabled = isCommonPlayerEnabled(latest);

    const eligibleBattingRoster = cpEnabled
      ? getEligibleRosterForSideAtDeliveryCount(
          latest,
          inn2Sides.battingSide.id,
          deliveryCountBeforeInn2
        )
      : inn2Sides.battingSide.playerIds;
    const eligibleBowlingRoster = cpEnabled
      ? getEligibleRosterForSideAtDeliveryCount(
          latest,
          inn2Sides.bowlingSide.id,
          deliveryCountBeforeInn2
        )
      : inn2Sides.bowlingSide.playerIds;

    if (cpEnabled) {
      const batSet = new Set(eligibleBattingRoster);
      const bowlSet = new Set(eligibleBowlingRoster);
      if (!batSet.has(input.openerStrikerId)) {
        return {
          status: 'validation-blocked' as const,
          error: `Opening striker "${input.openerStrikerId}" is not eligible for batting side "${inn2Sides.battingSide.id}".`,
        };
      }
      if (nonStrikerId && !batSet.has(nonStrikerId)) {
        return {
          status: 'validation-blocked' as const,
          error: `Opening non-striker "${nonStrikerId}" is not eligible for batting side "${inn2Sides.battingSide.id}".`,
        };
      }
      if (!bowlSet.has(input.openingBowlerId)) {
        return {
          status: 'validation-blocked' as const,
          error: `Opening bowler "${input.openingBowlerId}" is not eligible for bowling side "${inn2Sides.bowlingSide.id}".`,
        };
      }
      if (
        input.openingBowlerId === input.openerStrikerId ||
        (nonStrikerId && input.openingBowlerId === nonStrikerId)
      ) {
        return {
          status: 'validation-blocked' as const,
          error: 'A player cannot open both batting and bowling on the first ball of the 2nd innings.',
        };
      }
    }

    const uniqueEligibleBattingCount = new Set(eligibleBattingRoster).size;
    const maxWicketsAtStart = computeMaxWicketsFromConfig(
      latest.config,
      uniqueEligibleBattingCount
    );
    const target = inn1.totalRuns + 1;
    const now = input.now ?? Date.now();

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
          openerStrikerId: input.openerStrikerId,
          openerNonStrikerId: nonStrikerId,
          openingBowlerId: input.openingBowlerId,
          maxWicketsAtStart,
          target,
          startedAt: now,
        },
      },
      updatedAt: now,
    };

    await db.matches.put(updated);
    const refreshed = await refreshMatchSummary(input.matchId);
    return {
      status: 'started' as const,
      match: refreshed || updated,
      maxWicketsAtStart,
      target,
    };
  });
}
