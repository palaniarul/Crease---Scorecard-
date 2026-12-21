import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DeliveryEvent, InningsStateMeta, Match } from '../src/types/cricket';
import {
  computeInnings,
  getExternalFieldingPenaltyRuns,
  getMatchSidesForInnings,
} from '../src/engine/scoring';
import {
  buildReopenDeclaredInningsMatch,
  buildSecondInningsRollbackResult,
  canRollbackSecondInnings,
  clearInningsDeclarationMeta,
  getDeduplicatedDidNotBat,
  maybeClearRulesLockedAt,
} from '../src/utils/scoringUi';

function makeBaseMatch(overrides?: Partial<Match>): Match {
  const inn1: InningsStateMeta = {
    inningsNumber: 1,
    battingSideId: 'sideA',
    bowlingSideId: 'sideB',
    openerStrikerId: 'a1',
    openerNonStrikerId: 'a2',
    openingBowlerId: 'b1',
    startedAt: 1000,
  };

  return {
    id: 'm-4d',
    title: 'Phase 4D Match',
    mode: 'casual',
    status: 'live',
    createdAt: 1000,
    updatedAt: 1000,
    config: {
      mode: 'casual',
      oversPerInnings: 5,
      ballsPerOver: 6,
      playersPerSide: 5,
      maxOversPerBowler: 2,
      lastManBatting: false,
      widePenalty: 1,
      noBallPenalty: 0,
      reballWides: true,
      reballNoBalls: true,
      freeHitOnNoBall: true,
      rulesLockedAt: 1500,
    },
    sideA: {
      id: 'sideA',
      name: 'Alpha',
      shortCode: 'ALP',
      accentColor: '#0E6B47',
      playerIds: ['a1', 'a2', 'a3', 'a4', 'a5'],
    },
    sideB: {
      id: 'sideB',
      name: 'Bravo',
      shortCode: 'BRV',
      accentColor: '#1D4ED8',
      playerIds: ['b1', 'b2', 'b3', 'b4', 'b5'],
    },
    tossWinnerSideId: 'sideA',
    tossDecision: 'bat',
    battingFirstSideId: 'sideA',
    venue: 'Test Ground',
    date: '2026-12-20',
    currentInningsNumber: 1,
    inningsMeta: { 1: inn1 },
    ...overrides,
  };
}

describe('Phase 4D CP3 — Declared innings reopen (F4-C1)', () => {
  it('clears declared and endedAt without losing innings metadata', () => {
    const meta: InningsStateMeta = {
      inningsNumber: 1,
      battingSideId: 'sideA',
      bowlingSideId: 'sideB',
      openerStrikerId: 'a1',
      openerNonStrikerId: 'a2',
      openingBowlerId: 'b1',
      startedAt: 1000,
      declared: true,
      endedAt: 5000,
    };
    const cleared = clearInningsDeclarationMeta(meta);
    assert.equal('declared' in cleared, false);
    assert.equal('endedAt' in cleared, false);
    assert.equal(cleared.openerStrikerId, 'a1');
    assert.equal(cleared.startedAt, 1000);
  });

  it('reopens a declared 1st innings while preserving match config and metadata', () => {
    const base = makeBaseMatch();
    const match = makeBaseMatch({
      status: 'innings-break',
      inningsMeta: {
        1: {
          ...base.inningsMeta[1],
          declared: true,
          endedAt: 2000,
        },
      },
    });

    const res = buildReopenDeclaredInningsMatch(match, 1, 3000);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.match.inningsMeta[1].declared, undefined);
    assert.equal(res.match.inningsMeta[1].endedAt, undefined);
    assert.equal(res.match.inningsMeta[1].openingBowlerId, 'b1');
    assert.equal(res.match.updatedAt, 3000);
  });

  it('reopens a declared 2nd innings and clears the match result', () => {
    const base = makeBaseMatch();
    const match: Match = {
      ...base,
      status: 'completed',
      currentInningsNumber: 2,
      result: {
        type: 'runs',
        winnerSideId: 'sideA',
        winnerName: 'Alpha',
        margin: 10,
        summary: 'Alpha won by 10 runs',
      },
      inningsMeta: {
        1: { ...base.inningsMeta[1], declared: true, endedAt: 2000 },
        2: {
          inningsNumber: 2,
          battingSideId: 'sideB',
          bowlingSideId: 'sideA',
          openerStrikerId: 'b1',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          target: 51,
          startedAt: 2500,
          declared: true,
          endedAt: 4000,
        },
      },
    };

    const res = buildReopenDeclaredInningsMatch(match, 2, 5000);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.match.inningsMeta[2]?.declared, undefined);
    assert.equal(res.match.inningsMeta[2]?.endedAt, undefined);
    assert.equal(res.match.inningsMeta[1].declared, true);
    assert.equal(res.match.result, undefined);
    assert.equal(res.match.updatedAt, 5000);
  });

  it('rejects reopening on abandoned or non-declared innings', () => {
    const base = makeBaseMatch();
    const abandoned = makeBaseMatch({
      status: 'abandoned',
      inningsMeta: {
        1: { ...base.inningsMeta[1], declared: true, endedAt: 2000 },
      },
    });
    assert.deepEqual(buildReopenDeclaredInningsMatch(abandoned, 1), {
      ok: false,
      reason: 'abandoned',
    });

    const notDeclared = makeBaseMatch();
    assert.deepEqual(buildReopenDeclaredInningsMatch(notDeclared, 1), {
      ok: false,
      reason: 'not-declared',
    });
  });
});

