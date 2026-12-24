import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import type { DeliveryEvent, Match, MatchConfig, MatchMembershipEvent } from '../src/types/cricket';
import {
  applyMembershipChangeAtomically,
  db,
  getMembershipEventsBeyondDeliveryCount,
  recordDeliveryAtomically,
  startSecondInningsAtomically,
} from '../src/db/database';
import {
  computeMaxWicketsFromConfig,
  getEligibleRosterForSideAtDeliveryCount,
  getMembershipStateAtDeliveryCount,
} from '../src/engine/commonPlayer';
import {
  computeInnings,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
  reconstructInningsDeliveries,
} from '../src/engine/scoring';
import { buildRecordedDeliveryEvent, stripDerivedDeliveryFields } from '../src/utils/scoringUi';

interface MockDbHarness {
  matches: Map<string, Match>;
  deliveries: Map<string, DeliveryEvent>;
  setFailNextMatchPut: (err: Error | null) => void;
  setFailNextDeliveryPut: (err: Error | null) => void;
  restore: () => void;
}

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Installs a snapshot-rollback in-memory Dexie transaction harness onto `db`.
 * Mirrors Dexie's read-write atomicity: if anything throws inside `db.transaction('rw', ...)`,
 * both `matches` and `deliveries` Maps revert completely to their pre-transaction state.
 */
function installMockDbHarness(
  seedMatches: Match[] = [],
  seedDeliveries: DeliveryEvent[] = []
): MockDbHarness {
  const matches = new Map<string, Match>();
  const deliveries = new Map<string, DeliveryEvent>();
  for (const m of seedMatches) matches.set(m.id, deepClone(m));
  for (const d of seedDeliveries) deliveries.set(d.id, deepClone(d));

  let failNextMatchPut: Error | null = null;
  let failNextDeliveryPut: Error | null = null;

  const origTransaction = db.transaction.bind(db);
  const origMatchGet = db.matches.get.bind(db.matches);
  const origMatchPut = db.matches.put.bind(db.matches);
  const origMatchUpdate = db.matches.update.bind(db.matches);
  const origDelivWhere = db.deliveries.where.bind(db.deliveries);
  const origDelivPut = db.deliveries.put.bind(db.deliveries);
  const origDelivBulkPut = db.deliveries.bulkPut.bind(db.deliveries);
  const origDelivDelete = db.deliveries.delete.bind(db.deliveries);

  (db as { transaction: unknown }).transaction = async (
    mode: string,
    _tables: unknown,
    cb: () => Promise<unknown>
  ) => {
    const snapMatches = deepClone(Array.from(matches.entries()));
    const snapDeliveries = deepClone(Array.from(deliveries.entries()));
    try {
      return await cb();
    } catch (err) {
      if (mode.includes('w')) {
        matches.clear();
        for (const [k, v] of snapMatches) matches.set(k, v);
        deliveries.clear();
        for (const [k, v] of snapDeliveries) deliveries.set(k, v);
      }
      throw err;
    }
  };

  (db.matches as { get: unknown }).get = async (id: string) => {
    const m = matches.get(id);
    return m ? deepClone(m) : undefined;
  };
  (db.matches as { put: unknown }).put = async (m: Match) => {
    if (failNextMatchPut) {
      const err = failNextMatchPut;
      failNextMatchPut = null;
      throw err;
    }
    matches.set(m.id, deepClone(m));
    return m.id;
  };
  (db.matches as { update: unknown }).update = async (id: string, changes: Partial<Match>) => {
    const existing = matches.get(id);
    if (!existing) return 0;
    matches.set(id, deepClone({ ...existing, ...changes }));
    return 1;
  };

  (db.deliveries as { where: unknown }).where = (index: string) => ({
    equals: (val: unknown) => {
      const filter = () => {
        const list = Array.from(deliveries.values());
        if (index === 'matchId') {
          return list.filter((d) => d.matchId === val).map(deepClone);
        }
        if (index === '[matchId+inningsNumber]' && Array.isArray(val)) {
          return list
            .filter((d) => d.matchId === val[0] && d.inningsNumber === val[1])
            .map(deepClone);
        }
        return [];
      };
      return {
        toArray: async () => filter(),
        count: async () => filter().length,
      };
    },
  });
  (db.deliveries as { put: unknown }).put = async (d: DeliveryEvent) => {
    if (failNextDeliveryPut) {
      const err = failNextDeliveryPut;
      failNextDeliveryPut = null;
      throw err;
    }
    deliveries.set(d.id, deepClone(d));
    return d.id;
  };
  (db.deliveries as { bulkPut: unknown }).bulkPut = async (ds: DeliveryEvent[]) => {
    for (const d of ds) {
      if (failNextDeliveryPut) {
        const err = failNextDeliveryPut;
        failNextDeliveryPut = null;
        throw err;
      }
      deliveries.set(d.id, deepClone(d));
    }
    return ds.length;
  };
  (db.deliveries as { delete: unknown }).delete = async (id: string) => {
    deliveries.delete(id);
  };

  return {
    matches,
    deliveries,
    setFailNextMatchPut: (err) => {
      failNextMatchPut = err;
    },
    setFailNextDeliveryPut: (err) => {
      failNextDeliveryPut = err;
    },
    restore: () => {
      (db as { transaction: unknown }).transaction = origTransaction;
      (db.matches as { get: unknown }).get = origMatchGet;
      (db.matches as { put: unknown }).put = origMatchPut;
      (db.matches as { update: unknown }).update = origMatchUpdate;
      (db.deliveries as { where: unknown }).where = origDelivWhere;
      (db.deliveries as { put: unknown }).put = origDelivPut;
      (db.deliveries as { bulkPut: unknown }).bulkPut = origDelivBulkPut;
      (db.deliveries as { delete: unknown }).delete = origDelivDelete;
    },
  };
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'team',
    oversPerInnings: 4,
    ballsPerOver: 6,
    playersPerSide: 5,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: 0,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    ...overrides,
  };
}

