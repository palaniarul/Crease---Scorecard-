import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  DeliveryEvent,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchMembershipEvent,
  MatchSide,
} from '../src/types/cricket';
import { reconstructInningsDeliveries } from '../src/engine/scoring';

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'team',
    oversPerInnings: 4,
    ballsPerOver: 6,
    playersPerSide: 5,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: 1,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    maxOversPerBowler: 2,
    ...overrides,
  };
}

function makeSide(id: string, name: string, shortCode: string, playerIds: string[]): MatchSide {
  return {
    id,
    name,
    shortCode,
    accentColor: '#10b981',
    playerIds,
  };
}

function makeMeta(
  inningsNumber: 1 | 2,
  battingSideId: string,
  bowlingSideId: string,
  openerStrikerId: string,
  openerNonStrikerId: string,
  openingBowlerId: string
): InningsStateMeta {
  return {
    inningsNumber,
    battingSideId,
    bowlingSideId,
    openerStrikerId,
    openerNonStrikerId,
    openingBowlerId,
    startedAt: 1000,
  };
}

function makeMatch(overrides: Partial<Match> = {}): Match {
  const sideA = overrides.sideA ?? makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'a4', 'a5']);
  const sideB = overrides.sideB ?? makeSide('sideB', 'Beta', 'BET', ['b1', 'b2', 'b3', 'b4', 'b5']);
  const config = overrides.config ?? makeConfig();
  return {
    id: 'm-cp3b1',
    title: 'CP-3B-1 Test Match',
    venue: 'Test Ground',
    date: '2026-12-23',
    mode: config.mode,
    createdAt: 1000,
    updatedAt: 1000,
    status: 'live',
    config,
    sideA,
    sideB,
    tossWinnerSideId: sideA.id,
    tossDecision: 'bat',
    battingFirstSideId: sideA.id,
    currentInningsNumber: 1,
    inningsMeta: overrides.inningsMeta ?? {
      1: makeMeta(1, sideA.id, sideB.id, sideA.playerIds[0] ?? 'a1', sideA.playerIds[1] ?? 'a2', sideB.playerIds[0] ?? 'b1'),
      2: makeMeta(2, sideB.id, sideA.id, sideB.playerIds[0] ?? 'b1', sideB.playerIds[1] ?? 'b2', sideA.playerIds[0] ?? 'a1'),
    },
    ...overrides,
  };
}

function makeBall(seq: number, overrides: Partial<DeliveryEvent> = {}): DeliveryEvent {
  return {
    id: `d${seq}`,
    matchId: 'm-cp3b1',
    inningsNumber: 1,
    sequence: seq,
    timestamp: 1000 + seq,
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

function makeCpMatch(overrides: Partial<Match> = {}): Match {
  const sideA = makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'a4', 'cp1']);
  const sideB = makeSide('sideB', 'Beta', 'BET', ['b1', 'b2', 'b3', 'b4', 'cp1']);
  return makeMatch({
    sideA,
    sideB,
    commonPlayerMode: 'explicit',
    commonPlayerIds: ['cp1'],
    ...overrides,
  });
}

