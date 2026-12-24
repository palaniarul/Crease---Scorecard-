import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INSTALL_GUIDE_DISMISSED_KEY,
  STANDALONE_MEDIA_QUERY,
  getStandaloneState,
  hasActiveMatches,
  isPwaDevEnabled,
  readInstallGuideDismissed,
  requestPersistentStorageOnce,
  resetPersistentStorageAttemptForTests,
  shouldRegisterServiceWorker,
  shouldRequireActiveMatchConfirm,
  subscribeStandaloneChange,
  writeInstallGuideDismissed,
  type MediaQueryListLike,
  type StorageLike,
} from '../src/utils/pwa';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe('Phase 6 — B7.1 service-worker update safety & dev gating', () => {
  it('disables dev SW registration by default and enables only when VITE_PWA_DEV === "true"', () => {
    assert.equal(isPwaDevEnabled(undefined), false);
    assert.equal(isPwaDevEnabled(''), false);
    assert.equal(isPwaDevEnabled('false'), false);
    assert.equal(isPwaDevEnabled('1'), false);
    assert.equal(isPwaDevEnabled('TRUE'), false);
    assert.equal(isPwaDevEnabled('true'), true);

    assert.equal(shouldRegisterServiceWorker(true, undefined), false);
    assert.equal(shouldRegisterServiceWorker(true, 'false'), false);
    assert.equal(shouldRegisterServiceWorker(true, 'true'), true);
    assert.equal(shouldRegisterServiceWorker(false, undefined), true);
    assert.equal(shouldRegisterServiceWorker(false, 'false'), true);
  });

  it('detects active matches across live and innings-break statuses regardless of route', () => {
    assert.equal(hasActiveMatches([]), false);
    assert.equal(hasActiveMatches([{ status: 'completed' }, { status: 'abandoned' }]), false);
    assert.equal(hasActiveMatches([{ status: 'completed' }]), false);
    assert.equal(hasActiveMatches([{ status: 'abandoned' }]), false);
    assert.equal(hasActiveMatches([{ status: 'completed' }, { status: 'live' }]), true);
    assert.equal(hasActiveMatches([{ status: 'innings-break' }]), true);

    assert.equal(shouldRequireActiveMatchConfirm(false), false);
    assert.equal(shouldRequireActiveMatchConfirm(true), true);
  });

  it('configures prompt registerType, VITE_PWA_DEV gate, orientation any, fonts, and fallback denylist in vite.config.ts', () => {
    const configSource = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
    assert.match(configSource, /registerType:\s*'prompt'/);
    assert.doesNotMatch(configSource, /registerType:\s*'autoUpdate'/);
    assert.match(configSource, /VITE_PWA_DEV\s*===\s*'true'/);
    assert.match(configSource, /enabled:\s*enablePwaDev/);
    assert.match(configSource, /orientation:\s*'any'/);
    assert.match(configSource, /navigateFallback:\s*'\/index\.html'/);
    assert.match(configSource, /navigateFallbackDenylist:/);
    assert.match(configSource, /handler:\s*'StaleWhileRevalidate'/);
    assert.match(configSource, /cacheName:\s*'google-fonts-cache'/);
    assert.match(configSource, /cacheName:\s*'gstatic-fonts-cache'/);
    assert.match(configSource, /maxEntries:\s*60/);
  });

  it('keeps main.tsx free of unconditional registerSW calls', () => {
    const mainSource = fs.readFileSync(path.resolve('src/main.tsx'), 'utf8');
    assert.doesNotMatch(mainSource, /registerSW/);
  });
});

