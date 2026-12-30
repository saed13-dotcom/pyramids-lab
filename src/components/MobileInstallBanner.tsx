import React, { useEffect, useState } from 'react';
import { Download, Share, PlusSquare, X } from 'lucide-react';

interface MobileInstallBannerProps {
  deferredPrompt: any;
  onInstall: () => void | Promise<void>;
}

const DISMISS_KEY = 'spx_install_banner_dismissed_at';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return true;
  const displayStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: fullscreen)')?.matches;
  const iosStandalone = Boolean((window.navigator as any)?.standalone);
  const capacitorNative = Boolean((window as any)?.Capacitor?.isNativePlatform?.());
  return Boolean(displayStandalone || iosStandalone || capacitorNative);
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return isIos && !isOtherIosBrowser;
}

export default function MobileInstallBanner({ deferredPrompt, onInstall }: MobileInstallBannerProps) {
  const [dismissed, setDismissed] = useState(true);
  const [iosGuide, setIosGuide] = useState(false);

  useEffect(() => {
    if (isStandaloneMode()) {
      setDismissed(true);
      return;
    }
    try {
      const raw = localStorage.getItem(DISMISS_KEY);
      if (raw) {
        const ts = Number(raw);
        if (!Number.isNaN(ts) && Date.now() - ts < DISMISS_TTL_MS) {
          setDismissed(true);
          return;
        }
      }
    } catch {
      // Ignore storage errors in private mode
    }
    setIosGuide(isIosSafari());
    setDismissed(false);
  }, []);

  if (dismissed) return null;
  const canPromptInstall = Boolean(deferredPrompt);
  if (!canPromptInstall && !iosGuide) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div
      role="region"
      aria-label="Install SPX Lab Mobile App"
      className="lg:hidden fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 z-40 rounded-2xl bg-[#070D19]/95 backdrop-blur-md text-white border border-sky-400/25 shadow-2xl px-3.5 py-3 flex items-center gap-3"
    >
      <img
        src="/icons/icon-192.png"
        alt="SPX Lab"
        className="w-11 h-11 rounded-xl shrink-0 border border-white/15 shadow-sm"
      />

      <div className="min-w-0 flex-1">
        <p className="text-xs font-extrabold tracking-tight text-white truncate">
          Install SPX Lab App
        </p>
        {canPromptInstall ? (
          <p className="text-[11px] text-slate-300 leading-snug">
            Fast full-screen mobile experience with instant chat &amp; reports.
          </p>
        ) : (
          <p className="text-[11px] text-slate-300 leading-snug flex flex-wrap items-center gap-1">
            <span>Tap</span>
            <Share className="w-3.5 h-3.5 text-sky-400 inline" />
            <span className="font-semibold text-white">Share</span>
            <span>then</span>
            <PlusSquare className="w-3.5 h-3.5 text-sky-400 inline" />
            <span className="font-semibold text-white">Add to Home Screen</span>
          </p>
        )}
      </div>

      {canPromptInstall && (
        <button
          type="button"
          onClick={onInstall}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2098D0] hover:bg-[#1A84B6] active:scale-95 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install</span>
        </button>
      )}

      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss install banner"
        className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
