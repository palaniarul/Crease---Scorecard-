import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInnings,
  getBadgeLabel,
  getDeliveryRuns,
  getDeliveryStrikeRotation,
  getEffectiveMatchConfig,
  getExternalFieldingPenaltyRuns,
  getMaxWickets,
  isDismissalAllowedByRules,
  isDismissalAllowedOnBall,
  isMatchRulesLocked,
  validateDeliveryExtras,
} from '../src/engine/scoring.ts';
import type {
  DeliveryEvent,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'team',
    oversPerInnings: 5,
    ballsPerOver: 6,
    playersPerSide: 6,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: 0,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    ...overrides,
  };
}

const sideA: MatchSide = {
  id: 't1',
  name: 'Team A',
  shortCode: 'TMA',
  accentColor: '#0E6B47',
  playerIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
};

const inn1Meta: InningsStateMeta = {
  inningsNumber: 1,
  battingSideId: 't1',
  bowlingSideId: 't2',
  openerStrikerId: 'a1',
  openerNonStrikerId: 'a2',
  openingBowlerId: 'b1',
  startedAt: 1000,
};

function makeBall(seq: number, overrides: Partial<DeliveryEvent> = {}): DeliveryEvent {
  return {
    id: `d${seq}`,
    matchId: 'm1',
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

describe('CP1 — Effective MatchConfig, dismissal rules, maxWicketsOverride & locking', () => {
  it('resolves missing optional MatchConfig fields without mutating legacy records', () => {
    const legacy = makeConfig({ noBallPenalty: 1 });
    const effective = getEffectiveMatchConfig(legacy);
    assert.equal(effective.noBallPenalty, 1);
    assert.equal(effective.allowByes, true);
    assert.equal(effective.allowLegByes, true);
    assert.equal(effective.allowOverthrows, true);
    assert.equal(effective.allowPenaltyRuns, true);
    assert.equal(effective.allowRetiredHurt, true);
    assert.equal(effective.allowRetiredHurtReturn, true);
    assert.equal(effective.allowRetiredOut, true);
    assert.equal(effective.allowDeclarations, true);
    assert.equal(effective.allowAbandonment, true);
    assert.equal(effective.allowedDismissals.caught, true);
    assert.equal(legacy.allowByes, undefined);
  });

  it('maps caught-and-bowled to caught rule toggle and intersects with Free Hit whitelist', () => {
    const noCaught = makeConfig({ allowedDismissals: { caught: false } });
    assert.equal(isDismissalAllowedByRules('caught', noCaught), false);
    assert.equal(isDismissalAllowedByRules('caught-and-bowled', noCaught), false);
    assert.equal(isDismissalAllowedByRules('bowled', noCaught), true);

    const noRunOut = makeConfig({ allowedDismissals: { 'run-out': false } });
    assert.equal(isDismissalAllowedOnBall('run-out', noRunOut, true), false);
    assert.equal(isDismissalAllowedOnBall('obstructing-field', noRunOut, true), true);
    assert.equal(isDismissalAllowedOnBall('bowled', noRunOut, true), false);
    assert.equal(isDismissalAllowedOnBall('retired-hurt', noRunOut, true), true);
  });

  it('supports optional maxWicketsOverride bounded by squad size', () => {
    assert.equal(getMaxWickets(makeConfig({ playersPerSide: 6 }), 6), 5);
    assert.equal(getMaxWickets(makeConfig({ playersPerSide: 6, maxWicketsOverride: 3 }), 6), 3);
    assert.equal(getMaxWickets(makeConfig({ playersPerSide: 6, maxWicketsOverride: 9 }), 6), 6);
    assert.equal(getMaxWickets(makeConfig({ playersPerSide: 1, lastManBatting: true }), 1), 1);
  });

  it('enforces Match Rules lock predicate across live, break, declared, innings 2, completed & abandoned', () => {
    const fresh: Pick<Match, 'status' | 'inningsMeta'> = {
      status: 'live',
      inningsMeta: { 1: inn1Meta },
    };
    assert.equal(isMatchRulesLocked(fresh, 0), false);
    assert.equal(isMatchRulesLocked(fresh, 1), true);
    assert.equal(isMatchRulesLocked({ ...fresh, status: 'innings-break' }, 0), true);
    assert.equal(isMatchRulesLocked({ ...fresh, status: 'completed' }, 0), true);
    assert.equal(isMatchRulesLocked({ ...fresh, status: 'abandoned' }, 0), true);
    assert.equal(
      isMatchRulesLocked({ status: 'live', inningsMeta: { 1: { ...inn1Meta, declared: true } } }, 0),
      true
    );
    assert.equal(
      isMatchRulesLocked(
        {
          status: 'live',
          inningsMeta: {
            1: inn1Meta,
            2: { ...inn1Meta, inningsNumber: 2, target: 1 },
          },
        },
        0
      ),
      true
    );
  });
});

describe('CP1 — No-ball alternative classification & strict 0..20 validation', () => {
  it('rejects combining batter-hit runs with byes/leg-byes on a no-ball', () => {
    assert.equal(
      validateDeliveryExtras({
        batRuns: 1,
        extraType: 'no-ball',
        extraRuns: 0,
        noBallExtraType: 'bye',
        noBallExtraRuns: 1,
      }).valid,
      false
    );
    assert.equal(
      validateDeliveryExtras({
        batRuns: 2,
        extraType: 'no-ball',
        extraRuns: 1,
      }).valid,
      false
    );
    assert.equal(
      validateDeliveryExtras({
        batRuns: 0,
        extraType: 'no-ball',
        extraRuns: 1,
        noBallExtraType: 'leg-bye',
        noBallExtraRuns: 1,
      }).valid,
      false
    );
  });

  it('rejects out-of-range, negative, fractional, NaN, and Infinity values without clamping', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 21]) {
      assert.equal(validateDeliveryExtras({ batRuns: bad, extraRuns: 0 }).valid, false);
      assert.equal(validateDeliveryExtras({ batRuns: 0, extraRuns: bad }).valid, false);
      assert.equal(
        validateDeliveryExtras({ batRuns: 0, extraRuns: 0, overthrowRuns: bad }).valid,
        false
      );
      assert.equal(
        validateDeliveryExtras({ batRuns: 0, extraRuns: 0, penaltyRuns: bad, penaltyAwardedTo: 'batting' }).valid,
        false
      );
    }
  });

  it('scores no-ball with batRuns OR bye OR leg-bye separately under noBallPenalty=0 and legacy=1', () => {
    const cfg0 = makeConfig({ noBallPenalty: 0 });
    const cfg1 = makeConfig({ noBallPenalty: 1 });

    const nbBat = makeBall(1, { extraType: 'no-ball', batRuns: 4, extraRuns: 0 });
    assert.deepEqual(
      { total: getDeliveryRuns(nbBat, cfg0).totalRuns, bowler: getDeliveryRuns(nbBat, cfg0).bowlerRuns, nb: getDeliveryRuns(nbBat, cfg0).noBallAdd },
      { total: 4, bowler: 4, nb: 0 }
    );
    assert.deepEqual(
      { total: getDeliveryRuns(nbBat, cfg1).totalRuns, bowler: getDeliveryRuns(nbBat, cfg1).bowlerRuns, nb: getDeliveryRuns(nbBat, cfg1).noBallAdd },
      { total: 5, bowler: 5, nb: 1 }
    );

    const nbLegBye = makeBall(2, {
      extraType: 'no-ball',
      batRuns: 0,
      extraRuns: 0,
      noBallExtraType: 'leg-bye',
      noBallExtraRuns: 2,
    });
    const lbRuns = getDeliveryRuns(nbLegBye, cfg1);
    assert.equal(lbRuns.totalRuns, 3);
    assert.equal(lbRuns.noBallAdd, 1);
    assert.equal(lbRuns.legByeAdd, 2);
    assert.equal(lbRuns.byeAdd, 0);
    assert.equal(lbRuns.bowlerRuns, 1);
    assert.equal(getBadgeLabel(nbLegBye, cfg1), '2lb+nb');

    // Legacy v1/v2 no-ball with extraRuns (no noBallExtraRuns) preserves exact old behavior
    const legacyNbBye = makeBall(3, { extraType: 'no-ball', batRuns: 0, extraRuns: 1 });
    const legacyRes = getDeliveryRuns(legacyNbBye, cfg1);
    assert.equal(legacyRes.byeAdd, 1);
    assert.equal(legacyRes.legByeAdd, 0);
    assert.equal(legacyRes.bowlerRuns, 1);
    assert.equal(getBadgeLabel(legacyNbBye, cfg1), '1b+nb');
  });
});

