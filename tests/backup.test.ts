import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_APP_ID,
  buildRestorePlan,
  LATEST_BACKUP_SCHEMA_VERSION,
  MAX_BACKUP_FILE_BYTES,
  SUPPORTED_BACKUP_SCHEMA_VERSIONS,
  validateAndNormalizeBackup,
  validateBackupFileSize,
  validateDeliveryReferences,
} from '../src/utils/backup.ts';
import { isCommonPlayerInMatch, resolveDeliverySides } from '../src/engine/commonPlayer.ts';
import { computeInnings, getMatchSidesForInnings } from '../src/engine/scoring.ts';
import type {
  BackupPayload,
  BowlerReplacementReason,
  DeliveryEvent,
  Match,
  MatchMembershipAction,
  MatchMembershipEvent,
  MatchMembershipReason,
  Player,
  Team,
} from '../src/types/cricket.ts';

const NOW = 1_700_000_000_000;

function makePlayer(id = 'p1', updatedAt = 2000, createdAt = 1000): Player {
  return {
    id,
    name: `Player ${id}`,
    shortName: `P. ${id}`,
    role: 'batter',
    battingStyle: 'right-hand',
    bowlingStyle: 'right-arm-off-spin',
    jerseyNumber: 7,
    createdAt,
    updatedAt,
  };
}

function makeTeam(id = 't1', playerIds: string[] = ['p1', 'p2'], updatedAt = 2000, createdAt = 1000): Team {
  return {
    id,
    name: `Team ${id}`,
    shortCode: id.toUpperCase().slice(0, 3),
    accentColor: '#0E6B47',
    playerIds,
    createdAt,
    updatedAt,
  };
}

function makeMatch(
  id = 'm1',
  updatedAt = 2000,
  createdAt = 1000,
  overrides: Partial<Match> = {}
): Match {
  return {
    id,
    title: 'Test Match',
    venue: 'Main Ground',
    date: '2026-12-20',
    mode: 'team',
    status: 'live',
    config: {
      mode: 'team',
      oversPerInnings: 5,
      ballsPerOver: 6,
      playersPerSide: 6,
      lastManBatting: false,
      widePenalty: 1,
      noBallPenalty: 1,
      reballWides: true,
      reballNoBalls: true,
      freeHitOnNoBall: true,
    },
    sideA: { id: 't1', name: 'Team A', shortCode: 'TMA', accentColor: '#0E6B47', playerIds: ['p1', 'p2'] },
    sideB: { id: 't2', name: 'Team B', shortCode: 'TMB', accentColor: '#1D4ED8', playerIds: ['p3', 'p4'] },
    tossWinnerSideId: 't1',
    tossDecision: 'bat',
    battingFirstSideId: 't1',
    currentInningsNumber: 1,
    inningsMeta: {
      1: {
        inningsNumber: 1,
        battingSideId: 't1',
        bowlingSideId: 't2',
        openerStrikerId: 'p1',
        openerNonStrikerId: 'p2',
        openingBowlerId: 'p3',
        startedAt: createdAt,
      },
    },
    createdAt,
    updatedAt,
    ...overrides,
  };
}

function makeDelivery(
  id: string,
  matchId: string,
  sequence: number,
  batRuns = 1,
  timestamp = 1500
): DeliveryEvent {
  return {
    id,
    matchId,
    inningsNumber: 1,
    sequence,
    timestamp,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'p3',
    batRuns,
    extraRuns: 0,
  };
}

function makeValidBackup(overrides: Partial<BackupPayload> = {}): BackupPayload {
  return {
    schemaVersion: LATEST_BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    exportedAt: '2026-12-20T01:00:00.000Z',
    players: [makePlayer('p1'), makePlayer('p2'), makePlayer('p3'), makePlayer('p4')],
    teams: [makeTeam('t1', ['p1', 'p2']), makeTeam('t2', ['p3', 'p4'])],
    matches: [makeMatch('m1')],
    deliveries: [makeDelivery('d1', 'm1', 1, 4), makeDelivery('d2', 'm1', 2, 1)],
    ...overrides,
  };
}