describe('Phase 6 — B7.3 reactive standalone detection & install guide dismissal', () => {
  it('detects standalone mode via matchMedia and iOS navigator.standalone safely', () => {
    assert.equal(getStandaloneState({}), false);
    assert.equal(
      getStandaloneState({
        matchMedia: (q) => {
          assert.equal(q, STANDALONE_MEDIA_QUERY);
          return { matches: false };
        },
      }),
      false
    );
    assert.equal(
      getStandaloneState({
        matchMedia: () => ({ matches: true }),
      }),
      true
    );
    assert.equal(
      getStandaloneState({
        matchMedia: () => ({ matches: false }),
        navigator: { standalone: true },
      }),
      true
    );
    assert.equal(
      getStandaloneState({
        matchMedia: () => {
          throw new Error('matchMedia unavailable');
        },
      }),
      false
    );
  });

  it('subscribes to matchMedia change events and removes listener on cleanup', () => {
    let listener: ((event: { matches: boolean }) => void) | null = null;
    let removed = false;
    const mql: MediaQueryListLike = {
      matches: false,
      addEventListener: (type, cb) => {
        assert.equal(type, 'change');
        listener = cb;
      },
      removeEventListener: (type, cb) => {
        assert.equal(type, 'change');
        assert.equal(cb, listener);
        removed = true;
        listener = null;
      },
    };

    const observed: boolean[] = [];
    const unsubscribe = subscribeStandaloneChange(
      (value) => observed.push(value),
      { matchMedia: () => mql }
    );

    const invoke = (matches: boolean) => {
      mql.matches = matches;
      const fn = listener;
      if (fn) fn({ matches });
    };

    invoke(true);
    invoke(false);

    assert.deepEqual(observed, [true, false]);

    unsubscribe();
    assert.equal(removed, true);
    assert.equal(listener, null);
  });

  it('supports legacy addListener/removeListener fallback', () => {
    let listener: ((event: { matches: boolean }) => void) | null = null;
    let removed = false;
    const mql: MediaQueryListLike = {
      matches: false,
      addListener: (cb) => {
        listener = cb;
      },
      removeListener: (cb) => {
        assert.equal(cb, listener);
        removed = true;
        listener = null;
      },
    };

    const observed: boolean[] = [];
    const unsubscribe = subscribeStandaloneChange(
      (value) => observed.push(value),
      { matchMedia: () => mql }
    );

    mql.matches = true;
    const fn = listener as ((event: { matches: boolean }) => void) | null;
    fn?.({ matches: true });
    assert.deepEqual(observed, [true]);

    unsubscribe();
    assert.equal(removed, true);
  });

  it('persists and reads session-scoped install-guide dismissal safely', () => {
    const memory = createMemoryStorage();
    assert.equal(readInstallGuideDismissed(memory), false);
    writeInstallGuideDismissed(true, memory);
    assert.equal(memory.store.get(INSTALL_GUIDE_DISMISSED_KEY), '1');
    assert.equal(readInstallGuideDismissed(memory), true);
    writeInstallGuideDismissed(false, memory);
    assert.equal(readInstallGuideDismissed(memory), false);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    assert.equal(readInstallGuideDismissed(throwingStorage), false);
    assert.doesNotThrow(() => writeInstallGuideDismissed(true, throwingStorage));
  });
});

describe('Phase 6 — I6.1 best-effort persistent storage', () => {
  it('returns granted and prevents repeated requests in the same session', async () => {
    resetPersistentStorageAttemptForTests();
    let calls = 0;
    const status1 = await requestPersistentStorageOnce({
      persist: async () => {
        calls += 1;
        return true;
      },
    });
    const status2 = await requestPersistentStorageOnce({
      persist: async () => {
        calls += 1;
        return true;
      },
    });
    assert.equal(status1, 'granted');
    assert.equal(status2, 'already-requested');
    assert.equal(calls, 1);
  });

  it('treats denied (false) as a normal decision without throwing', async () => {
    resetPersistentStorageAttemptForTests();
    const status = await requestPersistentStorageOnce({
      persist: async () => false,
    });
    assert.equal(status, 'denied');
  });

  it('handles rejected persist() promises safely', async () => {
    resetPersistentStorageAttemptForTests();
    const status = await requestPersistentStorageOnce({
      persist: async () => {
        throw new Error('Permission denied');
      },
    });
    assert.equal(status, 'error');
  });

  it('handles unsupported browsers safely', async () => {
    resetPersistentStorageAttemptForTests();
    const status = await requestPersistentStorageOnce({});
    assert.equal(status, 'unsupported');
  });
});

describe('Phase 6 — B7.4 safe-area header layout & schema safeguards', () => {
  it('applies pt-safe on outer header and h-12 md:h-14 on inner flex container', () => {
    const layoutSource = fs.readFileSync(path.resolve('src/components/LayoutShell.tsx'), 'utf8');
    assert.match(layoutSource, /<header[^>]*\bpt-safe\b/);
    assert.doesNotMatch(layoutSource, /<header[^>]*\bh-12\b/);
    assert.match(layoutSource, /<div[^>]*\bh-12 md:h-14\b/);
  });

  it('preserves IndexedDB v2 (Dexie v2) and backup JSON schema v4', () => {
    const dbSource = fs.readFileSync(path.resolve('src/db/database.ts'), 'utf8');
    const backupSource = fs.readFileSync(path.resolve('src/utils/backup.ts'), 'utf8');
    assert.match(dbSource, /this\.version\(2\)\s*\.stores\(/);
    assert.match(backupSource, /LATEST_BACKUP_SCHEMA_VERSION\s*=\s*4;/);
  });
});
