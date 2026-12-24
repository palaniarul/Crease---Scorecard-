import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMaxWicketsFromConfig,
  countBowledDeliveries,
  formatPlayerDisplayName,
  getBowlerLegalBallsForSide,
  getEligibleRosterForSideAtDeliveryCount,
  getMembershipStateAtDeliveryCount,
  isCommonPlayerEnabled,
  isCommonPlayerInMatch,
  resolveDeliverySides,
  resolveFrozenMaxWickets,
  sortMembershipEvents,
  validateCommonPlayerDeliveryEligibility,
  validateMembershipChangeAgainstActiveRoles,
} from '../src/engine/commonPlayer.ts';
import {
  getMaxWickets,
  isLegalDelivery,
  isNonDeliveryMatchEvent,
} from '../src/engine/scoring.ts';
import type {
  DeliveryEvent,
  Match,
  MatchConfig,
  MatchMembershipEvent,
  MatchSide,
} from '../src/types/cricket.ts';

const baseConfig: MatchConfig = {
  mode: 'team',
  oversPerInnings: 4,
  ballsPerOver: 6,
  playersPerSide: 4,
  lastManBatting: false,
  widePenalty: 1,
  noBallPenalty: 1,
  reballWides: true,
  reballNoBalls: true,
  freeHitOnNoBall: true,
  maxOversPerBowler: 1,
};

function makeMatch(overrides: Partial<Match> = {}): Match {
  const sideA: MatchSide = overrides.sideA ?? {
    id: 'side-a',
    name: 'Alpha XI',
    shortCode: 'ALX',
    accentColor: '#0E6B47',
    playerIds: ['p1', 'p2', 'p3', 'p4'],
  };
  const sideB: MatchSide = overrides.sideB ?? {
    id: 'side-b',
    name: 'Beta XI',
    shortCode: 'BTX',
    accentColor: '#1D4ED8',
    playerIds: ['p5', 'p6', 'p7', 'p8'],
  };
  return {
    id: 'match-cp1',
    title: 'CP-1 Test Match',
    venue: 'Test Ground',
    date: '2026-12-24',
    mode: 'team',
    status: 'live',
    config: { ...baseConfig },
    sideA,
    sideB,
    tossWinnerSideId: sideA.id,
    tossDecision: 'bat',
    battingFirstSideId: sideA.id,
    currentInningsNumber: 1,
    inningsMeta: {
      1: {
        inningsNumber: 1,
        battingSideId: sideA.id,
        bowlingSideId: sideB.id,
        openerStrikerId: sideA.playerIds[0],
        openerNonStrikerId: sideA.playerIds[1],
        openingBowlerId: sideB.playerIds[0],
        startedAt: 1000,
      },
    },
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeDelivery(overrides: Partial<DeliveryEvent> & { sequence: number }): DeliveryEvent {
  return {
    id: `d-${overrides.sequence}`,
    matchId: 'match-cp1',
    inningsNumber: 1,
    timestamp: 1000 + overrides.sequence * 1000,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'p5',
    batRuns: 0,
    extraRuns: 0,
    ...overrides,
  };
}

function makeMembershipEvent(
  overrides: Partial<MatchMembershipEvent> & Pick<MatchMembershipEvent, 'id' | 'playerId' | 'action' | 'effectiveAfterDeliveryCount'>
): MatchMembershipEvent {
  return {
    recordedAt: 5000,
    ...overrides,
  };
}

describe('CP-1: Dual membership, availability, and side-scoped transitions', () => {
  it('allows legitimate dual-team membership and dual eligibility simultaneously', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent({
          id: 'e1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 0,
          reason: 'common-player-setup',
        }),
        makeMembershipEvent({
          id: 'e2',
          playerId: 'p1',
          sideId: 'side-b',
          action: 'add-side',
          effectiveAfterDeliveryCount: 0,
          reason: 'common-player-setup',
        }),
      ],
    });

    const snap = getMembershipStateAtDeliveryCount(match, 0);
    assert.deepEqual(snap.sideA.memberIds, ['p1', 'p2', 'p3', 'p4']);
    assert.deepEqual(snap.sideA.eligibleIds, ['p1', 'p2', 'p3', 'p4']);
    assert.deepEqual(snap.sideB.memberIds, ['p5', 'p6', 'p7', 'p8', 'p1']);
    assert.deepEqual(snap.sideB.eligibleIds, ['p5', 'p6', 'p7', 'p8', 'p1']);
    assert.deepEqual(snap.commonPlayerIds, ['p1']);
    assert.equal(snap.issues.length, 0);
  });

  it('remove affects only the specified side going forward and preserves earlier replay', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      membershipHistory: [
        makeMembershipEvent({
          id: 'e1',
          playerId: 'p1',
          sideId: 'side-b',
          action: 'add-side',
          effectiveAfterDeliveryCount: 0,
        }),
        makeMembershipEvent({
          id: 'e2',
          playerId: 'p1',
          sideId: 'side-a',
          action: 'remove',
          effectiveAfterDeliveryCount: 10,
          reason: 'manual',
        }),
      ],
    });

    const at9 = getMembershipStateAtDeliveryCount(match, 9);
    assert.equal(at9.sideA.memberIds.includes('p1'), true);
    assert.equal(at9.sideA.eligibleIds.includes('p1'), true);
    assert.equal(at9.sideB.memberIds.includes('p1'), true);
    assert.equal(at9.sideB.eligibleIds.includes('p1'), true);

    const at10 = getMembershipStateAtDeliveryCount(match, 10);
    assert.equal(at10.sideA.memberIds.includes('p1'), false);
    assert.equal(at10.sideA.eligibleIds.includes('p1'), false);
    assert.equal(at10.sideB.memberIds.includes('p1'), true);
    assert.equal(at10.sideB.eligibleIds.includes('p1'), true);
    assert.equal(at10.commonPlayerIds.includes('p1'), true);
  });

  it('deactivate-side and activate-side toggle eligibility only without touching membership or opposing side', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      membershipHistory: [
        makeMembershipEvent({
          id: 'e1',
          playerId: 'p1',
          sideId: 'side-b',
          action: 'add-side',
          effectiveAfterDeliveryCount: 0,
        }),
        makeMembershipEvent({
          id: 'e2',
          playerId: 'p1',
          sideId: 'side-a',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 3,
          reason: 'unavailable',
        }),
        makeMembershipEvent({
          id: 'e3',
          playerId: 'p1',
          sideId: 'side-a',
          action: 'activate-side',
          effectiveAfterDeliveryCount: 6,
          reason: 'manual',
        }),
      ],
    });

    const at3 = getMembershipStateAtDeliveryCount(match, 3);
    assert.equal(at3.sideA.memberIds.includes('p1'), true);
    assert.equal(at3.sideA.eligibleIds.includes('p1'), false);
    assert.equal(at3.sideB.memberIds.includes('p1'), true);
    assert.equal(at3.sideB.eligibleIds.includes('p1'), true);

    const at6 = getMembershipStateAtDeliveryCount(match, 6);
    assert.equal(at6.sideA.memberIds.includes('p1'), true);
    assert.equal(at6.sideA.eligibleIds.includes('p1'), true);
    assert.equal(at6.sideB.eligibleIds.includes('p1'), true);
    assert.equal(at6.issues.length, 0);
  });

  it('reports warnings/errors for duplicate and invalid membership actions', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: [
        makeMembershipEvent({ id: 'e1', playerId: 'p1', sideId: 'side-a', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e2', playerId: 'p9', sideId: 'side-a', action: 'remove', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e3', playerId: 'p9', sideId: 'side-a', action: 'deactivate-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e4', playerId: 'p9', sideId: 'side-a', action: 'activate-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e5', playerId: 'p1', sideId: 'side-a', action: 'activate-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e6', playerId: 'p1', sideId: 'unknown', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e7', playerId: 'p1', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
        makeMembershipEvent({ id: 'e8', playerId: 'p1', sideId: 'side-a', action: 'remove', effectiveAfterDeliveryCount: -1 }),
      ],
    });

    const codes = getMembershipStateAtDeliveryCount(match, 0).issues.map((i) => i.code);
    assert.deepEqual(codes, [
      'invalid-effective-delivery-count',
      'duplicate-add-side',
      'remove-non-member',
      'deactivate-non-member',
      'activate-non-member',
      'duplicate-activate-side',
      'invalid-side-id',
      'missing-side-id',
    ]);
  });
});

