import 'fake-indexeddb/auto';

import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import type { DeliveryEvent, Match, MatchConfig } from '../src/types/cricket';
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

/**
 * Real Dexie v2 + fake-indexeddb test helper.
 * Never mocks `db.transaction`, `db.matches.get`, or `db.deliveries.where`.
 * Reads and writes execute against the genuine IndexedDB engine provided by `fake-indexeddb`.
 */
async function resetRealDb(
  seedMatches: Match[] = [],
  seedDeliveries: DeliveryEvent[] = []
): Promise<void> {
  if (!db.isOpen()) {
    await db.open();
  }
  await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
    await Promise.all([
      db.players.clear(),
      db.teams.clear(),
      db.matches.clear(),
      db.deliveries.clear(),
    ]);
    if (seedMatches.length > 0) {
      await db.matches.bulkPut(seedMatches);
    }
    if (seedDeliveries.length > 0) {
      await db.deliveries.bulkPut(seedDeliveries);
    }
  });
}

/**
 * Throws on the N-th call (1-indexed) to `db.matches.put` while leaving the real
 * Dexie/IndexedDB `IDBTransaction` completely untouched so Dexie executes a genuine
 * IndexedDB transaction abort and rollback of all prior writes in that transaction.
 */
async function withFailOnNthMatchPut(
  n: number,
  error: Error,
  fn: () => Promise<void>
): Promise<void> {
  const origPut = db.matches.put.bind(db.matches);
  let calls = 0;
  (db.matches as { put: typeof db.matches.put }).put = ((...args: Parameters<typeof db.matches.put>) => {
    calls += 1;
    if (calls === n) {
      return Promise.reject(error);
    }
    return origPut(...args);
  }) as typeof db.matches.put;
  try {
    await fn();
  } finally {
    (db.matches as { put: typeof db.matches.put }).put = origPut;
  }
}

async function getAllDeliveriesSorted(matchId: string): Promise<DeliveryEvent[]> {
  const rows = await db.deliveries.where('matchId').equals(matchId).toArray();
  return rows.sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);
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

beforeEach(async () => {
  await resetRealDb();
});

after(() => {
  db.close();
});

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

describe('CP-4 — recordDeliveryAtomically on real Dexie/IndexedDB', () => {
  it('2. verifies Dexie v2 runs on real fake-indexeddb, commits CP delivery with explicit sides, locks rules on ball 1, and refreshes summary', async () => {
    assert.equal(db.verno, 2);
    assert.equal(typeof globalThis.indexedDB, 'object');

    const match = makeCpMatch();
    await resetRealDb([match]);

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

    const storedMatch = (await db.matches.get(match.id))!;
    const storedDeliveries = await getAllDeliveriesSorted(match.id);
    assert.equal(storedMatch.config.rulesLockedAt, 2000);
    assert.equal(storedMatch.summary?.innings1?.runs, 4);
    assert.equal(storedMatch.summary?.innings1?.overs, '0.1');
    assert.equal(storedDeliveries.length, 1);
    assert.equal(storedDeliveries[0].id, res.delivery.id);
  });

  it('3. rejects stale UI eligibility (deactivated player in DB), invalid explicit sides, simultaneous bat/bowl, and stale innings with zero IDB writes', async () => {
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
    await resetRealDb([match]);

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

    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 0);
    assert.equal((await db.matches.get(match.id))!.config.rulesLockedAt, undefined);
  });

  it('4. enforces previous-over restriction and per-team bowling quota before writing to IndexedDB', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 1, ballsPerOver: 6 }) });
    await resetRealDb([match]);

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
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 6);
  });

  it('5. genuinely aborts real IndexedDB transaction and rolls back already-written delivery and rulesLockedAt when refreshMatchSummary fails', async () => {
    const match = makeCpMatch();
    await resetRealDb([match]);

    // First write inside recordDeliveryAtomically is db.deliveries.put(event).
    // Second write is db.matches.put(rulesLockedAt). Throw on that 1st matches.put AFTER delivery was written.
    await withFailOnNthMatchPut(1, new Error('Simulated IDB abort after delivery write'), async () => {
      await assert.rejects(
        () =>
          recordDeliveryAtomically({
            matchId: match.id,
            strikerId: 'a1',
            nonStrikerId: 'a2',
            bowlerId: 'b1',
            batRuns: 6,
            extraRuns: 0,
            now: 3000,
          }),
        /Simulated IDB abort after delivery write/
      );
    });

    // Real IndexedDB rolled back the delivery put, rulesLockedAt, and summary.
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 0);
    const afterAbort = (await db.matches.get(match.id))!;
    assert.equal(afterAbort.config.rulesLockedAt, undefined);
    assert.equal(afterAbort.summary, undefined);

    // Now fail on the 2nd matches.put (inside refreshMatchSummary, AFTER BOTH delivery and rulesLockedAt were written).
    await withFailOnNthMatchPut(2, new Error('Simulated IDB abort during summary refresh'), async () => {
      await assert.rejects(
        () =>
          recordDeliveryAtomically({
            matchId: match.id,
            strikerId: 'a1',
            nonStrikerId: 'a2',
            bowlerId: 'b1',
            batRuns: 6,
            extraRuns: 0,
            now: 3500,
          }),
        /Simulated IDB abort during summary refresh/
      );
    });

    // Real IndexedDB rolled back BOTH the delivery AND rulesLockedAt.
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 0);
    const afterSecondAbort = (await db.matches.get(match.id))!;
    assert.equal(afterSecondAbort.config.rulesLockedAt, undefined);
    assert.equal(afterSecondAbort.summary, undefined);
  });
});

