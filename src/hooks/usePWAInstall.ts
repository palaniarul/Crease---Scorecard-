import { useCallback, useEffect, useState } from 'react';
import {
  getStandaloneState,
  readInstallGuideDismissed,
  subscribeStandaloneChange,
  writeInstallGuideDismissed,
} from '../utils/pwa';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => getStandaloneState());
  const [wasAppInstalled, setWasAppInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isGuideDismissed, setIsGuideDismissed] = useState<boolean>(() =>
    readInstallGuideDismissed()
  );

  useEffect(() => {
    setIsStandalone(getStandaloneState());

    const userAgent =
      typeof window !== 'undefined' ? window.navigator.userAgent.toLowerCase() : '';
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const unsubscribeStandalone = subscribeStandaloneChange((nextStandalone) => {
      setIsStandalone(nextStandalone);
    });

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setWasAppInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      unsubscribeStandalone();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    if (outcome === 'accepted') {
      setWasAppInstalled(true);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const dismissGuide = useCallback(() => {
    writeInstallGuideDismissed(true);
    setIsGuideDismissed(true);
  }, []);

  const isInstalled = isStandalone || wasAppInstalled;

  return {
    isInstallable: Boolean(deferredPrompt) && !isInstalled,
    isStandalone,
    isInstalled,
    isIOS,
    isGuideDismissed,
    dismissGuide,
    install,
  };
}