describe('CP-1: Explicit classification, no retrospective (CP), and legacy isolation', () => {
  it('never classifies overlapping legacy rosters when commonPlayerMode is absent or none', () => {
    const overlapSideB: MatchSide = {
      id: 'side-b',
      name: 'Beta XI',
      shortCode: 'BTX',
      accentColor: '#1D4ED8',
      playerIds: ['p1', 'p5', 'p6', 'p7'],
    };

    for (const mode of [undefined, 'none'] as const) {
      const legacyMatch = makeMatch({
        sideB: overlapSideB,
        commonPlayerMode: mode,
        commonPlayerIds: ['p1'],
        membershipHistory: [
          makeMembershipEvent({
            id: 'e1',
            playerId: 'p1',
            action: 'promote-common',
            effectiveAfterDeliveryCount: 0,
          }),
        ],
      });
      assert.equal(isCommonPlayerEnabled(legacyMatch), false);
      assert.equal(isCommonPlayerInMatch(legacyMatch, 'p1'), false);
      assert.equal(isCommonPlayerInMatch(legacyMatch, 'p1', 0), false);
      assert.equal(formatPlayerDisplayName('Ravi', 'p1', legacyMatch, 0), 'Ravi');
      assert.deepEqual(getMembershipStateAtDeliveryCount(legacyMatch, 0).commonPlayerIds, []);
    }
  });

  it('distinguishes initial pre-match commonPlayerIds from mid-match promote-common without retrospective leakage', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      membershipHistory: [
        makeMembershipEvent({
          id: 'e1',
          playerId: 'p2',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 12,
          reason: 'mid-match-common-player',
        }),
      ],
    });

    const originalName = 'Arjun';
    assert.equal(isCommonPlayerInMatch(match, 'p1', 0), true);
    assert.equal(formatPlayerDisplayName('Ravi', 'p1', match, 0), 'Ravi (CP)');

    assert.equal(isCommonPlayerInMatch(match, 'p2', 0), false);
    assert.equal(isCommonPlayerInMatch(match, 'p2', 11), false);
    assert.equal(formatPlayerDisplayName(originalName, 'p2', match, 11), 'Arjun');
    assert.equal(originalName, 'Arjun');

    assert.equal(isCommonPlayerInMatch(match, 'p2', 12), true);
    assert.equal(isCommonPlayerInMatch(match, 'p2', 20), true);
    assert.equal(formatPlayerDisplayName(originalName, 'p2', match, 12), 'Arjun (CP)');
    assert.equal(isCommonPlayerInMatch(match, 'p2'), true);

    assert.deepEqual(getMembershipStateAtDeliveryCount(match, 11).commonPlayerIds, ['p1']);
    assert.deepEqual(getMembershipStateAtDeliveryCount(match, 12).commonPlayerIds, ['p1', 'p2']);
  });

  it('keeps initial classification from k=0 when ID appears in both commonPlayerIds and later promote-common', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      membershipHistory: [
        makeMembershipEvent({
          id: 'e1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 8,
        }),
      ],
    });

    assert.equal(isCommonPlayerInMatch(match, 'p1', 0), true);
    assert.equal(isCommonPlayerInMatch(match, 'p1', 7), true);
    const snap = getMembershipStateAtDeliveryCount(match, 8);
    assert.deepEqual(snap.commonPlayerIds, ['p1']);
    assert.equal(snap.issues.length, 1);
    assert.equal(snap.issues[0].code, 'duplicate-promote-common');
    assert.equal(snap.issues[0].severity, 'warning');
  });
});

