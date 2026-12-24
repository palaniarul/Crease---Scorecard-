import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DeliveryEvent,
  Match,
  MatchConfig,
  MatchMembershipEvent,
} from '../src/types/cricket';
import {
  computeAllPlayerCareerStats,
  computeInnings,
  computeMatchResult,
  getMatchSidesForInnings,
  getMaxWickets,
  reconstructInningsDeliveries,
} from '../src/engine/scoring';
import {
  getBowlerLegalBallsForSide,
  isCommonPlayerInMatch,
} from '../src/engine/commonPlayer';
import { isLegalDelivery } from '../src/engine/scoring';
import { db, refreshMatchSummary } from '../src/db/database';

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

function makeMatch(overrides: Partial<Match> = {}): Match {
  const config = makeConfig(overrides.config);
  const sideA = overrides.sideA ?? {
    id: 'A',
    name: 'Alpha XI',
    shortCode: 'ALP',
    accentColor: '#0E6B47',
    playerIds: ['a1', 'a2', 'a3', 'a4'],
  };
  const sideB = overrides.sideB ?? {
    id: 'B',
    name: 'Beta XI',
    shortCode: 'BET',
    accentColor: '#1D4ED8',
    playerIds: ['b1', 'b2', 'b3', 'b4'],
  };
  return {
    id: 'm1',
    title: 'Alpha vs Beta',
    venue: 'Main Ground',
    date: '2026-12-24',
    mode: config.mode,
    status: 'live',
    config,
    sideA,
    sideB,
    tossWinnerSideId: sideA.id,
    tossDecision: 'bat',
    battingFirstSideId: sideA.id,
    currentInningsNumber: 1,
    inningsMeta: overrides.inningsMeta ?? {
      1: {
        inningsNumber: 1,
        battingSideId: sideA.id,
        bowlingSideId: sideB.id,
        openerStrikerId: sideA.playerIds[0] || '',
        openerNonStrikerId: sideA.playerIds[1] || '',
        openingBowlerId: sideB.playerIds[0] || '',
        startedAt: 1000,
      },
    },
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeBall(
  sequence: number,
  overrides: Partial<DeliveryEvent> = {}
): DeliveryEvent {
  return {
    id: `d${sequence}`,
    matchId: 'm1',
    inningsNumber: 1,
    sequence,
    timestamp: 1000 + sequence * 100,
    strikerId: 'a1',
    nonStrikerId: 'a2',
    bowlerId: 'b1',
    batRuns: 0,
    extraRuns: 0,
    ...overrides,
  };
}

function makeMembershipEvent(
  id: string,
  playerId: string,
  action: MatchMembershipEvent['action'],
  effectiveAfterDeliveryCount: number,
  overrides: Partial<MatchMembershipEvent> = {}
): MatchMembershipEvent {
  return {
    id,
    playerId,
    action,
    effectiveAfterDeliveryCount,
    recordedAt: 5000,
    ...overrides,
  };
}

describe('CP-3A — Legacy compatibility & optional Match context', () => {
  it('1. keeps existing computeInnings callers without optional Match context working cleanly', () => {
    const match = makeMatch();
    const balls = [
      makeBall(1, { batRuns: 1 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 4 }),
    ];
    const result = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      { a1: 'A1', a2: 'A2', b1: 'B1' }
    );
    assert.equal(result.totalRuns, 5);
    assert.equal(result.legalBalls, 2);
    assert.equal(result.validationIssues, undefined);
    assert.equal(result.hasBlockingValidationErrors, undefined);
    assert.equal('validationIssues' in result, false);
    assert.equal('hasBlockingValidationErrors' in result, false);
  });

  it('2. leaves legacy non-CP scoring results byte-for-byte equivalent with Match context supplied', () => {
    const match = makeMatch({ config: makeConfig({ maxOversPerBowler: 2 }) });
    const balls = [
      makeBall(1, { batRuns: 2 }),
      makeBall(2, { batRuns: 4 }),
      makeBall(3, { extraType: 'wide', extraRuns: 0 }),
    ];
    const withoutCtx = computeInnings(match.inningsMeta[1], balls, match.sideA, match.config);
    const withCtx = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.deepEqual(withCtx, withoutCtx);
    assert.equal(withCtx.validationIssues, undefined);
  });

  it('3. never auto-promotes overlapping legacy rosters into Common Players', () => {
    const match = makeMatch({
      sideA: { id: 'A', name: 'A', shortCode: 'A', accentColor: '#000', playerIds: ['cp1', 'a2', 'a3'] },
      sideB: { id: 'B', name: 'B', shortCode: 'B', accentColor: '#111', playerIds: ['cp1', 'b2', 'b3'] },
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'cp1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b2',
          startedAt: 1000,
        },
      },
    });
    assert.equal(isCommonPlayerInMatch(match, 'cp1'), false);
    // In legacy mode, cp1 batting while listed on both teams does not trigger CP validation.
    const res = computeInnings(
      match.inningsMeta[1],
      [makeBall(1, { strikerId: 'cp1', nonStrikerId: 'a2', bowlerId: 'cp1' })],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, undefined);
    assert.equal(res.validationIssues, undefined);
  });
});

