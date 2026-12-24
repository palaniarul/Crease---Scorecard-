import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampInt,
  formatRouteHash,
  parseRouteFromHash,
  parseStoredRoute,
  resolveInitialRoute,
  serializeStoredRoute,
} from '../src/utils/recovery.ts';
import {
  clearStorageIssue,
  getDatabaseErrorMessage,
  subscribeStorageIssue,
  type StorageIssue,
} from '../src/db/database.ts';
import {
  createHistoryMarker,
  isSameRoute,
  planInitialHistory,
  planRouteHistory,
  readHistoryMarker,
} from '../src/utils/navigation.ts';

describe('clampInt', () => {
  it('returns valid integer values within bounds', () => {
    assert.equal(clampInt(10, 1, 99, 20), 10);
    assert.equal(clampInt(1, 1, 12, 6), 1);
    assert.equal(clampInt(12, 1, 12, 6), 12);
  });

  it('floors decimal numbers before clamping', () => {
    assert.equal(clampInt(6.9, 1, 12, 6), 6);
    assert.equal(clampInt(19.99, 1, 99, 20), 19);
    assert.equal(clampInt(0.9, 1, 12, 6), 1);
  });

  it('clamps below min and above max', () => {
    assert.equal(clampInt(-5, 1, 99, 20), 1);
    assert.equal(clampInt(0, 1, 12, 6), 1);
    assert.equal(clampInt(150, 1, 99, 20), 99);
    assert.equal(clampInt(25, 1, 12, 6), 12);
  });

  it('returns fallback for NaN and non-finite numbers', () => {
    assert.equal(clampInt(Number.NaN, 1, 99, 20), 20);
    assert.equal(clampInt(Number.POSITIVE_INFINITY, 1, 12, 6), 6);
    assert.equal(clampInt(Number.NEGATIVE_INFINITY, 1, 12, 6), 6);
  });
});

describe('Route hash formatting and parsing', () => {
  it('formats simple and match routes accurately', () => {
    assert.equal(formatRouteHash('dashboard', null), '#/');
    assert.equal(formatRouteHash('dashboard', 'match-1'), '#/');
    assert.equal(formatRouteHash('players', null), '#/players');
    assert.equal(formatRouteHash('new-match', null), '#/new-match');
    assert.equal(formatRouteHash('live', 'match-42'), '#/live/match-42');
    assert.equal(formatRouteHash('scorecard', 'match 1/a'), '#/scorecard/match%201%2Fa');
    assert.equal(formatRouteHash('live', null), '#/live');
  });

  it('parses valid simple and match hashes', () => {
    assert.deepEqual(parseRouteFromHash('#/players'), { view: 'players', matchId: null });
    assert.deepEqual(parseRouteFromHash('#/teams'), { view: 'teams', matchId: null });
    assert.deepEqual(parseRouteFromHash('#/stats'), { view: 'stats', matchId: null });
    assert.deepEqual(parseRouteFromHash('#/data'), { view: 'data', matchId: null });
    assert.deepEqual(parseRouteFromHash('#/new-match'), { view: 'new-match', matchId: null });
    assert.deepEqual(parseRouteFromHash('#/live/match-42'), { view: 'live', matchId: 'match-42' });
    assert.deepEqual(parseRouteFromHash('#/scorecard/match%201%2Fa'), {
      view: 'scorecard',
      matchId: 'match 1/a',
    });
  });

  it('returns null for empty, root, unknown, missing-id, or malformed hashes', () => {
    assert.equal(parseRouteFromHash(''), null);
    assert.equal(parseRouteFromHash('#'), null);
    assert.equal(parseRouteFromHash('#/'), null);
    assert.equal(parseRouteFromHash('#/unknown'), null);
    assert.equal(parseRouteFromHash('#/live'), null);
    assert.equal(parseRouteFromHash('#/live/'), null);
    assert.equal(parseRouteFromHash('#/scorecard'), null);
    assert.equal(parseRouteFromHash('#/live/%E0%A4%A'), null);
  });
});

describe('Stored route serialization and parsing', () => {
  it('round-trips valid simple and match routes', () => {
    assert.deepEqual(parseStoredRoute(serializeStoredRoute('players', null)), {
      view: 'players',
      matchId: null,
    });
    assert.deepEqual(parseStoredRoute(serializeStoredRoute('live', 'm-123')), {
      view: 'live',
      matchId: 'm-123',
    });
    assert.deepEqual(parseStoredRoute(serializeStoredRoute('scorecard', 'm-456')), {
      view: 'scorecard',
      matchId: 'm-456',
    });
  });

  it('normalizes match views without matchId to dashboard when serialized', () => {
    assert.deepEqual(parseStoredRoute(serializeStoredRoute('live', null)), {
      view: 'dashboard',
      matchId: null,
    });
  });

  it('rejects null, corrupt JSON, wrong shapes, and empty matchIds', () => {
    assert.equal(parseStoredRoute(null), null);
    assert.equal(parseStoredRoute('{not valid json'), null);
    assert.equal(parseStoredRoute('null'), null);
    assert.equal(parseStoredRoute('[]'), null);
    assert.equal(parseStoredRoute(JSON.stringify({ view: 'unknown' })), null);
    assert.equal(parseStoredRoute(JSON.stringify({ view: 'live', matchId: '' })), null);
    assert.equal(parseStoredRoute(JSON.stringify({ view: 'live', matchId: '   ' })), null);
    assert.equal(parseStoredRoute(JSON.stringify({ view: 'scorecard' })), null);
  });
});

