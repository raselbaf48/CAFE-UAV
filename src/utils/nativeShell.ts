// CAFE UAV native shell bridge (Android APK) + update prompt.
//
// Inside the Android app the WebView cannot save blob: downloads by
// itself, so MainActivity exposes `window.CafeUavNative`:
//   saveBase64File(base64, filename, mimeType) -> public Downloads folder
//     + "Download complete" notification
//   getVersionCode() / getVersionName()
//   downloadUpdate(apkUrl) -> system DownloadManager (notification bar),
//     installer opens when done (UpdateReceiver)
//   getDistributionChannel() -> "play" | "direct" (Play build skips the
//     in-app update prompt; Play delivers updates itself)

export interface CafeUavNativeBridge {
  saveBase64File?: (base64: string, filename: string, mimeType: string) => void;
  getVersionCode?: () => number;
  getVersionName?: () => string;
  downloadUpdate?: (apkUrl: string) => void;
  getDistributionChannel?: () => string;
}

export function getNativeBridge(): CafeUavNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { CafeUavNative?: CafeUavNativeBridge }).CafeUavNative;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

export function isNativeShell(): boolean {
  return !!getNativeBridge();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Save an exported file. In the Android app it goes through the native
 * bridge into the phone's Downloads folder with a notification; on the
 * web it is a normal browser download. Route every export through here
 * (or through a plain <a download> click, which the interceptor below
 * also forwards to the bridge).
 */
export async function triggerFileDownload(
  blob: Blob,
  filename: string,
  mimeType?: string,
): Promise<void> {
  const bridge = getNativeBridge();
  if (bridge?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    bridge.saveBase64File(base64, filename, mimeType || blob.type || 'application/octet-stream');
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Forward existing export paths (file-saver saveAs, createObjectURL +
 * <a download> clicks, data: URL downloads) to the native bridge when
 * running inside the Android app, so no export silently fails in-app.
 * No-op on the web.
 */
export function installNativeDownloadInterceptor(): void {
  const bridge = getNativeBridge();
  if (!bridge?.saveBase64File) return;
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[download]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (!href.startsWith('blob:') && !href.startsWith('data:')) return;
      event.preventDefault();
      event.stopPropagation();
      const filename = anchor.getAttribute('download') || 'cafe-uav-download';
      void fetch(href)
        .then((r) => r.blob())
        .then(async (blob) => {
          const base64 = await blobToBase64(blob);
          bridge.saveBase64File?.(
            base64,
            filename,
            blob.type || 'application/octet-stream',
          );
        })
        .catch(() => {});
    },
    true,
  );
}

// Full-screen, blocking update prompt (Update Now only), same behaviour
// as OfficeMate: shown the moment a newer published app version is
// detected at startup inside the Android app.
function showAppVersionOverlay(
  info: { versionName: string; apkUrl: string },
  bridge: CafeUavNativeBridge,
) {
  if (document.getElementById('cafeuav-app-version-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'cafeuav-app-version-overlay';
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:99999',
    'background:#020617',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:24px',
    "font-family:Inter,system-ui,-apple-system,sans-serif",
    'color:#e2e8f0',
  ].join(';');
  const card = document.createElement('div');
  card.style.cssText = [
    'width:min(92vw, 400px)',
    'background:#0f172a',
    'border:1px solid rgba(16,185,129,0.45)',
    'border-radius:18px',
    'box-shadow:0 24px 60px rgba(0,0,0,0.7)',
    'padding:28px 24px',
    'text-align:center',
  ].join(';');
  const title = document.createElement('div');
  title.textContent = 'New app version available';
  title.style.cssText = 'font-weight:700;font-size:22px;color:#ffffff';
  const sub = document.createElement('div');
  sub.textContent = `CAFE UAV ${info.versionName} is ready. Update now — the download will show in your notification bar, then the installer will open.`;
  sub.style.cssText = 'font-size:14px;color:#94a3b8;margin-top:8px;line-height:1.45';
  const updateBtn = document.createElement('button');
  updateBtn.textContent = 'Update Now';
  updateBtn.style.cssText = [
    'background:#10b981',
    'color:#04150d',
    'border:none',
    'border-radius:12px',
    'padding:13px 18px',
    'font-weight:700',
    'font-size:16px',
    'cursor:pointer',
    'width:100%',
    'margin-top:20px',
  ].join(';');
  updateBtn.addEventListener('click', () => {
    updateBtn.textContent = 'Downloading…';
    updateBtn.disabled = true;
    try {
      bridge.downloadUpdate?.(info.apkUrl);
    } catch {
      // The native side toasts the outcome either way.
    }
    window.setTimeout(() => overlay.remove(), 1500);
  });
  card.appendChild(title);
  card.appendChild(sub);
  card.appendChild(updateBtn);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

export function checkNativeAppUpdate(): void {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getVersionCode !== 'function' || typeof bridge.downloadUpdate !== 'function') {
    return;
  }
  try {
    if (bridge.getDistributionChannel?.() === 'play') return;
  } catch {
    // Older shells have no channel method — they are direct installs.
  }
  let installed = 0;
  try {
    installed = bridge.getVersionCode() || 0;
  } catch {
    return;
  }
  if (!installed) return;
  void fetch(`/app-version.json?t=${Date.now()}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then(
      (
        info: {
          versionCode?: number;
          versionName?: string;
          apkUrl?: string;
        } | null,
      ) => {
        if (
          info &&
          typeof info.versionCode === 'number' &&
          info.versionCode > installed &&
          typeof info.apkUrl === 'string'
        ) {
          showAppVersionOverlay(
            { versionName: info.versionName ?? '', apkUrl: info.apkUrl },
            bridge,
          );
        }
      },
    )
    .catch(() => {});
}
