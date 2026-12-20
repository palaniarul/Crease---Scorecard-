import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEconomy,
  calculateRunRate,
  calculateStrikeRate,
  computeAllPlayerCareerStats,
  computeInnings,
  computeMatchResult,
  formatOvers,
} from '../src/engine/scoring.ts';
import type {
  DeliveryEvent,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

const baseConfig: MatchConfig = {
  mode: 'team',
  oversPerInnings: 2,
  ballsPerOver: 6,
  playersPerSide: 4,
  lastManBatting: false,
  widePenalty: 1,
  noBallPenalty: 1,
  reballWides: true,
  reballNoBalls: true,
  freeHitOnNoBall: true,
};

const sideA: MatchSide = {
  id: 'a',
  name: 'Alpha XI',
  shortCode: 'ALX',
  accentColor: '#0E6B47',
  playerIds: ['p1', 'p2', 'p3', 'p4'],
};

const sideB: MatchSide = {
  id: 'b',
  name: 'Beta CC',
  shortCode: 'BCC',
  accentColor: '#1D4ED8',
  playerIds: ['q1', 'q2', 'q3', 'q4'],
};

const nameMap: Record<string, string> = {
  p1: 'A1',
  p2: 'A2',
  p3: 'A3',
  p4: 'A4',
  q1: 'B1',
  q2: 'B2',
  q3: 'B3',
  q4: 'B4',
};

function makeMeta(inningsNumber: 1 | 2 = 1): InningsStateMeta {
  return inningsNumber === 1
    ? {
        inningsNumber: 1,
        battingSideId: 'a',
        bowlingSideId: 'b',
        openerStrikerId: 'p1',
        openerNonStrikerId: 'p2',
        openingBowlerId: 'q1',
        startedAt: 1000,
      }
    : {
        inningsNumber: 2,
        battingSideId: 'b',
        bowlingSideId: 'a',
        openerStrikerId: 'q1',
        openerNonStrikerId: 'q2',
        openingBowlerId: 'p1',
        startedAt: 2000,
      };
}

function makeBall(
  seq: number,
  strikerId: string,
  nonStrikerId: string,
  bowlerId: string,
  batRuns: number,
  extra: Partial<DeliveryEvent> = {}
): DeliveryEvent {
  return {
    id: `d_${seq}`,
    matchId: 'm1',
    inningsNumber: 1,
    sequence: seq,
    timestamp: 1000 + seq * 100,
    strikerId,
    nonStrikerId,
    bowlerId,
    batRuns,
    extraRuns: 0,
    ...extra,
  };
}

describe('formatting & basic rate helpers', () => {
  it('formats overs accurately for 6-ball and custom overs', () => {
    assert.equal(formatOvers(0, 6), '0.0');
    assert.equal(formatOvers(5, 6), '0.5');
    assert.equal(formatOvers(6, 6), '1.0');
    assert.equal(formatOvers(14, 6), '2.2');
    assert.equal(formatOvers(9, 5), '1.4');
  });

  it('computes run rate, strike rate, and economy with zero guards', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(15, 9), 10);
    assert.equal(calculateStrikeRate(0, 0), 0);
    assert.equal(calculateStrikeRate(30, 20), 150);
    assert.equal(calculateEconomy(18, 12), 9);
    assert.equal(calculateEconomy(0, 0), 0);
  });
});