describe('CP-1: Delivery-count boundaries, prefix contract, and append ordering', () => {
  it('counts bowled deliveries including wides & no-balls and excludes non-delivery events', () => {
    const prefix: DeliveryEvent[] = [
      makeDelivery({ sequence: 1, batRuns: 1 }),
      makeDelivery({ sequence: 2, extraType: 'wide', extraRuns: 0 }),
      makeDelivery({ sequence: 3, extraType: 'no-ball', batRuns: 4 }),
      makeDelivery({
        sequence: 4,
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p1' },
      }),
      makeDelivery({
        sequence: 5,
        wicket: { dismissalType: 'retired-out', dismissedPlayerId: 'p2' },
      }),
      makeDelivery({
        sequence: 6,
        wicket: { dismissalType: 'timed-out', dismissedPlayerId: 'p3' },
      }),
      makeDelivery({ sequence: 7, extraType: 'bye', extraRuns: 2 }),
    ];

    assert.equal(countBowledDeliveries([], isNonDeliveryMatchEvent), 0);
    assert.equal(countBowledDeliveries(prefix.slice(0, 2), isNonDeliveryMatchEvent), 2);
    assert.equal(countBowledDeliveries(prefix.slice(0, 3), isNonDeliveryMatchEvent), 3);
    assert.equal(countBowledDeliveries(prefix.slice(0, 6), isNonDeliveryMatchEvent), 3);
    assert.equal(countBowledDeliveries(prefix, isNonDeliveryMatchEvent), 4);
  });

  it('sorts strictly by effectiveAfterDeliveryCount then append index, ignoring recordedAt', () => {
    const events: MatchMembershipEvent[] = [
      makeMembershipEvent({ id: 'first-k2', playerId: 'p1', sideId: 'side-b', action: 'add-side', effectiveAfterDeliveryCount: 2, recordedAt: 9999 }),
      makeMembershipEvent({ id: 'second-k2', playerId: 'p1', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 2, recordedAt: 100 }),
      makeMembershipEvent({ id: 'first-k0', playerId: 'p1', action: 'promote-common', effectiveAfterDeliveryCount: 0, recordedAt: 50000 }),
      makeMembershipEvent({ id: 'second-k0', playerId: 'p1', sideId: 'side-b', action: 'add-side', effectiveAfterDeliveryCount: 0, recordedAt: 1 }),
    ];

    assert.deepEqual(
      sortMembershipEvents(events).map((e) => e.id),
      ['first-k0', 'second-k0', 'first-k2', 'second-k2']
    );

    // Same-k deactivate after add leaves member present but ineligible at k=2.
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      membershipHistory: events.slice(0, 2),
    });
    const at1 = getMembershipStateAtDeliveryCount(match, 1);
    assert.equal(at1.sideB.memberIds.includes('p1'), false);

    const at2 = getMembershipStateAtDeliveryCount(match, 2);
    assert.equal(at2.sideB.memberIds.includes('p1'), true);
    assert.equal(at2.sideB.eligibleIds.includes('p1'), false);
  });
});

describe('CP-1: Delivery-side attribution and legacy fallback', () => {
  const match = makeMatch();

  it('uses explicit valid distinct sides with precedence over innings mapping', () => {
    const res = resolveDeliverySides(match, {
      inningsNumber: 1,
      battingSideId: 'side-b',
      bowlingSideId: 'side-a',
    });
    assert.deepEqual(res, {
      valid: true,
      battingSideId: 'side-b',
      bowlingSideId: 'side-a',
      source: 'explicit',
    });
  });

  it('falls back to innings-level side mapping when both explicit fields are absent', () => {
    assert.deepEqual(resolveDeliverySides(match, { inningsNumber: 1 }), {
      valid: true,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      source: 'legacy-innings',
    });
    assert.deepEqual(resolveDeliverySides(match, { inningsNumber: 2 }), {
      valid: true,
      battingSideId: 'side-b',
      bowlingSideId: 'side-a',
      source: 'legacy-innings',
    });
  });

  it('rejects partial or invalid explicit side attribution without falling back', () => {
    const partial = resolveDeliverySides(match, {
      inningsNumber: 1,
      battingSideId: 'side-a',
    });
    assert.equal(partial.valid, false);
    if (!partial.valid) assert.equal(partial.errorCode, 'partial-explicit-sides');

    const sameSide = resolveDeliverySides(match, {
      inningsNumber: 1,
      battingSideId: 'side-a',
      bowlingSideId: 'side-a',
    });
    assert.equal(sameSide.valid, false);
    if (!sameSide.valid) assert.equal(sameSide.errorCode, 'invalid-explicit-sides');

    const unknownSide = resolveDeliverySides(match, {
      inningsNumber: 1,
      battingSideId: 'side-a',
      bowlingSideId: 'ghost',
    });
    assert.equal(unknownSide.valid, false);
    if (!unknownSide.valid) assert.equal(unknownSide.errorCode, 'invalid-explicit-sides');
  });

  it('rejects empty-string and whitespace-only explicit side attribution without legacy fallback', () => {
    const emptyCases: Array<Pick<DeliveryEvent, 'inningsNumber' | 'battingSideId' | 'bowlingSideId'>> = [
      { inningsNumber: 1, battingSideId: '', bowlingSideId: '' },
      { inningsNumber: 1, battingSideId: '', bowlingSideId: undefined },
      { inningsNumber: 1, battingSideId: undefined, bowlingSideId: '' },
      { inningsNumber: 1, battingSideId: '', bowlingSideId: 'side-b' },
      { inningsNumber: 1, battingSideId: 'side-a', bowlingSideId: '' },
      { inningsNumber: 1, battingSideId: '   ', bowlingSideId: 'side-b' },
    ];

    for (const delivery of emptyCases) {
      const res = resolveDeliverySides(match, delivery);
      assert.equal(res.valid, false);
      if (!res.valid) assert.equal(res.errorCode, 'invalid-explicit-sides');
    }
  });
});