describe('CP-4 — applyMembershipChangeAtomically & mid-over replacement on real Dexie/IndexedDB', () => {
  it('6. blocks ordinary removal/deactivation of active batter, unfinished-over bowler, and active fielder with zero IDB writes', async () => {
    const match = makeCpMatch();
    await resetRealDb([match]);

    const d1 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      batRuns: 1,
      extraRuns: 0,
    });
    assert.equal(d1.status, 'saved');

    const blockBat = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'a1', sideId: 'sideA', action: 'deactivate-side' }],
    });
    assert.equal(blockBat.status, 'validation-blocked');
    if (blockBat.status === 'validation-blocked') {
      assert.ok(blockBat.issues.some((i) => i.code === 'active-role-protected-batter'));
    }

    const blockBowl = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'b1', sideId: 'sideB', action: 'remove' }],
    });
    assert.equal(blockBowl.status, 'validation-blocked');
    if (blockBowl.status === 'validation-blocked') {
      assert.equal(blockBowl.requiresExplicitBowlerReplacement, true);
      assert.ok(blockBowl.issues.some((i) => i.code === 'unfinished-over-bowler-protected'));
    }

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

    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length ?? 0, 0);
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 1);
  });

  it('7. fails closed on missing/invalid replacement quota count when maxOversPerBowler is set', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 2, ballsPerOver: 6 }) });
    await resetRealDb([match]);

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

    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length ?? 0, 0);
  });

  it('8. commits forced mid-over replacement atomically in real IDB, preserves original bowler attribution, continues over without restart, and suppresses maiden', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 2, ballsPerOver: 6 }) });
    await resetRealDb([match]);

    await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      batRuns: 0,
      extraRuns: 0,
    });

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

    const all = await getAllDeliveriesSorted(match.id);
    assert.equal(all.length, 6);
    assert.equal(all[0].bowlerId, 'b1');
    assert.equal(all[1].bowlerId, 'b2');
    assert.equal(all[1].bowlerReplacementReason, 'injury');

    const stored = (await db.matches.get(match.id))!;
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
  });

  it('9. appends atomic promote-common + add-side pair without mutating match.commonPlayerIds and counts wides/no-balls while excluding retirements', async () => {
    const match = makeCpMatch();
    await resetRealDb([match]);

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

    const stored = (await db.matches.get(match.id))!;
    assert.deepEqual(stored.commonPlayerIds, ['cp1']);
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
  });

  it('10. does NOT treat previous-over bowler as unfinished-over committed after final legal ball (awaitingNewBowler=true)', async () => {
    const match = makeCpMatch();
    await resetRealDb([match]);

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

    const deact = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'b1', sideId: 'sideB', action: 'deactivate-side' }],
    });
    assert.equal(deact.status, 'saved');
    if (deact.status === 'saved') {
      assert.equal(deact.effectiveAfterDeliveryCount, 6);
    }
  });

  it('11. ensures forced replacement / combined membership changes cannot leave one half committed on validation failure OR real IDB abort', async () => {
    const match = makeCpMatch({ config: makeConfig({ maxOversPerBowler: 2, ballsPerOver: 6 }) });
    await resetRealDb([match]);

    await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      batRuns: 0,
      extraRuns: 0,
    });

    // (a) Combined batch where event #1 (promote-common) is valid, event #2 (forced deactivate-side of b1) fails validation.
    const partialFail = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [
        { playerId: 'b2', action: 'promote-common', reason: 'mid-match-common-player' },
        { playerId: 'b1', sideId: 'sideB', action: 'deactivate-side', reason: 'forced-bowler-replacement' },
      ],
      forcedException: {
        reason: 'injury',
        // Missing explicit replacement bowler selection -> must reject ENTIRE batch
        replacementBowlerId: 'b2',
        explicitlySelectedByScorer: false,
      },
    });
    assert.equal(partialFail.status, 'validation-blocked');
    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length ?? 0, 0);
    assert.deepEqual((await db.matches.get(match.id))!.commonPlayerIds, ['cp1']);

    // (b) Combined forced replacement batch where event writes SUCCEED on 1st db.matches.put,
    // then refreshMatchSummary's 2nd db.matches.put throws inside the SAME real IDB transaction.
    await withFailOnNthMatchPut(2, new Error('Simulated IDB abort after membership write'), async () => {
      await assert.rejects(
        () =>
          applyMembershipChangeAtomically({
            matchId: match.id,
            events: [
              { playerId: 'b2', action: 'promote-common', reason: 'mid-match-common-player' },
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
          }),
        /Simulated IDB abort after membership write/
      );
    });

    // Real IndexedDB aborted the entire transaction -> neither promote-common nor deactivate-side persisted.
    const afterAbort = (await db.matches.get(match.id))!;
    assert.equal(afterAbort.membershipHistory?.length ?? 0, 0);
    assert.deepEqual(afterAbort.commonPlayerIds, ['cp1']);
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 1);
  });
});