describe('B2.1 — Backup schema validation and v1/v2/v3→v4 migration', () => {
  it('accepts valid v4 backups without migration flag', () => {
    assert.deepEqual(SUPPORTED_BACKUP_SCHEMA_VERSIONS, [1, 2, 3, 4]);
    assert.equal(LATEST_BACKUP_SCHEMA_VERSION, 4);
    const res = validateAndNormalizeBackup(makeValidBackup(), NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 4);
    assert.equal(res.migratedFrom, undefined);
    assert.equal(res.payload?.schemaVersion, 4);
  });

  it('migrates v3 backups to v4 without injecting CP-1 defaults', () => {
    const v3Raw = { ...makeValidBackup(), schemaVersion: 3 };
    const res = validateAndNormalizeBackup(v3Raw, NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 3);
    assert.equal(res.migratedFrom, 3);
    assert.equal(res.payload?.schemaVersion, 4);
    assert.equal(res.payload?.matches[0].commonPlayerMode, undefined);
    assert.equal(res.payload?.matches[0].commonPlayerIds, undefined);
    assert.equal(res.payload?.matches[0].membershipHistory, undefined);
    assert.equal(res.payload?.matches[0].inningsMeta[1].maxWicketsAtStart, undefined);
    assert.equal(res.payload?.deliveries[0].battingSideId, undefined);
    assert.equal(res.payload?.deliveries[0].bowlingSideId, undefined);
    assert.equal(res.payload?.deliveries[0].bowlerReplacementReason, undefined);
  });

  it('migrates v2 backups to v4 preserving timestamps and legacy noBallPenalty without injecting defaults', () => {
    const v2Raw = { ...makeValidBackup(), schemaVersion: 2 };
    const res = validateAndNormalizeBackup(v2Raw, NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 2);
    assert.equal(res.migratedFrom, 2);
    assert.equal(res.payload?.schemaVersion, 4);
    assert.equal(res.payload?.matches[0].config.noBallPenalty, 1);
    assert.equal(res.payload?.matches[0].config.allowByes, undefined);
    assert.equal(res.payload?.matches[0].commonPlayerMode, undefined);
    assert.equal(res.payload?.deliveries[0].overthrowRuns, undefined);
  });

  it('migrates v1 backups to v4 and backfills missing updatedAt from createdAt or now', () => {
    const v1Player = { ...makePlayer('p1', 0, 5000) } as Record<string, unknown>;
    delete v1Player.updatedAt;
    const v1Team = { ...makeTeam('t1', ['p1'], 0, 0) } as Record<string, unknown>;
    delete v1Team.updatedAt;
    const v1Match = { ...makeMatch('m1', 0, 7000) } as Record<string, unknown>;
    delete v1Match.updatedAt;

    const raw = {
      schemaVersion: 1,
      app: BACKUP_APP_ID,
      exportedAt: '2026-01-01T00:00:00.000Z',
      players: [v1Player],
      teams: [v1Team],
      matches: [v1Match],
      deliveries: [makeDelivery('d1', 'm1', 1, 6)],
    };

    const res = validateAndNormalizeBackup(raw, NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 1);
    assert.equal(res.migratedFrom, 1);
    assert.equal(res.payload?.schemaVersion, 4);
    assert.equal(res.payload?.players[0].updatedAt, 5000);
    assert.equal(res.payload?.teams[0].updatedAt, NOW);
    assert.equal(res.payload?.matches[0].updatedAt, 7000);
    assert.equal(res.payload?.matches[0].config.noBallPenalty, 1);
    assert.equal(res.payload?.matches[0].config.allowOverthrows, undefined);
    assert.equal(res.payload?.matches[0].commonPlayerMode, undefined);
  });

  it('rejects missing, non-integer, zero, negative, and future schema versions', () => {
    for (const badVersion of [undefined, null, '4', 3.5, Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 5, 99]) {
      const raw = { ...makeValidBackup(), schemaVersion: badVersion };
      const res = validateAndNormalizeBackup(raw, NOW);
      assert.equal(res.valid, false, `Expected schemaVersion=${String(badVersion)} to fail`);
    }
  });
});