describe('CP-3A — Explicit delivery-side attribution & fail-closed validation', () => {
  it('4. honors valid explicit delivery-side attribution in explicit CP mode', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['a1'],
      membershipHistory: [
        makeMembershipEvent('e1', 'a1', 'add-side', 0, { sideId: 'B', reason: 'common-player-setup' }),
      ],
    });
    const balls = [
      makeBall(1, {
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        battingSideId: 'A',
        bowlingSideId: 'B',
        batRuns: 3,
      }),
    ];
    const res = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.totalRuns, 3);
    assert.equal(res.hasBlockingValidationErrors, undefined);
    assert.equal(res.validationIssues, undefined);
  });

  it('5. uses legacy innings side mapping when both side IDs are undefined', () => {
    const match = makeMatch({ commonPlayerMode: 'explicit' });
    const balls = [makeBall(1, { strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b1', batRuns: 1 })];
    const res = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.totalRuns, 1);
    assert.equal(res.validationIssues, undefined);
    assert.equal(
      getBowlerLegalBallsForSide(match, balls, 'b1', 'B', isLegalDelivery),
      1
    );
  });

  it('6. fails closed on partial explicit side attribution without falling back silently', () => {
    const match = makeMatch({ commonPlayerMode: 'explicit' });
    const onlyBat = [makeBall(1, { battingSideId: 'A' })];
    const onlyBowl = [makeBall(1, { bowlingSideId: 'B' })];

    const resBat = computeInnings(
      match.inningsMeta[1],
      onlyBat,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    const resBowl = computeInnings(
      match.inningsMeta[1],
      onlyBowl,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );

    assert.equal(resBat.hasBlockingValidationErrors, true);
    assert.equal(resBat.validationIssues?.[0]?.code, 'partial-explicit-sides');
    assert.equal(resBowl.hasBlockingValidationErrors, true);
    assert.equal(resBowl.validationIssues?.[0]?.code, 'partial-explicit-sides');
  });

  it('7. fails closed on null, empty, whitespace, identical, and unknown explicit side IDs (with & without match context)', () => {
    const match = makeMatch({ commonPlayerMode: 'explicit' });
    const cases: Array<{ label: string; patch: Record<string, unknown> }> = [
      { label: 'null battingSideId', patch: { battingSideId: null, bowlingSideId: 'B' } },
      { label: 'null bowlingSideId', patch: { battingSideId: 'A', bowlingSideId: null } },
      { label: 'empty battingSideId', patch: { battingSideId: '', bowlingSideId: 'B' } },
      { label: 'whitespace bowlingSideId', patch: { battingSideId: 'A', bowlingSideId: '   ' } },
      { label: 'identical side IDs', patch: { battingSideId: 'A', bowlingSideId: 'A' } },
      { label: 'unknown side ID', patch: { battingSideId: 'A', bowlingSideId: 'Z' } },
    ];

    for (const tc of cases) {
      const ball = makeBall(1, tc.patch as Partial<DeliveryEvent>);
      const withMatch = computeInnings(
        match.inningsMeta[1],
        [ball],
        match.sideA,
        match.config,
        {},
        undefined,
        0,
        { match }
      );
      assert.equal(withMatch.hasBlockingValidationErrors, true, tc.label);
      assert.equal(withMatch.validationIssues?.[0]?.severity, 'error', tc.label);
      assert.equal(withMatch.validationIssues?.[0]?.code, 'invalid-explicit-sides', tc.label);
    }

    // Without match context, structural errors still fail closed without throwing.
    const noMatchBall = makeBall(1, {
      battingSideId: null as unknown as string,
      bowlingSideId: 'B',
    });
    const withoutMatch = computeInnings(
      match.inningsMeta[1],
      [noMatchBall],
      match.sideA,
      match.config
    );
    assert.equal(withoutMatch.hasBlockingValidationErrors, true);
    assert.equal(withoutMatch.validationIssues?.[0]?.code, 'invalid-explicit-sides');
  });
});

describe('CP-3A — Membership-history replay & bowled-delivery count semantics', () => {
  it('8. applies membership at delivery count 0 before the first bowled delivery', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['cp0'],
      membershipHistory: [
        makeMembershipEvent('m0', 'cp0', 'add-side', 0, { sideId: 'A' }),
        makeMembershipEvent('m1', 'cp0', 'add-side', 0, { sideId: 'B' }),
      ],
    });
    const ball = makeBall(1, {
      strikerId: 'cp0',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
      battingSideId: 'A',
      bowlingSideId: 'B',
    });
    const res = computeInnings(
      match.inningsMeta[1],
      [ball],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, undefined);
    assert.equal(res.validationIssues, undefined);
    assert.ok(res.availableBatters.includes('a3'));
  });

  it('9. applies membership events strictly after k bowled deliveries and never leaks early', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent('add-after-1', 'x1', 'add-side', 1, { sideId: 'A' }),
      ],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          startedAt: 1000,
        },
      },
    });
    const matchSnapshotBefore = structuredClone(match);

    // Using x1 on ball 1 (deliveryCountBefore = 0) MUST fail.
    const tooEarly = computeInnings(
      match.inningsMeta[1],
      [makeBall(1, { strikerId: 'x1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' })],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(tooEarly.hasBlockingValidationErrors, true);
    assert.ok(tooEarly.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side'));

    // Using x1 on ball 2 (after 1 bowled delivery) MUST succeed.
    const onTime = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, { strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, { strikerId: 'x1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(onTime.hasBlockingValidationErrors, undefined);
    // Read-only guarantee: match & membershipHistory never mutated.
    assert.deepEqual(match, matchSnapshotBefore);
  });

  it('10. counts wides and no-balls toward bowled-delivery count for membership replay', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent('add-after-2', 'x1', 'add-side', 2, { sideId: 'A' }),
      ],
    });
    // Ball 1 = wide (count -> 1), Ball 2 = no-ball (count -> 2), Ball 3 = x1 enters (valid!).
    const balls = [
      makeBall(1, { extraType: 'wide', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { extraType: 'no-ball', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(3, { strikerId: 'x1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const res = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, undefined);
  });

  it('11. does NOT increment bowled-delivery count for retired-hurt, retired-out, or timed-out events', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent('add-after-1', 'x1', 'add-side', 1, { sideId: 'A' }),
      ],
    });
    const nonDeliveries: DeliveryEvent[] = [
      makeBall(1, { wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a1' }, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { wicket: { dismissalType: 'retired-out', dismissedPlayerId: 'a2' }, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(3, { wicket: { dismissalType: 'timed-out', dismissedPlayerId: 'a3' }, battingSideId: 'A', bowlingSideId: 'B' }),
      // Still deliveryCountBefore === 0 before the 1st bowled ball, so x1 must be rejected!
      makeBall(4, { strikerId: 'x1', nonStrikerId: 'a4', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const res = computeInnings(
      match.inningsMeta[1],
      nonDeliveries,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(res.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side' && i.playerId === 'x1'));
  });

  it('12. preserves append order for same-count membership events regardless of recordedAt', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        // Larger recordedAt appended FIRST: add-side x1
        makeMembershipEvent('e-add', 'x1', 'add-side', 0, { sideId: 'A', recordedAt: 99999 }),
        // Smaller recordedAt appended SECOND: deactivate-side x1 (must win by append order!)
        makeMembershipEvent('e-deact', 'x1', 'deactivate-side', 0, { sideId: 'A', recordedAt: 100 }),
      ],
    });
    const res = computeInnings(
      match.inningsMeta[1],
      [makeBall(1, { strikerId: 'x1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' })],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(res.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side' && i.playerId === 'x1'));
  });

  it('13. starts Innings 2 membership replay at the exact cross-innings bowled-delivery count', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        // Effective after 2 bowled deliveries (Innings 1 has 1 bowled + 1 retired-hurt + 1 wide = 2 bowled!)
        makeMembershipEvent('add-after-2', 'x2', 'add-side', 2, { sideId: 'B' }),
      ],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          declared: true,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'x2',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          target: 5,
          startedAt: 2000,
        },
      },
    });
    const inn1Balls = [
      makeBall(1, { inningsNumber: 1, batRuns: 4, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { inningsNumber: 1, wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a2' }, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(3, { inningsNumber: 1, extraType: 'wide', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const inn2Balls = [
      makeBall(4, { inningsNumber: 2, strikerId: 'x2', nonStrikerId: 'b2', bowlerId: 'a1', battingSideId: 'B', bowlingSideId: 'A' }),
    ];

    // With cross-innings deliveries supplied via allDeliveries, x2 IS eligible at ball 4 (count === 2).
    const ok = computeInnings(
      match.inningsMeta[2]!,
      [...inn1Balls, ...inn2Balls],
      match.sideB,
      match.config,
      {},
      5,
      0,
      { match }
    );
    assert.equal(ok.hasBlockingValidationErrors, undefined);

    // Without priorDeliveries (so count erroneously starts at 0), x2 MUST fail closed.
    const isolated = computeInnings(
      match.inningsMeta[2]!,
      inn2Balls,
      match.sideB,
      match.config,
      {},
      5,
      0,
      { match }
    );
    assert.equal(isolated.hasBlockingValidationErrors, true);
    assert.ok(isolated.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side' && i.playerId === 'x2'));
  });
});

describe('CP-3A — Eligibility, pending batters & forced replacement rules', () => {
  it('14. blocks simultaneous batter/bowler active role violations for a dual-member CP', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['a1'],
      membershipHistory: [
        makeMembershipEvent('cp-b', 'a1', 'add-side', 0, { sideId: 'B' }),
      ],
    });
    const res = computeInnings(
      match.inningsMeta[1],
      [makeBall(1, { strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'a1', battingSideId: 'A', bowlingSideId: 'B' })],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(res.validationIssues?.some((i) => i.code === 'simultaneous-bat-and-bowl'));
  });

  it('15. handles pending incoming batter validation accurately without false duplicate crease errors', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
    });

    // Valid pending batter (a3) on wicket delivery passes cleanly.
    const validPending = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(validPending.hasBlockingValidationErrors, undefined);

    // Invalid pending batter (unknown/ineligible 'ghost') fails closed.
    const invalidPending = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'ghost' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(invalidPending.hasBlockingValidationErrors, true);
    assert.ok(invalidPending.validationIssues?.some((i) => i.code === 'pending-batter-not-eligible-on-side'));

    // Next ball carrying manualIncomingBatterId matching the already-promoted strikerId does NOT raise duplicate-crease-batter.
    const promotedManual = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
        }),
        makeBall(2, {
          strikerId: 'a3',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          manualIncomingBatterId: 'a3',
          manualIncomingBatterEnd: 'striker',
          battingSideId: 'A',
          bowlingSideId: 'B',
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(promotedManual.hasBlockingValidationErrors, undefined);
  });

  it('16. enforces explicit replacement & forced reason metadata for sole remaining eligible batter', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      sideA: { id: 'A', name: 'Alpha', shortCode: 'ALP', accentColor: '#000', playerIds: ['a1', 'a2'] },
      sideB: { id: 'B', name: 'Beta', shortCode: 'BET', accentColor: '#111', playerIds: ['b1', 'b2'] },
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
      config: makeConfig({ lastManBatting: true }),
    });

    // Ball 1: a1 out mid-over while b1 is committed to unfinished over; pending b1 is sole remaining eligible batter.
    const blockedNoReplacement = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(blockedNoReplacement.hasBlockingValidationErrors, true);
    assert.ok(
      blockedNoReplacement.validationIssues?.some(
        (i) => i.code === 'sole-remaining-batter-requires-bowler-replacement'
      )
    );

    // Ball 2: b1 enters batting with manualBowler=true on b2 but missing bowlerReplacementReason -> blocked!
    const missingReason = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
        }),
        makeBall(2, {
          strikerId: 'b1',
          nonStrikerId: 'a2',
          bowlerId: 'b2',
          manualBowler: true,
          battingSideId: 'A',
          bowlingSideId: 'B',
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(missingReason.hasBlockingValidationErrors, true);
    assert.ok(missingReason.validationIssues?.some((i) => i.code === 'missing-replacement-reason'));

    // Ball 2: b1 enters batting with explicit replacement b2 AND sole-remaining-batter reason -> allowed!
    const validForced = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          strikerId: 'a1',
          nonStrikerId: 'a2',
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
        }),
        makeBall(2, {
          strikerId: 'b1',
          nonStrikerId: 'a2',
          bowlerId: 'b2',
          manualBowler: true,
          bowlerReplacementReason: 'sole-remaining-batter',
          battingSideId: 'A',
          bowlingSideId: 'B',
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(validForced.hasBlockingValidationErrors, undefined);
    // Completed ball 1 retains original bowler b1 and unfinished over 1 continues with both bowlers.
    assert.equal(validForced.deliveries[0]?.event.bowlerId, 'b1');
    assert.equal(validForced.deliveries[1]?.event.bowlerId, 'b2');
    assert.deepEqual(validForced.overs[0]?.bowlerIds, ['b1', 'b2']);
    assert.equal(validForced.overs[0]?.overNumber, 1);
  });
});