describe('CP-3B-1 — Reconstruction change detection for CP & control fields', () => {
  it('1. detects changing only battingSideId and triggers reconstruction', () => {
    const match = makeCpMatch();
    const oldStream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB' }),
      makeBall(2, { battingSideId: 'sideA', bowlingSideId: 'sideB' }),
    ];
    // Swap ball 1 battingSideId to sideB (still valid distinct pair? no, same as bowlingSideId -> invalid)
    // Using NO editedSequence / NO explicitlyEditedIds so ONLY hasStreamChange triggers validation!
    const candidate = oldStream.map((d) =>
      d.id === 'd1' ? { ...d, battingSideId: 'sideB' } : d
    );

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      oldStream,
      candidate,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'invalid-explicit-sides' && i.deliveryId === 'd1' && i.severity === 'error'),
      'expected invalid-explicit-sides error on d1 when only battingSideId changed'
    );
  });

  it('2. detects changing only bowlingSideId and triggers reconstruction', () => {
    const match = makeCpMatch();
    const oldStream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB' }),
      makeBall(2, { battingSideId: 'sideA', bowlingSideId: 'sideB' }),
    ];
    const candidate = oldStream.map((d) =>
      d.id === 'd1' ? { ...d, bowlingSideId: 'sideA' } : d
    );

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      oldStream,
      candidate,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'invalid-explicit-sides' && i.deliveryId === 'd1' && i.severity === 'error')
    );
  });

  it('3. detects changing only bowlerReplacementReason and triggers reconstruction', () => {
    const match = makeCpMatch();
    const oldStream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1' }),
      makeBall(2, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        bowlerId: 'b2',
        manualBowler: true,
        bowlerReplacementReason: 'injury',
      }),
    ];
    const candidate = oldStream.map((d) =>
      d.id === 'd2'
        ? { ...d, bowlerReplacementReason: 'bogus-reason' as DeliveryEvent['bowlerReplacementReason'] }
        : d
    );

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      oldStream,
      candidate,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some(
        (i) => i.code === 'invalid-bowler-replacement-reason' && i.deliveryId === 'd2' && i.severity === 'error'
      )
    );
  });

  it('4. detects changing only manualBowler and triggers downstream reconstruction', () => {
    const cfg = makeConfig();
    const sideA = makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'a4', 'a5']);
    const meta = makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'b1');
    const oldStream = [
      makeBall(1, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(2, { batRuns: 0, bowlerId: 'b2' }), // legacy mid-over change (no manualBowler flag)
    ];
    // Changing only manualBowler: false -> true changes downstream reconstruction handling
    const candidate = oldStream.map((d) => (d.id === 'd2' ? { ...d, manualBowler: true } : d));
    // Also test a valid shift: insert extra legal ball vs toggling manualBowler with deleted-style stream
    const withOverBoundary = [
      makeBall(1, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(2, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(3, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(4, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(5, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(6, { batRuns: 0, bowlerId: 'b1' }),
      makeBall(7, { batRuns: 0, bowlerId: 'b1', manualBowler: false }),
    ];
    const toggled = withOverBoundary.map((d) => (d.id === 'd7' ? { ...d, manualBowler: true } : d));

    const res1 = reconstructInningsDeliveries(meta, oldStream, candidate, sideA, cfg);
    assert.equal(res1.events[1].manualBowler, true);

    const res2 = reconstructInningsDeliveries(meta, withOverBoundary, toggled, sideA, cfg);
    assert.ok(
      res2.issues.some((i) => i.code === 'bowler-consecutive-overs' && i.deliveryId === 'd7'),
      'expected manualBowler change alone to trigger hasStreamChange and flag consecutive-over bowler'
    );
  });

  it('5. detects changing only manualIncomingBatterId and triggers reconstruction', () => {
    const cfg = makeConfig();
    const sideA = makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'a4', 'a5']);
    const meta = makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'b1');
    const oldStream = [
      makeBall(1, {
        strikerId: 'a1',
        nonStrikerId: 'a2',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
      }),
      makeBall(2, { strikerId: 'a3', nonStrikerId: 'a2' }),
    ];
    // Changing only manualIncomingBatterId to dismissed batter 'a1' must trigger hasStreamChange
    const candidate = oldStream.map((d) =>
      d.id === 'd2' ? { ...d, manualIncomingBatterId: 'a1' } : d
    );

    const res = reconstructInningsDeliveries(meta, oldStream, candidate, sideA, cfg);
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'orphaned-incoming-batter' && i.deliveryId === 'd2'),
      'expected orphaned-incoming-batter when only manualIncomingBatterId changed to dismissed player'
    );
  });

  it('6. detects changing only manualIncomingBatterEnd and triggers reconstruction', () => {
    const cfg = makeConfig();
    const sideA = makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'a4', 'a5']);
    const meta = makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'b1');
    const oldStream = [
      makeBall(1, {
        strikerId: 'a1',
        nonStrikerId: 'a2',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1' },
      }),
      makeBall(2, {
        strikerId: 'a3',
        nonStrikerId: 'a2',
        manualIncomingBatterId: 'a3',
        manualIncomingBatterEnd: 'striker',
      }),
    ];
    const candidate = oldStream.map((d) =>
      d.id === 'd2' ? { ...d, manualIncomingBatterEnd: 'non-striker' as const } : d
    );

    const res = reconstructInningsDeliveries(meta, oldStream, candidate, sideA, cfg);
    assert.equal(res.events[1].manualIncomingBatterEnd, 'non-striker');
    assert.ok(
      res.changedDeliveryIds.includes('d2'),
      'expected flipping manualIncomingBatterEnd to reconstruct d2 batter ends'
    );
    assert.equal(res.events[1].nonStrikerId, 'a3');
  });

  it('detects changing matchId and treats empty/swapped attribution as stream change', () => {
    const match = makeCpMatch();
    const oldStream = [makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB' })];
    const candidate = [
      makeBall(1, { matchId: 'other-match', battingSideId: 'sideA', bowlingSideId: 'sideB' }),
    ];
    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      oldStream,
      candidate,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.events[0].matchId, 'other-match');
  });
});

