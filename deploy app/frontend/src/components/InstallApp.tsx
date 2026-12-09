"use client";

// "Add to home screen": installs Dirac as an app (PWA).
// - Chrome / Edge / Samsung Internet (Android, desktop): the browser's own install
//   prompt, captured from `beforeinstallprompt`.
// - iPhone / iPad Safari has no install API: a sheet shows the Share → Add to Home
//   Screen steps.
// - Anything else: the same sheet with the browser-menu steps.
// Hidden when Dirac already runs as an installed app.

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PlusSquare, Share, Smartphone, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface InstallState {
  /** false once installed, or when already running as an installed app */
  canInstall: boolean;
  install: () => void;
}

const InstallContext = createContext<InstallState>({ canInstall: false, install: () => {} });

export const useInstallApp = () => useContext(InstallContext);

function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIOS() {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac; touch points give it away.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export function InstallProvider({ children }: { children: React.ReactNode }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(true); // assume installed until checked on the client
  const [sheet, setSheet] = useState<"ios" | "other" | null>(null);

  useEffect(() => {
    setStandalone(isStandalone());

    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep it for our own button
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      setStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (deferred) {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      setDeferred(null); // a prompt can only be used once
      if (outcome === "accepted") setStandalone(true);
      return;
    }
    setSheet(isIOS() ? "ios" : "other");
  }, [deferred]);

  return (
    <InstallContext.Provider value={{ canInstall: !standalone, install }}>
      {children}
      {sheet && <InstallSheet kind={sheet} onClose={() => setSheet(null)} />}
    </InstallContext.Provider>
  );
}

function InstallSheet({ kind, onClose }: { kind: "ios" | "other"; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps =
    kind === "ios"
      ? [
          { icon: Share, text: <>Tap <b>Share</b> in Safari&apos;s toolbar</> },
          { icon: PlusSquare, text: <>Scroll down and tap <b>Add to Home Screen</b></> },
          { icon: Smartphone, text: <>Tap <b>Add</b>. Dirac opens full screen from its icon</> },
        ]
      : [
          { icon: MoreVertical, text: <>Open your browser&apos;s <b>menu</b> (⋮ or ⋯)</> },
          { icon: PlusSquare, text: <>Tap <b>Install app</b> or <b>Add to Home screen</b></> },
          { icon: Smartphone, text: <>Confirm. Dirac opens full screen from its icon</> },
        ];

  return createPortal(
    <div className="m-sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="m-sheet m-install-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="m-sheet__grab" aria-hidden="true" />
        <div className="m-sheet__head">
          <div>
            <p className="matthew-eyebrow">Install Dirac</p>
            <h2 id="install-title">Add to home screen</h2>
          </div>
          <button type="button" className="m-icon-btn" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        {kind === "ios" && (
          <p className="m-install-sheet__note">On iPhone and iPad this works from Safari.</p>
        )}
        <ol className="m-install-steps">
          {steps.map(({ icon: Icon, text }, i) => (
            <li key={i}>
              <span className="m-install-steps__n">{i + 1}</span>
              <Icon aria-hidden="true" />
              <span>{text}</span>
            </li>
          ))}
        </ol>
        <button type="button" className="m-primary-btn" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** The button pinned at the bottom of the phone screen, above the tab bar. */
export function InstallBar() {
  const { canInstall, install } = useInstallApp();
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    setHidden(sessionStorage.getItem("dirac_install_bar_hidden") === "1");
  }, []);

  if (!canInstall || hidden) return null;

  return (
    <div className="m-install-bar">
      <button type="button" className="m-install-bar__btn" onClick={install}>
        <PlusSquare aria-hidden="true" />
        Add to home screen
      </button>
      <button
        type="button"
        className="m-install-bar__close"
        aria-label="Hide for now"
        onClick={() => {
          sessionStorage.setItem("dirac_install_bar_hidden", "1");
          setHidden(true);
        }}
      >
        <X />
      </button>
    </div>
  );
}
