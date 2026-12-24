import Dexie, { type Table } from 'dexie';
import type { BackupPayload, DeliveryEvent, Match, Player, Team } from '../types/cricket';
import {
  computeInnings,
  computeMatchResult,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
} from '../engine/scoring';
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