describe('CP-3B-1 — Per-delivery CP validation, issue propagation & no invalid cascade', () => {
  it('7. surfaces invalid/partial/null/whitespace explicit side attribution in recon.issues as blocking error', () => {
    const match = makeCpMatch();

    const cases: Array<{ label: string; ball: DeliveryEvent; expectedCode: string }> = [
      {
        label: 'partial (only battingSideId)',
        ball: makeBall(1, { battingSideId: 'sideA', bowlingSideId: undefined }),
        expectedCode: 'partial-explicit-sides',
      },
      {
        label: 'empty string',
        ball: makeBall(1, { battingSideId: '', bowlingSideId: 'sideB' }),
        expectedCode: 'invalid-explicit-sides',
      },
      {
        label: 'whitespace string',
        ball: makeBall(1, { battingSideId: '   ', bowlingSideId: 'sideB' }),
        expectedCode: 'invalid-explicit-sides',
      },
      {
        label: 'null value',
        ball: makeBall(1, {
          battingSideId: null as unknown as string,
          bowlingSideId: 'sideB',
        }),
        expectedCode: 'invalid-explicit-sides',
      },
      {
        label: 'unknown side ID',
        ball: makeBall(1, { battingSideId: 'sideZ', bowlingSideId: 'sideB' }),
        expectedCode: 'invalid-explicit-sides',
      },
    ];

    for (const tc of cases) {
      const res = reconstructInningsDeliveries(
        match.inningsMeta[1],
        [tc.ball],
        [tc.ball],
        match.sideA,
        match.config,
        { match }
      );
      assert.equal(res.canAutoApply, false, `${tc.label}: must block canAutoApply`);
      const matching = res.issues.filter((i) => i.code === tc.expectedCode && i.deliveryId === 'd1');
      assert.equal(matching.length, 1, `${tc.label}: expected single deduplicated issue in recon.issues`);
      assert.equal(matching[0].severity, 'error', `${tc.label}: must be severity error`);
    }

    // Also verify structural validation works even without match context
    const partialNoMatch = makeBall(1, { battingSideId: 'sideA' });
    const resNoMatch = reconstructInningsDeliveries(
      match.inningsMeta[1],
      [partialNoMatch],
      [partialNoMatch],
      match.sideA,
      match.config
    );
    assert.equal(resNoMatch.canAutoApply, false);
    assert.ok(
      resNoMatch.issues.some((i) => i.code === 'partial-explicit-sides' && i.severity === 'error')
    );
  });

  it('8. detects invalid membership transition during replay and blocks downstream reconstruction', () => {
    const match = makeCpMatch({
      membershipHistory: [
        // Invalid: deactivate sideA before player is even removed/conflicting or bad sideId
        makeMembershipEvent('me-bad', 'cp1', 'deactivate-side', 0, { sideId: 'sideUnknown' }),
      ],
    });
    const stream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2' }),
      makeBall(2, { battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2' }),
    ];

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      stream,
      stream,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    const memIssues = res.issues.filter((i) => i.code === 'membership-history-error');
    assert.ok(memIssues.length >= 1, 'expected membership-history-error in recon.issues');
    assert.ok(memIssues.every((i) => i.severity === 'error'));
  });

  it('9. evaluates batter/bowler eligibility against membership state immediately before each bowled delivery (wides/no-balls count, retirements do not)', () => {
    const match = makeCpMatch({
      membershipHistory: [
        // Deactivate cp1 on sideA after 2 bowled deliveries (so ball 1 wide + ball 2 legal -> ball 3 is blocked!)
        makeMembershipEvent('me-1', 'cp1', 'deactivate-side', 2, { sideId: 'sideA' }),
      ],
      inningsMeta: {
        1: makeMeta(1, 'sideA', 'sideB', 'cp1', 'a2', 'b1'),
        2: makeMeta(2, 'sideB', 'sideA', 'b1', 'b2', 'a1'),
      },
    });
    const stream = [
      // Bowled delivery #1 (wide — still counts toward effectiveAfterDeliveryCount!)
      makeBall(1, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a2',
        extraType: 'wide',
        extraRuns: 0,
      }),
      // Non-delivery event (retired-hurt) — must NOT increment bowled delivery count!
      makeBall(2, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a2',
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'a2', nextBatterId: 'a3' },
      }),
      // Bowled delivery #2 (legal — cp1 is still eligible because deliveryCountBefore === 1!)
      makeBall(3, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a3',
      }),
      // Bowled delivery #3 (legal — deliveryCountBefore === 2, cp1 deactivated on sideA -> ERROR!)
      makeBall(4, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a3',
      }),
    ];

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      stream,
      stream,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    const eligErrors = res.issues.filter((i) => i.code === 'batter-not-eligible-on-side');
    assert.equal(eligErrors.length, 1, 'expected exactly one batter-not-eligible-on-side error');
    assert.equal(eligErrors[0].deliveryId, 'd4');
    assert.equal(eligErrors[0].severity, 'error');
  });

  it('10. rejects invalid/ineligible replacement bowler before propagating into the next delivery', () => {
    const match = makeCpMatch({
      membershipHistory: [
        makeMembershipEvent('me-out', 'b2', 'remove', 0, { sideId: 'sideB' }),
      ],
    });
    const oldStream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1' }),
      makeBall(2, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1' }),
      makeBall(3, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1' }),
    ];
    // Edit ball 2 to bring in ineligible b2 mid-over with valid reason
    const candidate = oldStream.map((d) =>
      d.id === 'd2'
        ? {
            ...d,
            bowlerId: 'b2',
            manualBowler: true,
            bowlerReplacementReason: 'injury' as const,
          }
        : d
    );

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      oldStream,
      candidate,
      match.sideA,
      match.config,
      { match, editedSequence: 2, explicitlyEditedIds: new Set(['d2']) }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'bowler-not-eligible-on-side' && i.deliveryId === 'd2' && i.severity === 'error')
    );
    // Downstream ball 3 must NOT inherit the rejected bowler b2!
    assert.equal(res.events[2].bowlerId, 'b1');
    assert.ok(
      !res.issues.some((i) => i.code === 'bowler-not-eligible-on-side' && i.deliveryId === 'd3'),
      'rejected replacement bowler b2 must not cascade onto d3'
    );
  });

  it('10b. rejects missing forced replacement reason when unfinished-over bowler enters batting', () => {
    const match = makeCpMatch({
      sideA: makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'cp1']),
      sideB: makeSide('sideB', 'Beta', 'BET', ['b1', 'b2', 'b3', 'cp1']),
      inningsMeta: {
        1: makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'cp1'),
        2: makeMeta(2, 'sideB', 'sideA', 'b1', 'b2', 'a1'),
      },
    });
    const stream = [
      makeBall(1, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'cp1',
      }),
      // Ball 2: cp1 switches into batting while unfinished over is active, manualBowler=true, NO reason
      makeBall(2, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        manualBowler: true,
      }),
    ];

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      stream,
      stream,
      match.sideA,
      match.config,
      { match }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'missing-replacement-reason' && i.deliveryId === 'd2' && i.severity === 'error')
    );
  });

  it('11. tracks bowling quota independently per bowling side in explicit CP mode', () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 2, maxOversPerBowler: 1 }); // max 2 legal balls per side
    const match = makeCpMatch({
      config,
      inningsMeta: {
        1: makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'cp1'),
        2: makeMeta(2, 'sideB', 'sideA', 'b1', 'b2', 'cp1'),
      },
    });
    // Innings 1: cp1 bowls full 1 over (2 legal balls) for sideB
    const inn1 = [
      makeBall(1, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'cp1' }),
      makeBall(2, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'cp1' }),
      makeBall(3, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a2', nonStrikerId: 'a1', bowlerId: 'b1' }),
      makeBall(4, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a2', nonStrikerId: 'a1', bowlerId: 'b1' }),
    ];
    // Innings 2: cp1 bowls 2 legal balls for sideA -> ALLOWED because quota is per bowling side!
    const inn2Valid = [
      makeBall(5, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'cp1' }),
      makeBall(6, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'cp1' }),
    ];

    const inn2Meta = match.inningsMeta[2]!;
    const resOk = reconstructInningsDeliveries(
      inn2Meta,
      inn2Valid,
      inn2Valid,
      match.sideB,
      config,
      { match, priorDeliveries: inn1 }
    );
    assert.equal(resOk.canAutoApply, true);
    assert.deepEqual(resOk.issues, []);

    // Now add a 3rd legal ball by cp1 for sideA (exceeds 1 over / 2 legal balls for sideA) -> BLOCKING error
    const inn2Exceeded = [
      ...inn2Valid,
      makeBall(7, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b2', nonStrikerId: 'b1', bowlerId: 'a1' }),
      makeBall(8, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b2', nonStrikerId: 'b1', bowlerId: 'a1' }),
      makeBall(9, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'cp1' }),
    ];
    const resErr = reconstructInningsDeliveries(
      inn2Meta,
      inn2Exceeded,
      inn2Exceeded,
      match.sideB,
      config,
      { match, priorDeliveries: inn1 }
    );
    assert.equal(resErr.canAutoApply, false);
    assert.ok(
      resErr.issues.some((i) => i.code === 'bowler-team-quota-exceeded' && i.deliveryId === 'd9' && i.severity === 'error')
    );
    // In explicit CP mode, must NOT also emit legacy warning bowler-max-overs-exceeded
    assert.ok(!resErr.issues.some((i) => i.code === 'bowler-max-overs-exceeded'));
  });

  it('12. seeds per-side quota and membership delivery count from priorDeliveries', () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 2, maxOversPerBowler: 1 });
    const match = makeCpMatch({
      config,
      membershipHistory: [
        // cp1 deactivated on sideA AFTER 2 bowled deliveries (the entire Innings 1!)
        makeMembershipEvent('me-inn2', 'cp1', 'deactivate-side', 2, { sideId: 'sideA' }),
      ],
      inningsMeta: {
        1: makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'b1'),
        2: makeMeta(2, 'sideB', 'sideA', 'b1', 'b2', 'cp1'),
      },
    });
    const inn1 = [
      makeBall(1, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b1' }),
      makeBall(2, { inningsNumber: 1, battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b1' }),
    ];
    const inn2 = [
      makeBall(3, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'cp1' }),
    ];
    const inn2Meta = match.inningsMeta[2]!;
    const res = reconstructInningsDeliveries(
      inn2Meta,
      inn2,
      inn2,
      match.sideB,
      config,
      { match, priorDeliveries: inn1 }
    );
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'bowler-not-eligible-on-side' && i.deliveryId === 'd3' && i.severity === 'error')
    );

    // Also verify invalid prior delivery surfaces in recon.issues and blocks canAutoApply
    const badInn1 = [makeBall(1, { inningsNumber: 1, battingSideId: 'sideA' })];
    const resBadPrior = reconstructInningsDeliveries(
      inn2Meta,
      [makeBall(3, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1' })],
      [makeBall(3, { inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA', strikerId: 'b1', nonStrikerId: 'b2', bowlerId: 'a1' })],
      match.sideB,
      config,
      { match, priorDeliveries: badInn1 }
    );
    assert.equal(resBadPrior.canAutoApply, false);
    assert.ok(resBadPrior.issues.some((i) => i.code === 'partial-explicit-sides' && i.deliveryId === 'd1' && i.severity === 'error'));
  });

  it('13. ensures wides and no-balls do not consume legal-ball quota', () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 2, maxOversPerBowler: 1 }); // max 2 legal balls
    const match = makeCpMatch({ config });
    const stream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1', extraType: 'wide', extraRuns: 0 }),
      makeBall(2, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1', extraType: 'no-ball', extraRuns: 0 }),
      makeBall(3, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1', batRuns: 1 }),
      makeBall(4, { battingSideId: 'sideA', bowlingSideId: 'sideB', bowlerId: 'b1', batRuns: 0 }),
    ];

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      stream,
      stream,
      match.sideA,
      config,
      { match }
    );
    assert.equal(res.canAutoApply, true);
    assert.deepEqual(res.issues, []);
    assert.equal(res.computed.legalBalls, 2);
  });

  it('14. mid-over forced replacement preserves completed deliveries and does not restart the over', () => {
    const config = makeConfig({ oversPerInnings: 2, ballsPerOver: 4, maxOversPerBowler: 1 });
    const match = makeCpMatch({
      config,
      sideA: makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'cp1']),
      sideB: makeSide('sideB', 'Beta', 'BET', ['b1', 'b2', 'b3', 'cp1']),
      inningsMeta: {
        1: makeMeta(1, 'sideA', 'sideB', 'a1', 'a2', 'cp1'),
        2: makeMeta(2, 'sideB', 'sideA', 'b1', 'b2', 'a1'),
      },
    });
    const stream = [
      makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB', strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'cp1' }),
      makeBall(2, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'cp1',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' },
      }),
      makeBall(3, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'a3',
        nonStrikerId: 'a2',
        bowlerId: 'cp1',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a3' },
      }),
      // Forced replacement mid-over: cp1 enters batting as sole remaining batter, b1 finishes over (ball 4 of 4)
      makeBall(4, {
        battingSideId: 'sideA',
        bowlingSideId: 'sideB',
        strikerId: 'cp1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        manualBowler: true,
        bowlerReplacementReason: 'sole-remaining-batter',
      }),
    ];

    const res = reconstructInningsDeliveries(
      match.inningsMeta[1],
      stream,
      stream,
      match.sideA,
      config,
      { match }
    );
    assert.equal(res.canAutoApply, true);
    assert.deepEqual(res.issues, []);
    assert.equal(res.computed.legalBalls, 4);
    assert.equal(res.computed.oversDisplay, '1.0');
    assert.equal(res.computed.bowlingStats.find((b) => b.playerId === 'cp1')!.legalBalls, 3);
    assert.equal(res.computed.bowlingStats.find((b) => b.playerId === 'b1')!.legalBalls, 1);
  });
});