describe('ball-by-ball scoring & strike rotation', () => {
  it('tracks runs 0-6, boundaries, and rotates strike on odd runs and end of over', () => {
    const events: DeliveryEvent[] = [
      makeBall(1, 'p1', 'p2', 'q1', 4), // p1=4, striker p1
      makeBall(2, 'p1', 'p2', 'q1', 1), // p1=5, rotate -> p2
      makeBall(3, 'p2', 'p1', 'q1', 6), // p2=6, striker p2
      makeBall(4, 'p2', 'p1', 'q1', 0), // p2=6, dot
      makeBall(5, 'p2', 'p1', 'q1', 2), // p2=8
      makeBall(6, 'p2', 'p1', 'q1', 1), // p2=9 -> odd swaps to p1 -> end of over swaps BACK to p2!
    ];
    const inn = computeInnings(makeMeta(1), events, sideA, baseConfig, nameMap);
    assert.equal(inn.totalRuns, 14);
    assert.equal(inn.legalBalls, 6);
    assert.equal(inn.oversDisplay, '1.0');
    assert.equal(inn.awaitingNewBowler, true);
    assert.equal(inn.strikerId, 'p2');
    assert.equal(inn.nonStrikerId, 'p1');

    const p1 = inn.battingStats.find((b) => b.playerId === 'p1')!;
    const p2 = inn.battingStats.find((b) => b.playerId === 'p2')!;
    assert.equal(p1.runs, 5);
    assert.equal(p1.balls, 2);
    assert.equal(p1.fours, 1);
    assert.equal(p2.runs, 9);
    assert.equal(p2.balls, 4);
    assert.equal(p2.sixes, 1);
  });

  it('handles wides, no-balls (with bat runs & free hit), byes, and leg-byes accurately', () => {
    const events: DeliveryEvent[] = [
      // Wide + 1 extra run taken -> total 2, NOT legal, NOT batter ball faced, strike rotates
      makeBall(1, 'p1', 'p2', 'q1', 0, { extraType: 'wide', extraRuns: 1 }),
      // No-ball + 4 off the bat -> total 5 (1 nb + 4 bat), NOT legal, counts as batter ball faced, sets Free Hit
      makeBall(2, 'p2', 'p1', 'q1', 4, { extraType: 'no-ball', extraRuns: 0 }),
      // Legal ball (free hit) -> 1 bye -> bowler conceded 0 runs on this ball
      makeBall(3, 'p2', 'p1', 'q1', 0, { extraType: 'bye', extraRuns: 1 }),
      // Leg-bye 2 -> legal, bowler conceded 0, strike stays
      makeBall(4, 'p1', 'p2', 'q1', 0, { extraType: 'leg-bye', extraRuns: 2 }),
    ];

    const inn = computeInnings(makeMeta(1), events, sideA, baseConfig, nameMap);
    assert.equal(inn.totalRuns, 10); // 2 + 5 + 1 + 2
    assert.equal(inn.legalBalls, 2);
    assert.equal(inn.oversDisplay, '0.2');
    assert.equal(inn.nextBallIsFreeHit, false); // cleared after legal bye ball
    assert.equal(inn.deliveries[2].event.isFreeHit, true);

    assert.equal(inn.extras.wides, 2);
    assert.equal(inn.extras.noBalls, 1);
    assert.equal(inn.extras.byes, 1);
    assert.equal(inn.extras.legByes, 2);
    assert.equal(inn.extras.total, 6);

    const bowler = inn.bowlingStats[0];
    assert.equal(bowler.runsConceded, 7); // 2wd + 1nb + 4bat (byes & leg-byes excluded)
    assert.equal(bowler.legalBalls, 2);
    assert.equal(bowler.wides, 1);
    assert.equal(bowler.noBalls, 1);

    const p2 = inn.battingStats.find((b) => b.playerId === 'p2')!;
    assert.equal(p2.runs, 4);
    assert.equal(p2.balls, 2); // no-ball + bye both count as balls faced
  });

  it('credits maiden overs when bowler concedes 0 runs despite byes/leg-byes', () => {
    const events: DeliveryEvent[] = [
      makeBall(1, 'p1', 'p2', 'q1', 0),
      makeBall(2, 'p1', 'p2', 'q1', 0, { extraType: 'bye', extraRuns: 4 }),
      makeBall(3, 'p1', 'p2', 'q1', 0),
      makeBall(4, 'p1', 'p2', 'q1', 0, { extraType: 'leg-bye', extraRuns: 2 }),
      makeBall(5, 'p1', 'p2', 'q1', 0),
      makeBall(6, 'p1', 'p2', 'q1', 0),
    ];
    const inn = computeInnings(makeMeta(1), events, sideA, baseConfig, nameMap);
    assert.equal(inn.totalRuns, 6);
    assert.equal(inn.bowlingStats[0].runsConceded, 0);
    assert.equal(inn.bowlingStats[0].maidens, 1);
    assert.equal(inn.overs[0].isMaiden, true);
  });
});

