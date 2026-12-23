import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAllPlayerCareerStats } from '../src/engine/scoring.ts';
import type { DeliveryEvent, Match, MatchSide } from '../src/types/cricket.ts';

function makeSide(id: string, shortCode: string, playerIds: string[]): MatchSide {
  return {
    id,
    name: `Team ${shortCode}`,
    shortCode,
    accentColor: '#0E6B47',
    playerIds,
  };
}

function makeMatch(overrides: Partial<Match> = {}): Match {
  const sideA = overrides.sideA ?? makeSide('a', 'TMA', ['p1', 'p2', 'p3']);
  const sideB = overrides.sideB ?? makeSide('b', 'TMB', ['q1', 'q2', 'q3']);
  return {
    id: 'm1',
    title: 'Phase 5 Test Match',
    mode: 'team',
    venue: 'Club Ground',
    date: '2026-12-20',
    status: 'completed',
    createdAt: 1000,
    updatedAt: 2000,
    sideA,
    sideB,
    tossWinnerSideId: sideA.id,
    tossDecision: 'bat',
    battingFirstSideId: sideA.id,
    currentInningsNumber: 1,
    config: {
      mode: 'team',
      oversPerInnings: 2,
      ballsPerOver: 6,
      playersPerSide: 3,
      lastManBatting: false,
      widePenalty: 1,
      noBallPenalty: 0,
      reballWides: true,
      reballNoBalls: true,
      freeHitOnNoBall: true,
    },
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
    ...overrides,
  };
}

function makeBall(
  matchId: string,
  inningsNumber: 1 | 2,
  sequence: number,
  overrides: Partial<DeliveryEvent> = {}
): DeliveryEvent {
  return {
    id: `${matchId}-${inningsNumber}-${sequence}`,
    matchId,
    inningsNumber,
    sequence,
    timestamp: 1000 + sequence,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'q1',
    batRuns: 0,
    extraRuns: 0,
    ...overrides,
  };
}

