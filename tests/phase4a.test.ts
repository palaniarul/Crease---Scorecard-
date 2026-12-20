import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInnings,
  FREE_HIT_ALLOWED_DISMISSALS,
  NON_DELIVERY_MATCH_EVENTS,
} from '../src/engine/scoring.ts';
import {
  buildWicketDeliveryPayload,
  canDismissNonStriker,
  clampWicketRuns,
  DISMISSAL_OPTIONS,
  getAvailableDismissalOptions,
  getDefaultDismissalType,
  getDeliveryDismissalDisplay,
  getOverBowlerNames,
  isDismissalSelectableOnFreeHit,
  MAX_WICKET_RUNS,
  normalizeWicketFormForDismissal,
  supportsFielderSelection,
  type WicketFormState,
} from '../src/utils/scoringUi.ts';
import type {
  DeliveryEvent,
  DismissalType,
  InningsStateMeta,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

const baseConfig: MatchConfig = {
  mode: 'team',
  oversPerInnings: 5,
  ballsPerOver: 6,
  playersPerSide: 6,
  widePenalty: 1,
  noBallPenalty: 1,
  reballWides: true,
  reballNoBalls: true,
  freeHitOnNoBall: true,
  lastManBatting: false,
  maxOversPerBowler: 2,
};

const battingSide: MatchSide = {
  id: 'side-bat',
  name: 'Batters XI',
  shortCode: 'BAT',
  accentColor: '#0E6B47',
  playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
};

const innMeta: InningsStateMeta = {
  inningsNumber: 1,
  battingSideId: 'side-bat',
  bowlingSideId: 'side-bowl',
  openerStrikerId: 'p1',
  openerNonStrikerId: 'p2',
  openingBowlerId: 'b1',
  startedAt: 1000,
};

function makeEvent(seq: number, partial: Partial<DeliveryEvent>): DeliveryEvent {
  return {
    id: `d-${seq}`,
    matchId: 'm-1',
    inningsNumber: 1,
    sequence: seq,
    timestamp: 1000 + seq * 1000,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'b1',
    batRuns: 0,
    extraRuns: 0,
    ...partial,
  };
}

describe('Phase 4A — Free-hit dismissal whitelist & default selection', () => {
  it('exposes only engine-permitted delivery dismissals and non-delivery match events on a free hit', () => {
    const allowedOnFreeHit = getAvailableDismissalOptions(true);
    const expectedAllowed: DismissalType[] = [
      'run-out',
      'obstructing-field',
      'retired-hurt',
      'retired-out',
      'timed-out',
    ];
    assert.deepEqual([...allowedOnFreeHit].sort(), [...expectedAllowed].sort());

    for (const dt of FREE_HIT_ALLOWED_DISMISSALS) {
      assert.equal(isDismissalSelectableOnFreeHit(dt, true), true);
    }
    for (const dt of NON_DELIVERY_MATCH_EVENTS) {
      assert.equal(isDismissalSelectableOnFreeHit(dt, true), true);
    }

    const disallowed: DismissalType[] = [
      'caught',
      'bowled',
      'lbw',
      'stumped',
      'caught-and-bowled',
      'hit-wicket',
    ];
    for (const dt of disallowed) {
      assert.equal(isDismissalSelectableOnFreeHit(dt, true), false);
      assert.equal(allowedOnFreeHit.includes(dt), false);
      assert.equal(isDismissalSelectableOnFreeHit(dt, false), true);
    }

    assert.deepEqual(getAvailableDismissalOptions(false), DISMISSAL_OPTIONS);
  });

  it('defaults to run-out on a free hit and caught on normal deliveries', () => {
    assert.equal(getDefaultDismissalType(true), 'run-out');
    assert.equal(getDefaultDismissalType(false), 'caught');
  });
});

describe('Phase 4A — Defensive wicket submission validation', () => {
  it('rejects disallowed delivery dismissals submitted on a free hit with a clear error message', () => {
    for (const dt of ['caught', 'bowled', 'lbw', 'stumped', 'caught-and-bowled', 'hit-wicket'] as DismissalType[]) {
      const res = buildWicketDeliveryPayload(
        {
          dismissalType: dt,
          dismissedId: 'p1',
          fielderId: 'b2',
          wicketRuns: 0,
          wicketExtraType: '',
          wicketCrossed: false,
        },
        { isFreeHit: true, strikerId: 'p1', nextBatterId: 'p3' }
      );
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.match(res.error, /Free Hit/i);
      }
    }
  });

  it('accepts permitted free-hit dismissals and non-delivery match events', () => {
    for (const dt of ['run-out', 'obstructing-field', 'retired-hurt', 'retired-out', 'timed-out'] as DismissalType[]) {
      const res = buildWicketDeliveryPayload(
        {
          dismissalType: dt,
          dismissedId: 'p1',
          fielderId: 'b2',
          wicketRuns: dt === 'run-out' ? 1 : 0,
          wicketExtraType: '',
          wicketCrossed: dt === 'run-out',
        },
        { isFreeHit: true, strikerId: 'p1', nextBatterId: 'p3' }
      );
      assert.equal(res.ok, true);
    }
  });

  it('rejects empty dismissedId and rejects non-striker on striker-only dismissals', () => {
    const missing = buildWicketDeliveryPayload(
      {
        dismissalType: 'caught',
        dismissedId: '',
        fielderId: 'b2',
        wicketRuns: 0,
        wicketExtraType: '',
        wicketCrossed: false,
      },
      { isFreeHit: false, strikerId: 'p1' }
    );
    assert.equal(missing.ok, false);

    const nonStrikerCaught = buildWicketDeliveryPayload(
      {
        dismissalType: 'caught',
        dismissedId: 'p2',
        fielderId: 'b2',
        wicketRuns: 0,
        wicketExtraType: '',
        wicketCrossed: false,
      },
      { isFreeHit: false, strikerId: 'p1' }
    );
    assert.equal(nonStrikerCaught.ok, false);
    if (!nonStrikerCaught.ok) {
      assert.match(nonStrikerCaught.error, /on strike/i);
    }
  });

  it('preserves existing run-out extra mappings including no-ball batter runs and wide/bye/leg-bye extras', () => {
    const nb = buildWicketDeliveryPayload(
      {
        dismissalType: 'run-out',
        dismissedId: 'p2',
        fielderId: 'b2',
        wicketRuns: 2,
        wicketExtraType: 'no-ball',
        wicketCrossed: true,
      },
      { isFreeHit: true, strikerId: 'p1', nextBatterId: 'p3' }
    );
    assert.equal(nb.ok, true);
    if (nb.ok) {
      assert.equal(nb.payload.batRuns, 2);
      assert.equal(nb.payload.extraType, 'no-ball');
      assert.equal(nb.payload.extraRuns, 0);
      assert.equal(nb.payload.wicket.crossed, true);
    }

    for (const extra of ['wide', 'bye', 'leg-bye'] as const) {
      const res = buildWicketDeliveryPayload(
        {
          dismissalType: 'run-out',
          dismissedId: 'p1',
          fielderId: 'b2',
          wicketRuns: 1,
          wicketExtraType: extra,
          wicketCrossed: false,
        },
        { isFreeHit: true, strikerId: 'p1', nextBatterId: 'p3' }
      );
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.payload.batRuns, 0);
        assert.equal(res.payload.extraType, extra);
        assert.equal(res.payload.extraRuns, 1);
      }
    }
  });
});