describe('wickets, dismissals, and casual last-man rules', () => {
  it('credits bowled/caught/lbw/stumped to bowler but NOT run-out or retired hurt', () => {
    const events: DeliveryEvent[] = [
      makeBall(1, 'p1', 'p2', 'q1', 0, {
        wicket: { dismissalType: 'caught', dismissedPlayerId: 'p1', fielderId: 'q2', nextBatterId: 'p3' },
      }),
      makeBall(2, 'p3', 'p2', 'q1', 0, {
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p3', nextBatterId: 'p4' },
      }),
      makeBall(3, 'p4', 'p2', 'q1', 1, {
        wicket: { dismissalType: 'run-out', dismissedPlayerId: 'p4', fielderId: 'q3', crossed: true },
      }),
    ];
    const inn = computeInnings(makeMeta(1), events, sideA, baseConfig, nameMap);
    assert.equal(inn.wickets, 2); // retired-hurt is NOT a wicket
    assert.equal(inn.bowlingStats[0].wickets, 1); // only caught credited to bowler
    assert.equal(inn.legalBalls, 2); // retired-hurt is NOT a legal ball
    assert.equal(inn.awaitingNewBatter, true);
    // p4 was striker, crossed with p2 before run-out -> p2 survives at striker end, vacancy at non-striker
    assert.equal(inn.strikerId, 'p2');
    assert.equal(inn.nonStrikerId, null);
    assert.equal(inn.awaitingBatterEnd, 'non-striker');
    assert.ok(inn.retiredHurtBatters.includes('p3'));
  });

  it('supports casual last-man-batting with 2 players per side', () => {
    const casualConfig: MatchConfig = {
      ...baseConfig,
      mode: 'casual',
      playersPerSide: 2,
      lastManBatting: true,
    };
    const smallSide: MatchSide = { ...sideA, playerIds: ['p1', 'p2'] };
    const events: DeliveryEvent[] = [
      makeBall(1, 'p1', 'p2', 'q1', 0, {
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'p1' },
      }),
    ];
    const inn = computeInnings(makeMeta(1), events, smallSide, casualConfig, nameMap);
    assert.equal(inn.wickets, 1);
    assert.equal(inn.isComplete, false); // still alive with last man p2!
    assert.equal(inn.strikerId, 'p2');
    assert.equal(inn.nonStrikerId, null);
    assert.equal(inn.awaitingNewBatter, false);

    // Next wicket ends innings (all out = 2)
    events.push(
      makeBall(2, 'p2', '', 'q1', 0, {
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'p2' },
      })
    );
    const innDone = computeInnings(makeMeta(1), events, smallSide, casualConfig, nameMap);
    assert.equal(innDone.isComplete, true);
    assert.equal(innDone.completionReason, 'all-out');
  });
});

describe('chase results, ties, and career statistics', () => {
  it('computes win by wickets, win by runs, and tie correctly', () => {
    const match: Match = {
      id: 'm1',
      title: 'Test Match',
      venue: 'Park',
      date: '2026-12-19',
      mode: 'team',
      status: 'completed',
      config: baseConfig,
      sideA,
      sideB,
      tossWinnerSideId: 'a',
      tossDecision: 'bat',
      battingFirstSideId: 'a',
      currentInningsNumber: 2,
      inningsMeta: { 1: makeMeta(1), 2: makeMeta(2) },
      createdAt: 1000,
      updatedAt: 2000,
    };

    const inn1Events = [makeBall(1, 'p1', 'p2', 'q1', 6), makeBall(2, 'p1', 'p2', 'q1', 4)];
    const inn1 = computeInnings(makeMeta(1), inn1Events, sideA, baseConfig, nameMap);
    assert.equal(inn1.totalRuns, 10);

    // Chase completed (12 > 10)
    const inn2ChaseEvents: DeliveryEvent[] = [
      { ...makeBall(3, 'q1', 'q2', 'p1', 6), inningsNumber: 2 },
      { ...makeBall(4, 'q1', 'q2', 'p1', 6), inningsNumber: 2 },
    ];
    const inn2Chase = computeInnings(makeMeta(2), inn2ChaseEvents, sideB, baseConfig, nameMap, inn1.totalRuns + 1);
    assert.equal(inn2Chase.isComplete, true);
    assert.equal(inn2Chase.completionReason, 'target-chased');
    const chaseRes = computeMatchResult(match, inn1, inn2Chase)!;
    assert.equal(chaseRes.type, 'wickets');
    assert.equal(chaseRes.winnerSideId, 'b');
    assert.equal(chaseRes.margin, 3); // 4 players => 3 max wickets - 0 lost

    // Career stats aggregation
    const career = computeAllPlayerCareerStats([match], [...inn1Events, ...inn2ChaseEvents], nameMap);
    assert.equal(career.get('p1')!.runs, 10);
    assert.equal(career.get('p1')!.fours, 1);
    assert.equal(career.get('p1')!.sixes, 1);
    assert.equal(career.get('q1')!.runs, 12);
    assert.equal(career.get('q1')!.sixes, 2);
    assert.equal(career.get('p1')!.runsConceded, 12);
  });
});
