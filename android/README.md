# CAFE UAV Android shell

Capacitor 7 shell (`baf.cafeuav.app`) loading https://cafe-uav.pages.dev —
web deploys act as in-app updates; native version updates use
`/app-version.json` + DownloadManager (`UpdateReceiver` opens the installer).
Bridge: `window.CafeUavNative` (see `src/utils/nativeShell.ts`).

Manual APK build (Gradle daemon cannot run in the build sandbox):
`android/manual-build/build_apk.py` — aapt2 compile/link (app res as `-R`
overlay, resources.arsc Stored), javac -encoding UTF-8 (Capacitor + app + R),
d8 with all AAR classes + modules-2 runtime JARs, zipalign, apksigner with
`android/manual-build/cafeuav.keystore` (alias `cafeuav`, password in
`keystore-password.txt` beside it — never commit either). Reuse the same
keystore for every release so updates install over the installed app.
Launcher icons/splash are generated from `public/pwa-512x512.png` on the
#0f172a brand background (binary PNGs are not in this snapshot push).
Capacitor Android/Core 7.x live in `node_modules/@capacitor` (not in
package.json — install with --no-save after web builds).
