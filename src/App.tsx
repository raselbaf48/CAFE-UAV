/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, Suspense, lazy } from 'react';
import { UserLoginGate } from './components/UserLoginGate';
import { useGlobalTheme } from './utils/themeManager';
import { Airman } from './types';
import { INITIAL_AIRMEN } from './data/initialAirmen';
import {
  checkForAppUpdate,
  AppVersionRecord,
  getCurrentAppVersion,
  DEFAULT_CURRENT_APP,
  isRunningInApk,
} from './services/appUpdateService';

const StandaloneBackupPage = lazy(() =>
  import('./components/StandaloneBackupPage').then((m) => ({ default: m.StandaloneBackupPage }))
);
const AppUpdateModal = lazy(() =>
  import('./components/AppUpdateModal').then((m) => ({ default: m.AppUpdateModal }))
);

export default function App() {
  const [standaloneView, setStandaloneView] = useState<'backup' | null>(null);
  const [airmen, setAirmen] = useState<Airman[]>(INITIAL_AIRMEN);

  // Theme Preference State (Synced globally across Login Portal and Canteen)
  const { isDark: darkMode } = useGlobalTheme();

  // In-App Software Update (Capacitor + Supabase, APK only)
  const [updateAvailable, setUpdateAvailable] = useState<AppVersionRecord | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState<boolean>(false);
  const [appVersionInfo, setAppVersionInfo] = useState<{ versionCode: number; versionName: string }>(DEFAULT_CURRENT_APP);

  useEffect(() => {
    document.title = 'CAFE UAV | Canteen Management';
    const handleOpenStandalone = (e: any) => {
      if (e.detail === 'backup') {
        setStandaloneView('backup');
      }
    };
    window.addEventListener('baf_open_standalone_view', handleOpenStandalone);
    return () => window.removeEventListener('baf_open_standalone_view', handleOpenStandalone);
  }, []);

  // Non-blocking background refresh of airmen list after first render
  useEffect(() => {
    const t = setTimeout(() => {
      fetch('/api/airmen')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setAirmen(data);
          }
        })
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!isRunningInApk()) return;

    const checkUpdates = async () => {
      const current = await getCurrentAppVersion();
      setAppVersionInfo(current);
      const res = await checkForAppUpdate();
      if (res.hasUpdate && res.latestVersion) {
        setUpdateAvailable(res.latestVersion);
        setIsUpdateModalOpen(true);
      }
    };

    const timer = setTimeout(checkUpdates, 400);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleManualCheck = async () => {
      if (!isRunningInApk()) return;
      const current = await getCurrentAppVersion();
      setAppVersionInfo(current);
      const res = await checkForAppUpdate({ ignoreSkipped: true });
      if (res.hasUpdate && res.latestVersion) {
        setUpdateAvailable(res.latestVersion);
        setIsUpdateModalOpen(true);
      }
    };
    window.addEventListener('baf_check_app_update', handleManualCheck);
    return () => window.removeEventListener('baf_check_app_update', handleManualCheck);
  }, []);

  return (
    <div className={`min-h-screen transition-colors duration-200 ${darkMode ? 'dark bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
      <Suspense fallback={null}>
        {standaloneView === 'backup' && (
          <StandaloneBackupPage onBack={() => setStandaloneView(null)} />
        )}
      </Suspense>

      <UserLoginGate airmen={airmen} onAuthenticated={() => {}} />

      {isRunningInApk() && isUpdateModalOpen && (
        <Suspense fallback={null}>
          <AppUpdateModal
            isOpen={isUpdateModalOpen}
            onClose={() => setIsUpdateModalOpen(false)}
            latestVersion={updateAvailable}
            currentVersionCode={appVersionInfo.versionCode}
            currentVersionName={appVersionInfo.versionName}
          />
        </Suspense>
      )}
    </div>
  );
}