describe('CP-4 — Frozen maxWicketsAtStart, edit/delete parity, undo boundary & legacy mode on real Dexie/IndexedDB', () => {
  it('12. freezes inningsMeta[2].maxWicketsAtStart inside startSecondInningsAtomically using authoritative inn1 total', async () => {
    const match = makeCpMatch({ config: makeConfig({ playersPerSide: 5, oversPerInnings: 1 }) });
    await resetRealDb([match]);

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

    const badOpen = await startSecondInningsAtomically({
      matchId: match.id,
      openerStrikerId: 'a1',
      openerNonStrikerId: 'b1',
      openingBowlerId: 'a2',
    });
    assert.equal(badOpen.status, 'validation-blocked');
    assert.equal((await db.matches.get(match.id))!.inningsMeta[2], undefined);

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
    assert.equal(started.maxWicketsAtStart, 3);
    assert.equal((await db.matches.get(match.id))!.inningsMeta[2]?.maxWicketsAtStart, 3);

    const addLater = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'a3', sideId: 'sideB', action: 'add-side' }],
    });
    assert.equal(addLater.status, 'saved');
    assert.equal((await db.matches.get(match.id))!.inningsMeta[2]?.maxWicketsAtStart, 3);
  });

  it('13. detects undo crossing membership-event boundary without deleting history and ignores future events on replay', async () => {
    const match = makeCpMatch();
    await resetRealDb([match]);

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

    const storedAfterMem = (await db.matches.get(match.id))!;
    const crossed = getMembershipEventsBeyondDeliveryCount(storedAfterMem, 0);
    assert.equal(crossed.length, 1);
    assert.equal(crossed[0].playerId, 'a3');
    assert.equal(
      getEligibleRosterForSideAtDeliveryCount(storedAfterMem, 'sideB', 0).includes('a3'),
      false
    );
    assert.equal(
      getEligibleRosterForSideAtDeliveryCount(storedAfterMem, 'sideB', 1).includes('a3'),
      true
    );
  });

  it('14. edit/delete reconstruction with match context blocks invalid CP bowler swaps and verifies caller wiring', () => {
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
    const badCandidate: DeliveryEvent = { ...d1, bowlerId: 'a1' };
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

  it('15. preserves legacy/non-CP behavior in real IDB without writing unsolicited CP metadata and blocks applyMembershipChangeAtomically on legacy matches', async () => {
    const legacy = makeLegacyMatch();
    await resetRealDb([legacy]);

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

    const stored = (await db.matches.get(legacy.id))!;
    assert.equal('commonPlayerMode' in stored, false);
    assert.equal('commonPlayerIds' in stored, false);
    assert.equal('membershipHistory' in stored, false);

    const memBlocked = await applyMembershipChangeAtomically({
      matchId: legacy.id,
      events: [{ playerId: 'shared1', action: 'promote-common' }],
    });
    assert.equal(memBlocked.status, 'validation-blocked');
    assert.equal('membershipHistory' in (await db.matches.get(legacy.id))!, false);

    const start2 = await startSecondInningsAtomically({
      matchId: legacy.id,
      openerStrikerId: 'b1',
      openerNonStrikerId: 'b2',
      openingBowlerId: 'a1',
    });
    assert.equal(start2.status, 'started');
    const stored2 = (await db.matches.get(legacy.id))!;
    assert.equal(stored2.inningsMeta[2]?.target, 3);
    assert.equal(stored2.inningsMeta[2]?.maxWicketsAtStart, 3);
    assert.equal('commonPlayerMode' in stored2, false);
  });
});