describe('Phase 4D CP3 — Empty 2nd-innings rollback (F4-C2)', () => {
  const makeStartedInn2 = (overrides?: Partial<Match>): Match => {
    const base = makeBaseMatch();
    return {
      ...base,
      currentInningsNumber: 2,
      inningsMeta: {
        1: { ...base.inningsMeta[1], declared: true, endedAt: 2000 },
        2: {
          inningsNumber: 2,
          battingSideId: 'sideB',
          bowlingSideId: 'sideA',
          openerStrikerId: 'b3',
          openerNonStrikerId: 'b4',
          openingBowlerId: 'a2',
          target: 45,
          startedAt: 2500,
        },
      },
      ...overrides,
    };
  };

  it('allows rollback only when writable, innings 2 exists, and 2nd-innings count is 0', () => {
    const started = makeStartedInn2();
    assert.equal(canRollbackSecondInnings(started, 0), true);
    assert.equal(canRollbackSecondInnings(started, 1), false);
    assert.equal(canRollbackSecondInnings({ ...started, status: 'abandoned' }, 0), false);
    assert.equal(canRollbackSecondInnings(makeBaseMatch(), 0), false);
  });

  it('removes inningsMeta[2], preserves innings 1, and returns stashed opener picks', () => {
    const started = makeStartedInn2({
      result: {
        type: 'runs',
        winnerSideId: 'sideA',
        winnerName: 'Alpha',
        margin: 1,
        summary: 'Should clear',
      },
    });
    const res = buildSecondInningsRollbackResult(started, 0, 9000);
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.match.inningsMeta[2], undefined);
    assert.deepEqual(res.match.inningsMeta[1], started.inningsMeta[1]);
    assert.equal(res.match.currentInningsNumber, 1);
    assert.equal(res.match.result, undefined);
    assert.equal(res.match.updatedAt, 9000);
    assert.deepEqual(res.removedOpeners, {
      strikerId: 'b3',
      nonStrikerId: 'b4',
      bowlerId: 'a2',
    });
  });

  it('hard-blocks rollback when 1 or more 2nd-innings deliveries exist', () => {
    const started = makeStartedInn2();
    assert.deepEqual(buildSecondInningsRollbackResult(started, 1), {
      ok: false,
      reason: 'has-deliveries',
    });
    assert.deepEqual(
      buildSecondInningsRollbackResult({ ...started, status: 'abandoned' }, 0),
      { ok: false, reason: 'abandoned' }
    );
  });
});

describe('Phase 4D CP3 — Zero-delivery rules unlock & F4-D7 dedupe', () => {
  it('clears rulesLockedAt only when returning to zero deliveries while live and unlocked', () => {
    const live = makeBaseMatch();
    assert.equal(maybeClearRulesLockedAt(live, 1).config.rulesLockedAt, 1500);
    assert.equal(maybeClearRulesLockedAt(live, 0).config.rulesLockedAt, undefined);

    const declared = makeBaseMatch({
      inningsMeta: {
        1: { ...live.inningsMeta[1], declared: true, endedAt: 2000 },
      },
    });
    assert.equal(maybeClearRulesLockedAt(declared, 0).config.rulesLockedAt, 1500);

    const abandoned = makeBaseMatch({ status: 'abandoned' });
    assert.equal(maybeClearRulesLockedAt(abandoned, 0).config.rulesLockedAt, 1500);
  });

  it('deduplicates Did Not Bat player IDs while preserving order (F4-D7)', () => {
    const dnb = getDeduplicatedDidNotBat(
      ['a1', 'a3', 'a2', 'a3', 'a4', 'a4', ''],
      ['a1', 'a2']
    );
    assert.deepEqual(dnb, ['a3', 'a4']);
  });
});

describe('Phase 4D CP3 — External fielding penalty alignment', () => {
  it('adds fielding-side penalty runs recorded in innings 2 to innings 1 total', () => {
    const base = makeBaseMatch();
    const match: Match = {
      ...base,
      inningsMeta: {
        1: base.inningsMeta[1],
        2: {
          inningsNumber: 2,
          battingSideId: 'sideB',
          bowlingSideId: 'sideA',
          openerStrikerId: 'b1',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          target: 11,
          startedAt: 2000,
        },
      },
    };
    const deliveries: DeliveryEvent[] = [
      {
        id: 'd1',
        matchId: match.id,
        inningsNumber: 1,
        sequence: 1,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 5,
        extraRuns: 0,
        timestamp: 1100,
      },
      {
        id: 'd2',
        matchId: match.id,
        inningsNumber: 2,
        sequence: 2,
        strikerId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'a1',
        batRuns: 0,
        extraRuns: 0,
        penaltyRuns: 5,
        penaltyAwardedTo: 'fielding',
        timestamp: 2100,
      },
    ];

    const ext1 = getExternalFieldingPenaltyRuns(deliveries, 1);
    const ext2 = getExternalFieldingPenaltyRuns(deliveries, 2);
    assert.equal(ext1, 5);
    assert.equal(ext2, 0);

    const inn1 = computeInnings(
      match.inningsMeta[1],
      deliveries,
      getMatchSidesForInnings(match, 1).battingSide,
      match.config,
      {},
      undefined,
      ext1
    );
    assert.equal(inn1.totalRuns, 10);
    assert.equal(inn1.extras.penalties, 5);
    assert.equal(inn1.extras.total, 5);
  });
});