describe('CP-3A — Per-side bowling quotas & legacy warning parity', () => {
  it('17. keeps bowling quota totals independent per represented bowling side', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1 }),
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          declared: true,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'b2',
          openerNonStrikerId: 'b3',
          openingBowlerId: 'b1',
          target: 20,
          startedAt: 2000,
        },
      },
    });
    const inn1 = [
      makeBall(1, { inningsNumber: 1, bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { inningsNumber: 1, bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    // In Innings 2, b1 bowls for Side A (separate quota from Side B!) -> allowed.
    const inn2 = [
      makeBall(3, { inningsNumber: 2, strikerId: 'b2', nonStrikerId: 'b3', bowlerId: 'b1', battingSideId: 'B', bowlingSideId: 'A' }),
      makeBall(4, { inningsNumber: 2, strikerId: 'b2', nonStrikerId: 'b3', bowlerId: 'b1', battingSideId: 'B', bowlingSideId: 'A' }),
    ];
    const res = computeInnings(
      match.inningsMeta[2]!,
      [...inn1, ...inn2],
      match.sideB,
      match.config,
      {},
      20,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, undefined);
  });

  it('18. counts legacy unattributed deliveries before CP introduction toward the correct side quota', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1 }),
    });
    // Ball 1 (legacy unattributed) + Ball 2 (explicit B) = 2 legal balls for B (quota full).
    // Ball 3 (explicit B, new over after b2) -> exceeds quota!
    const balls = [
      makeBall(1, { bowlerId: 'b1' }), // legacy -> B
      makeBall(2, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }), // explicit -> B
      makeBall(3, { bowlerId: 'b2', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(4, { bowlerId: 'b2', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(5, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }), // exceeds 1 over (2 legal balls)
    ];
    const res = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(
      res.validationIssues?.some(
        (i) => i.code === 'bowler-team-quota-exceeded' && i.deliveryId === 'd5'
      )
    );
  });

  it('19. counts only legal deliveries toward quota (respecting reballWides/reballNoBalls)', () => {
    const matchReball = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1, reballWides: true, reballNoBalls: true }),
    });
    const balls = [
      makeBall(1, { bowlerId: 'b1', extraType: 'wide', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { bowlerId: 'b1', extraType: 'no-ball', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(3, { bowlerId: 'b1', wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a1' }, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(4, { bowlerId: 'b1', strikerId: 'a3', nonStrikerId: 'a2', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(5, { bowlerId: 'b1', strikerId: 'a3', nonStrikerId: 'a2', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    assert.equal(
      computeInnings(matchReball.inningsMeta[1], balls, matchReball.sideA, matchReball.config, {}, undefined, 0, { match: matchReball }).hasBlockingValidationErrors,
      undefined
    );

    // When reballWides === false, a wide IS legal so ball 5 exceeds the 2-legal-ball cap.
    const matchWideLegal = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1, reballWides: false }),
    });
    const wideRes = computeInnings(
      matchWideLegal.inningsMeta[1],
      balls,
      matchWideLegal.sideA,
      matchWideLegal.config,
      {},
      undefined,
      0,
      { match: matchWideLegal }
    );
    assert.equal(wideRes.hasBlockingValidationErrors, true);
    assert.ok(wideRes.validationIssues?.some((i) => i.code === 'bowler-team-quota-exceeded' && i.deliveryId === 'd5'));
  });

  it('20. prevents invalid explicit attribution from silently bypassing quota validation', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1 }),
    });
    const balls = [
      makeBall(1, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { bowlerId: 'b1', battingSideId: 'A' }), // malformed partial attribution!
      makeBall(3, { bowlerId: 'b2', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(4, { bowlerId: 'b2', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(5, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const res = computeInnings(
      match.inningsMeta[1],
      balls,
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(res.validationIssues?.some((i) => i.code === 'partial-explicit-sides' && i.deliveryId === 'd2'));
  });

  it('21. blocks quota violations in explicit CP mode while keeping warning-only behavior in legacy mode', () => {
    const balls = [
      makeBall(1, { bowlerId: 'b1' }),
      makeBall(2, { bowlerId: 'b1' }),
      makeBall(3, { bowlerId: 'b2' }),
      makeBall(4, { bowlerId: 'b2' }),
      makeBall(5, { bowlerId: 'b1' }),
    ];
    const cfg = makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1 });

    const legacyMatch = makeMatch({ config: cfg });
    const legacyRes = computeInnings(legacyMatch.inningsMeta[1], balls, legacyMatch.sideA, cfg, {}, undefined, 0, { match: legacyMatch });
    assert.equal(legacyRes.hasBlockingValidationErrors, false);
    assert.ok(legacyRes.validationIssues?.some((i) => i.severity === 'warning' && i.code === 'bowler-quota-exceeded-warning'));

    const cpMatch = makeMatch({ commonPlayerMode: 'explicit', config: cfg });
    const cpRes = computeInnings(cpMatch.inningsMeta[1], balls, cpMatch.sideA, cfg, {}, undefined, 0, { match: cpMatch });
    assert.equal(cpRes.hasBlockingValidationErrors, true);
    assert.ok(cpRes.validationIssues?.some((i) => i.severity === 'error' && i.code === 'bowler-team-quota-exceeded'));
  });
});

describe('CP-3A — Frozen maximum wickets across all four sites & refreshMatchSummary', () => {
  it('22. respects valid maxWicketsAtStart across computeInnings, computeMatchResult, captureBaselineSnapshots, and reconstructInningsDeliveries', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ playersPerSide: 5, oversPerInnings: 4 }),
      sideA: { id: 'A', name: 'Alpha', shortCode: 'ALP', accentColor: '#000', playerIds: ['a1', 'a2', 'a3', 'a4'] },
      sideB: { id: 'B', name: 'Beta', shortCode: 'BET', accentColor: '#111', playerIds: ['b1', 'b2', 'b3', 'b4'] },
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          maxWicketsAtStart: 2, // frozen lower than live sideA length (4 -> 3)
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'b1',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          maxWicketsAtStart: 4, // frozen higher than live sideB (3 -> 2), within playersPerSide=5
          target: 3,
          startedAt: 2000,
        },
      },
    });

    const inn1Balls = [
      makeBall(1, { wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(2, { strikerId: 'a3', nonStrikerId: 'a2', batRuns: 2, wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a3' } }),
    ];
    // Site 1: computeInnings
    const inn1 = computeInnings(match.inningsMeta[1], inn1Balls, match.sideA, match.config, {}, undefined, 0, { match });
    assert.equal(inn1.wickets, 2);
    assert.equal(inn1.isComplete, true);
    assert.equal(inn1.completionReason, 'all-out');

    // Site 2: computeMatchResult (chased 3 with 1 wicket down against frozen maxWicketsAtStart=4 -> won by 3 wickets!)
    const inn2Balls = [
      makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'b1', nextBatterId: 'b3' } }),
      makeBall(4, { inningsNumber: 2, strikerId: 'b3', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 4 }),
    ];
    const inn2 = computeInnings(match.inningsMeta[2]!, inn2Balls, match.sideB, match.config, {}, 3, 0, { match, priorDeliveries: inn1Balls });
    const result = computeMatchResult(match, inn1, inn2);
    assert.equal(result?.type, 'wickets');
    assert.equal(result?.margin, 3);

    // Sites 3 & 4: reconstructInningsDeliveries (and internal captureBaselineSnapshots)
    const recon = reconstructInningsDeliveries(
      match.inningsMeta[1],
      inn1Balls,
      inn1Balls.slice(0, 1), // deleting 2nd wicket drops wickets to 1 -> incomplete against frozen max=2!
      match.sideA,
      match.config,
      { match, editedSequence: 2, innings2DeliveryCount: 2 }
    );
    assert.equal(recon.computed.isComplete, false);
    assert.ok(recon.issues.some((i) => i.code === 'innings-1-incomplete-with-innings-2' && i.severity === 'error'));
  });

  it('23. falls back cleanly to legacy getMaxWickets when maxWicketsAtStart is absent or invalid without mutating inningsMeta', () => {
    const matchAbsent = makeMatch();
    const matchInvalid = makeMatch({
      inningsMeta: {
        1: {
          ...makeMatch().inningsMeta[1],
          maxWicketsAtStart: 99, // exceeds playersPerSide=5 -> invalid!
        },
      },
    });
    const metaCopy = structuredClone(matchInvalid.inningsMeta);
    const expectedMax = getMaxWickets(matchAbsent.config, 4); // 3
    const balls = [
      makeBall(1, { wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(2, { strikerId: 'a3', nonStrikerId: 'a2', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a3', nextBatterId: 'a4' } }),
      makeBall(3, { strikerId: 'a4', nonStrikerId: 'a2', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a4' } }),
    ];
    const rAbsent = computeInnings(matchAbsent.inningsMeta[1], balls, matchAbsent.sideA, matchAbsent.config, {}, undefined, 0, { match: matchAbsent });
    const rInvalid = computeInnings(matchInvalid.inningsMeta[1], balls, matchInvalid.sideA, matchInvalid.config, {}, undefined, 0, { match: matchInvalid });

    assert.equal(rAbsent.wickets, expectedMax);
    assert.equal(rAbsent.isComplete, true);
    assert.equal(rInvalid.wickets, expectedMax);
    assert.equal(rInvalid.isComplete, true);
    assert.deepEqual(matchInvalid.inningsMeta, metaCopy);
  });

  it('24. guarantees post-start membership changes cannot silently alter a valid frozen wicket limit', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ playersPerSide: 5 }),
      sideA: { id: 'A', name: 'Alpha', shortCode: 'ALP', accentColor: '#000', playerIds: ['a1', 'a2', 'a3'] },
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          maxWicketsAtStart: 2, // frozen at start (3 players -> 2 wickets)
          startedAt: 1000,
        },
      },
      membershipHistory: [
        makeMembershipEvent('add-mid', 'a4', 'add-side', 1, { sideId: 'A' }),
        makeMembershipEvent('add-mid2', 'a5', 'add-side', 1, { sideId: 'A' }),
      ],
    });
    const balls = [
      makeBall(1, { battingSideId: 'A', bowlingSideId: 'B', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(2, { strikerId: 'a3', nonStrikerId: 'a2', battingSideId: 'A', bowlingSideId: 'B', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a3' } }),
    ];
    const res = computeInnings(match.inningsMeta[1], balls, match.sideA, match.config, {}, undefined, 0, { match });
    assert.equal(res.wickets, 2);
    assert.equal(res.isComplete, true);
    assert.equal(res.completionReason, 'all-out');
  });

  it('25. verifies refreshMatchSummary passes optional Match context and Dexie remains at version 2', () => {
    const dbSource = fs.readFileSync(path.resolve('src/db/database.ts'), 'utf8');
    // Both computeInnings calls inside refreshMatchSummary pass { match }.
    const refreshStart = dbSource.indexOf('export async function refreshMatchSummary');
    const refreshEnd = dbSource.indexOf('export async function exportBackupPayload');
    assert.ok(refreshStart !== -1 && refreshEnd > refreshStart);
    const refreshBody = dbSource.slice(refreshStart, refreshEnd);
    const matches = refreshBody.match(/\{\s*match\s*\}/g) ?? [];
    assert.equal(matches.length, 2);
    // Dexie stays strictly on version 2.
    assert.match(dbSource, /this\.version\(2\)/);
    assert.doesNotMatch(dbSource, /this\.version\(3\)/);

    // End-to-end check that getMatchSidesForInnings + computeInnings(..., { match }) + computeMatchResult agree.
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          maxWicketsAtStart: 2,
          declared: true,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'b1',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          maxWicketsAtStart: 4,
          target: 5,
          startedAt: 2000,
        },
      },
    });
    const allDeliveries = [
      makeBall(1, { inningsNumber: 1, batRuns: 4, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 6, battingSideId: 'B', bowlingSideId: 'A' }),
    ];
    const inn1 = computeInnings(match.inningsMeta[1], allDeliveries, getMatchSidesForInnings(match, 1).battingSide, match.config, {}, undefined, 0, { match });
    const inn2 = computeInnings(match.inningsMeta[2]!, allDeliveries, getMatchSidesForInnings(match, 2).battingSide, match.config, {}, inn1.totalRuns + 1, 0, { match });
    const summaryResult = computeMatchResult(match, inn1, inn2);
    assert.equal(summaryResult?.summary, 'Beta XI won by 4 wickets');
  });
});