describe('CP-3B-1 — Corrupt baseline handling & legacy parity', () => {
  it('15. handles malformed membership history and corrupt baseline inputs with controlled blocking issues (no uncaught throws)', () => {
    const matchBadHistory = makeCpMatch({
      membershipHistory: 'not-an-array' as unknown as MatchMembershipEvent[],
    });
    const stream = [makeBall(1, { battingSideId: 'sideA', bowlingSideId: 'sideB' })];

    const resBadHistory = reconstructInningsDeliveries(
      matchBadHistory.inningsMeta[1],
      stream,
      stream,
      matchBadHistory.sideA,
      matchBadHistory.config,
      { match: matchBadHistory }
    );
    assert.equal(resBadHistory.canAutoApply, false);
    assert.ok(resBadHistory.issues.some((i) => i.code === 'membership-history-error' && i.severity === 'error'));

    const resBadEvents = reconstructInningsDeliveries(
      matchBadHistory.inningsMeta[1],
      [null as unknown as DeliveryEvent, ...stream],
      [...stream, 'corrupt' as unknown as DeliveryEvent],
      { ...matchBadHistory.sideA, playerIds: null as unknown as string[] },
      matchBadHistory.config,
      {
        match: { ...makeCpMatch(), sideA: null as unknown as MatchSide },
      }
    );
    assert.equal(resBadEvents.canAutoApply, false);
    assert.ok(resBadEvents.issues.some((i) => i.code === 'invalid-baseline-snapshot' && i.severity === 'error'));
  });

  it('16. preserves legacy reconstruction parity for non-CP matches (warning-only quota, no CP inference from overlap)', () => {
    const config = makeConfig({ oversPerInnings: 3, ballsPerOver: 2, maxOversPerBowler: 1 });
    // Overlapping player 'p_overlap' WITHOUT explicit commonPlayerMode must stay legacy!
    const legacyMatch = makeMatch({
      config,
      sideA: makeSide('sideA', 'Alpha', 'ALP', ['a1', 'a2', 'a3', 'p_overlap']),
      sideB: makeSide('sideB', 'Beta', 'BET', ['b1', 'b2', 'b3', 'p_overlap']),
    });
    const oldStream = [
      makeBall(1, { bowlerId: 'b1', strikerId: 'a1', nonStrikerId: 'a2', batRuns: 0 }),
      makeBall(2, { bowlerId: 'b1', strikerId: 'a1', nonStrikerId: 'a2', batRuns: 0 }),
      makeBall(3, { bowlerId: 'b2', strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(4, { bowlerId: 'b2', strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(5, { bowlerId: 'b1', strikerId: 'a1', nonStrikerId: 'a2', batRuns: 0 }),
    ];
    // Edit ball 1 runs from 0 -> 1 to trigger hasStreamChange
    const candidate = oldStream.map((d) => (d.id === 'd1' ? { ...d, batRuns: 1 } : d));

    const res = reconstructInningsDeliveries(
      legacyMatch.inningsMeta[1],
      oldStream,
      candidate,
      legacyMatch.sideA,
      config,
      {
        match: legacyMatch,
        editedSequence: 1,
        explicitlyEditedIds: new Set(['d1']),
      }
    );
    // In legacy mode, maxOversPerBowler exceeded is WARNING only and does NOT block canAutoApply
    assert.equal(res.canAutoApply, true);
    const quotaWarnings = res.issues.filter((i) => i.code === 'bowler-max-overs-exceeded');
    assert.equal(quotaWarnings.length, 1);
    assert.equal(quotaWarnings[0].severity, 'warning');
    assert.ok(!res.issues.some((i) => i.code === 'bowler-team-quota-exceeded'));
  });
});