describe('CP1 — Overthrows & boundary-overthrow MCC Law 19.8 calculations', () => {
  const cfg = makeConfig({ widePenalty: 1, noBallPenalty: 0 });

  it('handles running overthrows on normal, wide, no-ball, bye, and leg-bye deliveries', () => {
    const normal = makeBall(1, { batRuns: 1, overthrowRuns: 2 });
    const nRuns = getDeliveryRuns(normal, cfg);
    assert.equal(nRuns.totalRuns, 3);
    assert.equal(nRuns.bowlerRuns, 3);
    assert.equal(nRuns.batOverthrowAdd, 2);
    assert.equal(getDeliveryStrikeRotation(normal).shouldSwap, true); // 1 + 2 = 3 (odd)

    const wide = makeBall(2, { extraType: 'wide', extraRuns: 1, overthrowRuns: 2 });
    const wRuns = getDeliveryRuns(wide, cfg);
    assert.equal(wRuns.wideAdd, 4); // 1 penalty + 1 run + 2 OT
    assert.equal(wRuns.bowlerRuns, 4);
    assert.equal(getDeliveryStrikeRotation(wide).shouldSwap, true); // 1 + 2 = 3 (penalty excluded!)

    const bye = makeBall(3, { extraType: 'bye', extraRuns: 1, overthrowRuns: 1 });
    const bRuns = getDeliveryRuns(bye, cfg);
    assert.equal(bRuns.byeAdd, 2);
    assert.equal(bRuns.bowlerRuns, 0);
    assert.equal(getDeliveryStrikeRotation(bye).shouldSwap, false); // 1 + 1 = 2 (even)

    const legBye = makeBall(4, { extraType: 'leg-bye', extraRuns: 1, overthrowRuns: 2 });
    const lbRuns = getDeliveryRuns(legBye, cfg);
    assert.equal(lbRuns.legByeAdd, 3);
    assert.equal(lbRuns.bowlerRuns, 0);
    assert.equal(getDeliveryStrikeRotation(legBye).shouldSwap, true);

    const nbBatOt = makeBall(5, { extraType: 'no-ball', batRuns: 1, overthrowRuns: 2 });
    assert.equal(getDeliveryRuns(nbBatOt, cfg).batOverthrowAdd, 2);
    assert.equal(getDeliveryRuns(nbBatOt, cfg).bowlerRuns, 3);
    assert.equal(getDeliveryStrikeRotation(nbBatOt).shouldSwap, true);

    const nbByeOt = makeBall(6, {
      extraType: 'no-ball',
      batRuns: 0,
      noBallExtraType: 'bye',
      noBallExtraRuns: 1,
      overthrowRuns: 2,
    });
    assert.equal(getDeliveryRuns(nbByeOt, cfg).byeAdd, 3);
    assert.equal(getDeliveryRuns(nbByeOt, cfg).bowlerRuns, 0);
    assert.equal(getDeliveryStrikeRotation(nbByeOt).shouldSwap, true);
  });

  it('implements MCC Law 19.8 boundary-overthrow strike rotation using crossedBeforeThrow', () => {
    assert.equal(
      getDeliveryStrikeRotation(
        makeBall(1, { batRuns: 0, overthrowRuns: 4, overthrowIsBoundary: true, crossedBeforeThrow: false })
      ).shouldSwap,
      false
    );
    assert.equal(
      getDeliveryStrikeRotation(
        makeBall(2, { batRuns: 0, overthrowRuns: 4, overthrowIsBoundary: true, crossedBeforeThrow: true })
      ).shouldSwap,
      true
    );
    assert.equal(
      getDeliveryStrikeRotation(
        makeBall(3, { batRuns: 1, overthrowRuns: 4, overthrowIsBoundary: true, crossedBeforeThrow: false })
      ).shouldSwap,
      true
    );
    assert.equal(
      getDeliveryStrikeRotation(
        makeBall(4, { batRuns: 1, overthrowRuns: 4, overthrowIsBoundary: true, crossedBeforeThrow: true })
      ).shouldSwap,
      false
    );
  });

  it('credits normal overthrow runs to batter without adding false 4s/6s and handles end-of-over + swapStrikeBefore cleanly', () => {
    const events: DeliveryEvent[] = [
      // Swap BEFORE ball 1 so a2 faces ball 1; then ball 1 scores 1 + 4 boundary OT (not crossed on 2nd) -> swap back to a1!
      makeBall(1, {
        swapStrikeBefore: true,
        batRuns: 1,
        overthrowRuns: 4,
        overthrowIsBoundary: true,
        crossedBeforeThrow: false,
      }),
      makeBall(2, { batRuns: 0 }),
      makeBall(3, { batRuns: 0 }),
      makeBall(4, { batRuns: 0 }),
      makeBall(5, { batRuns: 0 }),
      // Legal ball 6: 0 completed, crossed before throw + 4 boundary OT -> swap after ball (a1->a2), then end-of-over swap (a2->a1)!
      makeBall(6, {
        batRuns: 0,
        overthrowRuns: 4,
        overthrowIsBoundary: true,
        crossedBeforeThrow: true,
      }),
    ];

    const inn = computeInnings(inn1Meta, events, sideA, cfg);
    assert.equal(inn.totalRuns, 9);
    const a2 = inn.battingStats.find((b) => b.playerId === 'a2')!;
    const a1 = inn.battingStats.find((b) => b.playerId === 'a1')!;
    assert.equal(a2.runs, 5);
    assert.equal(a2.fours, 0); // overthrow boundary does NOT count as a bat four
    assert.equal(a1.runs, 4);
    assert.equal(a1.fours, 0);
    assert.equal(inn.strikerId, 'a1');
    assert.equal(inn.nonStrikerId, 'a2');
  });

  it('gives run-out crossed precedence over overthrow rotation', () => {
    const events: DeliveryEvent[] = [
      makeBall(1, {
        batRuns: 1,
        overthrowRuns: 2, // odd 3, but run-out crossed=false places incoming batter at striker end
        wicket: {
          dismissalType: 'run-out',
          dismissedPlayerId: 'a1',
          crossed: false,
          nextBatterId: 'a3',
        },
      }),
    ];
    const inn = computeInnings(inn1Meta, events, sideA, cfg);
    assert.equal(inn.strikerId, 'a3');
    assert.equal(inn.nonStrikerId, 'a2');
  });
});

