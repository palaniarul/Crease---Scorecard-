import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { shouldRegisterServiceWorker } from '../utils/pwa';

export interface PWAUpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
  isDeferred: boolean;
  isUpdating: boolean;
  error: string | null;
  deferUpdate: () => void;
  applyUpdate: () => Promise<boolean>;
}

export function usePWAUpdate(): PWAUpdateState {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isDeferred, setIsDeferred] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const enabled = shouldRegisterServiceWorker(
      import.meta.env.DEV,
      import.meta.env.VITE_PWA_DEV
    );

    if (!enabled) {
      return () => {
        mountedRef.current = false;
      };
    }

    try {
      const updateSW = registerSW({
        immediate: false,
        onNeedRefresh() {
          if (!mountedRef.current) return;
          setNeedRefresh(true);
          setError(null);
        },
        onOfflineReady() {
          if (!mountedRef.current) return;
          setOfflineReady(true);
        },
        onRegisterError(registerError: unknown) {
          if (!mountedRef.current) return;
          const message =
            registerError instanceof Error
              ? registerError.message
              : 'Service worker registration failed.';
          setError(message);
        },
      });
      updateSWRef.current = updateSW;
    } catch (registerError: unknown) {
      if (mountedRef.current) {
        const message =
          registerError instanceof Error
            ? registerError.message
            : 'Service worker registration failed.';
        setError(message);
      }
    }

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const deferUpdate = useCallback(() => {
    setIsDeferred(true);
  }, []);

  const applyUpdate = useCallback(async (): Promise<boolean> => {
    const updateSW = updateSWRef.current;
    if (!updateSW || isUpdating) return false;

    setIsUpdating(true);
    setError(null);
    try {
      await updateSW(true);
      return true;
    } catch (updateError: unknown) {
      if (mountedRef.current) {
        const message =
          updateError instanceof Error
            ? updateError.message
            : 'Could not apply the update right now. You can keep using Crease and try again later.';
        setError(message);
        setIsUpdating(false);
      }
      return false;
    }
  }, [isUpdating]);

  return {
    needRefresh,
    offlineReady,
    isDeferred,
    isUpdating,
    error,
    deferUpdate,
    applyUpdate,
  };
}