describe('B2.2 — Strict payload validation', () => {
  it('rejects wrong app identifier and non-object roots', () => {
    assert.equal(validateAndNormalizeBackup(null, NOW).valid, false);
    assert.equal(validateAndNormalizeBackup([], NOW).valid, false);
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), app: 'other-app' }, NOW).valid, false);
  });

  it('rejects missing or unparseable exportedAt', () => {
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), exportedAt: '' }, NOW).valid, false);
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), exportedAt: 'not-a-date' }, NOW).valid, false);
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), exportedAt: 12345 }, NOW).valid, false);
  });

  it('rejects invalid config numeric boundaries, NaN, and Infinity', () => {
    const base = makeValidBackup();
    const badConfigs = [
      { ...base.matches[0].config, oversPerInnings: 0 },
      { ...base.matches[0].config, oversPerInnings: 5.5 },
      { ...base.matches[0].config, oversPerInnings: Number.NaN },
      { ...base.matches[0].config, ballsPerOver: 0 },
      { ...base.matches[0].config, ballsPerOver: 25 },
      { ...base.matches[0].config, playersPerSide: 0 },
      { ...base.matches[0].config, playersPerSide: 31 },
      { ...base.matches[0].config, widePenalty: -1 },
      { ...base.matches[0].config, widePenalty: 21 },
      { ...base.matches[0].config, noBallPenalty: Number.POSITIVE_INFINITY },
      { ...base.matches[0].config, maxOversPerBowler: 6 }, // > oversPerInnings (5)
      { ...base.matches[0].config, maxWicketsOverride: 0 },
      { ...base.matches[0].config, maxWicketsOverride: 7 }, // > playersPerSide (6)
      { ...base.matches[0].config, allowedDismissals: { bogus: true } as unknown as Match['config']['allowedDismissals'] },
      { ...base.matches[0].config, allowByes: 'yes' as unknown as boolean },
    ];

    for (const config of badConfigs) {
      const candidate = makeValidBackup({ matches: [makeMatch('m1', 2000, 1000, { config })] });
      assert.equal(validateAndNormalizeBackup(candidate, NOW).valid, false);
    }

    // Aligned playersPerSide = 1 (casual lastManBatting) is now accepted in backup v3
    const soloConfig = { ...base.matches[0].config, playersPerSide: 1, lastManBatting: true };
    const soloRes = validateAndNormalizeBackup(
      makeValidBackup({ matches: [makeMatch('m1', 2000, 1000, { config: soloConfig })] }),
      NOW
    );
    assert.equal(soloRes.valid, true);
    assert.equal(soloRes.payload?.matches[0].config.playersPerSide, 1);
  });

  it('validates v3 optional delivery fields, rejects combined no-ball runs, and strips isFreeHit', () => {
    const validV3Delivery: DeliveryEvent = {
      ...makeDelivery('d1', 'm1', 1, 0),
      extraType: 'no-ball',
      extraRuns: 0,
      noBallExtraType: 'leg-bye',
      noBallExtraRuns: 2,
      overthrowRuns: 4,
      overthrowIsBoundary: true,
      crossedBeforeThrow: false,
      penaltyRuns: 5,
      penaltyAwardedTo: 'fielding',
      manualBowler: true,
      manualIncomingBatterId: 'p2',
      manualIncomingBatterEnd: 'striker',
      swapStrikeBefore: true,
      isFreeHit: true, // incoming legacy/derived flag MUST be stripped from output
    };
    const okRes = validateAndNormalizeBackup(
      makeValidBackup({ deliveries: [validV3Delivery] }),
      NOW
    );
    assert.equal(okRes.valid, true);
    const out = okRes.payload!.deliveries[0];
    assert.equal(out.noBallExtraType, 'leg-bye');
    assert.equal(out.noBallExtraRuns, 2);
    assert.equal(out.overthrowRuns, 4);
    assert.equal(out.overthrowIsBoundary, true);
    assert.equal(out.crossedBeforeThrow, false);
    assert.equal(out.penaltyRuns, 5);
    assert.equal(out.penaltyAwardedTo, 'fielding');
    assert.equal(out.manualBowler, true);
    assert.equal(out.swapStrikeBefore, true);
    assert.equal('isFreeHit' in (out as unknown as Record<string, unknown>), false);

    // Reject no-ball combining batter-hit runs with bye/leg-bye
    const combinedNb = {
      ...makeDelivery('d_bad_nb', 'm1', 1, 2),
      extraType: 'no-ball' as const,
      extraRuns: 0,
      noBallExtraType: 'bye' as const,
      noBallExtraRuns: 1,
    };
    assert.equal(
      validateAndNormalizeBackup(makeValidBackup({ deliveries: [combinedNb] }), NOW).valid,
      false
    );

    // Reject penaltyRuns > 0 without penaltyAwardedTo
    const missingRecipient = {
      ...makeDelivery('d_bad_pen', 'm1', 1, 0),
      penaltyRuns: 5,
    };
    assert.equal(
      validateAndNormalizeBackup(makeValidBackup({ deliveries: [missingRecipient] }), NOW).valid,
      false
    );

    // Reject overthrowIsBoundary when overthrowRuns is 0
    const badBoundary = {
      ...makeDelivery('d_bad_ot', 'm1', 1, 1),
      overthrowRuns: 0,
      overthrowIsBoundary: true,
    };
    assert.equal(
      validateAndNormalizeBackup(makeValidBackup({ deliveries: [badBoundary] }), NOW).valid,
      false
    );
  });

  it('rejects invalid playerIds arrays', () => {
    const badTeam1 = { ...makeTeam('t1'), playerIds: 'p1' };
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), teams: [badTeam1] }, NOW).valid, false);

    const badTeam2 = { ...makeTeam('t1'), playerIds: ['p1', '   '] };
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), teams: [badTeam2] }, NOW).valid, false);

    const badTeam3 = { ...makeTeam('t1'), playerIds: ['p1', 42] };
    assert.equal(validateAndNormalizeBackup({ ...makeValidBackup(), teams: [badTeam3] }, NOW).valid, false);
  });

  it('rejects invalid inningsNumber and unsupported enums', () => {
    const badInnings = { ...makeDelivery('d1', 'm1', 1), inningsNumber: 3 };
    assert.equal(
      validateAndNormalizeBackup({ ...makeValidBackup(), deliveries: [badInnings] }, NOW).valid,
      false
    );

    const badRole = { ...makePlayer('p1'), role: 'umpire' };
    assert.equal(
      validateAndNormalizeBackup({ ...makeValidBackup(), players: [badRole] }, NOW).valid,
      false
    );

    const badExtra = { ...makeDelivery('d1', 'm1', 1), extraType: 'bouncer' };
    assert.equal(
      validateAndNormalizeBackup({ ...makeValidBackup(), deliveries: [badExtra] }, NOW).valid,
      false
    );

    const badDismissal = {
      ...makeDelivery('d1', 'm1', 1),
      wicket: { dismissalType: 'handled-ball', dismissedPlayerId: 'p1' },
    };
    assert.equal(
      validateAndNormalizeBackup({ ...makeValidBackup(), deliveries: [badDismissal] }, NOW).valid,
      false
    );

    const badStatus = { ...makeMatch('m1'), status: 'paused' };
    assert.equal(
      validateAndNormalizeBackup({ ...makeValidBackup(), matches: [badStatus] }, NOW).valid,
      false
    );
  });

  it('handles missing or null optional fields safely', () => {
    const p = { ...makePlayer('p1'), jerseyNumber: null } as unknown as Player;
    const m = makeMatch('m1', 2000, 1000, {
      config: { ...makeMatch('m1').config, maxOversPerBowler: undefined },
    });
    const d = {
      ...makeDelivery('d1', 'm1', 1),
      extraType: null,
      wicket: null,
      note: null,
      isFreeHit: null,
    } as unknown as DeliveryEvent;

    const res = validateAndNormalizeBackup(
      makeValidBackup({ players: [p], matches: [m], deliveries: [d] }),
      NOW
    );
    assert.equal(res.valid, true);
    assert.equal(res.payload?.players[0].jerseyNumber, undefined);
    assert.equal(res.payload?.deliveries[0].extraType, undefined);
    assert.equal(res.payload?.deliveries[0].wicket, undefined);
  });

  it('rejects duplicate IDs and overlapping sequences inside the same payload', () => {
    assert.equal(
      validateAndNormalizeBackup(makeValidBackup({ players: [makePlayer('p1'), makePlayer('p1')] }), NOW).valid,
      false
    );
    assert.equal(
      validateAndNormalizeBackup(
        makeValidBackup({ deliveries: [makeDelivery('d1', 'm1', 1), makeDelivery('d2', 'm1', 1)] }),
        NOW
      ).valid,
      false
    );
  });
});