describe('Phase 4A — Stale run-out fields, numeric clamping, and striker-only rules', () => {
  it('clears stale run-out fields, unsupported fielder, and resets dismissed batter when switching dismissal types', () => {
    const runOutForm: WicketFormState = {
      dismissalType: 'run-out',
      dismissedId: 'p2',
      fielderId: 'b2',
      wicketRuns: 2,
      wicketExtraType: 'wide',
      wicketCrossed: true,
    };

    const switchedToCaught = normalizeWicketFormForDismissal(runOutForm, 'caught', 'p1');
    assert.equal(switchedToCaught.dismissalType, 'caught');
    assert.equal(switchedToCaught.dismissedId, 'p1');
    assert.equal(switchedToCaught.fielderId, 'b2'); // caught supports fielder
    assert.equal(switchedToCaught.wicketRuns, 0);
    assert.equal(switchedToCaught.wicketExtraType, '');
    assert.equal(switchedToCaught.wicketCrossed, false);

    const switchedToBowled = normalizeWicketFormForDismissal(runOutForm, 'bowled', 'p1');
    assert.equal(switchedToBowled.dismissedId, 'p1');
    assert.equal(switchedToBowled.fielderId, ''); // bowled has no fielder
    assert.equal(switchedToBowled.wicketRuns, 0);
    assert.equal(switchedToBowled.wicketExtraType, '');
    assert.equal(switchedToBowled.wicketCrossed, false);

    const switchedToRetiredHurt = normalizeWicketFormForDismissal(runOutForm, 'retired-hurt', 'p1');
    assert.equal(switchedToRetiredHurt.dismissedId, 'p2'); // non-striker allowed
    assert.equal(switchedToRetiredHurt.fielderId, '');
    assert.equal(switchedToRetiredHurt.wicketRuns, 0);
    assert.equal(switchedToRetiredHurt.wicketExtraType, '');
    assert.equal(switchedToRetiredHurt.wicketCrossed, false);
  });

  it('guards non-striker selection and fielder support accurately', () => {
    assert.equal(canDismissNonStriker('run-out'), true);
    assert.equal(canDismissNonStriker('obstructing-field'), true);
    assert.equal(canDismissNonStriker('retired-hurt'), true);
    assert.equal(canDismissNonStriker('retired-out'), true);
    assert.equal(canDismissNonStriker('timed-out'), true);

    assert.equal(canDismissNonStriker('caught'), false);
    assert.equal(canDismissNonStriker('bowled'), false);
    assert.equal(canDismissNonStriker('lbw'), false);
    assert.equal(canDismissNonStriker('stumped'), false);
    assert.equal(canDismissNonStriker('caught-and-bowled'), false);
    assert.equal(canDismissNonStriker('hit-wicket'), false);

    assert.equal(supportsFielderSelection('caught'), true);
    assert.equal(supportsFielderSelection('stumped'), true);
    assert.equal(supportsFielderSelection('run-out'), true);
    assert.equal(supportsFielderSelection('bowled'), false);
    assert.equal(supportsFielderSelection('obstructing-field'), false);
  });

  it('clamps negative, decimal, non-finite, and oversized wicketRuns values', () => {
    assert.equal(clampWicketRuns(-3), 0);
    assert.equal(clampWicketRuns('-1.9'), 0);
    assert.equal(clampWicketRuns(2.9), 2);
    assert.equal(clampWicketRuns('3.7'), 3);
    assert.equal(clampWicketRuns(99), MAX_WICKET_RUNS);
    assert.equal(clampWicketRuns(''), 0);
    assert.equal(clampWicketRuns(Number.NaN), 0);
    assert.equal(clampWicketRuns(Number.POSITIVE_INFINITY), 0);

    // Explicit rejection inside buildWicketDeliveryPayload for invalid fractional wicketRuns
    const invalidRes = buildWicketDeliveryPayload(
      {
        dismissalType: 'run-out',
        dismissedId: 'p1',
        fielderId: '',
        wicketRuns: 2.8,
        wicketExtraType: '',
        wicketCrossed: false,
      },
      { isFreeHit: false, strikerId: 'p1' }
    );
    assert.equal(invalidRes.ok, false);
    if (!invalidRes.ok) {
      assert.match(invalidRes.error, /whole number/i);
    }

    // Non-run-out submission zeroes leaked run-out fields even if called directly
    const leaked = buildWicketDeliveryPayload(
      {
        dismissalType: 'caught',
        dismissedId: 'p1',
        fielderId: 'b2',
        wicketRuns: 3,
        wicketExtraType: 'wide',
        wicketCrossed: true,
      },
      { isFreeHit: false, strikerId: 'p1' }
    );
    assert.equal(leaked.ok, true);
    if (leaked.ok) {
      assert.equal(leaked.payload.batRuns, 0);
      assert.equal(leaked.payload.extraType, undefined);
      assert.equal(leaked.payload.extraRuns, 0);
      assert.equal(leaked.payload.wicket.crossed, undefined);
    }
  });
});

