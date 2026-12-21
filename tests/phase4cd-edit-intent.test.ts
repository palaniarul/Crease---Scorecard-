import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInnings,
  reconstructInningsDeliveries,
} from '../src/engine/scoring.ts';
import {
  applyEditExtraTypeChange,
  buildRecordedDeliveryEvent,
  createDefaultMatchRulesConfig,
  normalizeEditedDelivery,
  stripDerivedDeliveryFields,
} from '../src/utils/scoringUi.ts';
import type {
  DeliveryEvent,
  InningsStateMeta,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    ...createDefaultMatchRulesConfig('team'),
    oversPerInnings: 2,
    ballsPerOver: 6,
    playersPerSide: 6,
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

describe('CP5 — buildRecordedDeliveryEvent intent persistence', () => {
  it('omits swap and manual intent flags on a normal delivery', () => {
    const event = buildRecordedDeliveryEvent({
      id: 'd1',
      matchId: 'm1',
      inningsNumber: 1,
      sequence: 1,
      timestamp: 1001,
      effStrikerId: 'a1',
      effNonStrikerId: 'a2',
      effBowlerId: 'b1',
      isSwapped: false,
      manualBowler: false,
      batRuns: 2,
      extraRuns: 0,
    });

    assert.equal(event.strikerId, 'a1');
    assert.equal(event.nonStrikerId, 'a2');
    assert.equal(event.bowlerId, 'b1');
    assert.equal(event.swapStrikeBefore, undefined);
    assert.equal(event.manualBowler, undefined);
    assert.equal(event.manualIncomingBatterId, undefined);
    assert.equal(event.manualIncomingBatterEnd, undefined);
  });

  it('stores pre-swap ends with swapStrikeBefore: true and replays without double-swapping', () => {
    const cfg = makeConfig();
    const ball1 = buildRecordedDeliveryEvent({
      id: 'd1',
      matchId: 'm1',
      inningsNumber: 1,
      sequence: 1,
      timestamp: 1001,
      // UI had swapped ends so a2 is effective striker facing ball 1
      effStrikerId: 'a2',
      effNonStrikerId: 'a1',
      effBowlerId: 'b1',
      isSwapped: true,
      manualBowler: false,
      batRuns: 4,
      extraRuns: 0,
    });

    assert.equal(ball1.strikerId, 'a1');
    assert.equal(ball1.nonStrikerId, 'a2');
    assert.equal(ball1.swapStrikeBefore, true);

    const inn = computeInnings(inn1Meta, [ball1], sideA, cfg);
    const a1Stats = inn.battingStats.find((b) => b.playerId === 'a1')!;
    const a2Stats = inn.battingStats.find((b) => b.playerId === 'a2')!;
    assert.equal(a2Stats.runs, 4);
    assert.equal(a2Stats.balls, 1);
    assert.equal(a1Stats.runs, 0);
    assert.equal(a1Stats.balls, 0);
    assert.equal(inn.strikerId, 'a2');
    assert.equal(inn.nonStrikerId, 'a1');
  });

  it('persists manualBowler and manualIncomingBatter intent flags cleanly', () => {
    const event = buildRecordedDeliveryEvent({
      id: 'd2',
      matchId: 'm1',
      inningsNumber: 1,
      sequence: 2,
      timestamp: 1002,
      effStrikerId: 'a3',
      effNonStrikerId: 'a2',
      effBowlerId: 'b2',
      isSwapped: false,
      manualBowler: true,
      manualIncomingBatterId: 'a3',
      manualIncomingBatterEnd: 'striker',
      batRuns: 1,
      extraRuns: 0,
    });

    assert.equal(event.manualBowler, true);
    assert.equal(event.manualIncomingBatterId, 'a3');
    assert.equal(event.manualIncomingBatterEnd, 'striker');
  });
});

describe('CP5 — stripDerivedDeliveryFields and normalizeEditedDelivery', () => {
  it('strips derived isFreeHit and removes zero/empty optional fields', () => {
    const stripped = stripDerivedDeliveryFields(
      makeBall(1, {
        isFreeHit: true,
        extraType: undefined,
        noBallExtraType: 'bye',
        noBallExtraRuns: 0,
        overthrowRuns: 0,
        overthrowIsBoundary: true,
        crossedBeforeThrow: true,
        penaltyRuns: 0,
        penaltyAwardedTo: 'batting',
        swapStrikeBefore: false,
        manualBowler: false,
        manualIncomingBatterId: '',
        manualIncomingBatterEnd: 'striker',
      })
    );

    assert.equal('isFreeHit' in stripped, false);
    assert.equal('extraType' in stripped, false);
    assert.equal('noBallExtraType' in stripped, false);
    assert.equal('noBallExtraRuns' in stripped, false);
    assert.equal('overthrowRuns' in stripped, false);
    assert.equal('overthrowIsBoundary' in stripped, false);
    assert.equal('crossedBeforeThrow' in stripped, false);
    assert.equal('penaltyRuns' in stripped, false);
    assert.equal('penaltyAwardedTo' in stripped, false);
    assert.equal('swapStrikeBefore' in stripped, false);
    assert.equal('manualBowler' in stripped, false);
    assert.equal('manualIncomingBatterId' in stripped, false);
    assert.equal('manualIncomingBatterEnd' in stripped, false);
  });

  it('accepts valid MCC Law 19.8 boundary overthrow and fielding penalty runs', () => {
    const res = normalizeEditedDelivery(
      makeBall(1, {
        batRuns: 1,
        overthrowRuns: 4,
        overthrowIsBoundary: true,
        crossedBeforeThrow: true,
        penaltyRuns: 5,
        penaltyAwardedTo: 'fielding',
      })
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.event.overthrowRuns, 4);
      assert.equal(res.event.overthrowIsBoundary, true);
      assert.equal(res.event.crossedBeforeThrow, true);
      assert.equal(res.event.penaltyRuns, 5);
      assert.equal(res.event.penaltyAwardedTo, 'fielding');
    }
  });

  it('rejects combined no-ball bat runs and bye/leg-bye runs', () => {
    const res = normalizeEditedDelivery(
      makeBall(1, {
        extraType: 'no-ball',
        batRuns: 2,
        noBallExtraType: 'bye',
        noBallExtraRuns: 1,
      })
    );

    assert.equal(res.ok, false);
  });

  it('rejects penalty runs without a recipient side', () => {
    const res = normalizeEditedDelivery(
      makeBall(1, {
        penaltyRuns: 5,
        penaltyAwardedTo: undefined,
      })
    );

    assert.equal(res.ok, false);
  });

  it('enforces MatchConfig rules for extras, overthrows, penalties, and dismissals', () => {
    const restricted = makeConfig({
      allowByes: false,
      allowOverthrows: false,
      allowPenaltyRuns: false,
      allowedDismissals: {
        bowled: true,
        caught: true,
        lbw: false,
        'run-out': true,
        stumped: true,
        'hit-wicket': true,
        'obstructing-field': true,
        'timed-out': true,
      },
    });

    assert.equal(
      normalizeEditedDelivery(makeBall(1, { extraType: 'bye', extraRuns: 1 }), restricted).ok,
      false
    );
    assert.equal(
      normalizeEditedDelivery(makeBall(1, { overthrowRuns: 2 }), restricted).ok,
      false
    );
    assert.equal(
      normalizeEditedDelivery(
        makeBall(1, { penaltyRuns: 5, penaltyAwardedTo: 'batting' }),
        restricted
      ).ok,
      false
    );
    assert.equal(
      normalizeEditedDelivery(
        makeBall(1, {
          wicket: { dismissalType: 'lbw', dismissedPlayerId: 'a1' },
        }),
        restricted
      ).ok,
      false
    );
  });

  it('rejects non-striker dismissal on striker-only dismissal types', () => {
    const res = normalizeEditedDelivery(
      makeBall(1, {
        strikerId: 'a1',
        nonStrikerId: 'a2',
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a2' },
      })
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /batter on strike/i);
    }
  });
});