describe('CP-4 Corrective Follow-up: Sole-Remaining-Batter Unfinished-Over Replacement (Real Dexie v2)', () => {
  function makeSoleRemainingMatch(
    overrides: Partial<Match> & { sideAIds?: string[]; sideBIds?: string[] } = {}
  ): Match {
    const { sideAIds = ['a1', 'a2', 'cp1'], sideBIds = ['b1', 'cp1'], ...rest } = overrides;
    const config = rest.config ?? makeConfig({ oversPerInnings: 2, ballsPerOver: 6, playersPerSide: sideAIds.length });
    return makeCpMatch({
      id: rest.id ?? 'm_cp4_sole',
      config,
      sideA: {
        id: 'sideA',
        name: 'Alpha',
        shortCode: 'ALP',
        accentColor: '#0E6B47',
        playerIds: sideAIds,
      },
      sideB: {
        id: 'sideB',
        name: 'Beta',
        shortCode: 'BET',
        accentColor: '#1D4ED8',
        playerIds: sideBIds,
      },
      commonPlayerIds: ['cp1'],
      membershipHistory: [],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sideA',
          bowlingSideId: 'sideB',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'cp1',
          maxWicketsAtStart: computeMaxWicketsFromConfig(config, sideAIds.length),
          startedAt: 1000,
        },
      },
      ...rest,
    });
  }

  it('C1. allows sole remaining eligible CP to enter batting via explicit replacement bowler (excluding active non-out batter), preserves attribution, over continuity, wides/no-balls, and quotas', async () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 6, maxOversPerBowler: 2, noBallPenalty: 1, playersPerSide: 3 });
    const match = makeSoleRemainingMatch({ id: 'm_cp4_sole_ok', config });
    await resetRealDb([match]);

    // Ball 1: cp1 bowls a legal ball (dot)
    const b1 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraRuns: 0,
    });
    assert.equal(b1.status, 'saved');

    // Ball 2: cp1 bowls a wide (illegal; must NOT count as legal ball or consume quota)
    const b2 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraType: 'wide',
      extraRuns: 0,
    });
    assert.equal(b2.status, 'saved');

    // Ball 3: cp1 takes a1's wicket (2 legal balls bowled, over 1 unfinished; a2 is active non-out, cp1 is SOLE remaining eligible batter)
    const b3 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraRuns: 0,
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
    });
    assert.equal(b3.status, 'saved');

    // Handover ball 4: cp1 enters batting as striker, b1 explicitly replaces cp1 mid-over with 'sole-remaining-batter'
    const handover = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'cp1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      manualBowler: true,
      bowlerReplacementReason: 'sole-remaining-batter',
      manualIncomingBatterId: 'cp1',
      manualIncomingBatterEnd: 'striker',
      batRuns: 1,
      extraRuns: 0,
    });
    assert.equal(
      handover.status,
      'saved',
      handover.status !== 'saved' ? `Expected saved, got ${handover.status}: ${'error' in handover ? handover.error : ''}` : undefined
    );
    if (handover.status !== 'saved') return;
    assert.equal(handover.delivery.bowlerId, 'b1');
    assert.equal(handover.delivery.bowlerReplacementReason, 'sole-remaining-batter');

    // Ball 5 (no-ball by b1; illegal, must NOT restart over or count as legal)
    const nb = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a2',
      nonStrikerId: 'cp1',
      bowlerId: 'b1',
      batRuns: 0,
      extraType: 'no-ball',
      extraRuns: 0,
    });
    assert.equal(nb.status, 'saved');

    // Remaining 3 legal balls by b1 complete over 1 (2 legal by cp1 + 4 legal by b1 = 6)
    for (let k = 0; k < 3; k++) {
      const r = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a2',
        nonStrikerId: 'cp1',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(r.status, 'saved');
    }

    const all = await getAllDeliveriesSorted(match.id);
    assert.equal(all.length, 8);
    // Completed deliveries 1..3 retain original bowler attribution (cp1)
    assert.deepEqual(all.slice(0, 3).map((d) => d.bowlerId), ['cp1', 'cp1', 'cp1']);
    assert.deepEqual(all.slice(3).map((d) => d.bowlerId), ['b1', 'b1', 'b1', 'b1', 'b1']);
    assert.equal(all[3].bowlerReplacementReason, 'sole-remaining-batter');

    const stored = (await db.matches.get(match.id))!;
    assert.deepEqual(stored.membershipHistory ?? [], []);

    const inn1 = computeInnings(
      stored.inningsMeta[1]!,
      all,
      getMatchSidesForInnings(stored, 1).battingSide,
      stored.config,
      {},
      undefined,
      0,
      { match: stored }
    );
    assert.equal(inn1.hasBlockingValidationErrors, undefined);
    assert.equal(inn1.overs.length, 1);
    assert.equal(inn1.overs[0].overNumber, 1);
    assert.equal(inn1.overs[0].legalBalls, 6);
    assert.deepEqual(inn1.overs[0].bowlerIds, ['cp1', 'b1']);
    assert.equal(inn1.bowlingStats.find((s) => s.playerId === 'cp1')?.legalBalls, 2);
    assert.equal(inn1.bowlingStats.find((s) => s.playerId === 'cp1')?.wides, 1);
    assert.equal(inn1.bowlingStats.find((s) => s.playerId === 'b1')?.legalBalls, 4);
    assert.equal(inn1.bowlingStats.find((s) => s.playerId === 'b1')?.noBalls, 1);
    assert.equal(inn1.extras.wides, 1);
    assert.equal(inn1.extras.noBalls, 1);
  });

  it('C2. rejects sole-remaining-batter handover when another eligible incoming batter remains (DB, computeInnings, and reconstructInningsDeliveries)', async () => {
    const match = makeSoleRemainingMatch({
      id: 'm_cp4_sole_not_sole',
      sideAIds: ['a1', 'a2', 'a3', 'cp1'],
      sideBIds: ['b1', 'cp1'],
    });
    await resetRealDb([match]);

    const b1 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraRuns: 0,
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
    });
    assert.equal(b1.status, 'saved');

    // a3 is still eligible and not out -> cp1 is NOT sole remaining eligible batter
    const blocked = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'cp1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      manualBowler: true,
      bowlerReplacementReason: 'sole-remaining-batter',
      manualIncomingBatterId: 'cp1',
      manualIncomingBatterEnd: 'striker',
      batRuns: 1,
      extraRuns: 0,
    });
    assert.equal(blocked.status, 'validation-blocked');
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 1);

    // applyMembershipChangeAtomically also excludes active non-out batter a2 while keeping a3
    const memBlocked = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'cp1', sideId: 'sideB', action: 'deactivate-side' }],
      forcedException: {
        reason: 'sole-remaining-batter',
        replacementBowlerId: 'b1',
        explicitlySelectedByScorer: true,
      },
    });
    assert.equal(memBlocked.status, 'validation-blocked');

    // Direct engine check: computeInnings & reconstructInningsDeliveries must also block
    const existing = await getAllDeliveriesSorted(match.id);
    const badBall: DeliveryEvent = {
      id: 'd_bad_sole',
      matchId: match.id,
      inningsNumber: 1,
      sequence: 2,
      timestamp: 2000,
      strikerId: 'cp1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      manualBowler: true,
      bowlerReplacementReason: 'sole-remaining-batter',
      batRuns: 1,
      extraRuns: 0,
      battingSideId: 'sideA',
      bowlingSideId: 'sideB',
    };
    const stored = (await db.matches.get(match.id))!;
    const inn = computeInnings(
      stored.inningsMeta[1]!,
      [...existing, badBall],
      getMatchSidesForInnings(stored, 1).battingSide,
      stored.config,
      {},
      undefined,
      0,
      { match: stored }
    );
    assert.equal(inn.hasBlockingValidationErrors, true);
    assert.ok(inn.validationIssues?.some((i) => i.code === 'bowler-committed-to-unfinished-over'));

    const recon = reconstructInningsDeliveries(
      stored.inningsMeta[1]!,
      existing,
      [...existing, badBall],
      getMatchSidesForInnings(stored, 1).battingSide,
      stored.config,
      { match: stored, editedSequence: 2, explicitlyEditedIds: new Set(['d_bad_sole']) }
    );
    assert.equal(recon.canAutoApply, false);
    assert.ok(recon.issues.some((i) => i.code === 'bowler-committed-to-unfinished-over'));
  });

  it('C3. rejects missing reason, wrong reasons, missing/implicit/ineligible replacement bowler, departing bowler continuing, and preserves quota enforcement', async () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 6, maxOversPerBowler: 1, playersPerSide: 3 });
    const match = makeSoleRemainingMatch({
      id: 'm_cp4_sole_guards',
      config,
      sideAIds: ['a1', 'a2', 'cp1'],
      sideBIds: ['b1', 'cp1'],
    });
    await resetRealDb([match]);

    const b1 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraRuns: 0,
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
    });
    assert.equal(b1.status, 'saved');

    const baseAttempt = {
      matchId: match.id,
      strikerId: 'cp1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      manualBowler: true,
      manualIncomingBatterId: 'cp1',
      manualIncomingBatterEnd: 'striker' as const,
      batRuns: 1,
      extraRuns: 0,
    };

    // Missing reason
    assert.equal((await recordDeliveryAtomically(baseAttempt)).status, 'validation-blocked');
    // Wrong reasons (injury, unable-to-continue, manual, bogus)
    for (const reason of ['injury', 'unable-to-continue', 'manual', 'bogus-reason']) {
      const r = await recordDeliveryAtomically({
        ...baseAttempt,
        bowlerReplacementReason: reason as never,
      });
      assert.equal(r.status, 'validation-blocked', `Expected rejection for reason=${reason}`);
    }
    // Missing replacement bowler
    assert.equal(
      (await recordDeliveryAtomically({ ...baseAttempt, bowlerId: '', bowlerReplacementReason: 'sole-remaining-batter' })).status,
      'validation-blocked'
    );
    // Implicit (manualBowler: false)
    assert.equal(
      (await recordDeliveryAtomically({ ...baseAttempt, manualBowler: false, bowlerReplacementReason: 'sole-remaining-batter' })).status,
      'validation-blocked'
    );
    // Ineligible replacement bowler (a2 is not on sideB)
    assert.equal(
      (await recordDeliveryAtomically({ ...baseAttempt, bowlerId: 'a2', bowlerReplacementReason: 'sole-remaining-batter' })).status,
      'validation-blocked'
    );
    // Departing bowler attempting to continue bowling while batting
    assert.equal(
      (await recordDeliveryAtomically({ ...baseAttempt, bowlerId: 'cp1', bowlerReplacementReason: 'sole-remaining-batter' })).status,
      'validation-blocked'
    );

    // No invalid attempt wrote to DB
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 1);

    // Also verify applyMembershipChangeAtomically succeeds with sole-remaining-batter when a2 is the only active non-out batter
    const memAllowed = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'cp1', sideId: 'sideB', action: 'deactivate-side' }],
      forcedException: {
        reason: 'sole-remaining-batter',
        replacementBowlerId: 'b1',
        explicitlySelectedByScorer: true,
      },
    });
    assert.equal(memAllowed.status, 'saved');
  });

  it('C4. rejects replacement bowler who exceeded per-side quota even on sole-remaining-batter handover', async () => {
    const config = makeConfig({ oversPerInnings: 4, ballsPerOver: 4, maxOversPerBowler: 1, playersPerSide: 3 });
    const match = makeSoleRemainingMatch({
      id: 'm_cp4_sole_quota',
      config,
      sideAIds: ['a1', 'a2', 'cp1'],
      sideBIds: ['b1', 'b2', 'cp1'],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sideA',
          bowlingSideId: 'sideB',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          maxWicketsAtStart: computeMaxWicketsFromConfig(config, 3),
          startedAt: 1000,
        },
      },
    });
    await resetRealDb([match]);

    // Over 1 (4 legal balls) bowled by b1 -> b1 reaches maxOversPerBowler (1) on sideB
    for (let i = 0; i < 4; i++) {
      const r = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(r.status, 'saved');
    }
    // Over 2 (4 legal balls) bowled by b2 so b1 is NOT blocked merely by previous-over rule
    for (let i = 0; i < 4; i++) {
      const r = await recordDeliveryAtomically({
        matchId: match.id,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b2',
        manualBowler: i === 0,
        batRuns: 0,
        extraRuns: 0,
      });
      assert.equal(r.status, 'saved');
    }
    // Over 3 ball 1 by cp1 takes a1's wicket
    const w = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      manualBowler: true,
      batRuns: 0,
      extraRuns: 0,
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
    });
    assert.equal(w.status, 'saved');

    // Attempted handover to b1 must fail closed specifically with bowler-team-quota-exceeded
    const blocked = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'cp1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      manualBowler: true,
      bowlerReplacementReason: 'sole-remaining-batter',
      manualIncomingBatterId: 'cp1',
      manualIncomingBatterEnd: 'striker',
      batRuns: 0,
      extraRuns: 0,
    });
    assert.equal(blocked.status, 'validation-blocked');
    assert.ok(blocked.issues.some((i) => i.code === 'bowler-team-quota-exceeded'));
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 9);
  });

  it('C5. rolls back both deliveries and matches in real Dexie/IDB when an error is thrown after db.deliveries.put during sole-remaining-batter handover', async () => {
    const match = makeSoleRemainingMatch({ id: 'm_cp4_sole_rollback' });
    await resetRealDb([match]);

    const b1 = await recordDeliveryAtomically({
      matchId: match.id,
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'cp1',
      batRuns: 0,
      extraRuns: 0,
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
    });
    assert.equal(b1.status, 'saved');

    const beforeMatch = await db.matches.get(match.id);
    const beforeDeliveries = await getAllDeliveriesSorted(match.id);

    await assert.rejects(
      withFailOnNthMatchPut(1, new Error('simulated post-delivery-put failure'), async () => {
        await recordDeliveryAtomically({
          matchId: match.id,
          strikerId: 'cp1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          manualBowler: true,
          bowlerReplacementReason: 'sole-remaining-batter',
          manualIncomingBatterId: 'cp1',
          manualIncomingBatterEnd: 'striker',
          batRuns: 1,
          extraRuns: 0,
        });
      }),
      /simulated post-delivery-put failure/
    );

    const afterMatch = await db.matches.get(match.id);
    const afterDeliveries = await getAllDeliveriesSorted(match.id);
    assert.deepEqual(afterDeliveries, beforeDeliveries);
    assert.deepEqual(afterMatch, beforeMatch);
  });
});