function makeCpMatch(overrides: Partial<Match> = {}): Match {
  const config = overrides.config ?? makeConfig();
  return {
    id: 'm_cp4',
    title: 'CP4 Test Match',
    venue: 'Test Ground',
    date: '2026-12-23',
    mode: 'team',
    status: 'live',
    config,
    sideA: {
      id: 'sideA',
      name: 'Alpha',
      shortCode: 'ALP',
      accentColor: '#0E6B47',
      playerIds: ['a1', 'a2', 'a3', 'cp1'],
    },
    sideB: {
      id: 'sideB',
      name: 'Beta',
      shortCode: 'BET',
      accentColor: '#1D4ED8',
      playerIds: ['b1', 'b2', 'b3', 'cp1'],
    },
    tossWinnerSideId: 'sideA',
    tossDecision: 'bat',
    battingFirstSideId: 'sideA',
    currentInningsNumber: 1,
    inningsMeta: {
      1: {
        inningsNumber: 1,
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        openerStrikerId: 'a1',
        openerNonStrikerId: 'a2',
        openingBowlerId: 'b1',
        maxWicketsAtStart: computeMaxWicketsFromConfig(config, 4),
        startedAt: 1000,
      },
    },
    commonPlayerMode: 'explicit',
    commonPlayerIds: ['cp1'],
    membershipHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeLegacyMatch(overrides: Partial<Match> = {}): Match {
  const config = overrides.config ?? makeConfig();
  return {
    id: 'm_legacy',
    title: 'Legacy Test Match',
    venue: 'Park',
    date: '2026-12-23',
    mode: 'team',
    status: 'live',
    config,
    sideA: {
      id: 'sideA',
      name: 'Alpha',
      shortCode: 'ALP',
      accentColor: '#0E6B47',
      playerIds: ['a1', 'a2', 'a3', 'shared1'],
    },
    sideB: {
      id: 'sideB',
      name: 'Beta',
      shortCode: 'BET',
      accentColor: '#1D4ED8',
      playerIds: ['b1', 'b2', 'b3', 'shared1'],
    },
    tossWinnerSideId: 'sideA',
    tossDecision: 'bat',
    battingFirstSideId: 'sideA',
    currentInningsNumber: 1,
    inningsMeta: {
      1: {
        inningsNumber: 1,
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        openerStrikerId: 'a1',
        openerNonStrikerId: 'a2',
        openingBowlerId: 'b1',
        startedAt: 1000,
      },
    },
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('CP-4 — Delivery builder & sanitizer', () => {
  it('1. strips empty/whitespace side IDs and invalid bowlerReplacementReason while preserving valid CP fields', () => {
    const dirty = buildRecordedDeliveryEvent({
      id: 'd1',
      matchId: 'm1',
      inningsNumber: 1,
      sequence: 1,
      timestamp: 100,
      effStrikerId: 'a1',
      effNonStrikerId: 'a2',
      effBowlerId: 'b1',
      isSwapped: false,
      manualBowler: true,
      batRuns: 1,
      extraRuns: 0,
      battingSideId: '   ',
      bowlingSideId: '',
      bowlerReplacementReason: 'not-a-reason' as never,
    });
    assert.equal('battingSideId' in dirty, false);
    assert.equal('bowlingSideId' in dirty, false);
    assert.equal('bowlerReplacementReason' in dirty, false);

    const rawWithWhitespace: DeliveryEvent = {
      id: 'd2',
      matchId: 'm1',
      inningsNumber: 1,
      sequence: 2,
      timestamp: 200,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      batRuns: 0,
      extraRuns: 0,
      isFreeHit: true,
      battingSideId: ' ',
      bowlingSideId: '',
      bowlerReplacementReason: 'bogus' as never,
    };
    const cleaned = stripDerivedDeliveryFields(rawWithWhitespace);
    assert.equal('isFreeHit' in cleaned, false);
    assert.equal('battingSideId' in cleaned, false);
    assert.equal('bowlingSideId' in cleaned, false);
    assert.equal('bowlerReplacementReason' in cleaned, false);

    const valid = stripDerivedDeliveryFields(
      buildRecordedDeliveryEvent({
        id: 'd3',
        matchId: 'm1',
        inningsNumber: 1,
        sequence: 3,
        timestamp: 300,
        effStrikerId: 'a1',
        effNonStrikerId: 'a2',
        effBowlerId: 'b2',
        isSwapped: false,
        manualBowler: true,
        batRuns: 4,
        extraRuns: 0,
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        bowlerReplacementReason: 'injury',
      })
    );
    assert.equal(valid.battingSideId, 'sideA');
    assert.equal(valid.bowlingSideId, 'sideB');
    assert.equal(valid.bowlerReplacementReason, 'injury');
  });
});

describe('CP-4 — recordDeliveryAtomically transactional guarantees', () => {
  it('2. persists valid CP delivery with explicit sides, locks rules on ball 1, and refreshes summary atomically', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      const res = await recordDeliveryAtomically({
        matchId: match.id,
        expectedInningsNumber: 1,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 4,
        extraRuns: 0,
        now: 2000,
      });
      assert.equal(res.status, 'saved');
      if (res.status !== 'saved') return;

      assert.equal(res.delivery.sequence, 1);
      assert.equal(res.delivery.battingSideId, 'sideA');
      assert.equal(res.delivery.bowlingSideId, 'sideB');
      assert.equal('bowlerReplacementReason' in res.delivery, false);
      assert.equal('isFreeHit' in res.delivery, false);

      const storedMatch = h.matches.get(match.id)!;
      assert.equal(storedMatch.config.rulesLockedAt, 2000);
      assert.equal(storedMatch.summary?.innings1?.runs, 4);
      assert.equal(storedMatch.summary?.innings1?.overs, '0.1');
      assert.equal(h.deliveries.size, 1);
    } finally {
      h.restore();
    }
  });

  it('3. rejects stale UI eligibility (deactivated player in DB), invalid explicit sides, simultaneous bat/bowl, and stale innings with zero writes', async () => {
    const match = makeCpMatch({
      membershipHistory: [
        {
          id: 'mem_deact',
          playerId: 'cp1',
          sideId: 'sideB',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 0,
          recordedAt: 1500,
        },
      ],
    });
    const h = installMockDbHarness([match]);
    try {
      // Stale UI tries to bowl deactivated cp1
      const deactivated = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'cp1',
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(deactivated.status, 'validation-blocked');
      if (deactivated.status === 'validation-blocked') {
        assert.ok(deactivated.issues.some((i) => i.code === 'bowler-not-eligible-on-side'));
      }

      // Partial explicit sides rejected before write
      const partial = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 1,
        extraRuns: 0,
        battingSideId: 'sideA',
      });
      assert.equal(partial.status, 'validation-blocked');
      if (partial.status === 'validation-blocked') {
        assert.ok(partial.issues.some((i) => i.code === 'partial-explicit-sides'));
      }

      // Empty string side attribution rejected before write
      const emptySide = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 1,
        extraRuns: 0,
        battingSideId: '',
        bowlingSideId: 'sideB',
      });
      assert.equal(emptySide.status, 'validation-blocked');
      if (emptySide.status === 'validation-blocked') {
        assert.ok(emptySide.issues.some((i) => i.code === 'invalid-explicit-sides'));
      }

      // Simultaneous bat and bowl rejected
      const sim = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'cp1',
        nonStrikerId: 'a2',
        bowlerId: 'cp1',
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(sim.status, 'validation-blocked');
      if (sim.status === 'validation-blocked') {
        assert.ok(sim.issues.some((i) => i.code === 'simultaneous-bat-and-bowl'));
      }

      // Stale expectedInningsNumber rejected
      const staleInn = await recordDeliveryAtomically({
        matchId: match.id,
        expectedInningsNumber: 2,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(staleInn.status, 'validation-blocked');

      // Zero partial writes & rulesLockedAt remains unset
      assert.equal(h.deliveries.size, 0);
      assert.equal(h.matches.get(match.id)!.config.rulesLockedAt, undefined);
    } finally {
      h.restore();
    }
  });

  it('4. enforces previous-over restriction and per-team bowling quota before write', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 1, ballsPerOver: 6 }) });
    const h = installMockDbHarness([match]);
    try {
      // Bowl complete over 1 by b1 (6 legal balls)
      for (let i = 1; i <= 6; i++) {
        const res = await recordDeliveryAtomically({
          matchId: match.id,
          strikerId: i % 2 === 1 ? 'a1' : 'a2',
          nonStrikerId: i % 2 === 1 ? 'a2' : 'a1',
          bowlerId: 'b1',
          batRuns: 0,
          extraRuns: 0,
          now: 2000 + i,
        });
        assert.equal(res.status, 'saved');
      }

      // Attempting to bowl over 2 with b1 fails on both previous-over and quota
      const blocked = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        manualBowler: true,
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(blocked.status, 'validation-blocked');
      if (blocked.status === 'validation-blocked') {
        const codes = new Set(blocked.issues.map((i) => i.code));
        assert.equal(codes.has('bowler-bowled-previous-over'), true);
        assert.equal(codes.has('bowler-team-quota-exceeded'), true);
      }
      assert.equal(h.deliveries.size, 6);
    } finally {
      h.restore();
    }
  });

  it('5. rolls back delivery and rulesLockedAt completely when match put throws mid-transaction', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      h.setFailNextMatchPut(new Error('Simulated quota failure'));
      await assert.rejects(
        () =>
          recordDeliveryAtomically({
            matchId: match.id,
            strikerId: 'a1',
            nonStrikerId: 'a2',
            bowlerId: 'b1',
            batRuns: 6,
            extraRuns: 0,
          }),
        /Simulated quota failure/
      );
      assert.equal(h.deliveries.size, 0);
      assert.equal(h.matches.get(match.id)!.config.rulesLockedAt, undefined);
      assert.equal(h.matches.get(match.id)!.summary, undefined);
    } finally {
      h.restore();
    }
  });
});