describe('Phase 4A — Free-hit persistence and disallowed dismissal display', () => {
  it('persists free-hit state across wides, no-balls, and retired-hurt until a valid delivery completes', () => {
    const events: DeliveryEvent[] = [
      makeEvent(1, { extraType: 'no-ball', extraRuns: 0 }),
      makeEvent(2, { extraType: 'wide', extraRuns: 0 }),
      makeEvent(3, { extraType: 'no-ball', batRuns: 4, extraRuns: 0 }),
      makeEvent(4, {
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p1', nextBatterId: 'p3' },
      }),
    ];
    const duringFreeHit = computeInnings(innMeta, events, battingSide, baseConfig);
    assert.equal(duringFreeHit.nextBallIsFreeHit, true);

    const afterLegal = computeInnings(
      innMeta,
      [
        ...events,
        makeEvent(5, {
          strikerId: 'p3',
          wicket: { dismissalType: 'run-out', dismissedPlayerId: 'p3', nextBatterId: 'p4' },
        }),
      ],
      battingSide,
      baseConfig
    );
    assert.equal(afterLegal.nextBallIsFreeHit, false);
    assert.equal(afterLegal.wickets, 1);
  });

  it('suppresses active dismissal labels for historical disallowed free-hit dismissals while preserving valid ones', () => {
    const events: DeliveryEvent[] = [
      makeEvent(1, { extraType: 'no-ball' }),
      makeEvent(2, {
        wicket: { dismissalType: 'caught', dismissedPlayerId: 'p1', fielderId: 'b2' },
      }),
      makeEvent(3, { extraType: 'no-ball' }),
      makeEvent(4, {
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p1', nextBatterId: 'p3' },
      }),
      makeEvent(5, {
        strikerId: 'p3',
        wicket: { dismissalType: 'run-out', dismissedPlayerId: 'p3', fielderId: 'b2', nextBatterId: 'p4' },
      }),
    ];

    const computed = computeInnings(innMeta, events, battingSide, baseConfig);
    assert.equal(computed.wickets, 1);

    const disallowedDisplay = getDeliveryDismissalDisplay(computed.deliveries[1]);
    assert.equal(disallowedDisplay.showActive, false);
    assert.equal(disallowedDisplay.isDisallowedFreeHit, true);
    assert.match(disallowedDisplay.label || '', /not out/i);
    assert.match(disallowedDisplay.label || '', /Free Hit/i);

    const retiredDisplay = getDeliveryDismissalDisplay(computed.deliveries[3]);
    assert.equal(retiredDisplay.showActive, true);
    assert.equal(retiredDisplay.isDisallowedFreeHit, false);
    assert.equal(retiredDisplay.label, 'Retired Hurt');

    const runOutDisplay = getDeliveryDismissalDisplay(computed.deliveries[4]);
    assert.equal(runOutDisplay.showActive, true);
    assert.equal(runOutDisplay.isDisallowedFreeHit, false);
    assert.equal(runOutDisplay.label, 'Run Out');

    const plainBallDisplay = getDeliveryDismissalDisplay(computed.deliveries[0]);
    assert.equal(plainBallDisplay.showActive, false);
    assert.equal(plainBallDisplay.label, null);
  });
});

describe('Phase 4A — Shared-over bowler summary display', () => {
  it('displays all unique bowlers in bowlerIds and falls back to bowlerId for legacy records', () => {
    const names = new Map<string, string>([
      ['b1', 'A. Sharma'],
      ['b2', 'R. Khan'],
      ['b3', 'A. Sharma'], // duplicate display name guard
    ]);
    const resolve = (id: string) => names.get(id) || 'Bowler';

    assert.equal(
      getOverBowlerNames({ bowlerId: 'b1', bowlerIds: ['b1', 'b2'] }, resolve),
      'A. Sharma / R. Khan'
    );
    assert.equal(
      getOverBowlerNames({ bowlerId: 'b1', bowlerIds: ['b1', 'b1', 'b2', 'b3'] }, resolve),
      'A. Sharma / R. Khan'
    );
    assert.equal(
      getOverBowlerNames({ bowlerId: 'b2', bowlerIds: undefined }, resolve),
      'R. Khan'
    );
    assert.equal(
      getOverBowlerNames({ bowlerId: '', bowlerIds: [] }, resolve),
      'Bowler'
    );
  });
});