describe('CP-3A Hardening — H1: Reconstruction prior-innings context & canAutoApply gating', () => {
  it('26. recognizes a player added after Innings 1 when reconstructing Innings 2 (via allMatchDeliveries, priorDeliveries, and unfiltered oldRawEvents)', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['x2'],
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4 }),
      membershipHistory: [
        // Effective after 2 bowled deliveries (1 legal + 1 retired-hurt [excluded] + 1 wide = 2 bowled).
        makeMembershipEvent('add-after-2', 'x2', 'add-side', 2, { sideId: 'B' }),
      ],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          declared: true,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'x2',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          target: 6,
          startedAt: 2000,
        },
      },
    });
    const inn1Balls = [
      makeBall(1, { inningsNumber: 1, batRuns: 4, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { inningsNumber: 1, wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a2' }, battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(3, { inningsNumber: 1, extraType: 'wide', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const inn2Balls = [
      makeBall(4, { inningsNumber: 2, strikerId: 'x2', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 1, battingSideId: 'B', bowlingSideId: 'A' }),
    ];
    const allBalls = [...inn1Balls, ...inn2Balls];

    // Path A: unfiltered allBalls passed as oldRawEvents/candidateRawEvents
    const reconFromAll = reconstructInningsDeliveries(
      match.inningsMeta[2]!,
      allBalls,
      allBalls,
      match.sideB,
      match.config,
      { match, target: 6 }
    );
    assert.equal(reconFromAll.computed.hasBlockingValidationErrors, undefined);
    assert.equal(reconFromAll.canAutoApply, true);
    assert.equal(reconFromAll.computed.totalRuns, 1);
    assert.equal(reconFromAll.computed.legalBalls, 1);

    // Path B: explicit priorDeliveries
    const reconFromPrior = reconstructInningsDeliveries(
      match.inningsMeta[2]!,
      inn2Balls,
      inn2Balls,
      match.sideB,
      match.config,
      { match, target: 6, priorDeliveries: inn1Balls }
    );
    assert.equal(reconFromPrior.computed.hasBlockingValidationErrors, undefined);
    assert.equal(reconFromPrior.canAutoApply, true);

    // Path C: explicit allMatchDeliveries (must NOT double-count current-innings events)
    const reconFromAllOpt = reconstructInningsDeliveries(
      match.inningsMeta[2]!,
      inn2Balls,
      inn2Balls,
      match.sideB,
      match.config,
      { match, target: 6, allMatchDeliveries: allBalls }
    );
    assert.equal(reconFromAllOpt.computed.hasBlockingValidationErrors, undefined);
    assert.equal(reconFromAllOpt.canAutoApply, true);
    assert.equal(reconFromAllOpt.computed.deliveries.length, 1);
    assert.equal(reconFromAllOpt.computed.legalBalls, 1);
  });

  it('27. carries prior-innings bowling quota usage into Innings 2 and blocks canAutoApply when exceeded', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 1 }),
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          declared: true,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'b2',
          openerNonStrikerId: 'b3',
          openingBowlerId: 'b1',
          target: 20,
          startedAt: 2000,
        },
      },
    });
    const inn1Balls = [
      makeBall(1, { inningsNumber: 1, bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, { inningsNumber: 1, bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    // Explicitly attributed to bowlingSideId='B' again in Innings 2 -> exceeds b1's 1-over cap for Side B!
    const inn2Exceeding = [
      makeBall(3, { inningsNumber: 2, strikerId: 'b2', nonStrikerId: 'b3', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const reconExceeded = reconstructInningsDeliveries(
      match.inningsMeta[2]!,
      [...inn1Balls, ...inn2Exceeding],
      [...inn1Balls, ...inn2Exceeding],
      match.sideB,
      match.config,
      { match, target: 20 }
    );
    assert.equal(reconExceeded.computed.hasBlockingValidationErrors, true);
    assert.ok(reconExceeded.computed.validationIssues?.some((i) => i.code === 'bowler-team-quota-exceeded'));
    assert.equal(reconExceeded.canAutoApply, false);

    // Same bowler bowling for Side A (separate quota!) remains clean and auto-applicable.
    const inn2Independent = [
      makeBall(3, { inningsNumber: 2, strikerId: 'b2', nonStrikerId: 'b3', bowlerId: 'b1', battingSideId: 'B', bowlingSideId: 'A' }),
      makeBall(4, { inningsNumber: 2, strikerId: 'b2', nonStrikerId: 'b3', bowlerId: 'b1', battingSideId: 'B', bowlingSideId: 'A' }),
    ];
    const reconOk = reconstructInningsDeliveries(
      match.inningsMeta[2]!,
      [...inn1Balls, ...inn2Independent],
      [...inn1Balls, ...inn2Independent],
      match.sideB,
      match.config,
      { match, target: 20 }
    );
    assert.equal(reconOk.computed.hasBlockingValidationErrors, undefined);
    assert.equal(reconOk.canAutoApply, true);
    assert.equal(reconOk.computed.legalBalls, 2);
  });

  it('28. keeps Innings 1 prior-innings context empty even if caller passes extra deliveries', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        // Effective only after 2 bowled deliveries; Innings 1 ball 1 has count 0 -> MUST still fail!
        makeMembershipEvent('add-after-2', 'x1', 'add-side', 2, { sideId: 'A' }),
      ],
    });
    const inn1Balls = [
      makeBall(1, { inningsNumber: 1, strikerId: 'x1', nonStrikerId: 'a2', bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
    ];
    const bogusPrior = [
      makeBall(90, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', battingSideId: 'B', bowlingSideId: 'A' }),
      makeBall(91, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', battingSideId: 'B', bowlingSideId: 'A' }),
    ];
    const recon = reconstructInningsDeliveries(
      match.inningsMeta[1],
      inn1Balls,
      inn1Balls,
      match.sideA,
      match.config,
      { match, priorDeliveries: bogusPrior, allMatchDeliveries: [...bogusPrior, ...inn1Balls] }
    );
    assert.equal(recon.computed.hasBlockingValidationErrors, true);
    assert.ok(recon.computed.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side' && i.playerId === 'x1'));
    assert.equal(recon.canAutoApply, false);
  });

  it('29. surfaces blocking CP validation errors in recon.issues and sets canAutoApply to false', () => {
    const match = makeMatch({ commonPlayerMode: 'explicit' });
    const badBalls = [
      makeBall(1, { battingSideId: 'A' }), // partial explicit side -> blocking error mirrored into recon.issues (CP-3B-1)
    ];
    const recon = reconstructInningsDeliveries(
      match.inningsMeta[1],
      badBalls,
      badBalls,
      match.sideA,
      match.config,
      { match }
    );
    assert.ok(
      recon.issues.some((i) => i.code === 'partial-explicit-sides' && i.severity === 'error'),
      'expected partial-explicit-sides error in recon.issues'
    );
    assert.equal(recon.computed.hasBlockingValidationErrors, true);
    assert.equal(recon.canAutoApply, false);
  });
});

describe('CP-3A Hardening — H2: Final legal ball must not be classified as unfinished over', () => {
  it('30. does not emit false bowler-committed-to-unfinished-over on final legal ball while preserving genuine simultaneous-bat-and-bowl', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 2 }),
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
    });
    const balls = [
      makeBall(1, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, {
        bowlerId: 'b1',
        battingSideId: 'A',
        bowlingSideId: 'B',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
      }),
    ];
    const res = computeInnings(match.inningsMeta[1], balls, match.sideA, match.config, {}, undefined, 0, { match });
    const codes = res.validationIssues?.map((i) => i.code) ?? [];
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(codes.includes('simultaneous-bat-and-bowl'), 'must preserve genuine simultaneous-bat-and-bowl');
    assert.ok(!codes.includes('bowler-committed-to-unfinished-over'), 'must NOT emit false unfinished-over error on final legal ball');
  });

  it('31. does not emit false sole-remaining-batter-requires-bowler-replacement on final legal ball', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      config: makeConfig({ ballsPerOver: 2, oversPerInnings: 4, maxOversPerBowler: 2, lastManBatting: true }),
      sideA: { id: 'A', name: 'Alpha', shortCode: 'ALP', accentColor: '#000', playerIds: ['a1', 'a2'] },
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
    });
    const balls = [
      makeBall(1, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
      makeBall(2, {
        bowlerId: 'b1',
        battingSideId: 'A',
        bowlingSideId: 'B',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
      }),
    ];
    const res = computeInnings(match.inningsMeta[1], balls, match.sideA, match.config, {}, undefined, 0, { match });
    const codes = res.validationIssues?.map((i) => i.code) ?? [];
    assert.ok(codes.includes('simultaneous-bat-and-bowl'));
    assert.ok(!codes.includes('sole-remaining-batter-requires-bowler-replacement'));
    assert.ok(!codes.includes('bowler-committed-to-unfinished-over'));
  });

  it('32. still recognizes unfinished-over bowler on mid-over wicket, ball-1 wide/no-ball wicket, and next ball after wide/no-ball', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['b1'],
      config: makeConfig({ ballsPerOver: 4, oversPerInnings: 4, maxOversPerBowler: 2 }),
      membershipHistory: [
        makeMembershipEvent('cp-a', 'b1', 'add-side', 0, { sideId: 'A' }),
      ],
    });

    // Mid-over wicket before final legal ball (ball 2 of 4)
    const midOver = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, { bowlerId: 'b1', battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, {
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.ok(midOver.validationIssues?.some((i) => i.code === 'bowler-committed-to-unfinished-over'));

    // Ball-1 wide with run-out naming b1
    const ball1Wide = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, {
          bowlerId: 'b1',
          extraType: 'wide',
          extraRuns: 0,
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'run-out', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.ok(ball1Wide.validationIssues?.some((i) => i.code === 'bowler-committed-to-unfinished-over'));

    // Ball-1 no-ball followed by retired-hurt naming b1 (enteringBowlerId === b1, legalBalls === 0, overMap has over 1)
    const afterNoBall = computeInnings(
      match.inningsMeta[1],
      [
        makeBall(1, { bowlerId: 'b1', extraType: 'no-ball', extraRuns: 0, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, {
          bowlerId: 'b1',
          battingSideId: 'A',
          bowlingSideId: 'B',
          wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a1', nextBatterId: 'b1' },
        }),
      ],
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.ok(afterNoBall.validationIssues?.some((i) => i.code === 'bowler-committed-to-unfinished-over'));
  });
});

describe('CP-3A Hardening — H3: Career statistics receive Match context', () => {
  it('33. passes Match context inside computeAllPlayerCareerStats so maxWicketsAtStart is honored for both innings', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: makeConfig({ playersPerSide: 5, oversPerInnings: 4, ballsPerOver: 6 }),
      sideA: { id: 'A', name: 'Alpha', shortCode: 'ALP', accentColor: '#000', playerIds: ['a1', 'a2', 'a3', 'a4'] },
      sideB: { id: 'B', name: 'Beta', shortCode: 'BET', accentColor: '#111', playerIds: ['b1', 'b2', 'b3', 'b4'] },
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'A',
          bowlingSideId: 'B',
          openerStrikerId: 'a1',
          openerNonStrikerId: 'a2',
          openingBowlerId: 'b1',
          maxWicketsAtStart: 1, // frozen lower than live roster count (4 -> 3)
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'B',
          bowlingSideId: 'A',
          openerStrikerId: 'b1',
          openerNonStrikerId: 'b2',
          openingBowlerId: 'a1',
          maxWicketsAtStart: 1, // frozen lower than live roster count (4 -> 3)
          target: 10,
          startedAt: 2000,
        },
      },
    });
    const deliveries = [
      makeBall(1, { inningsNumber: 1, strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b1', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(2, { inningsNumber: 1, strikerId: 'a3', nonStrikerId: 'a2', bowlerId: 'b1', batRuns: 4 }),
      makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'b1', nextBatterId: 'b3' } }),
      makeBall(4, { inningsNumber: 2, strikerId: 'b3', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 2 }),
    ];

    // Confirm both innings honor maxWicketsAtStart=1 when { match } is supplied
    // (whereas omitting { match } incorrectly leaves both innings incomplete against live roster size 4 -> max 3).
    const inn1Direct = computeInnings(match.inningsMeta[1], deliveries, match.sideA, match.config, {}, undefined, 0, { match });
    const inn1NoMatch = computeInnings(match.inningsMeta[1], deliveries, match.sideA, match.config);
    const inn2Direct = computeInnings(match.inningsMeta[2]!, deliveries, match.sideB, match.config, {}, inn1Direct.totalRuns + 1, 0, { match });
    const inn2NoMatch = computeInnings(match.inningsMeta[2]!, deliveries, match.sideB, match.config, {}, inn1NoMatch.totalRuns + 1);
    assert.equal(inn1Direct.isComplete, true);
    assert.equal(inn1Direct.completionReason, 'all-out');
    assert.equal(inn1NoMatch.isComplete, false);
    assert.equal(inn2Direct.isComplete, true);
    assert.equal(inn2Direct.completionReason, 'all-out');
    assert.equal(inn2NoMatch.isComplete, false);

    // Note: computeInnings intentionally retains trailing recorded deliveries in stats rather than silently dropping them.
    const stats = computeAllPlayerCareerStats([match], deliveries);
    assert.equal(stats.get('b1')?.wickets ?? 0, 1);
    assert.equal(stats.get('a1')?.wickets ?? 0, 1);
    assert.equal(stats.get('a3')?.runs ?? 0, 4);
    assert.equal(stats.get('b3')?.runs ?? 0, 2);

    // Confirm explicit CP attribution and eligibility validation are not bypassed on the exact call shape used here.
    const cpBadMatch = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [],
    });
    const badInn = computeInnings(
      cpBadMatch.inningsMeta[1],
      [makeBall(1, { strikerId: 'unknown-player', battingSideId: 'A', bowlingSideId: 'B' })],
      cpBadMatch.sideA,
      cpBadMatch.config,
      {},
      undefined,
      0,
      { match: cpBadMatch }
    );
    assert.equal(badInn.hasBlockingValidationErrors, true);
    assert.ok(badInn.validationIssues?.some((i) => i.code === 'batter-not-eligible-on-side'));

    // Source parity check confirming both computeInnings calls inside computeAllPlayerCareerStats forward { match }.
    const scoringSource = fs.readFileSync(path.resolve('src/engine/scoring.ts'), 'utf8');
    const fnStart = scoringSource.indexOf('export function computeAllPlayerCareerStats');
    const fnEnd = scoringSource.indexOf('export function buildMatchTextSummary');
    assert.ok(fnStart !== -1 && fnEnd > fnStart);
    const fnBody = scoringSource.slice(fnStart, fnEnd);
    assert.equal((fnBody.match(/\{\s*match\s*\}/g) ?? []).length, 2);
  });
});

