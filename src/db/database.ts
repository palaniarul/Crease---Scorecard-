import Dexie, { type Table } from 'dexie';
import type { BackupPayload, DeliveryEvent, Match, Player, Team } from '../types/cricket';
import { computeInnings, computeMatchResult, getMatchSidesForInnings } from '../engine/scoring';

export const CURRENT_BACKUP_SCHEMA_VERSION = 2;

export interface AppSetting {
  key: string;
  value: string;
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
  }
}

export const db = new CreaseDatabase();

export async function refreshMatchSummary(matchId: string): Promise<Match | undefined> {
  const match = await db.matches.get(matchId);
  if (!match) return undefined;

  const allDeliveries = await db.deliveries
    .where('matchId')
    .equals(matchId)
    .toArray();

  const { battingSide: b1 } = getMatchSidesForInnings(match, 1);
  const inn1 = computeInnings(match.inningsMeta[1], allDeliveries, b1, match.config);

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
    inn2 = computeInnings(
      match.inningsMeta[2],
      allDeliveries,
      b2,
      match.config,
      {},
      inn1.totalRuns + 1
    );
    summary.innings2 = {
      runs: inn2.totalRuns,
      wickets: inn2.wickets,
      overs: inn2.oversDisplay,
      sideName: b2.name,
      shortCode: b2.shortCode,
    };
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

  const updated: Match = {
    ...match,
    status,
    result,
    summary,
    updatedAt: Date.now(),
  };

  await db.matches.put(updated);
  return updated;
}

export async function exportBackupPayload(): Promise<BackupPayload> {
  const [players, teams, matches, deliveries] = await Promise.all([
    db.players.toArray(),
    db.teams.toArray(),
    db.matches.toArray(),
    db.deliveries.toArray(),
  ]);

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

export function validateBackupPayload(raw: unknown): {
  valid: boolean;
  error?: string;
  payload?: BackupPayload;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Backup file must be a valid JSON object.' };
  }
  const obj = raw as Partial<BackupPayload>;
  if (obj.app !== 'crease-cricket-scorecard') {
    return { valid: false, error: 'This JSON file is not a Crease Cricket Scorecard backup.' };
  }
  if (!Array.isArray(obj.players) || !Array.isArray(obj.teams) || !Array.isArray(obj.matches) || !Array.isArray(obj.deliveries)) {
    return { valid: false, error: 'Backup is missing required collections (players, teams, matches, deliveries).' };
  }
  for (const p of obj.players) {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') {
      return { valid: false, error: 'Backup contains an invalid player record.' };
    }
  }
  for (const t of obj.teams) {
    if (!t || typeof t.id !== 'string' || typeof t.name !== 'string') {
      return { valid: false, error: 'Backup contains an invalid team record.' };
    }
  }
  for (const m of obj.matches) {
    if (!m || typeof m.id !== 'string' || !m.config || !m.sideA || !m.sideB || !m.inningsMeta?.[1]) {
      return { valid: false, error: 'Backup contains an invalid match record.' };
    }
  }
  for (const d of obj.deliveries) {
    if (!d || typeof d.id !== 'string' || typeof d.matchId !== 'string' || typeof d.sequence !== 'number') {
      return { valid: false, error: 'Backup contains an invalid delivery event.' };
    }
  }
  return { valid: true, payload: obj as BackupPayload };
}

export async function restoreBackupPayload(
  payload: BackupPayload,
  mode: 'replace' | 'merge'
): Promise<void> {
  await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
    if (mode === 'replace') {
      await Promise.all([
        db.players.clear(),
        db.teams.clear(),
        db.matches.clear(),
        db.deliveries.clear(),
      ]);
    }
    await db.players.bulkPut(payload.players);
    await db.teams.bulkPut(payload.teams);
    await db.matches.bulkPut(payload.matches);
    await db.deliveries.bulkPut(payload.deliveries);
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