describe('B2.3 — Safe file size, prototype hygiene, and referential integrity', () => {
  it('enforces the 20 MB import file size limit', () => {
    assert.equal(validateBackupFileSize(MAX_BACKUP_FILE_BYTES).valid, true);
    assert.equal(validateBackupFileSize(MAX_BACKUP_FILE_BYTES + 1).valid, false);
    assert.equal(validateBackupFileSize(-1).valid, false);
    assert.equal(validateBackupFileSize(Number.NaN).valid, false);
  });

  it('reconstructs clean objects without copying unexpected keys or polluting prototypes', () => {
    const raw = JSON.parse(
      JSON.stringify({
        ...makeValidBackup(),
        players: [
          {
            ...makePlayer('p1'),
            extraEvilProp: 'should-be-dropped',
          },
        ],
        matches: [
          {
            ...makeMatch('m1'),
            summary: { innings1: { runs: 999, wickets: 0, overs: '0.1', sideName: 'Fake', shortCode: 'FAK' } },
          },
        ],
        deliveries: [makeDelivery('d1', 'm1', 1, 4)],
      })
    );
    Object.defineProperty(raw.players[0], '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });

    const res = validateAndNormalizeBackup(raw, NOW);
    assert.equal(res.valid, true);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal('extraEvilProp' in (res.payload!.players[0] as unknown as Record<string, unknown>), false);
    // Incoming untrusted summary is stripped so restore recomputes it from deliveries
    assert.equal(res.payload!.matches[0].summary, undefined);
  });

  it('enforces delivery.matchId references differently for replace vs merge mode', () => {
    const orphanDeliveryPayload = makeValidBackup({
      matches: [],
      deliveries: [makeDelivery('d9', 'local_match', 1, 2)],
    });

    // Replace mode: referenced match must be in payload
    assert.equal(validateDeliveryReferences(orphanDeliveryPayload, 'replace').valid, false);

    // Merge mode: fails if not in local DB either
    assert.equal(validateDeliveryReferences(orphanDeliveryPayload, 'merge', new Set(['other'])).valid, false);

    // Merge mode: passes when referenced match exists in local DB
    assert.equal(validateDeliveryReferences(orphanDeliveryPayload, 'merge', new Set(['local_match'])).valid, true);
  });
});

describe('B2.4, B3.1, B3.2 — Conflict policies, atomic delivery streams, and summary recomputation', () => {
  it('supports skip, newest (with tie keeping local), and overwrite policies', () => {
    const localSnapshot = {
      players: [makePlayer('p1', 2000), makePlayer('p2', 5000)],
      teams: [makeTeam('t1', ['p1'], 2000)],
      matches: [makeMatch('m1', 3000)],
      deliveries: [makeDelivery('local_d1', 'm1', 1, 1)],
    };

    const incomingPayload = makeValidBackup({
      players: [
        makePlayer('p1', 2000), // tie with local
        makePlayer('p2', 6000), // newer than local
        makePlayer('p3', 1000), // new player
      ],
      teams: [makeTeam('t1', ['p1', 'p2'], 1000)], // older than local
      matches: [
        makeMatch('m1', 4000), // newer than local
        makeMatch('m2', 1500), // new match
      ],
      deliveries: [
        makeDelivery('inc_d1', 'm1', 1, 6),
        makeDelivery('inc_d2', 'm1', 2, 4),
        makeDelivery('inc_m2_d1', 'm2', 1, 2),
      ],
    });

    // SKIP: only adds new records (p3, m2, inc_m2_d1)
    const skipPlan = buildRestorePlan(incomingPayload, localSnapshot, 'merge', 'skip');
    assert.equal(skipPlan.valid, true);
    assert.deepEqual(skipPlan.playersToPut.map((p) => p.id), ['p3']);
    assert.deepEqual(skipPlan.teamsToPut.map((t) => t.id), []);
    assert.deepEqual(skipPlan.matchesToPut.map((m) => m.id), ['m2']);
    assert.deepEqual(skipPlan.matchIdsToDeleteDeliveries, []);
    assert.deepEqual(skipPlan.deliveriesToPut.map((d) => d.id), ['inc_m2_d1']);
    assert.deepEqual(skipPlan.preview.matchChoices, { incoming: 1, local: 1 });

    // NEWEST: tie keeps local (p1 skipped), newer replaces (p2, m1), older keeps local (t1), new added (p3, m2)
    const newestPlan = buildRestorePlan(incomingPayload, localSnapshot, 'merge', 'newest');
    assert.equal(newestPlan.valid, true);
    assert.deepEqual(newestPlan.playersToPut.map((p) => p.id), ['p2', 'p3']);
    assert.deepEqual(newestPlan.teamsToPut.map((t) => t.id), []);
    assert.deepEqual(newestPlan.matchesToPut.map((m) => m.id), ['m1', 'm2']);
    assert.deepEqual(newestPlan.matchIdsToDeleteDeliveries, ['m1']);
    assert.deepEqual(newestPlan.deliveriesToPut.map((d) => d.id), ['inc_d1', 'inc_d2', 'inc_m2_d1']);
    assert.deepEqual(newestPlan.preview.matchChoices, { incoming: 2, local: 0 });

    // OVERWRITE: replaces everything matching + adds new
    const overwritePlan = buildRestorePlan(incomingPayload, localSnapshot, 'merge', 'overwrite');
    assert.equal(overwritePlan.valid, true);
    assert.deepEqual(overwritePlan.playersToPut.map((p) => p.id), ['p1', 'p2', 'p3']);
    assert.deepEqual(overwritePlan.teamsToPut.map((t) => t.id), ['t1']);
    assert.deepEqual(overwritePlan.matchesToPut.map((m) => m.id), ['m1', 'm2']);
    assert.deepEqual(overwritePlan.matchIdsToDeleteDeliveries, ['m1']);
  });

  it('never mixes divergent delivery streams when local match wins', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('m1', 9000)],
      deliveries: [
        makeDelivery('local_d1', 'm1', 1, 1),
        makeDelivery('local_d2', 'm1', 2, 2),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [makeMatch('m1', 4000)],
      deliveries: [
        makeDelivery('inc_d1', 'm1', 1, 6),
        makeDelivery('inc_d3', 'm1', 3, 4), // non-overlapping sequence must STILL NOT be mixed in!
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, true);
    assert.equal(plan.matchesToPut.length, 0);
    assert.equal(plan.matchIdsToDeleteDeliveries.length, 0);
    assert.equal(plan.deliveriesToPut.length, 0);
    assert.equal(plan.preview.matchChoices.local, 1);
    assert.equal(plan.preview.deliveriesSkipped, 2);
  });

  it('rejects incoming winning match when its delivery ID collides with an unrelated local match (A1)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('m_target', 1000), makeMatch('m_other', 2000)],
      deliveries: [
        makeDelivery('d_old_1', 'm_target', 1, 1, 1000),
        makeDelivery('d_shared', 'm_other', 1, 6, 2000),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [makeMatch('m_target', 5000)], // newer than local m_target
      deliveries: [
        makeDelivery('d_shared', 'm_target', 1, 4, 5000),
        makeDelivery('d_new_2', 'm_target', 2, 2, 5001),
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, false);
    assert.match(plan.error ?? '', /d_shared/);
    assert.match(plan.error ?? '', /m_target/);
    assert.match(plan.error ?? '', /m_other/);
    assert.deepEqual(plan.playersToPut, []);
    assert.deepEqual(plan.teamsToPut, []);
    assert.deepEqual(plan.matchesToPut, []);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchIdsToDeleteDeliveries, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
  });

  it('rejects new incoming match when its delivery ID collides with an unrelated local match (A2)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('m_other', 2000)],
      deliveries: [makeDelivery('d_shared', 'm_other', 1, 6, 2000)],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [makeMatch('m_brand_new', 5000)],
      deliveries: [makeDelivery('d_shared', 'm_brand_new', 1, 4, 5000)],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, false);
    assert.match(plan.error ?? '', /d_shared/);
    assert.match(plan.error ?? '', /m_brand_new/);
    assert.match(plan.error ?? '', /m_other/);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchesToPut, []);
    assert.deepEqual(plan.matchIdsToDeleteDeliveries, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
  });

  it('rejects overwrite when incoming match wins but another local match retains the conflicting delivery (A3)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('m_target', 3000), makeMatch('m_retained', 4000)],
      deliveries: [
        makeDelivery('d_target_old', 'm_target', 1, 1, 3000),
        makeDelivery('d_shared', 'm_retained', 1, 2, 4000),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [makeMatch('m_target', 1000)], // wins under overwrite
      deliveries: [makeDelivery('d_shared', 'm_target', 1, 4, 1000)],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'overwrite');
    assert.equal(plan.valid, false);
    assert.match(plan.error ?? '', /d_shared/);
    assert.match(plan.error ?? '', /m_target/);
    assert.match(plan.error ?? '', /m_retained/);
    assert.deepEqual(plan.matchesToPut, []);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchIdsToDeleteDeliveries, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
  });

  it('allows safe handoff when both old and new owning match streams are replaced (A4)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('m_old_owner', 1000), makeMatch('m_new_owner', 1000)],
      deliveries: [
        makeDelivery('d_moved', 'm_old_owner', 1, 1, 1000),
        makeDelivery('d_new_old', 'm_new_owner', 1, 2, 1000),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [makeMatch('m_old_owner', 5000), makeMatch('m_new_owner', 5000)],
      deliveries: [
        makeDelivery('d_old_replacement', 'm_old_owner', 1, 0, 5000),
        makeDelivery('d_moved', 'm_new_owner', 1, 6, 5000),
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, true);
    assert.deepEqual(plan.matchIdsToDeleteDeliveries.sort(), ['m_new_owner', 'm_old_owner']);
    assert.deepEqual(plan.deliveriesToPut.map((d) => d.id).sort(), ['d_moved', 'd_old_replacement']);
  });

  it('rejects divergent local-only delivery stream with overlapping sequence (B5)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('local_m1', 5000)],
      deliveries: [
        makeDelivery('d_seq1', 'local_m1', 1, 4, 1000),
        makeDelivery('d_seq2', 'local_m1', 2, 1, 1001),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [
        makeDelivery('d_diff_id_seq1', 'local_m1', 1, 6, 9000),
        makeDelivery('d_new_seq3', 'local_m1', 3, 2, 9001),
        makeDelivery('d_new_seq4', 'local_m1', 4, 0, 9002),
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, false);
    assert.match(plan.error ?? '', /local_m1/);
    assert.match(plan.error ?? '', /sequence 1/);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
  });

  it('rejects same-ID historical delivery update on local-only match even if sequence changes to collide (B6)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('local_m1', 5000)],
      deliveries: [
        makeDelivery('d1', 'local_m1', 1, 4, 1000),
        makeDelivery('d2', 'local_m1', 2, 1, 1001),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [makeDelivery('d1', 'local_m1', 2, 6, 9000)],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'overwrite');
    assert.equal(plan.valid, false);
    assert.match(plan.error ?? '', /d1/);
    assert.match(plan.error ?? '', /local_m1/);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
  });

  it('allows pure append to a local-only match with no ID or sequence collisions (B7)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('local_m1', 5000)],
      deliveries: [
        makeDelivery('d_seq1', 'local_m1', 1, 4, 1000),
        makeDelivery('d_seq2', 'local_m1', 2, 1, 1001),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [
        makeDelivery('d_new_seq3', 'local_m1', 3, 2, 9000),
        makeDelivery('d_new_seq4', 'local_m1', 4, 6, 9001),
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'newest');
    assert.equal(plan.valid, true);
    assert.deepEqual(plan.deliveriesToPut.map((d) => d.id), ['d_new_seq3', 'd_new_seq4']);
    assert.equal(plan.preview.newDeliveries, 2);
    assert.equal(plan.preview.conflictingDeliveries, 0);
    assert.equal(plan.preview.deliveriesSkipped, 0);
    assert.deepEqual(plan.matchIdsToRefresh, ['local_m1']);
  });

  it('skips the entire conflicting local-only batch under skip policy without partial insertion (B8)', () => {
    const local = {
      players: [],
      teams: [],
      matches: [makeMatch('local_m1', 5000)],
      deliveries: [
        makeDelivery('d_seq1', 'local_m1', 1, 4, 1000),
        makeDelivery('d_seq2', 'local_m1', 2, 1, 1001),
      ],
    };

    const incoming = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [
        makeDelivery('d_diff_id_seq1', 'local_m1', 1, 6, 9000), // conflicts on seq 1
        makeDelivery('d_new_seq3', 'local_m1', 3, 2, 9001), // would be valid alone, must be skipped with batch!
        makeDelivery('d_new_seq4', 'local_m1', 4, 0, 9002), // must be skipped with batch!
      ],
    });

    const plan = buildRestorePlan(incoming, local, 'merge', 'skip');
    assert.equal(plan.valid, true);
    assert.deepEqual(plan.deliveriesToPut, []);
    assert.deepEqual(plan.matchIdsToRefresh, []);
    assert.equal(plan.preview.newDeliveries, 0);
    assert.equal(plan.preview.conflictingDeliveries, 3);
    assert.equal(plan.preview.deliveriesSkipped, 3);
    assert.equal(plan.preview.deliveriesToWrite, 0);
  });

  it('preserves abandoned match status and computes accurate summary from deliveries', () => {
    const abandoned = makeMatch('m_ab', 3000, 1000, {
      status: 'abandoned',
      result: { type: 'abandoned', summary: 'Match abandoned due to rain' },
    });
    const payload = makeValidBackup({
      matches: [abandoned],
      deliveries: [makeDelivery('d1', 'm_ab', 1, 4), makeDelivery('d2', 'm_ab', 2, 2)],
    });

    const res = validateAndNormalizeBackup(payload, NOW);
    assert.equal(res.valid, true);
    assert.equal(res.payload?.matches[0].status, 'abandoned');
    assert.equal(res.payload?.matches[0].result?.summary, 'Match abandoned due to rain');

    const { battingSide } = getMatchSidesForInnings(res.payload!.matches[0], 1);
    const inn1 = computeInnings(
      res.payload!.matches[0].inningsMeta[1],
      res.payload!.deliveries,
      battingSide,
      res.payload!.matches[0].config
    );
    assert.equal(inn1.totalRuns, 6);
    assert.equal(inn1.oversDisplay, '0.2');
  });
});