describe('CP-3A Hardening — M3: Malformed membershipHistory fails closed without throwing', () => {
  it('34. handles undefined and empty array cleanly while failing closed on string, null, malformed entries, and invalid delivery counts', () => {
    const ball = makeBall(1, { battingSideId: 'A', bowlingSideId: 'B' });

    // undefined -> valid
    const mUndef = makeMatch({ commonPlayerMode: 'explicit', membershipHistory: undefined });
    assert.equal(computeInnings(mUndef.inningsMeta[1], [ball], mUndef.sideA, mUndef.config, {}, undefined, 0, { match: mUndef }).hasBlockingValidationErrors, undefined);

    // empty array -> valid
    const mEmpty = makeMatch({ commonPlayerMode: 'explicit', membershipHistory: [] });
    assert.equal(computeInnings(mEmpty.inningsMeta[1], [ball], mEmpty.sideA, mEmpty.config, {}, undefined, 0, { match: mEmpty }).hasBlockingValidationErrors, undefined);

    // non-array string -> blocking error, no throw
    const mStr = makeMatch({ commonPlayerMode: 'explicit', membershipHistory: 'corrupt' as unknown as MatchMembershipEvent[] });
    const rStr = computeInnings(mStr.inningsMeta[1], [ball], mStr.sideA, mStr.config, {}, undefined, 0, { match: mStr });
    assert.equal(rStr.hasBlockingValidationErrors, true);
    assert.ok(rStr.validationIssues?.some((i) => i.code === 'membership-history-error' && i.severity === 'error'));

    // null -> blocking error (must NOT silently default to empty array!)
    const mNull = makeMatch({ commonPlayerMode: 'explicit', membershipHistory: null as unknown as MatchMembershipEvent[] });
    const rNull = computeInnings(mNull.inningsMeta[1], [ball], mNull.sideA, mNull.config, {}, undefined, 0, { match: mNull });
    assert.equal(rNull.hasBlockingValidationErrors, true);
    assert.ok(rNull.validationIssues?.some((i) => i.code === 'membership-history-error' && i.severity === 'error'));

    // non-array even with zero deliveries -> still fails closed
    const rZero = computeInnings(mNull.inningsMeta[1], [], mNull.sideA, mNull.config, {}, undefined, 0, { match: mNull });
    assert.equal(rZero.hasBlockingValidationErrors, true);

    // malformed array entries (null primitive & missing/invalid fields) -> blocking error, no throw
    const mBadEntry = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [null as unknown as MatchMembershipEvent],
    });
    const rBadEntry = computeInnings(mBadEntry.inningsMeta[1], [ball], mBadEntry.sideA, mBadEntry.config, {}, undefined, 0, { match: mBadEntry });
    assert.equal(rBadEntry.hasBlockingValidationErrors, true);
    assert.ok(rBadEntry.validationIssues?.some((i) => i.code === 'membership-history-error'));

    const mBadFields = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        { id: '', playerId: 'a1', action: 'bogus-action' as MatchMembershipEvent['action'], effectiveAfterDeliveryCount: 0, recordedAt: 1 },
      ],
    });
    const rBadFields = computeInnings(mBadFields.inningsMeta[1], [ball], mBadFields.sideA, mBadFields.config, {}, undefined, 0, { match: mBadFields });
    assert.equal(rBadFields.hasBlockingValidationErrors, true);
    assert.ok((rBadFields.validationIssues?.filter((i) => i.code === 'membership-history-error').length ?? 0) >= 2);

    // invalid effectiveAfterDeliveryCount -> blocking error preserved from CP-1
    const mBadCount = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent('bad-cnt', 'a3', 'add-side', -2, { sideId: 'B' }),
      ],
    });
    const rBadCount = computeInnings(mBadCount.inningsMeta[1], [ball], mBadCount.sideA, mBadCount.config, {}, undefined, 0, { match: mBadCount });
    assert.equal(rBadCount.hasBlockingValidationErrors, true);
    assert.ok(rBadCount.validationIssues?.some((i) => i.code === 'membership-history-error' && i.message.includes('-2')));
  });
});