describe('CP-1: Frozen maximum wickets parity and invariance', () => {
  it('matches existing getMaxWickets across standard, lastManBatting, and override configurations', () => {
    const configs: MatchConfig[] = [
      { ...baseConfig, playersPerSide: 5, lastManBatting: false },
      { ...baseConfig, playersPerSide: 5, lastManBatting: true },
      { ...baseConfig, playersPerSide: 5, maxWicketsOverride: 3 },
      { ...baseConfig, playersPerSide: 5, maxWicketsOverride: 99 },
      { ...baseConfig, playersPerSide: 1, lastManBatting: false },
    ];
    for (const cfg of configs) {
      for (const count of [1, 2, 4, 5, 8]) {
        assert.equal(
          computeMaxWicketsFromConfig(cfg, count),
          getMaxWickets(cfg, count)
        );
      }
    }
  });

  it('honors frozen maxWicketsAtStart despite post-start roster changes and falls back when invalid', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      config: { ...baseConfig, playersPerSide: 6 },
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'side-a',
          bowlingSideId: 'side-b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p5',
          maxWicketsAtStart: 3,
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: 'side-b',
          bowlingSideId: 'side-a',
          openerStrikerId: 'p5',
          openerNonStrikerId: 'p6',
          openingBowlerId: 'p1',
          maxWicketsAtStart: 99, // invalid (> playersPerSide)
          startedAt: 2000,
        },
      },
      membershipHistory: [
        makeMembershipEvent({ id: 'e1', playerId: 'p5', sideId: 'side-a', action: 'add-side', effectiveAfterDeliveryCount: 2 }),
      ],
    });

    assert.equal(resolveFrozenMaxWickets(match, 1, 5), 3);
    assert.equal(resolveFrozenMaxWickets(match, 2, 4), 3); // falls back cleanly

    for (const invalidVal of [0, -2, 2.5, 7]) {
      const m = makeMatch({
        config: { ...baseConfig, playersPerSide: 4 },
        inningsMeta: {
          1: { ...match.inningsMeta[1], maxWicketsAtStart: invalidVal },
        },
      });
      assert.equal(resolveFrozenMaxWickets(m, 1, 4), 3);
    }

    // Deduplicated shared player counts once per side.
    const dupMatch = makeMatch({
      commonPlayerMode: 'explicit',
      sideA: { id: 'side-a', name: 'A', shortCode: 'A', accentColor: '#000', playerIds: ['p1', 'p1', 'p2', 'p3'] },
      sideB: { id: 'side-b', name: 'B', shortCode: 'B', accentColor: '#111', playerIds: ['p1', 'p5', 'p6', 'p7'] },
    });
    assert.equal(getEligibleRosterForSideAtDeliveryCount(dupMatch, 'side-a', 0).length, 3);
    assert.equal(getEligibleRosterForSideAtDeliveryCount(dupMatch, 'side-b', 0).length, 4);
  });
});