describe('resolveInitialRoute', () => {
  it('prioritizes valid hash over stored route', () => {
    const stored = serializeStoredRoute('live', 'stored-match');
    assert.deepEqual(resolveInitialRoute('#/scorecard/hash-match', stored), {
      view: 'scorecard',
      matchId: 'hash-match',
    });
  });

  it('respects explicit #/ root hash over stored route', () => {
    const stored = serializeStoredRoute('live', 'stored-match');
    assert.deepEqual(resolveInitialRoute('#/', stored), {
      view: 'dashboard',
      matchId: null,
    });
  });

  it('falls back to localStorage when hash is empty', () => {
    const stored = serializeStoredRoute('live', 'stored-match');
    assert.deepEqual(resolveInitialRoute('', stored), {
      view: 'live',
      matchId: 'stored-match',
    });
  });

  it('defaults to dashboard when both hash and stored route are absent or invalid', () => {
    assert.deepEqual(resolveInitialRoute('', null), { view: 'dashboard', matchId: null });
    assert.deepEqual(resolveInitialRoute('#/unknown', '{bad-json'), {
      view: 'dashboard',
      matchId: null,
    });
  });
});

describe('Database error messaging and storage issue subscriptions', () => {
  it('maps known IndexedDB/Dexie error names to clear user messages', () => {
    assert.match(
      getDatabaseErrorMessage({ name: 'QuotaExceededError' }),
      /storage is full/i
    );
    assert.match(
      getDatabaseErrorMessage({ name: 'VersionError' }),
      /newer database version/i
    );
    assert.match(
      getDatabaseErrorMessage({ name: 'DatabaseClosedError' }),
      /database was closed/i
    );
    assert.match(
      getDatabaseErrorMessage({ name: 'InvalidStateError' }),
      /database was closed/i
    );
    assert.match(
      getDatabaseErrorMessage({ name: 'OpenFailedError' }),
      /could not be opened/i
    );
  });

  it('returns fallback for unknown error values', () => {
    assert.equal(getDatabaseErrorMessage(new Error('boom'), 'Fallback msg'), 'Fallback msg');
    assert.equal(getDatabaseErrorMessage(null, 'Custom fallback'), 'Custom fallback');
  });

  it('delivers initial null storage issue, handles clear, and unsubscribes cleanly', () => {
    const received: Array<StorageIssue | null> = [];
    const unsubscribe = subscribeStorageIssue((issue) => {
      received.push(issue);
    });

    assert.deepEqual(received, [null]);
    clearStorageIssue();
    assert.deepEqual(received, [null, null]);

    unsubscribe();
    clearStorageIssue();
    assert.equal(received.length, 2);
  });
});

