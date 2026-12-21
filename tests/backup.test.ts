import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_APP_ID,
  buildRestorePlan,
  LATEST_BACKUP_SCHEMA_VERSION,
  MAX_BACKUP_FILE_BYTES,
  validateAndNormalizeBackup,
  validateBackupFileSize,
  validateDeliveryReferences,
} from '../src/utils/backup.ts';
import { computeInnings, getMatchSidesForInnings } from '../src/engine/scoring.ts';
import type { BackupPayload, DeliveryEvent, Match, Player, Team } from '../src/types/cricket.ts';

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

describe('B2.1 — Backup schema validation and v1/v2→v3 migration', () => {
  it('accepts valid v3 backups without migration flag', () => {
    const res = validateAndNormalizeBackup(makeValidBackup(), NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 3);
    assert.equal(res.migratedFrom, undefined);
    assert.equal(res.payload?.schemaVersion, 3);
  });

  it('migrates v2 backups to v3 preserving timestamps and legacy noBallPenalty without injecting defaults', () => {
    const v2Raw = { ...makeValidBackup(), schemaVersion: 2 };
    const res = validateAndNormalizeBackup(v2Raw, NOW);
    assert.equal(res.valid, true);
    assert.equal(res.sourceSchemaVersion, 2);
    assert.equal(res.migratedFrom, 2);
    assert.equal(res.payload?.schemaVersion, 3);
    assert.equal(res.payload?.matches[0].config.noBallPenalty, 1);
    assert.equal(res.payload?.matches[0].config.allowByes, undefined);
    assert.equal(res.payload?.deliveries[0].overthrowRuns, undefined);
  });

  it('migrates v1 backups to v3 and backfills missing updatedAt from createdAt or now', () => {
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
    assert.equal(res.payload?.schemaVersion, 3);
    assert.equal(res.payload?.players[0].updatedAt, 5000);
    assert.equal(res.payload?.teams[0].updatedAt, NOW);
    assert.equal(res.payload?.matches[0].updatedAt, 7000);
    assert.equal(res.payload?.matches[0].config.noBallPenalty, 1);
    assert.equal(res.payload?.matches[0].config.allowOverthrows, undefined);
  });

  it('rejects missing, non-integer, zero, negative, and future schema versions', () => {
    for (const badVersion of [undefined, null, '3', 2.5, Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 4, 99]) {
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