describe('Phase 5 — Career Statistics Engine (B5.5)', () => {
  it('excludes abandoned matches (even with deliveries) and 0-ball matches from career stats', () => {
    const activeMatch = makeMatch({ id: 'm-active', status: 'completed' });
    const abandonedMatch = makeMatch({
      id: 'm-abandoned',
      status: 'abandoned',
      result: { type: 'abandoned', summary: 'Match abandoned due to rain' },
    });
    const zeroBallMatch = makeMatch({ id: 'm-empty', status: 'live' });

    const deliveries: DeliveryEvent[] = [
      makeBall('m-active', 1, 1, { batRuns: 4 }),
      makeBall('m-abandoned', 1, 1, {
        batRuns: 6,
        wicket: { dismissalType: 'caught', dismissedPlayerId: 'p1', fielderId: 'q2' },
      }),
    ];

    const stats = computeAllPlayerCareerStats(
      [activeMatch, abandonedMatch, zeroBallMatch],
      deliveries
    );

    const p1 = stats.get('p1')!;
    assert.equal(p1.matches, 1);
    assert.equal(p1.runs, 4);
    assert.equal(p1.inningsBatted, 1);
    assert.equal(stats.get('q2')?.catches ?? 0, 0);
  });

  it('tracks dismissals and avoids inflating unbeaten batting averages', () => {
    const m1 = makeMatch({ id: 'm1' });
    const m2 = makeMatch({ id: 'm2' });

    const deliveriesOnlyUnbeaten = [
      makeBall('m1', 1, 1, { batRuns: 10 }),
      makeBall('m2', 1, 1, { batRuns: 15 }),
    ];

    const unbeatenStats = computeAllPlayerCareerStats([m1, m2], deliveriesOnlyUnbeaten);
    const p1Unbeaten = unbeatenStats.get('p1')!;
    assert.equal(p1Unbeaten.runs, 25);
    assert.equal(p1Unbeaten.inningsBatted, 2);
    assert.equal(p1Unbeaten.notOuts, 2);
    assert.equal(p1Unbeaten.dismissals, 0);
    assert.equal(p1Unbeaten.average, 0);

    const withOneDismissal = [
      ...deliveriesOnlyUnbeaten,
      makeBall('m2', 1, 2, {
        batRuns: 0,
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'p1' },
      }),
    ];
    const dismissedStats = computeAllPlayerCareerStats([m1, m2], withOneDismissal);
    const p1Dismissed = dismissedStats.get('p1')!;
    assert.equal(p1Dismissed.dismissals, 1);
    assert.equal(p1Dismissed.average, 25);
  });

  it('computes exact equivalentOvers and economy across mixed ballsPerOver formats', () => {
    const m6 = makeMatch({
      id: 'm6',
      config: {
        ...makeMatch().config,
        ballsPerOver: 6,
      },
    });
    const m8 = makeMatch({
      id: 'm8',
      config: {
        ...makeMatch().config,
        ballsPerOver: 8,
      },
    });

    const deliveries: DeliveryEvent[] = [
      // 6 legal balls conceding 6 runs (1.0 over in 6-ball format)
      ...Array.from({ length: 6 }, (_, i) => makeBall('m6', 1, i + 1, { batRuns: 1 })),
      // 8 legal balls conceding 6 runs (1.0 over in 8-ball format: six 1s + two 0s)
      ...Array.from({ length: 6 }, (_, i) => makeBall('m8', 1, i + 1, { batRuns: 1 })),
      makeBall('m8', 1, 7, { batRuns: 0 }),
      makeBall('m8', 1, 8, { batRuns: 0 }),
    ];

    const stats = computeAllPlayerCareerStats([m6, m8], deliveries);
    const q1 = stats.get('q1')!;
    assert.equal(q1.legalBallsBowled, 14);
    assert.equal(q1.runsConceded, 12);
    assert.equal(q1.equivalentOvers, 2);
    assert.equal(q1.hasMixedOversFormat, true);
    assert.equal(q1.oversBowled, '2.0');
    assert.equal(q1.economy, 6);
  });

  it('uses match ballsPerOver for single-format non-6-ball matches', () => {
    const m5 = makeMatch({
      id: 'm5',
      config: {
        ...makeMatch().config,
        ballsPerOver: 5,
      },
    });

    const deliveries: DeliveryEvent[] = Array.from({ length: 10 }, (_, i) =>
      makeBall('m5', 1, i + 1, { batRuns: i < 7 ? 2 : 0 })
    );

    const stats = computeAllPlayerCareerStats([m5], deliveries);
    const q1 = stats.get('q1')!;
    assert.equal(q1.legalBallsBowled, 10);
    assert.equal(q1.runsConceded, 14);
    assert.equal(q1.equivalentOvers, 2);
    assert.equal(q1.hasMixedOversFormat, false);
    assert.equal(q1.oversBowled, '2.0');
    assert.equal(q1.economy, 7);
  });

  it('keeps 0-legal-ball bowlers at 0 economy without breaking inningsBowled or best figures', () => {
    const m1 = makeMatch({ id: 'm1' });
    const deliveries: DeliveryEvent[] = [
      makeBall('m1', 1, 1, { bowlerId: 'q2', extraType: 'wide', extraRuns: 1 }),
      makeBall('m1', 1, 2, { bowlerId: 'q2', extraType: 'wide', extraRuns: 0 }),
    ];

    const stats = computeAllPlayerCareerStats([m1], deliveries);
    const q2 = stats.get('q2')!;
    assert.equal(q2.inningsBowled, 1);
    assert.equal(q2.legalBallsBowled, 0);
    assert.equal(q2.equivalentOvers, 0);
    assert.equal(q2.runsConceded, 3);
    assert.equal(q2.economy, 0);
    assert.equal(q2.bestWickets, 0);
    assert.equal(q2.bestRuns, 3);
  });

  it('updates best figures accurately across 0-wicket and multi-wicket spells', () => {
    const m1 = makeMatch({ id: 'm1' });
    const m2 = makeMatch({ id: 'm2' });
    const m3 = makeMatch({ id: 'm3' });

    const deliveries: DeliveryEvent[] = [
      makeBall('m1', 1, 1, { batRuns: 6 }),
      makeBall('m2', 1, 1, { batRuns: 2 }),
      makeBall('m3', 1, 1, {
        batRuns: 4,
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'p1' },
      }),
    ];

    const stats12 = computeAllPlayerCareerStats([m1, m2], deliveries);
    assert.equal(stats12.get('q1')!.bestWickets, 0);
    assert.equal(stats12.get('q1')!.bestRuns, 2);

    const stats123 = computeAllPlayerCareerStats([m1, m2, m3], deliveries);
    assert.equal(stats123.get('q1')!.bestWickets, 1);
    assert.equal(stats123.get('q1')!.bestRuns, 4);
  });

  it('passes innings-2 target and external fielding penalties without inflating bowler runsConceded', () => {
    const sideA = makeSide('a', 'TMA', ['p1', 'p2', 'p3']);
    const sideB = makeSide('b', 'TMB', ['q1', 'q2', 'q3']);
    const match = makeMatch({
      id: 'm-pen',
      sideA,
      sideB,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: sideA.id,
          bowlingSideId: sideB.id,
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'q1',
          startedAt: 1000,
        },
        2: {
          inningsNumber: 2,
          battingSideId: sideB.id,
          bowlingSideId: sideA.id,
          openerStrikerId: 'q1',
          openerNonStrikerId: 'q2',
          openingBowlerId: 'p1',
          startedAt: 2000,
        },
      },
    });

    const deliveries: DeliveryEvent[] = [
      // Inn 1: 4 runs off bat + 5 penalty awarded to fielding side (Team B, applied to Inn 2)
      makeBall('m-pen', 1, 1, { batRuns: 4, penaltyRuns: 5, penaltyAwardedTo: 'fielding' }),
      // Inn 2: Team B already has 5 penalty runs, so 0 bat runs leaves chase complete (target = 5)
      makeBall('m-pen', 2, 1, {
        strikerId: 'q1',
        nonStrikerId: 'q2',
        bowlerId: 'p1',
        batRuns: 0,
      }),
    ];

    const stats = computeAllPlayerCareerStats([match], deliveries);
    // Penalty runs must NOT inflate bowler p1's or q1's runsConceded
    assert.equal(stats.get('q1')!.runsConceded, 4);
    assert.equal(stats.get('p1')!.runsConceded, 0);
    assert.equal(stats.get('p1')!.runs, 4);
  });
});