describe('Android Back & browser history navigation helpers', () => {
  it('seeds a #/ Dashboard base entry on cold start into a recovered or deep-linked non-dashboard route', () => {
    const plan = planInitialHistory({ view: 'live', matchId: 'm_1' }, '', null);
    assert.deepEqual(plan, {
      type: 'seed-and-push',
      baseHash: '#/',
      baseState: createHistoryMarker('dashboard', null, false),
      hash: '#/live/m_1',
      state: createHistoryMarker('live', 'm_1', true),
    });

    const deepLinkPlan = planInitialHistory(
      { view: 'scorecard', matchId: 'm 2' },
      '#/scorecard/m%202',
      null
    );
    assert.equal(deepLinkPlan.type, 'seed-and-push');
    if (deepLinkPlan.type === 'seed-and-push') {
      assert.equal(deepLinkPlan.baseHash, '#/');
      assert.equal(deepLinkPlan.hash, '#/scorecard/m%202');
      assert.equal(deepLinkPlan.state.hasDashboardBase, true);
    }
  });

  it('does not re-seed or duplicate history when reloading an already-seeded route', () => {
    const existing = createHistoryMarker('live', 'm_1', true);
    const reloadPlan = planInitialHistory({ view: 'live', matchId: 'm_1' }, '#/live/m_1', existing);
    assert.deepEqual(reloadPlan, { type: 'none' });

    const dashExisting = createHistoryMarker('dashboard', null, false);
    const dashReload = planInitialHistory({ view: 'dashboard', matchId: null }, '#/', dashExisting);
    assert.deepEqual(dashReload, { type: 'none' });

    const coldDash = planInitialHistory({ view: 'dashboard', matchId: null }, '', null);
    assert.equal(coldDash.type, 'replace');
  });

  it('pushes from Dashboard, replaces across sub-views and on match creation, and pops back to Dashboard cleanly', () => {
    const dashMarker = createHistoryMarker('dashboard', null, false);
    const liveMarker = createHistoryMarker('live', 'm_1', true);
    const setupMarker = createHistoryMarker('new-match', null, true);

    // Dashboard -> Live Scoring pushes #/live/m_1
    const dashToLive = planRouteHistory(
      { view: 'dashboard', matchId: null },
      { view: 'live', matchId: 'm_1' },
      'forward',
      dashMarker
    );
    assert.deepEqual(dashToLive, {
      type: 'push',
      hash: '#/live/m_1',
      state: liveMarker,
    });

    // New Match -> Start Live Scoring replaces #/new-match so Back lands on Dashboard
    const setupToLive = planRouteHistory(
      { view: 'new-match', matchId: null },
      { view: 'live', matchId: 'm_1' },
      'replace',
      setupMarker
    );
    assert.deepEqual(setupToLive, {
      type: 'replace',
      hash: '#/live/m_1',
      state: liveMarker,
    });

    // Live Scoring -> Scorecard replaces so Back goes cleanly to Dashboard without loops
    const liveToScorecard = planRouteHistory(
      { view: 'live', matchId: 'm_1' },
      { view: 'scorecard', matchId: 'm_1' },
      'forward',
      liveMarker
    );
    assert.equal(liveToScorecard.type, 'replace');

    // Tab switching Players -> Teams replaces so Back returns straight to Dashboard
    const playersToTeams = planRouteHistory(
      { view: 'players', matchId: null },
      { view: 'teams', matchId: null },
      'forward',
      createHistoryMarker('players', null, true)
    );
    assert.equal(playersToTeams.type, 'replace');

    // In-app Back from Live Scoring pops the pushed entry instead of stacking another #/
    const inAppBack = planRouteHistory(
      { view: 'live', matchId: 'm_1' },
      { view: 'dashboard', matchId: null },
      'back-to-dashboard',
      liveMarker
    );
    assert.deepEqual(inAppBack, { type: 'back' });

    // Without a verified Dashboard base marker, fall back to replace('#/')
    const unseededBack = planRouteHistory(
      { view: 'live', matchId: 'm_1' },
      { view: 'dashboard', matchId: null },
      'back-to-dashboard',
      null
    );
    assert.deepEqual(unseededBack, {
      type: 'replace',
      hash: '#/',
      state: dashMarker,
    });

    // Same-route navigation is a no-op
    assert.deepEqual(
      planRouteHistory(
        { view: 'live', matchId: 'm_1' },
        { view: 'live', matchId: 'm_1' },
        'forward',
        liveMarker
      ),
      { type: 'none' }
    );
    assert.equal(isSameRoute({ view: 'live', matchId: 'm_1' }, { view: 'live', matchId: 'm_1' }), true);
    assert.equal(readHistoryMarker({ foo: 'bar' }), null);
  });

  it('simulates full Android Back flows: Dashboard -> Live -> Back -> Dashboard, and Cold Reopen -> Live -> Back -> Dashboard', () => {
    const stack: Array<{ hash: string; state: unknown }> = [{ hash: '', state: null }];
    let idx = 0;

    const apply = (plan: ReturnType<typeof planInitialHistory>) => {
      if (plan.type === 'replace') {
        stack[idx] = { hash: plan.hash, state: plan.state };
      } else if (plan.type === 'push') {
        stack.splice(idx + 1);
        stack.push({ hash: plan.hash, state: plan.state });
        idx = stack.length - 1;
      } else if (plan.type === 'seed-and-push') {
        stack[idx] = { hash: plan.baseHash, state: plan.baseState };
        stack.splice(idx + 1);
        stack.push({ hash: plan.hash, state: plan.state });
        idx = stack.length - 1;
      } else if (plan.type === 'back' && idx > 0) {
        idx -= 1;
      }
    };

    // Cold reopen straight into active match m_99
    apply(planInitialHistory({ view: 'live', matchId: 'm_99' }, '', null));
    assert.equal(stack.length, 2);
    assert.equal(idx, 1);
    assert.equal(stack[0].hash, '#/');
    assert.equal(stack[1].hash, '#/live/m_99');

    // System Back pops to Dashboard (#/), leaving stack at index 0 so next Back exits app
    idx -= 1;
    assert.equal(stack[idx].hash, '#/');
    assert.equal(idx, 0);

    // Enter Live Scoring again from Dashboard, then tap in-app Back -> pops back to index 0
    apply(
      planRouteHistory(
        { view: 'dashboard', matchId: null },
        { view: 'live', matchId: 'm_99' },
        'forward',
        stack[idx].state
      )
    );
    assert.equal(stack.length, 2);
    assert.equal(idx, 1);

    apply(
      planRouteHistory(
        { view: 'live', matchId: 'm_99' },
        { view: 'dashboard', matchId: null },
        'back-to-dashboard',
        stack[idx].state
      )
    );
    assert.equal(stack[idx].hash, '#/');
    assert.equal(idx, 0);
  });
});

