import type { Match } from '../types/cricket';

export const INSTALL_GUIDE_DISMISSED_KEY = 'crease_install_guide_dismissed';
export const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';

export type PersistentStorageStatus =
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'error'
  | 'already-requested';

export interface MediaQueryListLike {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  removeEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  addListener?: (listener: (event: { matches: boolean }) => void) => void;
  removeListener?: (listener: (event: { matches: boolean }) => void) => void;
}

export interface WindowLike {
  matchMedia?: (query: string) => MediaQueryListLike;
  navigator?: {
    standalone?: boolean;
    userAgent?: string;
    storage?: {
      persist?: () => Promise<boolean>;
    };
  };
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function isPwaDevEnabled(flag?: string): boolean {
  return flag === 'true';
}

export function shouldRegisterServiceWorker(isDev: boolean, devFlag?: string): boolean {
  if (!isDev) return true;
  return isPwaDevEnabled(devFlag);
}

export function hasActiveMatches(matches: ReadonlyArray<Pick<Match, 'status'>>): boolean {
  return matches.some((m) => m.status === 'live' || m.status === 'innings-break');
}

export function shouldRequireActiveMatchConfirm(hasActiveMatch: boolean): boolean {
  return hasActiveMatch;
}

export function getStandaloneState(targetWindow?: WindowLike): boolean {
  const win = targetWindow ?? (typeof window !== 'undefined' ? (window as WindowLike) : undefined);
  if (!win) return false;

  const iosStandalone = win.navigator?.standalone === true;
  if (iosStandalone) return true;

  if (typeof win.matchMedia !== 'function') return false;
  try {
    return win.matchMedia(STANDALONE_MEDIA_QUERY).matches === true;
  } catch {
    return false;
  }
}

export function subscribeStandaloneChange(
  callback: (isStandalone: boolean) => void,
  targetWindow?: WindowLike
): () => void {
  const win = targetWindow ?? (typeof window !== 'undefined' ? (window as WindowLike) : undefined);
  if (!win || typeof win.matchMedia !== 'function') {
    return () => {};
  }

  let mql: MediaQueryListLike;
  try {
    mql = win.matchMedia(STANDALONE_MEDIA_QUERY);
  } catch {
    return () => {};
  }

  const handleChange = () => {
    callback(getStandaloneState(win));
  };

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handleChange);
    return () => {
      mql.removeEventListener?.('change', handleChange);
    };
  }

  if (typeof mql.addListener === 'function') {
    mql.addListener(handleChange);
    return () => {
      mql.removeListener?.(handleChange);
    };
  }

  return () => {};
}

export function readInstallGuideDismissed(storage?: StorageLike): boolean {
  const store = storage ?? (typeof window !== 'undefined' ? safeGetSessionStorage() : undefined);
  if (!store) return false;
  try {
    return store.getItem(INSTALL_GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeInstallGuideDismissed(dismissed: boolean, storage?: StorageLike): void {
  const store = storage ?? (typeof window !== 'undefined' ? safeGetSessionStorage() : undefined);
  if (!store) return;
  try {
    store.setItem(INSTALL_GUIDE_DISMISSED_KEY, dismissed ? '1' : '0');
  } catch {
    // Ignore privacy-mode or storage quota errors
  }
}

function safeGetSessionStorage(): StorageLike | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

let persistentStorageAttempted = false;

export function resetPersistentStorageAttemptForTests(): void {
  persistentStorageAttempted = false;
}

export async function requestPersistentStorageOnce(
  storageApi?: { persist?: () => Promise<boolean> }
): Promise<PersistentStorageStatus> {
  if (persistentStorageAttempted) {
    return 'already-requested';
  }

  const api =
    storageApi ??
    (typeof navigator !== 'undefined'
      ? (navigator.storage as { persist?: () => Promise<boolean> } | undefined)
      : undefined);

  if (!api || typeof api.persist !== 'function') {
    persistentStorageAttempted = true;
    return 'unsupported';
  }

  persistentStorageAttempted = true;
  try {
    const granted = await api.persist();
    return granted === true ? 'granted' : 'denied';
  } catch {
    return 'error';
  }
}