describe('CP-1: Per-team bowling quota, legal balls, and previous-over rules', () => {
  it('counts legal balls per bowlingSideId independently and respects reballWides/reballNoBalls', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      membershipHistory: [
        makeMembershipEvent({ id: 'e1', playerId: 'p1', sideId: 'side-b', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
      ],
    });

    const deliveries: DeliveryEvent[] = [
      // P1 bowls 5 legal balls + wide + no-ball + retirement for Side B
      makeDelivery({ sequence: 1, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 2, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 3, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 4, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 5, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 6, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3', extraType: 'wide' }),
      makeDelivery({ sequence: 7, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3', extraType: 'no-ball' }),
      makeDelivery({ sequence: 8, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3', wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p2' } }),
      // P1 bowls 2 legal balls for Side A in innings 2
      makeDelivery({ sequence: 9, inningsNumber: 2, bowlerId: 'p1', battingSideId: 'side-b', bowlingSideId: 'side-a', strikerId: 'p5', nonStrikerId: 'p6' }),
      makeDelivery({ sequence: 10, inningsNumber: 2, bowlerId: 'p1', battingSideId: 'side-b', bowlingSideId: 'side-a', strikerId: 'p5', nonStrikerId: 'p6' }),
      // Corrupted partial attribution skipped safely
      makeDelivery({ sequence: 11, inningsNumber: 2, bowlerId: 'p1', battingSideId: 'side-b', strikerId: 'p5', nonStrikerId: 'p6' }),
    ];

    assert.equal(getBowlerLegalBallsForSide(match, deliveries, 'p1', 'side-b', isLegalDelivery), 5);
    assert.equal(getBowlerLegalBallsForSide(match, deliveries, 'p1', 'side-a', isLegalDelivery), 2);

    const noReballWideMatch = makeMatch({
      ...match,
      config: { ...match.config, reballWides: false },
    });
    assert.equal(
      getBowlerLegalBallsForSide(noReballWideMatch, deliveries, 'p1', 'side-b', isLegalDelivery),
      6
    );
  });

  it('preserves quota continuity across mixed legacy unattributed and post-CP explicit deliveries', () => {
    // Pre-CP legacy deliveries have neither battingSideId nor bowlingSideId.
    const mixedDeliveries: DeliveryEvent[] = [
      makeDelivery({ sequence: 1, inningsNumber: 1, bowlerId: 'p1', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 2, inningsNumber: 1, bowlerId: 'p1', strikerId: 'p2', nonStrikerId: 'p3', batRuns: 1 }),
      makeDelivery({ sequence: 3, inningsNumber: 1, bowlerId: 'p1', strikerId: 'p2', nonStrikerId: 'p3', extraType: 'wide' }),
      makeDelivery({
        sequence: 4,
        inningsNumber: 1,
        bowlerId: 'p1',
        strikerId: 'p2',
        nonStrikerId: 'p3',
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p2' },
      }),
      makeDelivery({ sequence: 5, inningsNumber: 1, bowlerId: 'p1', strikerId: 'p2', nonStrikerId: 'p3', extraType: 'bye', extraRuns: 1 }),
      // Post-CP explicit deliveries (innings 1 bowling for side-b, innings 2 bowling for side-a).
      makeDelivery({ sequence: 6, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 7, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3', extraType: 'no-ball' }),
      makeDelivery({ sequence: 8, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 9, inningsNumber: 2, bowlerId: 'p1', battingSideId: 'side-b', bowlingSideId: 'side-a', strikerId: 'p5', nonStrikerId: 'p6' }),
      makeDelivery({ sequence: 10, inningsNumber: 2, bowlerId: 'p1', battingSideId: 'side-b', bowlingSideId: 'side-a', strikerId: 'p5', nonStrikerId: 'p6', batRuns: 4 }),
      // Malformed explicit attributions must be skipped without misattribution.
      makeDelivery({ sequence: 11, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-a', bowlingSideId: 'ghost', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 12, inningsNumber: 1, bowlerId: 'p1', battingSideId: 'side-b', bowlingSideId: 'side-b', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 13, inningsNumber: 1, bowlerId: 'p1', battingSideId: '', bowlingSideId: '', strikerId: 'p2', nonStrikerId: 'p3' }),
      makeDelivery({ sequence: 14, inningsNumber: 1, bowlerId: 'p1', battingSideId: '', strikerId: 'p2', nonStrikerId: 'p3' }),
    ];

    const bowledBeforePromotion = countBowledDeliveries(mixedDeliveries.slice(0, 5), isNonDeliveryMatchEvent);
    assert.equal(bowledBeforePromotion, 4);

    const match = makeMatch({
      commonPlayerMode: 'explicit',
      battingFirstSideId: 'side-a',
      membershipHistory: [
        makeMembershipEvent({
          id: 'promo-mid',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: bowledBeforePromotion,
          reason: 'mid-match-common-player',
        }),
        makeMembershipEvent({
          id: 'add-side-b-mid',
          playerId: 'p1',
          sideId: 'side-b',
          action: 'add-side',
          effectiveAfterDeliveryCount: bowledBeforePromotion,
          reason: 'mid-match-common-player',
        }),
      ],
    });

    // 3 legacy legal balls + 2 post-CP explicit legal balls = 5 for side-b; 2 independent for side-a.
    assert.equal(getBowlerLegalBallsForSide(match, mixedDeliveries, 'p1', 'side-b', isLegalDelivery), 5);
    assert.equal(getBowlerLegalBallsForSide(match, mixedDeliveries, 'p1', 'side-a', isLegalDelivery), 2);

    // No retrospective (CP) before k=4.
    assert.equal(isCommonPlayerInMatch(match, 'p1', 3), false);
    assert.equal(isCommonPlayerInMatch(match, 'p1', 4), true);

    // Respects reballNoBalls: false and reballWides: false independently.
    const noReballNoBallsMatch = makeMatch({
      ...match,
      config: { ...match.config, reballNoBalls: false },
    });
    assert.equal(
      getBowlerLegalBallsForSide(noReballNoBallsMatch, mixedDeliveries, 'p1', 'side-b', isLegalDelivery),
      6
    );
    const noReballBothMatch = makeMatch({
      ...match,
      config: { ...match.config, reballWides: false, reballNoBalls: false },
    });
    assert.equal(
      getBowlerLegalBallsForSide(noReballBothMatch, mixedDeliveries, 'p1', 'side-b', isLegalDelivery),
      7
    );
  });

  it('enforces quota boundary, previous-over restriction, and explicit mid-over replacement', () => {
    const match = makeMatch({
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p1'],
      config: { ...baseConfig, maxOversPerBowler: 1, ballsPerOver: 6 },
    });

    const at5 = validateCommonPlayerDeliveryEligibility({
      match,
      inningsNumber: 1,
      deliveryCountBefore: 5,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p5',
      isNewOver: false,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 5,
    });
    assert.equal(at5.valid, true);

    const at6 = validateCommonPlayerDeliveryEligibility({
      match,
      inningsNumber: 1,
      deliveryCountBefore: 6,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p5',
      isNewOver: true,
      isMidOverReplacement: false,
      lastOverBowlerIdForSide: 'p5',
      bowlerLegalBallsForSide: 6,
    });
    assert.equal(at6.valid, false);
    assert.deepEqual(
      at6.issues.map((i) => i.code),
      ['bowler-bowled-previous-over', 'bowler-team-quota-exceeded']
    );

    const unconfirmedMidOver = validateCommonPlayerDeliveryEligibility({
      match,
      inningsNumber: 1,
      deliveryCountBefore: 8,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p6',
      isNewOver: false,
      isMidOverReplacement: true,
      explicitlySelectedByScorer: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(unconfirmedMidOver.valid, false);
    assert.equal(unconfirmedMidOver.requiresExplicitBowlerReplacement, true);
    assert.equal(unconfirmedMidOver.issues[0].code, 'replacement-requires-explicit-selection');

    const confirmedMidOver = validateCommonPlayerDeliveryEligibility({
      match,
      inningsNumber: 1,
      deliveryCountBefore: 8,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p6',
      isNewOver: false,
      isMidOverReplacement: true,
      explicitlySelectedByScorer: true,
      lastOverBowlerIdForSide: 'p5',
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(confirmedMidOver.valid, true);
    assert.equal(confirmedMidOver.requiresExplicitBowlerReplacement, false);
  });
});

describe('CP-1: Pending vs active batting, simultaneous roles, and sole-remaining-batter exception', () => {
  const dualMatch = makeMatch({
    commonPlayerMode: 'explicit',
    commonPlayerIds: ['p1'],
    membershipHistory: [
      makeMembershipEvent({ id: 'e1', playerId: 'p1', sideId: 'side-b', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
    ],
  });

  it('allows a CP to bat in both innings for separate sides and accepts valid pendingIncomingBatterId', () => {
    const inn1 = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 0,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      pendingIncomingBatterId: 'p3',
      bowlerId: 'p5',
      isNewOver: true,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(inn1.valid, true);

    const inn2 = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 2,
      deliveryCountBefore: 24,
      battingSideId: 'side-b',
      bowlingSideId: 'side-a',
      strikerId: 'p1',
      nonStrikerId: 'p5',
      bowlerId: 'p2',
      isNewOver: true,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(inn2.valid, true);
  });

  it('rejects simultaneous bat+bowl, bat+field, duplicate crease batters, and ineligible pending batter', () => {
    const batBowl = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 2,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p1',
      fielderId: 'p1',
      isNewOver: false,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(batBowl.valid, false);
    assert.deepEqual(
      batBowl.issues.map((i) => i.code),
      ['simultaneous-bat-and-bowl', 'simultaneous-bat-and-field']
    );

    const badPending = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 2,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p2',
      nonStrikerId: 'p2',
      pendingIncomingBatterId: 'p7',
      bowlerId: 'p5',
      isNewOver: false,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(badPending.valid, false);
    assert.deepEqual(
      badPending.issues.map((i) => i.code),
      ['duplicate-crease-batter', 'pending-batter-not-eligible-on-side']
    );
  });

  it('blocks unfinished-over bowler from entering batting until explicitly replaced (normal & sole-remaining-batter)', () => {
    const nonSole = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 3,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p2',
      nonStrikerId: 'p3',
      pendingIncomingBatterId: 'p1',
      bowlerId: 'p5',
      currentUnfinishedOverBowlerId: 'p1',
      remainingEligibleBatters: ['p1', 'p4'],
      isNewOver: false,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(nonSole.valid, false);
    assert.equal(nonSole.requiresExplicitBowlerReplacement, true);
    assert.equal(nonSole.issues[0].code, 'bowler-committed-to-unfinished-over');

    const soleRemaining = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 3,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p2',
      nonStrikerId: null,
      pendingIncomingBatterId: 'p1',
      bowlerId: 'p5',
      currentUnfinishedOverBowlerId: 'p1',
      remainingEligibleBatters: ['p1'],
      isNewOver: false,
      isMidOverReplacement: false,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(soleRemaining.valid, false);
    assert.equal(soleRemaining.requiresExplicitBowlerReplacement, true);
    assert.equal(
      soleRemaining.issues[0].code,
      'sole-remaining-batter-requires-bowler-replacement'
    );

    // After explicit replacement bowler (p6) takes over unfinished over, CP enters batting cleanly.
    const afterReplacement = validateCommonPlayerDeliveryEligibility({
      match: dualMatch,
      inningsNumber: 1,
      deliveryCountBefore: 3,
      battingSideId: 'side-a',
      bowlingSideId: 'side-b',
      strikerId: 'p2',
      nonStrikerId: 'p1',
      bowlerId: 'p6',
      currentUnfinishedOverBowlerId: 'p6',
      isNewOver: false,
      isMidOverReplacement: true,
      explicitlySelectedByScorer: true,
      bowlerLegalBallsForSide: 0,
    });
    assert.equal(afterReplacement.valid, true);
    assert.equal(afterReplacement.requiresExplicitBowlerReplacement, false);
  });
});

describe('CP-1: Active-role protection during membership changes (Section 7.1)', () => {
  const dualMatch = makeMatch({
    commonPlayerMode: 'explicit',
    commonPlayerIds: ['p1'],
    membershipHistory: [
      makeMembershipEvent({ id: 'e1', playerId: 'p1', sideId: 'side-b', action: 'add-side', effectiveAfterDeliveryCount: 0 }),
    ],
  });

  it('blocks ordinary remove and deactivate-side on active batter, bowler, fielder, and unfinished-over bowler', () => {
    for (const action of ['remove', 'deactivate-side'] as const) {
      const batterRes = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p1', sideId: 'side-a', action, effectiveAfterDeliveryCount: 3 },
        activeRoles: { strikerId: 'p1', nonStrikerId: 'p2', bowlingSideId: 'side-b' },
      });
      assert.equal(batterRes.valid, false);
      assert.equal(batterRes.issues[0].code, 'active-role-protected-batter');

      const bowlerRes = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p5', sideId: 'side-b', action, effectiveAfterDeliveryCount: 3 },
        activeRoles: { strikerId: 'p2', activeBowlerId: 'p5', bowlingSideId: 'side-b' },
      });
      assert.equal(bowlerRes.valid, false);
      assert.equal(bowlerRes.issues[0].code, 'active-role-protected-bowler');

      const fielderRes = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p6', sideId: 'side-b', action, effectiveAfterDeliveryCount: 3 },
        activeRoles: { strikerId: 'p2', activeFielderId: 'p6', bowlingSideId: 'side-b' },
      });
      assert.equal(fielderRes.valid, false);
      assert.equal(fielderRes.issues[0].code, 'active-role-protected-fielder');

      const unfinishedRes = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p1', sideId: 'side-b', action, effectiveAfterDeliveryCount: 3 },
        activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p1', bowlingSideId: 'side-b' },
      });
      assert.equal(unfinishedRes.valid, false);
      assert.equal(unfinishedRes.requiresExplicitBowlerReplacement, true);
      assert.equal(unfinishedRes.issues[0].code, 'unfinished-over-bowler-protected');
    }
  });

  it('allows approved forced exception only with valid explicitly selected replacement bowler', () => {
    const missingReplacement = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p1', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p1', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: false,
      },
    });
    assert.equal(missingReplacement.valid, false);
    assert.equal(missingReplacement.requiresExplicitBowlerReplacement, true);
    assert.equal(missingReplacement.issues[0].code, 'replacement-requires-explicit-selection');

    const badSole = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p1', sideId: 'side-b', action: 'remove', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p1', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'sole-remaining-batter',
        remainingEligibleBatters: ['p1', 'p4'],
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(badSole.valid, false);
    assert.equal(badSole.issues[0].code, 'forced-exception-not-applicable');

    const invalidReplacement = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p1', sideId: 'side-b', action: 'remove', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p1', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p5',
        explicitlySelectedByScorer: true,
        replacementLastOverBowlerIdForSide: 'p5',
        replacementBowlerLegalBallsForSide: 6,
      },
    });
    assert.equal(invalidReplacement.valid, false);
    assert.deepEqual(
      invalidReplacement.issues.map((i) => i.code),
      ['replacement-bowler-bowled-previous-over', 'replacement-bowler-team-quota-exceeded']
    );

    const validForced = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p1', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p1', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'sole-remaining-batter',
        remainingEligibleBatters: ['p1'],
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementLastOverBowlerIdForSide: 'p5',
        replacementBowlerLegalBallsForSide: 2,
      },
    });
    assert.equal(validForced.valid, true);
    assert.equal(validForced.requiresExplicitBowlerReplacement, false);
  });

  it('accepts valid forced replacements for injury and unable-to-continue and aligns persisted reason types', () => {
    const injuryRes = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementLastOverBowlerIdForSide: 'p7',
        replacementBowlerLegalBallsForSide: 5, // below limit (6)
      },
    });
    assert.equal(injuryRes.valid, true);
    assert.equal(injuryRes.requiresExplicitBowlerReplacement, false);

    const unableRes = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'remove', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'unable-to-continue',
        replacementBowlerId: 'p1', // dual-member CP eligible on side-b
        explicitlySelectedByScorer: true,
        replacementLastOverBowlerIdForSide: 'p7',
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(unableRes.valid, true);
    assert.equal(unableRes.requiresExplicitBowlerReplacement, false);

    // Persisted event reason unions preserve all exact forced-replacement causes.
    const events: MatchMembershipEvent[] = [
      makeMembershipEvent({
        id: 'ev-sole',
        playerId: 'p1',
        sideId: 'side-b',
        action: 'deactivate-side',
        effectiveAfterDeliveryCount: 3,
        reason: 'forced-bowler-replacement',
        bowlerReplacementReason: 'sole-remaining-batter',
      }),
      makeMembershipEvent({
        id: 'ev-inj',
        playerId: 'p5',
        sideId: 'side-b',
        action: 'deactivate-side',
        effectiveAfterDeliveryCount: 4,
        reason: 'injury',
        bowlerReplacementReason: 'injury',
      }),
      makeMembershipEvent({
        id: 'ev-utc',
        playerId: 'p6',
        sideId: 'side-b',
        action: 'deactivate-side',
        effectiveAfterDeliveryCount: 5,
        reason: 'unable-to-continue',
        bowlerReplacementReason: 'unable-to-continue',
      }),
    ];
    assert.deepEqual(
      events.map((e) => e.bowlerReplacementReason),
      ['sole-remaining-batter', 'injury', 'unable-to-continue']
    );
    const deliveryWithReason = makeDelivery({
      sequence: 6,
      manualBowler: true,
      bowlerReplacementReason: 'unable-to-continue',
    });
    assert.equal(deliveryWithReason.bowlerReplacementReason, 'unable-to-continue');
  });

  it('fails closed when bowling quota count is missing or invalid and checks quota boundaries', () => {
    const invalidCounts: Array<number | undefined> = [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      2.5,
    ];

    for (const badCount of invalidCounts) {
      const res = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
        activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
        forcedException: {
          reason: 'injury',
          replacementBowlerId: 'p6',
          explicitlySelectedByScorer: true,
          replacementBowlerLegalBallsForSide: badCount,
        },
      });
      assert.equal(res.valid, false);
      assert.equal(res.requiresExplicitBowlerReplacement, true);
      assert.equal(res.issues[0].code, 'replacement-bowler-quota-count-invalid');
    }

    const atLimit = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 6,
      },
    });
    assert.equal(atLimit.valid, false);
    assert.equal(atLimit.requiresExplicitBowlerReplacement, true);
    assert.equal(atLimit.issues[0].code, 'replacement-bowler-team-quota-exceeded');

    // No quota configured -> omitting replacementBowlerLegalBallsForSide remains allowed.
    const noQuotaMatch = makeMatch({
      ...dualMatch,
      config: { ...dualMatch.config, maxOversPerBowler: undefined },
    });
    const noQuotaRes = validateMembershipChangeAgainstActiveRoles({
      match: noQuotaMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
      },
    });
    assert.equal(noQuotaRes.valid, true);
    assert.equal(noQuotaRes.requiresExplicitBowlerReplacement, false);
  });

  it('rejects self, simultaneous-batter, previous-over, and ineligible replacements in explicit and legacy modes', () => {
    const selfRes = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p5',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(selfRes.valid, false);
    assert.equal(selfRes.issues[0].code, 'replacement-bowler-same-as-departing');

    const explicitIneligible = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p4', // belongs only to side-a
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(explicitIneligible.valid, false);
    assert.equal(explicitIneligible.issues[0].code, 'replacement-bowler-not-eligible-on-side');

    const deactivatedMatch = makeMatch({
      ...dualMatch,
      membershipHistory: [
        ...(dualMatch.membershipHistory ?? []),
        makeMembershipEvent({
          id: 'deact-p6',
          playerId: 'p6',
          sideId: 'side-b',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 2,
          reason: 'unavailable',
        }),
      ],
    });
    const deactivatedRes = validateMembershipChangeAgainstActiveRoles({
      match: deactivatedMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'unable-to-continue',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(deactivatedRes.valid, false);
    assert.equal(deactivatedRes.issues[0].code, 'replacement-bowler-not-eligible-on-side');

    // Legacy mode enforces roster eligibility unconditionally without auto-classifying overlaps as CP.
    const legacyOverlapMatch = makeMatch({
      sideB: {
        id: 'side-b',
        name: 'Beta XI',
        shortCode: 'BTX',
        accentColor: '#1D4ED8',
        playerIds: ['p1', 'p5', 'p6', 'p7'],
      },
      commonPlayerMode: undefined,
    });
    const legacyIneligible = validateMembershipChangeAgainstActiveRoles({
      match: legacyOverlapMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'remove', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p4', // belongs only to side-a
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(legacyIneligible.valid, false);
    assert.equal(legacyIneligible.issues[0].code, 'replacement-bowler-not-eligible-on-side');
    assert.equal(isCommonPlayerInMatch(legacyOverlapMatch, 'p1', 0), false);

    const simultaneousBatter = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p1', nonStrikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p1', // eligible on side-b, but currently batting striker
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(simultaneousBatter.valid, false);
    assert.equal(simultaneousBatter.issues[0].code, 'replacement-bowler-simultaneous-batter');

    const prevOver = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', currentUnfinishedOverBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'unable-to-continue',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementLastOverBowlerIdForSide: 'p6',
        replacementBowlerLegalBallsForSide: 1,
      },
    });
    assert.equal(prevOver.valid, false);
    assert.equal(prevOver.issues[0].code, 'replacement-bowler-bowled-previous-over');
  });

  it('handles activeBowlerId forced exceptions, preserves active fielder protection, and scopes non-bowling side removal', () => {
    const validActiveBowlerForced = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', activeBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 2,
      },
    });
    assert.equal(validActiveBowlerForced.valid, true);
    assert.equal(validActiveBowlerForced.requiresExplicitBowlerReplacement, false);

    const activeBowlerMissingQuota = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: { strikerId: 'p2', activeBowlerId: 'p5', bowlingSideId: 'side-b' },
      forcedException: {
        reason: 'unable-to-continue',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
      },
    });
    assert.equal(activeBowlerMissingQuota.valid, false);
    assert.equal(activeBowlerMissingQuota.requiresExplicitBowlerReplacement, true);
    assert.equal(activeBowlerMissingQuota.issues[0].code, 'replacement-bowler-quota-count-invalid');

    // Active fielding protection stays independent even during a valid forced bowling replacement.
    const alsoActiveFielder = validateMembershipChangeAgainstActiveRoles({
      match: dualMatch,
      deliveryCountBefore: 3,
      event: { playerId: 'p5', sideId: 'side-b', action: 'deactivate-side', effectiveAfterDeliveryCount: 3 },
      activeRoles: {
        strikerId: 'p2',
        currentUnfinishedOverBowlerId: 'p5',
        activeFielderId: 'p5',
        bowlingSideId: 'side-b',
      },
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p6',
        explicitlySelectedByScorer: true,
        replacementBowlerLegalBallsForSide: 0,
      },
    });
    assert.equal(alsoActiveFielder.valid, false);
    assert.equal(alsoActiveFielder.requiresExplicitBowlerReplacement, false);
    assert.deepEqual(
      alsoActiveFielder.issues.map((i) => i.code),
      ['active-role-protected-fielder']
    );

    // Removing/deactivating a dual-member CP from the non-bowling side must not trigger bowling protection.
    for (const action of ['remove', 'deactivate-side'] as const) {
      const nonBowlingSideRes = validateMembershipChangeAgainstActiveRoles({
        match: dualMatch,
        deliveryCountBefore: 3,
        event: { playerId: 'p1', sideId: 'side-a', action, effectiveAfterDeliveryCount: 3 },
        activeRoles: {
          strikerId: 'p2',
          nonStrikerId: 'p3',
          activeBowlerId: 'p1',
          currentUnfinishedOverBowlerId: 'p1',
          activeFielderId: 'p1',
          bowlingSideId: 'side-b',
        },
      });
      assert.equal(nonBowlingSideRes.valid, true);
      assert.equal(nonBowlingSideRes.requiresExplicitBowlerReplacement, false);
      assert.equal(nonBowlingSideRes.issues.length, 0);
    }
  });
});