describe('CP5 — applyEditExtraTypeChange', () => {
  it('clears noBallExtraType and noBallExtraRuns when leaving no-ball', () => {
    const start = makeBall(1, {
      extraType: 'no-ball',
      noBallExtraType: 'leg-bye',
      noBallExtraRuns: 2,
      extraRuns: 0,
    });

    const cleared = applyEditExtraTypeChange(start, undefined);
    assert.equal(cleared.extraType, undefined);
    assert.equal(cleared.extraRuns, 0);
    assert.equal(cleared.noBallExtraType, undefined);
    assert.equal(cleared.noBallExtraRuns, undefined);

    const toWide = applyEditExtraTypeChange(start, 'wide');
    assert.equal(toWide.extraType, 'wide');
    assert.equal(toWide.batRuns, 0);
    assert.equal(toWide.noBallExtraType, undefined);
    assert.equal(toWide.noBallExtraRuns, undefined);

    const toBye = applyEditExtraTypeChange(start, 'bye');
    assert.equal(toBye.extraType, 'bye');
    assert.equal(toBye.batRuns, 0);
    assert.equal(toBye.extraRuns, 1);
    assert.equal(toBye.noBallExtraType, undefined);
    assert.equal(toBye.noBallExtraRuns, undefined);
  });
});

describe('CP5 — End-to-end reconstruction preserving explicit intent flags', () => {
  it('preserves swapStrikeBefore and manualBowler across subsequent balls when editing an earlier delivery', () => {
    const cfg = makeConfig();
    const initial: DeliveryEvent[] = [
      makeBall(1, { batRuns: 2 }), // even runs -> a1 stays on strike
      buildRecordedDeliveryEvent({
        id: 'd2',
        matchId: 'm1',
        inningsNumber: 1,
        sequence: 2,
        timestamp: 1002,
        effStrikerId: 'a2',
        effNonStrikerId: 'a1',
        effBowlerId: 'b2',
        isSwapped: true,
        manualBowler: true,
        batRuns: 4,
        extraRuns: 0,
      }),
    ];

    // Edit ball 1 from 2 runs to 1 run (now natural rotation already puts a2 on strike).
    const candidate = initial.map((d) => (d.id === 'd1' ? { ...d, batRuns: 1 } : d));
    const result = reconstructInningsDeliveries(
      inn1Meta,
      initial,
      candidate,
      sideA,
      cfg,
      {
        editedSequence: 1,
        explicitlyEditedIds: new Set(['d1']),
      }
    );

    const d2 = result.events.find((e) => e.id === 'd2')!;
    assert.equal(d2.swapStrikeBefore, true);
    assert.equal(d2.manualBowler, true);
    assert.equal(d2.bowlerId, 'b2');
    // Because ball 1 now rotated strike to a2, pre-swap stored striker on d2 follows reconstructed crease state
    // and swapStrikeBefore flips them cleanly on replay.
    assert.equal(d2.strikerId, 'a2');
    assert.equal(d2.nonStrikerId, 'a1');
    assert.equal(result.computed.totalRuns, 5);
    assert.equal(
      result.issues.filter((i) => i.severity === 'error').length,
      0
    );
  });
});