describe('CP-4 — applyMembershipChangeAtomically & mid-over replacement', () => {
  it('6. blocks ordinary removal/deactivation of active batter, unfinished-over bowler, and active fielder without mutating DB', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      // Bowl 1 ball by b1 so b1 is committed to unfinished over 1
      const d1 = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 1,
        extraRuns: 0,
      });
      assert.equal(d1.status, 'saved');

      // Active batter a1 protected
      const blockBat = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'a1', sideId: 'sideA', action: 'deactivate-side' }],
      });
      assert.equal(blockBat.status, 'validation-blocked');
      if (blockBat.status === 'validation-blocked') {
        assert.ok(blockBat.issues.some((i) => i.code === 'active-role-protected-batter'));
      }

      // Unfinished-over bowler b1 protected without forced exception
      const blockBowl = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'b1', sideId: 'sideB', action: 'remove' }],
      });
      assert.equal(blockBowl.status, 'validation-blocked');
      if (blockBowl.status === 'validation-blocked') {
        assert.equal(blockBowl.requiresExplicitBowlerReplacement, true);
        assert.ok(blockBowl.issues.some((i) => i.code === 'unfinished-over-bowler-protected'));
      }

      // Active fielder protected independently even when forced replacement is provided
      const blockFielder = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'b1', sideId: 'sideB', action: 'deactivate-side' }],
        activeFielderId: 'b1',
        forcedException: {
          reason: 'injury',
          replacementBowlerId: 'b2',
          explicitlySelectedByScorer: true,
        },
      });
      assert.equal(blockFielder.status, 'validation-blocked');
      if (blockFielder.status === 'validation-blocked') {
        assert.ok(blockFielder.issues.some((i) => i.code === 'active-role-protected-fielder'));
      }

      // DB completely unchanged
      assert.equal(h.matches.get(match.id)!.membershipHistory?.length ?? 0, 0);
      assert.equal(h.deliveries.size, 1);
    } finally {
      h.restore();
    }
  });

  it('7. fails closed on missing/invalid replacement quota count when maxOversPerBowler is set', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 2, ballsPerOver: 6 }) });
    const h = installMockDbHarness([match]);
    try {
      await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });

      const badQuota = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'b1', sideId: 'sideB', action: 'deactivate-side' }],
        forcedException: {
          reason: 'injury',
          replacementBowlerId: 'b2',
          explicitlySelectedByScorer: true,
          replacementBowlerLegalBallsForSide: Number.NaN,
        },
      });
      assert.equal(badQuota.status, 'validation-blocked');
      if (badQuota.status === 'validation-blocked') {
        assert.ok(
          badQuota.issues.some((i) => i.code === 'replacement-bowler-quota-count-invalid')
        );
      }

      assert.equal(h.matches.get(match.id)!.membershipHistory?.length ?? 0, 0);
    } finally {
      h.restore();
    }
  });

  it('8. handles forced mid-over replacement atomically, preserves original bowler attribution, continues over without restart, and suppresses maiden', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 2, ballsPerOver: 6 }) });
    const h = installMockDbHarness([match]);
    try {
      // Ball 1 (0.1) dot by b1
      await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });
      // Forced injury replacement of b1 with b2
      const rep = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [
          {
            playerId: 'b1',
            sideId: 'sideB',
            action: 'deactivate-side',
            reason: 'forced-bowler-replacement',
            bowlerReplacementReason: 'injury',
          },
        ],
        forcedException: {
          reason: 'injury',
          replacementBowlerId: 'b2',
          explicitlySelectedByScorer: true,
        },
      });
      assert.equal(rep.status, 'saved');
      if (rep.status !== 'saved') return;
      assert.equal(rep.effectiveAfterDeliveryCount, 1);
      assert.equal(rep.replacementBowlerId, 'b2');
      assert.equal(rep.unfinishedOverNumber, 1);
      assert.equal(rep.unfinishedOverLegalBalls, 1);

      // Delivery by b2 without explicit manualBowler fails
      const unexplicit = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        manualBowler: false,
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(unexplicit.status, 'validation-blocked');

      // Finish over 1 (balls 2..6) with b2 explicitly selected + reason 'injury'
      for (let i = 2; i <= 6; i++) {
        const res = await recordDeliveryAtomically({
          matchId: match.id,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b2',
          manualBowler: true,
          bowlerReplacementReason: i === 2 ? 'injury' : undefined,
          batRuns: 0,
          extraRuns: 0,
        });
        assert.equal(res.status, 'saved');
      }

      const all = Array.from(h.deliveries.values()).sort((a, b) => a.sequence - b.sequence);
      assert.equal(all.length, 6);
      // Original delivery retains original bowler attribution
      assert.equal(all[0].bowlerId, 'b1');
      assert.equal(all[1].bowlerId, 'b2');
      assert.equal(all[1].bowlerReplacementReason, 'injury');

      const stored = h.matches.get(match.id)!;
      const inn1 = computeInnings(
        stored.inningsMeta[1],
        all,
        getMatchSidesForInnings(stored, 1).battingSide,
        stored.config,
        {},
        undefined,
        0,
        { match: stored }
      );
      assert.equal(inn1.overs.length, 1);
      assert.equal(inn1.overs[0].overNumber, 1);
      assert.equal(inn1.overs[0].legalBalls, 6);
      assert.deepEqual(inn1.overs[0].bowlerIds, ['b1', 'b2']);
      assert.equal(inn1.overs[0].isMaiden, false);
    } finally {
      h.restore();
    }
  });

  it('9. appends atomic promote-common + add-side pair without mutating match.commonPlayerIds and counts wides/no-balls while excluding retirements', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      // 1 legal + 1 wide + 1 no-ball = 3 bowled deliveries
      await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });
      await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraType: 'wide',
        extraRuns: 0,
      });
      await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 1,
        extraType: 'no-ball',
        extraRuns: 0,
      });
      // Non-delivery retirement event (does NOT increment bowled delivery count)
      const retRes = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a2',
        nonStrikerId: 'a1',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a2' },
      });
      assert.equal(retRes.status, 'saved');

      const pair = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [
          { playerId: 'a3', action: 'promote-common', reason: 'mid-match-common-player' },
          {
            playerId: 'a3',
            sideId: 'sideB',
            action: 'add-side',
            reason: 'mid-match-common-player',
          },
        ],
      });
      assert.equal(pair.status, 'saved');
      if (pair.status !== 'saved') return;
      assert.equal(pair.effectiveAfterDeliveryCount, 3);
      assert.equal(pair.appendedEvents.length, 2);

      const stored = h.matches.get(match.id)!;
      // Never mutate initial pre-match commonPlayerIds
      assert.deepEqual(stored.commonPlayerIds, ['cp1']);
      // Prior snapshot (k=2) does NOT include a3 on sideB; at k=3 it DOES
      assert.equal(
        getEligibleRosterForSideAtDeliveryCount(stored, 'sideB', 2).includes('a3'),
        false
      );
      assert.equal(
        getEligibleRosterForSideAtDeliveryCount(stored, 'sideB', 3).includes('a3'),
        true
      );
      assert.equal(getMembershipStateAtDeliveryCount(stored, 2).commonPlayerIds.includes('a3'), false);
      assert.equal(getMembershipStateAtDeliveryCount(stored, 3).commonPlayerIds.includes('a3'), true);
    } finally {
      h.restore();
    }
  });

  it('10. does NOT treat previous-over bowler as unfinished-over committed after final legal ball (awaitingNewBowler=true)', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      for (let i = 1; i <= 6; i++) {
        const res = await recordDeliveryAtomically({
          matchId: match.id,
          strikerId: i % 2 === 1 ? 'a1' : 'a2',
          nonStrikerId: i % 2 === 1 ? 'a2' : 'a1',
          bowlerId: 'b1',
          batRuns: 0,
          extraRuns: 0,
        });
        assert.equal(res.status, 'saved');
      }

      // Now awaitingNewBowler === true, even though computeInnings.currentBowlerId is still 'b1'.
      const deact = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'b1', sideId: 'sideB', action: 'deactivate-side' }],
      });
      assert.equal(deact.status, 'saved');
      if (deact.status === 'saved') {
        assert.equal(deact.effectiveAfterDeliveryCount, 6);
      }
    } finally {
      h.restore();
    }
  });

  it('11. rolls back membershipHistory completely if DB write fails during applyMembershipChangeAtomically', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      h.setFailNextMatchPut(new Error('Disk full'));
      await assert.rejects(
        () =>
          applyMembershipChangeAtomically({
            matchId: match.id,
            events: [
              { playerId: 'b2', action: 'promote-common' },
              { playerId: 'b2', sideId: 'sideA', action: 'add-side' },
            ],
          }),
        /Disk full/
      );
      assert.equal(h.matches.get(match.id)!.membershipHistory?.length ?? 0, 0);
      assert.deepEqual(h.matches.get(match.id)!.commonPlayerIds, ['cp1']);
    } finally {
      h.restore();
    }
  });
});