describe('CP-3A Hardening — M1 & M2: Safe handling of blocking errors in computeInnings & refreshMatchSummary', () => {
  it('35. preserves provisional diagnostic totals and blocking errors in computeInnings without downgrading issues (M2)', () => {
    const match = makeMatch({ commonPlayerMode: 'explicit' });
    const res = computeInnings(
      match.inningsMeta[1],
      [makeBall(1, { batRuns: 4, battingSideId: 'A' })], // partial explicit side
      match.sideA,
      match.config,
      {},
      undefined,
      0,
      { match }
    );
    assert.equal(res.totalRuns, 4);
    assert.equal(res.legalBalls, 1);
    assert.equal(res.hasBlockingValidationErrors, true);
    assert.ok(res.validationIssues?.some((i) => i.code === 'partial-explicit-sides' && i.severity === 'error'));
  });

  it('36. guards refreshMatchSummary at runtime against overwriting stored summary/status/result when either innings fails validation (M1)', async () => {
    let storedMatch: Match | undefined;
    let storedDeliveries: DeliveryEvent[] = [];
    let putCount = 0;

    const origGet = db.matches.get.bind(db.matches);
    const origPut = db.matches.put.bind(db.matches);
    const origWhere = db.deliveries.where.bind(db.deliveries);

    (db.matches as { get: typeof db.matches.get }).get = (async (id: string) =>
      storedMatch && storedMatch.id === id
        ? structuredClone(storedMatch)
        : undefined) as unknown as typeof db.matches.get;
    (db.matches as { put: typeof db.matches.put }).put = (async (m: Match) => {
      putCount += 1;
      storedMatch = structuredClone(m);
      return m.id;
    }) as unknown as typeof db.matches.put;
    (db.deliveries as { where: typeof db.deliveries.where }).where = (() => ({
      equals: (matchId: string) => ({
        toArray: async () => structuredClone(storedDeliveries.filter((d) => d.matchId === matchId)),
      }),
    })) as unknown as typeof db.deliveries.where;

    try {
      const baseMatch = makeMatch({
        commonPlayerMode: 'explicit',
        config: makeConfig({ ballsPerOver: 2, oversPerInnings: 1 }),
        inningsMeta: {
          1: {
            inningsNumber: 1,
            battingSideId: 'A',
            bowlingSideId: 'B',
            openerStrikerId: 'a1',
            openerNonStrikerId: 'a2',
            openingBowlerId: 'b1',
            startedAt: 1000,
          },
          2: {
            inningsNumber: 2,
            battingSideId: 'B',
            bowlingSideId: 'A',
            openerStrikerId: 'b1',
            openerNonStrikerId: 'b2',
            openingBowlerId: 'a1',
            target: 5,
            startedAt: 2000,
          },
        },
      });
      storedMatch = baseMatch;
      storedDeliveries = [
        makeBall(1, { inningsNumber: 1, batRuns: 2, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, { inningsNumber: 1, batRuns: 2, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 1, battingSideId: 'B', bowlingSideId: 'A' }),
      ];

      // 1. Valid refresh succeeds and persists summary/status.
      const validOut = await refreshMatchSummary(baseMatch.id);
      assert.equal(putCount, 1);
      assert.equal(validOut?.summary?.innings1?.runs, 4);
      assert.equal(validOut?.summary?.innings2?.runs, 1);
      assert.equal(validOut?.status, 'live');
      const lastGoodSnapshot = structuredClone(storedMatch);

      // 2. Innings 1 blocking issue prevents summary/status/result persistence.
      storedDeliveries = [
        makeBall(1, { inningsNumber: 1, batRuns: 6, battingSideId: 'A' }), // partial invalid!
        makeBall(2, { inningsNumber: 1, batRuns: 2, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 1, battingSideId: 'B', bowlingSideId: 'A' }),
      ];
      const blockedInn1 = await refreshMatchSummary(baseMatch.id);
      assert.equal(putCount, 1);
      assert.deepEqual(storedMatch, lastGoodSnapshot);
      assert.deepEqual(blockedInn1, lastGoodSnapshot);

      // 3. Innings 2 blocking issue prevents summary/status/result persistence (no partial Inn 1 update).
      storedDeliveries = [
        makeBall(1, { inningsNumber: 1, batRuns: 4, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, { inningsNumber: 1, batRuns: 2, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 6, bowlingSideId: 'A' }), // partial invalid!
      ];
      const blockedInn2 = await refreshMatchSummary(baseMatch.id);
      assert.equal(putCount, 1);
      assert.deepEqual(storedMatch, lastGoodSnapshot);
      assert.deepEqual(blockedInn2, lastGoodSnapshot);

      // 4. Subsequent valid refresh succeeds and updates stored summary/status/result cleanly.
      storedDeliveries = [
        makeBall(1, { inningsNumber: 1, batRuns: 4, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(2, { inningsNumber: 1, batRuns: 2, battingSideId: 'A', bowlingSideId: 'B' }),
        makeBall(3, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 6, battingSideId: 'B', bowlingSideId: 'A' }),
        makeBall(4, { inningsNumber: 2, strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1', batRuns: 2, battingSideId: 'B', bowlingSideId: 'A' }),
      ];
      const recovered = await refreshMatchSummary(baseMatch.id);
      assert.equal(putCount, 2);
      assert.equal(recovered?.summary?.innings1?.runs, 6);
      assert.equal(recovered?.summary?.innings2?.runs, 8);
      assert.equal(recovered?.status, 'completed');
      assert.ok(recovered?.result?.summary.includes('won'));
    } finally {
      (db.matches as { get: typeof db.matches.get }).get = origGet;
      (db.matches as { put: typeof db.matches.put }).put = origPut;
      (db.deliveries as { where: typeof db.deliveries.where }).where = origWhere;
    }
  });
});
