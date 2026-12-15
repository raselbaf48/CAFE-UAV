import React, { useEffect, useMemo, useState } from 'react';
import { Download, Monitor, Smartphone } from 'lucide-react';
import { getNativeBridge } from '../utils/nativeShell';

// Smart app-download block for the login portal (OfficeMate pattern):
// Android visitors get the APK button, desktop visitors get the real
// Windows .exe program, iPhone visitors get the Add-to-Home-Screen
// hint. Shown in browser and installed PWA alike; hidden inside the
// native app, the Windows (Wails) shell, and whenever the installed
// Android app is detected on the device via getInstalledRelatedApps
// (verified through assetlinks.json) — user rule 2026-12-15.
// Detection is Chrome-only and an already-installed PWA can cache the
// old manifest, so it can silently fail (user's phone, 2026-12-15:
// native app installed, button still showed). Fallback: once the user
// taps Install here, remember it in localStorage and hide the button
// from then on in this browser/PWA.
export const AppDownloadBlock: React.FC = () => {
  const [appInstalled, setAppInstalled] = useState(false);
  const [installClicked, setInstallClicked] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem('cafeuav_app_install_clicked_v1') === '1' ||
        document.cookie.includes('cafeuav_app_install_clicked_v1=1')
      );
    } catch {
      return false;
    }
  });
  const rememberInstallClick = () => {
    try {
      localStorage.setItem('cafeuav_app_install_clicked_v1', '1');
      document.cookie =
        'cafeuav_app_install_clicked_v1=1; max-age=31536000; path=/; SameSite=Lax';
    } catch {
      // storage unavailable — button simply stays visible
    }
    setInstallClicked(true);
  };
  const [downloadHint, setDownloadHint] = useState('');
  const [appVersionLabel, setAppVersionLabel] = useState('');

  useEffect(() => {
    const nav = navigator as unknown as {
      getInstalledRelatedApps?: () => Promise<Array<{ id?: string }>>;
    };
    if (typeof nav.getInstalledRelatedApps !== 'function') return;
    void nav
      .getInstalledRelatedApps()
      .then((apps) => {
        if (apps?.some((a) => a.id === 'baf.cafeuav.app')) {
          setAppInstalled(true);
        }
      })
      .catch(() => {});
  }, []);

  // Version label: inside the Android app it shows the installed app's
  // version (native bridge); on the web the latest published version
  // from /app-version.json.
  useEffect(() => {
    const bridge = getNativeBridge();
    try {
      const name = bridge?.getVersionName?.();
      if (name) {
        setAppVersionLabel(`App Version ${name}`);
        return;
      }
      const code = bridge?.getVersionCode?.();
      if (code) {
        setAppVersionLabel(`App Version ${code}`);
        return;
      }
    } catch {
      // fall through to the published version
    }
    void fetch(`/app-version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { versionName?: string } | null) => {
        if (info?.versionName) setAppVersionLabel(`Version ${info.versionName}`);
      })
      .catch(() => {});
  }, []);

  const downloadPlatform = useMemo<'android' | 'ios' | 'desktop'>(() => {
    if (typeof navigator === 'undefined') return 'desktop';
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
    return 'desktop';
  }, []);

  // Inside the Windows (Wails/WebView2) desktop app the page also looks
  // like a desktop browser — detect the shell so the block hides.
  const isWailsShell =
    typeof window !== 'undefined' &&
    ('wails' in window ||
      'go' in window ||
      !!(window as unknown as { chrome?: { webview?: unknown } }).chrome?.webview);
  // NOTE: never test `'Capacitor' in window` — this app's web bundle
  // imports @capacitor/core (appUpdateService), which sets
  // window.Capacitor on the plain web too and would hide the button
  // everywhere. Only the native bridge / a true native platform counts.
  const capacitorGlobal =
    typeof window !== 'undefined'
      ? (window as unknown as {
          Capacitor?: { isNativePlatform?: () => boolean; isNative?: boolean };
        }).Capacitor
      : undefined;
  const isNativeApp =
    typeof window !== 'undefined' &&
    (!!getNativeBridge() ||
      capacitorGlobal?.isNativePlatform?.() === true ||
      capacitorGlobal?.isNative === true);
  const isStandalonePwa =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as Record<string, unknown>).standalone === true);

  const showDownload =
    typeof window !== 'undefined' &&
    !isNativeApp &&
    !isWailsShell &&
    !appInstalled &&
    !installClicked;

  if (!showDownload && !appVersionLabel) return null;

  const btnClass =
    'w-full py-3 px-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-emerald-500/35 hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer';

  return (
    <>
      {showDownload ? (
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
          {downloadPlatform === 'android' ? (
            <a href="/CafeUav.apk" download onClick={rememberInstallClick} className={btnClass}>
              <Smartphone className="w-4 h-4" />
              <span>Install Android App</span>
              <Download className="w-4 h-4" />
            </a>
          ) : downloadPlatform === 'ios' ? (
            <button
              type="button"
              onClick={() =>
                setDownloadHint(
                  'In Safari, tap the Share button, then "Add to Home Screen" — CAFE UAV will appear on your phone like an app.',
                )
              }
              className={btnClass}
            >
              <Smartphone className="w-4 h-4" />
              <span>Install iPhone App</span>
              <Download className="w-4 h-4" />
            </button>
          ) : (
            <a href="/CafeUav-Setup.exe" download onClick={rememberInstallClick} className={btnClass}>
              <Monitor className="w-4 h-4" />
              <span>Install PC App</span>
              <Download className="w-4 h-4" />
            </a>
          )}
          <p className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
            {downloadHint ||
              (downloadPlatform === 'desktop'
                ? 'Tap Install — the setup will download; open it to install CAFE UAV with a desktop shortcut. Same account.'
                : 'Tap Install — the app will download; when it finishes, tap the download notification to install. Same account.')}
          </p>
          {/* Manual hide only inside the installed PWA, where auto
              detection can fail on a cached manifest. On the web auto
              detection works, so no manual option there (user rule
              2026-12-15). */}
          {isStandalonePwa ? (
            <button
              type="button"
              onClick={rememberInstallClick}
              className="mt-1 w-full text-center text-[11px] text-slate-400 dark:text-slate-500 underline underline-offset-2 cursor-pointer"
            >
              Already installed the app? Tap to hide this option
            </button>
          ) : null}
        </div>
      ) : null}
      {appVersionLabel ? (
        <p className="mt-4 text-center text-[11px] tracking-widest text-slate-500 dark:text-slate-400 uppercase">
          {appVersionLabel}
        </p>
      ) : null}
    </>
  );
};