describe('CP1 — Penalty runs (batting and fielding recipients)', () => {
  const cfg = makeConfig({ noBallPenalty: 0 });

  it('credits batting-side penalty runs strictly to totalRuns and extras.penalties', () => {
    const events: DeliveryEvent[] = [
      makeBall(1, { batRuns: 2, penaltyRuns: 5, penaltyAwardedTo: 'batting' }),
    ];
    const inn = computeInnings(inn1Meta, events, sideA, cfg);
    assert.equal(inn.totalRuns, 7);
    assert.equal(inn.extras.penalties, 5);
    assert.equal(inn.extras.total, 5);
    assert.equal(inn.battingStats.find((b) => b.playerId === 'a1')!.runs, 2);
    assert.equal(inn.bowlingStats.find((b) => b.playerId === 'b1')!.runsConceded, 2);
    assert.equal(inn.partnerships[0].runs, 2);
    assert.equal(inn.overs[0].runs, 2);
    assert.equal(inn.overs[0].bowlerRuns, 2);
    assert.equal(inn.strikerId, 'a1'); // penalty runs never rotate strike
    assert.equal(getBadgeLabel(events[0], cfg), '2+5p');
  });

  it('credits fielding-side penalty runs to the OPPOSITE innings via getExternalFieldingPenaltyRuns', () => {
    const allDeliveries: DeliveryEvent[] = [
      makeBall(1, { inningsNumber: 1, batRuns: 4, penaltyRuns: 5, penaltyAwardedTo: 'fielding' }),
      makeBall(2, { inningsNumber: 2, batRuns: 1, penaltyRuns: 5, penaltyAwardedTo: 'fielding' }),
    ];

    const ext1 = getExternalFieldingPenaltyRuns(allDeliveries, 1);
    const ext2 = getExternalFieldingPenaltyRuns(allDeliveries, 2);
    assert.equal(ext1, 5);
    assert.equal(ext2, 5);

    const inn1 = computeInnings(inn1Meta, allDeliveries, sideA, cfg, {}, undefined, ext1);
    assert.equal(inn1.totalRuns, 9); // 4 bat + 5 fielding penalty awarded during inn 2
    assert.equal(inn1.extras.penalties, 5);
    assert.equal(inn1.battingStats.find((b) => b.playerId === 'a1')!.runs, 4);
    assert.equal(inn1.bowlingStats.find((b) => b.playerId === 'b1')!.runsConceded, 4);
    assert.equal(getBadgeLabel(allDeliveries[0], cfg), '4+5pf');

    const inn2Meta: InningsStateMeta = {
      ...inn1Meta,
      inningsNumber: 2,
      battingSideId: 't2',
      bowlingSideId: 't1',
      openerStrikerId: 'b1',
      openerNonStrikerId: 'b2',
      openingBowlerId: 'a1',
      target: inn1.totalRuns + 1,
    };
    const sideB: MatchSide = {
      id: 't2',
      name: 'Team B',
      shortCode: 'TMB',
      accentColor: '#1D4ED8',
      playerIds: ['b1', 'b2', 'b3', 'b4'],
    };
    const inn2 = computeInnings(inn2Meta, allDeliveries, sideB, cfg, {}, inn1.totalRuns + 1, ext2);
    assert.equal(inn2.totalRuns, 6); // 1 bat + 5 fielding penalty awarded during inn 1
    assert.equal(inn2.extras.penalties, 5);
  });
});