describe('CP-2 — Backup Schema v4 Common Player preservation, compatibility & round-trip matrix', () => {
  const ALL_ACTIONS: MatchMembershipAction[] = [
    'add-side',
    'activate-side',
    'deactivate-side',
    'promote-common',
    'remove',
  ];
  const ALL_MEMBERSHIP_REASONS: MatchMembershipReason[] = [
    'common-player-setup',
    'mid-match-common-player',
    'forced-bowler-replacement',
    'sole-remaining-batter',
    'injury',
    'unable-to-continue',
    'unavailable',
    'manual',
  ];
  const ALL_REPLACEMENT_REASONS: BowlerReplacementReason[] = [
    'common-player-switch',
    'sole-remaining-batter',
    'injury',
    'unable-to-continue',
    'manual',
  ];

  function makeCpMatch(overrides: Partial<Match> = {}): Match {
    const base = makeMatch('m_cp', 4000, 1000);
    return {
      ...base,
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      inningsMeta: {
        1: { ...base.inningsMeta[1], maxWicketsAtStart: 5 },
        2: {
          inningsNumber: 2,
          battingSideId: 't2',
          bowlingSideId: 't1',
          openerStrikerId: 'p3',
          openerNonStrikerId: 'p4',
          openingBowlerId: 'p1',
          maxWicketsAtStart: 4,
          target: 12,
          startedAt: 2500,
        },
      },
      membershipHistory: [
        {
          id: 'ev-1',
          playerId: 'p1',
          sideId: 't2',
          action: 'add-side',
          effectiveAfterDeliveryCount: 0,
          reason: 'common-player-setup',
          recordedAt: 9000,
        },
        {
          id: 'ev-2',
          playerId: 'p2',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 4,
          reason: 'mid-match-common-player',
          recordedAt: 8000, // intentionally older than ev-3; order MUST follow array append index
        },
        {
          id: 'ev-3',
          playerId: 'p2',
          sideId: 't2',
          action: 'add-side',
          effectiveAfterDeliveryCount: 4,
          reason: 'mid-match-common-player',
          recordedAt: 3000,
        },
        {
          id: 'ev-4',
          playerId: 'p3',
          sideId: 't2',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 4,
          reason: 'forced-bowler-replacement',
          bowlerReplacementReason: 'unable-to-continue',
          recordedAt: 1000,
        },
      ],
      ...overrides,
    };
  }

  function makeCpDeliveries(): DeliveryEvent[] {
    return [
      {
        ...makeDelivery('dc1', 'm_cp', 1, 4, 1500),
        battingSideId: 't1',
        bowlingSideId: 't2',
      },
      {
        ...makeDelivery('dc2', 'm_cp', 2, 1, 1600),
        battingSideId: 't1',
        bowlingSideId: 't2',
        manualBowler: true,
        bowlerReplacementReason: 'unable-to-continue',
        isFreeHit: true, // derived flag MUST still be stripped
      },
      {
        ...makeDelivery('dc3', 'm_cp', 3, 2, 2600),
        inningsNumber: 2,
        strikerId: 'p3',
        nonStrikerId: 'p4',
        bowlerId: 'p1',
        battingSideId: 't2',
        bowlingSideId: 't1',
        manualBowler: true,
        bowlerReplacementReason: 'injury',
      },
    ];
  }

  it('round-trips v4 CP-1 fields losslessly and validates idempotently (scenarios 1, 2, 3, 5, 6)', () => {
    const cpMatch = makeCpMatch({
      summary: {
        innings1: { runs: 99, wickets: 9, overs: '9.9', sideName: 'Stale', shortCode: 'STL' },
      },
    });
    const cpDeliveries = makeCpDeliveries();
    const rawExport = makeValidBackup({
      players: [], // intentionally omits CP player IDs (no unnecessary players-table FK check)
      teams: [],
      matches: [cpMatch],
      deliveries: cpDeliveries,
    });

    const first = validateAndNormalizeBackup(JSON.parse(JSON.stringify(rawExport)), NOW);
    assert.equal(first.valid, true);
    assert.equal(first.sourceSchemaVersion, 4);
    assert.equal(first.migratedFrom, undefined);
    assert.equal(first.payload?.schemaVersion, 4);

    const restoredMatch = first.payload!.matches[0];
    assert.equal(restoredMatch.summary, undefined); // derived summary stripped for recomputation
    assert.equal(restoredMatch.commonPlayerMode, 'explicit');
    assert.deepEqual(restoredMatch.commonPlayerIds, ['p1']);
    assert.equal(restoredMatch.inningsMeta[1].maxWicketsAtStart, 5);
    assert.equal(restoredMatch.inningsMeta[2]?.maxWicketsAtStart, 4);
    // Exact append order preserved despite out-of-order recordedAt timestamps.
    assert.deepEqual(
      restoredMatch.membershipHistory?.map((e) => e.id),
      ['ev-1', 'ev-2', 'ev-3', 'ev-4']
    );
    assert.deepEqual(restoredMatch.membershipHistory, cpMatch.membershipHistory);

    const restoredDeliveries = first.payload!.deliveries;
    assert.equal('isFreeHit' in (restoredDeliveries[1] as unknown as Record<string, unknown>), false);
    assert.equal(restoredDeliveries[0].battingSideId, 't1');
    assert.equal(restoredDeliveries[0].bowlingSideId, 't2');
    assert.equal(restoredDeliveries[1].bowlerReplacementReason, 'unable-to-continue');
    assert.equal(restoredDeliveries[2].battingSideId, 't2');
    assert.equal(restoredDeliveries[2].bowlingSideId, 't1');
    assert.equal(restoredDeliveries[2].bowlerReplacementReason, 'injury');
    for (const d of restoredDeliveries) {
      const check = resolveDeliverySides(restoredMatch, d);
      assert.equal(check.valid, true);
      if (check.valid) assert.equal(check.source, 'explicit');
    }

    // Re-export -> re-import is strictly idempotent.
    const second = validateAndNormalizeBackup(JSON.parse(JSON.stringify(first.payload)), NOW);
    assert.equal(second.valid, true);
    assert.deepEqual(second.payload, first.payload);

    // Replace restore plan preserves CP-1 fields intact.
    const plan = buildRestorePlan(first.payload!, { players: [], teams: [], matches: [], deliveries: [] }, 'replace');
    assert.equal(plan.valid, true);
    assert.deepEqual(plan.matchesToPut[0].membershipHistory, cpMatch.membershipHistory);
    assert.deepEqual(plan.deliveriesToPut, restoredDeliveries);
  });

  it('preserves every valid action, membership reason, and replacement reason union value (scenario 4)', () => {
    const history: MatchMembershipEvent[] = [];
    for (let i = 0; i < ALL_MEMBERSHIP_REASONS.length; i++) {
      const action = ALL_ACTIONS[i % ALL_ACTIONS.length];
      history.push({
        id: `ev-reason-${i}`,
        playerId: 'p1',
        ...(action === 'promote-common' ? {} : { sideId: 't2' }),
        action,
        effectiveAfterDeliveryCount: i,
        reason: ALL_MEMBERSHIP_REASONS[i],
        bowlerReplacementReason: ALL_REPLACEMENT_REASONS[i % ALL_REPLACEMENT_REASONS.length],
        recordedAt: 1000 + i,
      });
    }

    const deliveries = ALL_REPLACEMENT_REASONS.map((reason, i) => ({
      ...makeDelivery(`dr-${i}`, 'm_cp', i + 1, 0, 2000 + i),
      battingSideId: 't1',
      bowlingSideId: 't2',
      manualBowler: true,
      bowlerReplacementReason: reason,
    }));

    const res = validateAndNormalizeBackup(
      makeValidBackup({
        matches: [makeCpMatch({ membershipHistory: history })],
        deliveries,
      }),
      NOW
    );
    assert.equal(res.valid, true);
    assert.deepEqual(res.payload?.matches[0].membershipHistory, history);
    assert.deepEqual(
      res.payload?.deliveries.map((d) => d.bowlerReplacementReason),
      ALL_REPLACEMENT_REASONS
    );
  });

  it('keeps non-CP v4 backups free of CP-1 keys and leaves legacy overlapping rosters unclassified (scenarios 8, 10)', () => {
    const plain = validateAndNormalizeBackup(makeValidBackup(), NOW);
    assert.equal(plain.valid, true);
    const plainMatch = plain.payload!.matches[0] as unknown as Record<string, unknown>;
    assert.equal('commonPlayerMode' in plainMatch, false);
    assert.equal('commonPlayerIds' in plainMatch, false);
    assert.equal('membershipHistory' in plainMatch, false);

    const overlapMatch = makeMatch('m_overlap', 3000, 1000, {
      sideA: { id: 't1', name: 'Team A', shortCode: 'TMA', accentColor: '#0E6B47', playerIds: ['p1', 'p2'] },
      sideB: { id: 't2', name: 'Team B', shortCode: 'TMB', accentColor: '#1D4ED8', playerIds: ['p1', 'p3', 'p4'] },
    });
    const overlapRes = validateAndNormalizeBackup(
      makeValidBackup({ matches: [overlapMatch], deliveries: [makeDelivery('d_ov', 'm_overlap', 1, 1)] }),
      NOW
    );
    assert.equal(overlapRes.valid, true);
    const m = overlapRes.payload!.matches[0];
    assert.equal(m.commonPlayerMode, undefined);
    assert.equal(m.commonPlayerIds, undefined);
    assert.equal(m.membershipHistory, undefined);
    assert.equal(isCommonPlayerInMatch(m, 'p1', 0), false);

    // Structurally valid CP-1 fields on absent/'none' mode remain preserved without activating CP status.
    for (const mode of [undefined, 'none'] as const) {
      const inert = makeCpMatch({ commonPlayerMode: mode });
      const inertRes = validateAndNormalizeBackup(
        makeValidBackup({ matches: [inert], deliveries: makeCpDeliveries() }),
        NOW
      );
      assert.equal(inertRes.valid, true);
      assert.equal(inertRes.payload!.matches[0].commonPlayerMode, mode);
      assert.deepEqual(inertRes.payload!.matches[0].commonPlayerIds, ['p1']);
      assert.equal(isCommonPlayerInMatch(inertRes.payload!.matches[0], 'p1', 10), false);
    }
  });

  it('rejects malformed CP-1 fields across v1, v2, v3, and v4 backups instead of stripping them (scenarios 7, 9)', () => {
    const baseMatch = makeCpMatch();
    const invalidMatches: unknown[] = [
      { ...baseMatch, commonPlayerMode: 'auto' },
      { ...baseMatch, commonPlayerIds: 'p1' },
      { ...baseMatch, commonPlayerIds: ['p1', '   '] },
      { ...baseMatch, commonPlayerIds: ['p1', 123] },
      { ...baseMatch, commonPlayerIds: ['p1', 'p1'] }, // duplicate rejected
      { ...baseMatch, membershipHistory: 'bad' },
      { ...baseMatch, membershipHistory: [null] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], id: '' }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], playerId: ' ' }] },
      {
        ...baseMatch,
        membershipHistory: [
          baseMatch.membershipHistory![0],
          { ...baseMatch.membershipHistory![0] }, // duplicate event id
        ],
      },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], action: 'swap' }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], effectiveAfterDeliveryCount: -1 }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], effectiveAfterDeliveryCount: 1.5 }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], effectiveAfterDeliveryCount: Number.NaN }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], recordedAt: -5 }] },
      { ...baseMatch, membershipHistory: [{ id: 'ev-no-side', playerId: 'p1', action: 'add-side', effectiveAfterDeliveryCount: 0, recordedAt: 1000 }] },
      { ...baseMatch, membershipHistory: [{ id: 'ev-bad-side', playerId: 'p1', sideId: 'ghost', action: 'remove', effectiveAfterDeliveryCount: 0, recordedAt: 1000 }] },
      { ...baseMatch, membershipHistory: [{ id: 'ev-promo-empty', playerId: 'p1', sideId: '', action: 'promote-common', effectiveAfterDeliveryCount: 0, recordedAt: 1000 }] },
      { ...baseMatch, membershipHistory: [{ id: 'ev-promo-ghost', playerId: 'p1', sideId: 'ghost', action: 'promote-common', effectiveAfterDeliveryCount: 0, recordedAt: 1000 }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], reason: 'bogus-reason' }] },
      { ...baseMatch, membershipHistory: [{ ...baseMatch.membershipHistory![0], bowlerReplacementReason: 'bogus-rep' }] },
      { ...baseMatch, inningsMeta: { ...baseMatch.inningsMeta, 1: { ...baseMatch.inningsMeta[1], maxWicketsAtStart: 0 } } },
      { ...baseMatch, inningsMeta: { ...baseMatch.inningsMeta, 1: { ...baseMatch.inningsMeta[1], maxWicketsAtStart: -1 } } },
      { ...baseMatch, inningsMeta: { ...baseMatch.inningsMeta, 1: { ...baseMatch.inningsMeta[1], maxWicketsAtStart: 2.5 } } },
      { ...baseMatch, inningsMeta: { ...baseMatch.inningsMeta, 1: { ...baseMatch.inningsMeta[1], maxWicketsAtStart: Number.NaN } } },
      { ...baseMatch, inningsMeta: { ...baseMatch.inningsMeta, 1: { ...baseMatch.inningsMeta[1], maxWicketsAtStart: 7 } } }, // > playersPerSide (6)
    ];

    for (const badMatch of invalidMatches) {
      const res = validateAndNormalizeBackup(
        makeValidBackup({ matches: [badMatch as Match], deliveries: [] }),
        NOW
      );
      assert.equal(res.valid, false, `Expected invalid match CP-1 payload to fail: ${JSON.stringify(badMatch)}`);
    }

    // Strict validation applies even inside v1/v2/v3 payloads.
    for (const schemaVersion of [1, 2, 3] as const) {
      const smuggled = {
        ...makeValidBackup({
          matches: [{ ...baseMatch, commonPlayerIds: ['p1', 'p1'] }],
          deliveries: [],
        }),
        schemaVersion,
      };
      assert.equal(validateAndNormalizeBackup(smuggled, NOW).valid, false);
    }

    // Malformed delivery CP-1 fields rejected (including null, empty, whitespace, partial, identical, unknown).
    const invalidDeliveries: unknown[] = [
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: null, bowlingSideId: null },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: null, bowlingSideId: 't2' },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: '', bowlingSideId: '' },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: '', bowlingSideId: undefined },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: undefined, bowlingSideId: '' },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: '', bowlingSideId: 't2' },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: '   ', bowlingSideId: 't2' },
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: 't1' }, // partial
      { ...makeDelivery('dx', 'm_cp', 1), bowlingSideId: 't2' }, // partial
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: 't1', bowlingSideId: 't1' }, // identical
      { ...makeDelivery('dx', 'm_cp', 1), battingSideId: 't1', bowlingSideId: 'ghost' }, // unknown in-payload
      { ...makeDelivery('dx', 'm_cp', 1), bowlerReplacementReason: 'unknown-cause' },
    ];
    for (const badDelivery of invalidDeliveries) {
      const res = validateAndNormalizeBackup(
        makeValidBackup({ matches: [baseMatch], deliveries: [badDelivery as DeliveryEvent] }),
        NOW
      );
      assert.equal(res.valid, false, `Expected invalid delivery CP-1 payload to fail: ${JSON.stringify(badDelivery)}`);
    }
  });

  it('validates explicit delivery-side attribution against local-only matches during merge planning (scenario 5)', () => {
    const localMatch = makeMatch('local_cp', 5000, 1000);
    const local = {
      players: [],
      teams: [],
      matches: [localMatch],
      deliveries: [
        { ...makeDelivery('ld1', 'local_cp', 1, 1, 1000), battingSideId: 't1', bowlingSideId: 't2' },
      ],
    };

    const validAppend = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [
        { ...makeDelivery('ld2', 'local_cp', 2, 4, 2000), battingSideId: 't1', bowlingSideId: 't2' },
      ],
    });
    const okPlan = buildRestorePlan(validAppend, local, 'merge', 'newest');
    assert.equal(okPlan.valid, true);
    assert.deepEqual(okPlan.deliveriesToPut.map((d) => d.id), ['ld2']);

    const badSideAppend = makeValidBackup({
      players: [],
      teams: [],
      matches: [],
      deliveries: [
        { ...makeDelivery('ld_bad', 'local_cp', 2, 4, 2000), battingSideId: 't1', bowlingSideId: 'ghost' },
      ],
    });
    // Must hard-fail even under 'skip' policy.
    for (const policy of ['skip', 'newest', 'overwrite'] as const) {
      const badPlan = buildRestorePlan(badSideAppend, local, 'merge', policy);
      assert.equal(badPlan.valid, false);
      assert.match(badPlan.error ?? '', /local_cp/);
      assert.deepEqual(badPlan.deliveriesToPut, []);
    }
  });
});