describe('CP-4 — Frozen maxWicketsAtStart, edit/delete parity, undo boundary & legacy mode', () => {
  it('12. freezes inningsMeta[2].maxWicketsAtStart inside startSecondInningsAtomically using authoritative inn1 total', async () => {
    const match = makeCpMatch({ config: makeConfig({ playersPerSide: 5, oversPerInnings: 1 }) });
    const h = installMockDbHarness([match]);
    try {
      // Score 12 runs in innings 1
      for (let i = 1; i <= 6; i++) {
        await recordDeliveryAtomically({
          matchId: match.id,
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          batRuns: 2,
          extraRuns: 0,
        });
      }
      // Reject ineligible opener on sideB
      const badOpen = await startSecondInningsAtomically({
        matchId: match.id,
        openerStrikerId: 'a1',
        openerNonStrikerId: 'b1',
        openingBowlerId: 'a2',
      });
      assert.equal(badOpen.status, 'validation-blocked');

      const started = await startSecondInningsAtomically({
        matchId: match.id,
        openerStrikerId: 'b1',
        openerNonStrikerId: 'b2',
        openingBowlerId: 'a1',
        now: 5000,
      });
      assert.equal(started.status, 'started');
      if (started.status !== 'started') return;
      assert.equal(started.target, 13);
      assert.equal(started.maxWicketsAtStart, 3); // 4 eligible batters on sideB -> 4 - 1 = 3
      assert.equal(h.matches.get(match.id)!.inningsMeta[2]?.maxWicketsAtStart, 3);

      // Adding a new eligible player to sideB AFTER innings 2 start must NOT alter frozen maxWicketsAtStart
      const addLater = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'a3', sideId: 'sideB', action: 'add-side' }],
      });
      assert.equal(addLater.status, 'saved');
      assert.equal(h.matches.get(match.id)!.inningsMeta[2]?.maxWicketsAtStart, 3);
    } finally {
      h.restore();
    }
  });

  it('13. detects undo crossing membership-event boundary without deleting history and ignores future events on replay', async () => {
    const match = makeCpMatch();
    const h = installMockDbHarness([match]);
    try {
      const d1 = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 1,
        extraRuns: 0,
      });
      assert.equal(d1.status, 'saved');

      const mem = await applyMembershipChangeAtomically({
        matchId: match.id,
        events: [{ playerId: 'a3', sideId: 'sideB', action: 'add-side' }],
      });
      assert.equal(mem.status, 'saved');
      assert.equal(mem.status === 'saved' && mem.effectiveAfterDeliveryCount, 1);

      const storedAfterMem = h.matches.get(match.id)!;
      // Simulate undo of d1 reducing bowled delivery count from 1 -> 0 while preserving history
      const crossed = getMembershipEventsBeyondDeliveryCount(storedAfterMem, 0);
      assert.equal(crossed.length, 1);
      assert.equal(crossed[0].playerId, 'a3');
      // Replay at count 0 ignores future-effective event
      assert.equal(
        getEligibleRosterForSideAtDeliveryCount(storedAfterMem, 'sideB', 0).includes('a3'),
        false
      );
      // Replay at count 1 activates it again when re-scored
      assert.equal(
        getEligibleRosterForSideAtDeliveryCount(storedAfterMem, 'sideB', 1).includes('a3'),
        true
      );
    } finally {
      h.restore();
    }
  });

  it('14. edit/delete reconstruction with match context blocks invalid CP bowler swaps and verifies LiveScoringView/EditDeliveryModal/ScorecardView wiring', () => {
    const match = makeCpMatch();
    const d1: DeliveryEvent = {
      id: 'd1',
      matchId: match.id,
      inningsNumber: 1,
      sequence: 1,
      timestamp: 1000,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      batRuns: 1,
      extraRuns: 0,
      battingSideId: 'sideA',
      bowlingSideId: 'sideB',
    };
    const badCandidate: DeliveryEvent = { ...d1, bowlerId: 'a1' }; // simultaneous bat & bowl
    const recon = reconstructInningsDeliveries(
      match.inningsMeta[1],
      [d1],
      [badCandidate],
      getMatchSidesForInnings(match, 1).battingSide,
      match.config,
      {
        match,
        externalPenaltyRuns: getExternalFieldingPenaltyRuns([d1], 1),
        editedSequence: 1,
        explicitlyEditedIds: new Set(['d1']),
      }
    );
    assert.ok(recon.issues.some((i) => i.severity === 'error'));
    assert.equal(recon.canAutoApply, false);

    // Static verification that all UI callers wire match context and atomic helpers
    const liveSrc = fs.readFileSync(path.resolve('src/components/LiveScoringView.tsx'), 'utf8');
    const editSrc = fs.readFileSync(path.resolve('src/components/EditDeliveryModal.tsx'), 'utf8');
    const setupSrc = fs.readFileSync(path.resolve('src/components/MatchSetupView.tsx'), 'utf8');
    const cardSrc = fs.readFileSync(path.resolve('src/components/ScorecardView.tsx'), 'utf8');
    const dbSrc = fs.readFileSync(path.resolve('src/db/database.ts'), 'utf8');

    assert.equal(liveSrc.includes('recordDeliveryAtomically('), true);
    assert.equal(liveSrc.includes('startSecondInningsAtomically('), true);
    assert.equal(liveSrc.includes('getMembershipEventsBeyondDeliveryCount('), true);
    assert.equal(liveSrc.includes('priorDeliveries:'), true);
    assert.equal(editSrc.includes('match,'), true);
    assert.equal(setupSrc.includes('maxWicketsAtStart'), true);
    assert.equal(cardSrc.includes('{ match }'), true);
    assert.equal(dbSrc.includes('this.version(2)'), true);
    assert.equal(dbSrc.includes('this.version(3)'), false);
  });

  it('15. preserves legacy/non-CP behavior without writing unsolicited CP metadata and blocks applyMembershipChangeAtomically on legacy matches', async () => {
    const legacy = makeLegacyMatch();
    const h = installMockDbHarness([legacy]);
    try {
      const res = await recordDeliveryAtomically({
        matchId: legacy.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 2,
        extraRuns: 0,
      });
      assert.equal(res.status, 'saved');
      if (res.status !== 'saved') return;

      assert.equal('battingSideId' in res.delivery, false);
      assert.equal('bowlingSideId' in res.delivery, false);
      assert.equal('bowlerReplacementReason' in res.delivery, false);

      const stored = h.matches.get(legacy.id)!;
      assert.equal('commonPlayerMode' in stored, false);
      assert.equal('commonPlayerIds' in stored, false);
      assert.equal('membershipHistory' in stored, false);

      const memBlocked = await applyMembershipChangeAtomically({
        matchId: legacy.id,
        events: [{ playerId: 'shared1', action: 'promote-common' }],
      });
      assert.equal(memBlocked.status, 'validation-blocked');
      assert.equal('membershipHistory' in h.matches.get(legacy.id)!, false);

      const start2 = await startSecondInningsAtomically({
        matchId: legacy.id,
        openerStrikerId: 'b1',
        openerNonStrikerId: 'b2',
        openingBowlerId: 'a1',
      });
      assert.equal(start2.status, 'started');
      const stored2 = h.matches.get(legacy.id)!;
      assert.equal(stored2.inningsMeta[2]?.target, 3);
      assert.equal(stored2.inningsMeta[2]?.maxWicketsAtStart, 3);
      assert.equal('commonPlayerMode' in stored2, false);
    } finally {
      h.restore();
    }
  });
});
