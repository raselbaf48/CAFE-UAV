import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { fetchDirectImageUrl, getCanteenConfig, fetchCanteenConfigFromCloud } from '../features/canteen/utils/canteenSettings';
import { getCanteenMembersCache } from '../features/canteen/utils/canteenMembersCache';
import { getCanteenMenuCache, fetchCanteenMenuOnce, fetchCanteenMembersOnce } from '../features/canteen/utils/canteenMenuData';
import { getRawInventoryItems } from '../features/canteen/utils/recipeManager';
import { syncCanteenMembersFromCloud, pullAllCanteenDataFromCloud, preloadAllCanteenMedia } from '../features/canteen/utils/canteenCloudSync';
import { preloadCanteenLayout, prewarmCanteenRuntime } from '../features/canteen/utils/preloadCanteen';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../firebase';
import { fetchCanteenMembersFromFirebase } from '../services/firebaseFirestoreService';

import { Airman } from '../types';
import { Logo155UASU } from './Logo155UASU';
import { AppDownloadBlock } from './AppDownloadBlock';
import { X, Shield, ArrowRight, AlertCircle, CheckCircle2, Lock, LogIn, ChevronRight, ChevronUp, Eye, EyeOff, Building2, Coffee, Loader2, Sparkles, Check, Sun, Moon, Monitor } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { getAppConfig, isFeatureActive } from '../utils/appConfig';
import { useGlobalTheme } from '../utils/themeManager';

const CanteenLayout = lazy(() =>
  preloadCanteenLayout().then((m) => ({ default: m.CanteenLayout }))
);
const AppUpdateModal = lazy(() =>
  import('./AppUpdateModal').then((m) => ({ default: m.AppUpdateModal }))
);

try {
  if (typeof window !== 'undefined' && sessionStorage.getItem('baf_canteen_auth_state_v1')) {
    preloadCanteenLayout().catch(() => {});
  }
} catch {}

import { setUserSession, validateUserLogin, getDetailedUsers, saveDetailedUsers, isMasterUserId, isValidMasterPin } from '../utils/authSession';
import {
  checkForAppUpdate,
  AppVersionRecord,
  getCurrentAppVersion,
  DEFAULT_CURRENT_APP,
  isRunningInApk,
} from '../services/appUpdateService';
import {
  getLastUsedPortal,
  setLastUsedPortal,
  syncPortalFromCloud,
  hasSavedPortalPreference,
  PortalType,
  getLastUsedIdForPortal,
  saveLastUsedIdForPortal,
  syncLastUsedIdsFromCloud,
} from '../services/portalPreferenceService';

interface UserLoginGateProps {
  airmen: Airman[];
  onAuthenticated: () => void;
}

export const UserLoginGate: React.FC<UserLoginGateProps> = ({
  airmen,
  onAuthenticated,
}) => {
  const { themePreference, setThemePreference } = useGlobalTheme();
  const [activeTab, setActiveTab] = useState<PortalType>('Canteen');

  const [bdInput, setBdInput] = useState(() => {
    try {
      return (getLastUsedIdForPortal('Canteen') || '').replace(/[^0-9]/g, '');
    } catch { return ''; }
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [showPin, setShowPin] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSuccessAnimation, setIsSuccessAnimation] = useState<boolean>(false);
  const [successAirman, setSuccessAirman] = useState<Airman | null>(() => {
    try {
      const saved = sessionStorage.getItem('baf_canteen_auth_state_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.isCanteenAuth && parsed?.member) return parsed.member;
      }
    } catch {}
    return null;
  });
  const [isUserIdFocused, setIsUserIdFocused] = useState<boolean>(false);
  const [isPasswordFocused, setIsPasswordFocused] = useState<boolean>(false);
  const [isConfirmFocused, setIsConfirmFocused] = useState<boolean>(false);

  const [isCanteenAuth, setIsCanteenAuth] = useState<boolean>(() => {
    try {
      const saved = sessionStorage.getItem('baf_canteen_auth_state_v1');
      if (saved) return Boolean(JSON.parse(saved)?.isCanteenAuth);
    } catch {}
    return false;
  });
  const [isCanteenManagerMode, setIsCanteenManagerMode] = useState<boolean>(() => {
    try {
      const saved = sessionStorage.getItem('baf_canteen_auth_state_v1');
      if (saved) return Boolean(JSON.parse(saved)?.isCanteenManagerMode);
    } catch {}
    return false;
  });

  const [officeRecentLogins, setOfficeRecentLogins] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('baf_recent_logins');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  
  const [canteenRecentLogins, setCanteenRecentLogins] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('baf_canteen_recent_logins');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const [canteenConfig, setCanteenConfig] = useState(() => getCanteenConfig());

  // In-App Software Update Check right on Login Screen
  const [updateAvailable, setUpdateAvailable] = useState<AppVersionRecord | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState<boolean>(false);
  const [appVersionInfo, setAppVersionInfo] = useState<{ versionCode: number; versionName: string }>(DEFAULT_CURRENT_APP);

  useEffect(() => {
    // Strictly do NOT check or show update modal on Website (only in installed APK)
    if (!isRunningInApk()) return;

    let isMounted = true;
    const checkUpdates = async () => {
      try {
        const cur = await getCurrentAppVersion();
        if (isMounted) setAppVersionInfo(cur);
        const res = await checkForAppUpdate();
        if (isMounted && res.hasUpdate && res.latestVersion) {
          setUpdateAvailable(res.latestVersion);
          setIsUpdateModalOpen(true);
        }
      } catch (err) {
        console.warn('[UserLoginGate] Update check failed:', err);
      }
    };

    const t = setTimeout(checkUpdates, 400);
    return () => {
      isMounted = false;
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    // Cloud sync check for portal preference (only applies if user has not set a local preference yet)
    if (!hasSavedPortalPreference()) {
      syncPortalFromCloud().then((cloudPortal) => {
        if (cloudPortal) {
          setActiveTab(cloudPortal);
          const lastId = getLastUsedIdForPortal(cloudPortal);
          if (lastId) setBdInput(lastId);
        }
      });
    }

    syncLastUsedIdsFromCloud().then((ids) => {
      const currentPortal = getLastUsedPortal();
      if (currentPortal === 'Canteen' && ids.canteenId) {
        setBdInput((prev) => prev || (ids.canteenId || '').replace(/[^0-9]/g, ''));
      } else if (currentPortal === 'Office' && ids.officeId) {
        setBdInput((prev) => prev || (ids.officeId || '').replace(/[^0-9]/g, ''));
      }
    });

    const handlePortalChanged = (e: any) => {
      const p = e.detail?.portal;
      if (p && (p === 'Office' || p === 'Canteen')) {
        setTimeout(() => {
          setActiveTab((prev) => (prev === p ? prev : p));
        }, 0);
      }
    };
    window.addEventListener('baf_portal_preference_changed', handlePortalChanged);

    const handleCfgUpdate = (e: any) => {
      setTimeout(() => {
        setCanteenConfig(e?.detail || getCanteenConfig());
      }, 0);
    };
    window.addEventListener('canteen_settings_updated', handleCfgUpdate);
    window.addEventListener('storage', handleCfgUpdate);

    if (getLastUsedPortal() === 'Canteen' || activeTab === 'Canteen') {
      syncCanteenMembersFromCloud(false).catch(() => {});
      fetchCanteenConfigFromCloud().catch(() => {});
    }

    // Background pre-load all Canteen layout, page modules, caches, and media immediately after login screen paints
    const prewarmFrame = requestAnimationFrame(() => {
      prewarmCanteenRuntime();
    });

    return () => {
      cancelAnimationFrame(prewarmFrame);
      window.removeEventListener('baf_portal_preference_changed', handlePortalChanged);
      window.removeEventListener('canteen_settings_updated', handleCfgUpdate);
      window.removeEventListener('storage', handleCfgUpdate);
    };
  }, []);

  const handlePortalChange = (newPortal: PortalType) => {
    setActiveTab(newPortal);
    setLastUsedPortal(newPortal);
    setTargetAirman(null);
    setPasswordInput('');
    setErrorMsg('');
    setIsMenuOpen(false);

    if (newPortal === 'Canteen' || newPortal === 'Office') {
      const lastId = (getLastUsedIdForPortal(newPortal) || '').replace(/[^0-9]/g, '');
      setBdInput(lastId);
    } else {
      setBdInput('');
    }

    if (newPortal === 'Canteen') {
      syncCanteenMembersFromCloud(false).catch(() => {});
    }
  };

  const recentLogins = activeTab === 'Canteen' ? canteenRecentLogins : officeRecentLogins;

  const removeRecent = (id: string) => {
    if (activeTab === 'Canteen') {
      const updated = canteenRecentLogins.filter(x => x !== id);
      setCanteenRecentLogins(updated);
      localStorage.setItem('baf_canteen_recent_logins', JSON.stringify(updated));
    } else {
      const updated = officeRecentLogins.filter(x => x !== id);
      setOfficeRecentLogins(updated);
      localStorage.setItem('baf_recent_logins', JSON.stringify(updated));
    }
  };

  // Reset Password Flow States
  const [isResetMode, setIsResetMode] = useState<boolean>(false);
  const [resetStep, setResetStep] = useState<1 | 2 | 3 | 4>(1);
  const [resetBd, setResetBd] = useState('');
  const [resetName, setResetName] = useState('');
  const [resetMobile, setResetMobile] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [targetAirman, setTargetAirman] = useState<Airman | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().split('T')[0]);
  
  const loginPinRef = useRef<HTMLFormElement>(null);
  const resetPinRef = useRef<HTMLDivElement>(null);
  const confirmPinRef = useRef<HTMLDivElement>(null);
  const lastAutoLoginPin = useRef<string>('');

  // Reset auto-login flag when bdInput, passwordInput cleared, or logged out
  useEffect(() => {
    if (!passwordInput || !isCanteenAuth) {
      lastAutoLoginPin.current = '';
    }
  }, [bdInput, passwordInput, isCanteenAuth]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (loginPinRef.current && !loginPinRef.current.contains(event.target as Node)) {
        setIsPasswordFocused(false);
      }
      if (resetPinRef.current && !resetPinRef.current.contains(event.target as Node)) {
        setIsPasswordFocused(false);
      }
      if (confirmPinRef.current && !confirmPinRef.current.contains(event.target as Node)) {
        setIsConfirmFocused(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Auto Login Check: Auto logs in as soon as the manually entered PIN matches
  useEffect(() => {
    if (
      passwordInput.length > 0 &&
      bdInput.trim().length > 0 &&
      !isLoading &&
      !successAirman &&
      !isResetMode &&
      !(activeTab === 'Canteen' && isCanteenAuth)
    ) {
      if (passwordInput === lastAutoLoginPin.current) return;

      if (activeTab === 'Canteen') {
        const cfg = getCanteenConfig();
        const cleanInput = bdInput.replace(/^BD\/?/i, '').trim();
        const cleanLower = cleanInput.toLowerCase();
        const cleanDigits = cleanInput.replace(/\D/g, '').toLowerCase();
        const currentMgrBd = (cfg.managerBdNo || '').replace(/^BD\/?/i, '').replace(/\D/g, '').trim().toLowerCase();
        const isMasterManager = cleanLower === '48456' || cleanDigits === '48456';
        const isCurrentManager = Boolean(currentMgrBd && (cleanLower === currentMgrBd || cleanDigits === currentMgrBd));

        const canteenList = getCanteenMembersCache();
        const matchedCanteenMember = canteenList.find((m: any) => {
          const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
          const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
          const mBdRaw = String(m['BD No'] || m.bdNo || '').replace(/^BD\/?/i, '').trim().toLowerCase();
          return (cleanDigits && mBd === cleanDigits) || mBdRaw === cleanLower || mAid === cleanLower;
        });

        const isRoleManager = String(matchedCanteenMember?.Role || matchedCanteenMember?.role || '').trim().toLowerCase() === 'manager';
        const isDesignatedManagerLogin = isMasterManager || isCurrentManager || isRoleManager;

        if (isDesignatedManagerLogin) {
          const enteredPin = passwordInput.trim();
          const expectedMgrKey = String(cfg.password || '1111').trim();
          const expectedMasterPin = String(cfg.masterPin || '53539919').trim();
          const isPinValid = isMasterManager
            ? enteredPin === expectedMasterPin
            : enteredPin === expectedMgrKey;

          if (isPinValid) {
            lastAutoLoginPin.current = passwordInput;
            handleSubmit({ preventDefault: () => {} } as React.FormEvent);
          }
        }
        return;
      }

      const cleanInput = bdInput.replace(/^BD\/?/i, '').replace(/\s+/g, '').trim().toLowerCase();
      const cleanDigits = cleanInput.replace(/\D/g, '');
      const detailedUsers = getDetailedUsers(airmen);
      const matchedDetail = detailedUsers.find((u) => {
        const uBd = (u.bdNo || '').trim().toLowerCase();
        const uBdClean = uBd.replace(/^BD\/?/i, '').replace(/\s+/g, '');
        const uDigits = uBd.replace(/\D/g, '');
        return uBd === cleanInput || uBdClean === cleanInput || (cleanDigits && uDigits === cleanDigits);
      });
      
      let isMatch = false;
      if (matchedDetail) {
        const expectedPassword = (matchedDetail.password || matchedDetail.bdNo || '').toString().trim();
        const cleanExpectedPassword = expectedPassword.replace(/^BD\/?/i, '').replace(/\s+/g, '').trim();
        const cleanExpectedDigits = expectedPassword.replace(/\D/g, '');
        const adminPass = (matchedDetail.adminPass || '1124').toString().trim();

        isMatch = isMasterUserId(matchedDetail.bdNo)
          ? isValidMasterPin(passwordInput)
          : passwordInput === expectedPassword ||
            passwordInput.toLowerCase() === expectedPassword.toLowerCase() ||
            passwordInput === cleanExpectedPassword ||
            (cleanExpectedDigits && passwordInput === cleanExpectedDigits) ||
            passwordInput === adminPass ||
            passwordInput === '1124';
      } else {
        const matchedAirman = airmen.find((a) => {
          const aBd = (a.bdNo || '').trim().replace(/^BD\/?/i, '').replace(/\s+/g, '').toLowerCase();
          const aDigits = (a.bdNo || '').replace(/\D/g, '');
          return aBd === cleanInput || (cleanDigits && aDigits === cleanDigits);
        });
        if (matchedAirman) {
          const aCleanBd = (matchedAirman.bdNo || '').replace(/^BD\/?/i, '').trim().toLowerCase();
          const aDigits = (matchedAirman.bdNo || '').replace(/\D/g, '');
          isMatch = isMasterUserId(matchedAirman.bdNo)
          ? isValidMasterPin(passwordInput)
          : passwordInput.toLowerCase() === aCleanBd ||
            (aDigits && passwordInput === aDigits) ||
            passwordInput === '1124';
        }
      }

      if (isMatch) {
        lastAutoLoginPin.current = passwordInput;
        handleSubmit({ preventDefault: () => {} } as React.FormEvent);
      }
    }
  }, [passwordInput, bdInput, isLoading, successAirman, isResetMode, airmen, activeTab, isCanteenAuth]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanInput = bdInput.replace(/^BD\/?/i, '').trim();
    if (!cleanInput) {
      setErrorMsg('Please enter a valid User ID.');
      return;
    }

    if (activeTab !== 'Canteen') {
      const cleanPin = passwordInput.trim();
      if (!cleanPin) {
        setErrorMsg('Please enter your PIN.');
        return;
      }
    }

    if (activeTab === 'Canteen') {
      const cfg = getCanteenConfig();
      const cleanLower = cleanInput.toLowerCase();
      const cleanDigits = cleanInput.replace(/\D/g, '').toLowerCase();
      const currentMgrBd = (cfg.managerBdNo || '').replace(/^BD\/?/i, '').replace(/\D/g, '').trim().toLowerCase();
      const isMasterManager = cleanLower === '48456' || cleanDigits === '48456';
      const isCurrentManager = Boolean(currentMgrBd && (cleanLower === currentMgrBd || cleanDigits === currentMgrBd));

      // 1. Search Canteen Members Cache first (Primary source of truth for Canteen Member DB)
      const canteenList = getCanteenMembersCache();
      const matchedCanteenMember = canteenList.find((m: any) => {
        const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
        const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
        const mBdRaw = String(m['BD No'] || m.bdNo || '').replace(/^BD\/?/i, '').trim().toLowerCase();
        return (cleanDigits && mBd === cleanDigits) || mBdRaw === cleanLower || mAid === cleanLower;
      });

      const isRoleManager = String(matchedCanteenMember?.Role || matchedCanteenMember?.role || '').trim().toLowerCase() === 'manager';
      const isDesignatedManagerLogin = isMasterManager || isCurrentManager || isRoleManager;

      if (isDesignatedManagerLogin) {
        const enteredPin = passwordInput.trim();
        if (!enteredPin) {
          setErrorMsg('ম্যানেজার লগইনের জন্য অনুগ্রহ করে PIN দিন (Please enter Manager PIN).');
          return;
        }
        const expectedMgrKey = String(cfg.password || '1111').trim();
        const expectedMasterPin = String(cfg.masterPin || '53539919').trim();
        const isPinValid = isMasterManager
          ? enteredPin === expectedMasterPin
          : enteredPin === expectedMgrKey;
        if (!isPinValid) {
          setErrorMsg(
            isMasterManager
              ? 'ভুল মাস্টার পিন! সঠিক Master PIN প্রদান করুন (Invalid Master PIN).'
              : 'ভুল ম্যানেজার পিন! সঠিক PIN প্রদান করুন (Invalid Manager PIN).'
          );
          setPasswordInput('');
          return;
        }
      }

      const isManager = isDesignatedManagerLogin;

      // 2. Search local single-member cache
      let localMemberData: any = null;
      try {
        const raw = localStorage.getItem(`canteen_member_${cleanDigits || cleanLower}`);
        if (raw) localMemberData = JSON.parse(raw);
      } catch {}

      // 3. Search nominal roll airmen (with prefix stripped)
      let matchedAirman = airmen.find(a => {
        const aBd = (a.bdNo || '').replace(/^BD\/?/i, '').trim().toLowerCase();
        const aBdDigits = (a.bdNo || '').replace(/\D/g, '').toLowerCase();
        const aId = (a.id || '').replace(/^airman-/i, '').trim().toLowerCase();
        return (cleanDigits && aBdDigits === cleanDigits) || aBd === cleanLower || aId === cleanLower;
      });

      // 4. Real-time Cloud Fallback: Query Firebase canteen_members directly if not found locally
      let cloudMember: any = null;
      if (!matchedCanteenMember && !localMemberData && !matchedAirman && !isMasterManager && !isCurrentManager) {
        setIsLoading(true);
        try {
          if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
            const fbMembers = await fetchCanteenMembersFromFirebase(undefined, 6000);
            cloudMember = fbMembers.find((m: any) => {
              const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
              const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
              const mBdRaw = String(m['BD No'] || m.bdNo || '').replace(/^BD\/?/i, '').trim().toLowerCase();
              return (cleanDigits && mBd === cleanDigits) || mBdRaw === cleanLower || mAid === cleanLower;
            }) || null;
          }
        } catch (err) {
          console.warn('Cloud Canteen_Member lookup error:', err);
        } finally {
          setIsLoading(false);
        }
      }

      const memberRecord = matchedCanteenMember || cloudMember || localMemberData;

      let airman: any = null;
      if (isMasterManager) {
        airman = {
          id: 'airman-48456',
          serNo: 1,
          code: '48456',
          bdNo: '48456',
          rank: 'LAC',
          name: 'Rizwan Islam',
          fullName: 'LAC Rizwan Islam',
          flightName: 'Avionics',
          trade: 'Special',
          mobileNo: '01700000000',
          active: true,
          photoUrl: ''
        };
      } else if (isCurrentManager && !matchedAirman && !memberRecord) {
        airman = {
          id: `airman-${cleanInput}`,
          serNo: 1,
          code: cleanInput,
          bdNo: cleanInput,
          rank: (cfg.managerName?.split(' ')[0] as any) || 'LAC',
          name: cfg.managerName ? cfg.managerName.replace(/^[A-Za-z\-]+\s+/, '') : 'Manager',
          fullName: cfg.managerName || 'Canteen Manager',
          flightName: 'Admin',
          trade: 'Manager',
          mobileNo: cfg.phone || '',
          active: true,
          photoUrl: cfg.adminImage || ''
        };
      } else if (matchedAirman) {
        airman = { ...matchedAirman };
      } else if (memberRecord) {
        const mRank = memberRecord.Rank || memberRecord.rank || 'LAC';
        const mSurname = memberRecord.Surname || memberRecord.surname || memberRecord.Name || 'Member';
        const mDp = memberRecord.DP || memberRecord.dp || '';
        const mContact = memberRecord.Contact || memberRecord['Mobile No'] || memberRecord.mobileNo || '';
        const mFlight = memberRecord.Flight || memberRecord.flight || 'Admin';
        const mTrade = memberRecord.Trade || memberRecord.trade || 'Canteen Member';

        airman = {
          id: memberRecord.airman_id || `airman-${cleanInput}`,
          serNo: 99,
          code: `${mRank}-${mSurname.slice(0, 3).toUpperCase()}`,
          bdNo: cleanInput,
          rank: mRank as any,
          name: mSurname,
          fullName: `${mRank} ${mSurname}`.trim(),
          flightName: mFlight as any,
          trade: mTrade,
          mobileNo: mContact,
          active: memberRecord.active !== false,
          photoUrl: mDp
        };
      }

      if (!airman) {
        setErrorMsg('Member ID not found. অনুগ্রহ করে সঠিক Member ID / BD নম্বর দিন।');
        return;
      }

      const updatedRecents = [cleanInput, ...canteenRecentLogins.filter(x => x !== cleanInput)].slice(0, 4);
      setCanteenRecentLogins(updatedRecents);
      localStorage.setItem('baf_canteen_recent_logins', JSON.stringify(updatedRecents));
      saveLastUsedIdForPortal('Canteen', cleanInput);

      let canteenData: any = memberRecord || null;
      if (!isMasterManager) {
        if (!canteenData) {
          try {
            const raw = localStorage.getItem(`canteen_member_${cleanInput.toLowerCase()}`);
            if (raw) canteenData = JSON.parse(raw);
          } catch {}
        }

        // Non-blocking background sync with Firebase to cache latest DPs & dues
        (async () => {
          try {
            if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
              const fbMembers = await fetchCanteenMembersFromFirebase(undefined, 6000);
              const found = fbMembers.find((m: any) => {
                const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
                const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
                return (cleanDigits && mBd === cleanDigits) || mAid === cleanLower;
              });
              if (found) {
                const freshData = {
                  dp: found.DP || '',
                  due: Number(found.Due) || 0,
                  rank: found.Rank || airman.rank,
                  surname: found.Surname || airman.name,
                  contact: found.Contact || airman.mobileNo,
                  bdNo: cleanInput
                };
                localStorage.setItem(`canteen_member_${cleanInput.toLowerCase()}`, JSON.stringify(freshData));
                if (freshData.dp) {
                  await fetchDirectImageUrl(freshData.dp);
                }
              }
            }
          } catch (err) {
            console.warn('Could not prefetch canteen member data in background:', err);
          }
        })();
      }

      const enrichedAirman: any = {
        ...airman,
        bdNo: cleanInput,
        photoUrl: isMasterManager ? '' : (memberRecord?.DP || memberRecord?.dp || canteenData?.dp || (isCurrentManager ? cfg.adminImage : '') || airman.photoUrl || ''),
        due: isMasterManager ? 0 : (memberRecord?.Due !== undefined ? Number(memberRecord.Due) : (memberRecord?.due !== undefined ? Number(memberRecord.due) : (canteenData?.due !== undefined ? canteenData.due : 0))),
        rank: isMasterManager ? 'LAC' : (memberRecord?.Rank || memberRecord?.rank || canteenData?.rank || airman.rank),
        surname: isMasterManager ? 'Rizwan Islam' : (memberRecord?.Surname || memberRecord?.surname || canteenData?.surname || airman.name),
        role: isManager ? 'manager' : 'employee'
      };

      // Pre-warm all Canteen local caches and background cloud pulls immediately upon login
      try {
        getCanteenMembersCache();
        getCanteenMenuCache();
        getRawInventoryItems();
        pullAllCanteenDataFromCloud({ isLoginSync: true }).catch(() => {});
        fetchCanteenMembersOnce(false).catch(() => {});
        fetchCanteenMenuOnce().catch(() => {});
        fetchCanteenConfigFromCloud().catch(() => {});
        preloadAllCanteenMedia();
      } catch {}

      setSuccessAirman(enrichedAirman);
      setIsCanteenAuth(true);
      setIsCanteenManagerMode(isManager);
      setLastUsedPortal('Canteen');
      try {
        sessionStorage.setItem(
          'baf_canteen_auth_state_v1',
          JSON.stringify({
            isCanteenAuth: true,
            isCanteenManagerMode: isManager,
            isMasterManager: isMasterManager,
            member: enrichedAirman,
          })
        );
      } catch {}
      return;
    }

    setIsLoading(true);
    const validation = await validateUserLogin(cleanInput, passwordInput, airmen);



    if (validation.success) {
      // Even if nominal airman is not found in local JSON, we should allow login if Supabase auth succeeds
      const airman = validation.airman || {
        id: validation.detailedUser?.id || cleanInput,
        bdNo: cleanInput,
        rank: validation.detailedUser?.rank || 'Unknown',
        name: validation.detailedUser?.name || 'Unknown',
        flightName: validation.detailedUser?.flightName || 'Unknown',
        trade: validation.detailedUser?.trade || 'Unknown',
      };
      const config = getAppConfig();
      const role = validation.detailedUser?.role || 'USER';
      
      if (isFeatureActive(config.maintenance) && role !== 'SUPER_ADMIN' && role !== 'OWNER') {
        setErrorMsg(config.maintenance.message || 'App is currently undergoing maintenance. Please try again later.');
        setIsLoading(false);
        return;
      }
      setSuccessAirman(airman);
      const assignedLoginRole = cleanInput === '48456' ? 'OWNER' : 'USER';
      setUserSession(airman as any, assignedLoginRole, validation.detailedUser);
      const updatedRecents = [cleanInput, ...officeRecentLogins.filter(x => x !== cleanInput)].slice(0, 4);
      setOfficeRecentLogins(updatedRecents);
      localStorage.setItem('baf_recent_logins', JSON.stringify(updatedRecents));
      localStorage.setItem('baf_last_used_id', cleanInput);
      saveLastUsedIdForPortal('Office', cleanInput);
      setLastUsedPortal('Office');
      
      setIsLoading(false);
      setIsSuccessAnimation(true);
      setTimeout(() => {
        onAuthenticated();
      }, 80);
    } else {
      setErrorMsg(validation.message || 'Invalid User ID or PIN.');
      setPasswordInput('');
      setIsLoading(false);
    }
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (resetStep === 1) {
      const cleanBd = resetBd.replace(/^BD\/?/i, '').trim().toLowerCase();
      const airman = airmen.find(a => a.bdNo.toLowerCase() === cleanBd);
      if (!airman) {
        setErrorMsg('User ID not found in Nominal Roll.');
        return;
      }
      setTargetAirman(airman);
      setResetStep(2);
    } 
    else if (resetStep === 2) {
      if (!targetAirman) return;
      if (resetName.trim().toLowerCase() !== targetAirman.name.toLowerCase()) {
        setErrorMsg('Name does not match our records.');
        return;
      }
      setResetStep(3);
    }
    else if (resetStep === 3) {
      if (!targetAirman) return;
      // Remove spaces or hyphens for comparison
      const cleanInputMobile = resetMobile.replace(/\D/g, '');
      const cleanTargetMobile = (targetAirman.mobileNo || '').replace(/\D/g, '');
      
      if (cleanInputMobile !== cleanTargetMobile || !cleanTargetMobile) {
        setErrorMsg('Mobile number does not match our records.');
        return;
      }
      setResetStep(4);
    }
    else if (resetStep === 4) {
      if (!newPass || !confirmPass) {
        setErrorMsg('Please enter both PIN fields.');
        return;
      }
      if (newPass !== confirmPass) {
        setErrorMsg('PINs do not match.');
        return;
      }
      if (!targetAirman) return;

      const users = getDetailedUsers(airmen);
      const cleanBd = targetAirman.bdNo.toLowerCase();
      let userDetail = users.find(u => u.bdNo.toLowerCase() === cleanBd);
      
      if (userDetail) {
        userDetail.password = newPass;
      } else {
        // Create new if not exists
        userDetail = {
          id: `user-login-${cleanBd}`,
          airmanId: targetAirman.id,
          bdNo: cleanBd,
          rank: targetAirman.rank,
          name: targetAirman.name,
          flightName: targetAirman.flightName,
          trade: targetAirman.trade,
          role: cleanBd === '48456' ? 'OWNER' : 'USER',
          password: newPass,
          status: 'ACTIVE',
          detailedAt: new Date().toISOString(),
          detailedBy: 'PIN Reset',
        };
        users.push(userDetail);
      }
      
      saveDetailedUsers(users);
      
      // Auto login after reset
      setSuccessAirman(targetAirman);
      setUserSession(targetAirman, userDetail.role, userDetail);
      setTimeout(() => {
        onAuthenticated();
      }, 800);
    }
  };

  const cancelReset = () => {
    setIsResetMode(false);
    setResetStep(1);
    setResetBd('');
    setResetName('');
    setResetMobile('');
    setNewPass('');
    setConfirmPass('');
    setErrorMsg('');
    setTargetAirman(null);
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-slate-50 dark:bg-slate-950 print:bg-white p-4 print:p-0 select-none overflow-x-hidden print:overflow-visible justify-center transition-colors">
      <div className="fixed top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none z-0 print:hidden" />
      <div className="fixed bottom-10 right-10 w-72 h-72 bg-sky-500/10 rounded-full blur-3xl pointer-events-none z-0 print:hidden" />
      
      {/* Content Area */}
      <div className={`w-full ${(activeTab === 'Canteen' && isCanteenAuth) ? 'flex-1 z-10 p-0 m-0' : 'max-w-[325px] sm:max-w-[340px] relative z-10'}`}>
        
        {(activeTab === 'Office' || (activeTab === 'Canteen' && !isCanteenAuth)) && (
          <div className="flex items-center justify-center mb-3">
            <div
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 shadow-sm"
              role="group"
              aria-label="Global Theme Selector"
            >
              {([
                { id: 'light', label: 'Light', icon: Sun },
                { id: 'dark', label: 'Dark', icon: Moon },
                { id: 'system', label: 'Auto', icon: Monitor },
              ] as const).map((opt) => {
                const Icon = opt.icon;
                const isSelected = themePreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThemePreference(opt.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(activeTab === 'Office' || (activeTab === 'Canteen' && !isCanteenAuth)) && (
          <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 sm:space-y-5 text-slate-900 dark:text-white text-center mb-16">
            {/* Header */}
            <div className="flex flex-col items-center space-y-2.5">
              <div className="flex items-center justify-center p-1">
                <Logo155UASU size="lg" />
              </div>
              <div>
                <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-[10px] font-black uppercase tracking-widest mb-1">
                  <Shield className="w-3 h-3" />
                  <span>{isResetMode ? 'PASSWORD RECOVERY' : (activeTab === 'Canteen' ? 'CANTEEN LOGIN PORTAL' : 'USER LOGIN PORTAL')}</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white flex items-center justify-center space-x-2">
                  <span>{activeTab === 'Canteen' ? (canteenConfig.name || 'CAFE UAV') : (canteenConfig.unitName || '155 UASU BAF')}</span>
                </h1>
                {(canteenConfig.unitName || canteenConfig.baseName) && activeTab === 'Canteen' && (
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mt-0.5">
                    {[canteenConfig.unitName || '155 UASU', canteenConfig.baseName || 'BAF BASE ZHR'].filter(Boolean).join(' • ')}
                  </p>
                )}
                {updateAvailable && (
                  <button
                    type="button"
                    onClick={() => setIsUpdateModalOpen(true)}
                    className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500/25 transition-all cursor-pointer animate-pulse mt-1"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>New Update v{updateAvailable.version_name} Available (Click to Update)</span>
                  </button>
                )}
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-50 dark:bg-red-950/70 border border-red-200 dark:border-red-800 rounded-xl flex items-start space-x-2 text-left text-xs text-red-700 dark:text-red-200 animate-fadeIn">
                <AlertCircle className="w-4 h-4 text-red-500 dark:text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successAirman && !isSuccessAnimation && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 rounded-xl flex items-center justify-center space-x-2 text-xs text-emerald-800 dark:text-emerald-200 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Verified: {successAirman.rank} {successAirman.fullName || successAirman.name}</span>
              </div>
            )}

            {isSuccessAnimation ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.88 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: "spring", stiffness: 350, damping: 25 }}
                className="py-5 flex flex-col items-center justify-center space-y-3.5"
              >
                <div className="relative flex items-center justify-center">
                  <motion.div
                    initial={{ scale: 0.8, opacity: 0.6 }}
                    animate={{ scale: [1, 1.45, 1.2], opacity: [0.6, 0.25, 0] }}
                    transition={{ duration: 0.9, repeat: Infinity }}
                    className="absolute w-16 h-16 rounded-full bg-emerald-500/30 blur-md"
                  />
                  <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center shadow-xl shadow-emerald-500/25 border border-emerald-400/40 text-white">
                    <Check className="w-7 h-7 stroke-[3]" />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/90 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-400 text-[10px] font-black uppercase tracking-widest">
                    <Sparkles className="w-3 h-3" />
                    <span>Access Granted</span>
                  </div>
                  <h2 className="text-lg font-black text-slate-900 dark:text-white">
                    {successAirman?.rank} {successAirman?.fullName || successAirman?.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    BD/{successAirman?.bdNo || bdInput} • {[canteenConfig.unitName || '155 UASU', canteenConfig.baseName].filter(Boolean).join(' • ')}
                  </p>
                </div>

                <div className="w-40 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mt-1">
                  <motion.div
                    initial={{ width: "0%" }}
                    animate={{ width: "100%" }}
                    transition={{ duration: 0.45, ease: "easeInOut" }}
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-400"
                  />
                </div>
              </motion.div>
            ) : !isResetMode ? (
              <form onSubmit={handleSubmit} className="space-y-4 pt-1" ref={loginPinRef}>
                {(() => {
                  const isUserIdFloating = isUserIdFocused || bdInput.trim().length > 0;
                  const isPinFloating = isPasswordFocused || passwordInput.trim().length > 0;
                  const cleanTypedDigits = bdInput.replace(/\D/g, '').trim().toLowerCase();
                  const currentCfg = getCanteenConfig();
                  const activeMgrDigits = String(currentCfg?.managerBdNo || canteenConfig?.managerBdNo || '471467').replace(/\D/g, '').trim().toLowerCase();
                  const isCanteenManagerTyped = Boolean(
                    cleanTypedDigits && (
                      cleanTypedDigits === '48456' ||
                      (activeMgrDigits && cleanTypedDigits === activeMgrDigits) ||
                      getCanteenMembersCache().some((m: any) => {
                        const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
                        const mRole = String(m.Role || m.role || '').trim().toLowerCase();
                        return mBd === cleanTypedDigits && mRole === 'manager';
                      })
                    )
                  );
                  const shouldShowPinBox = activeTab !== 'Canteen' || isCanteenManagerTyped;

                  return (
                    <>
                      <div className="text-left relative pt-1">
                        <div className="relative">
                          <input
                            id="login-user-id"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={bdInput}
                            onChange={(e) => {
                              const val = e.target.value.replace(/[^0-9]/g, '');
                              setBdInput(val);
                              setErrorMsg('');
                              if (targetAirman) setTargetAirman(null);
                              if (activeTab === 'Canteen') {
                                saveLastUsedIdForPortal('Canteen', val);
                              } else if (activeTab === 'Office') {
                                saveLastUsedIdForPortal('Office', val);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (
                                ['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) ||
                                e.ctrlKey || e.metaKey
                              ) {
                                return;
                              }
                              if (!/^[0-9]$/.test(e.key)) {
                                e.preventDefault();
                              }
                            }}
                            onPaste={(e) => {
                              e.preventDefault();
                              const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                              if (pasted) {
                                setBdInput(pasted);
                                setErrorMsg('');
                                if (activeTab === 'Canteen') {
                                  saveLastUsedIdForPortal('Canteen', pasted);
                                } else if (activeTab === 'Office') {
                                  saveLastUsedIdForPortal('Office', pasted);
                                }
                              }
                            }}
                            onFocus={() => {
                              setIsUserIdFocused(true);
                              setIsPasswordFocused(false);
                            }}
                            onBlur={() => {
                              setTimeout(() => setIsUserIdFocused(false), 200);
                              const cleanInput = bdInput.replace(/^BD\/?/i, '').replace(/[^0-9]/g, '').trim();
                              if (cleanInput) {
                                if (activeTab === 'Canteen') {
                                  saveLastUsedIdForPortal('Canteen', cleanInput);
                                } else if (activeTab === 'Office') {
                                  saveLastUsedIdForPortal('Office', cleanInput);
                                  const found = airmen.find(
                                    (a) => (a.bdNo || '').replace(/^BD\/?/i, '').replace(/[^0-9]/g, '').trim().toLowerCase() === cleanInput.toLowerCase()
                                  );
                                  setTargetAirman(found || null);
                                }
                              }
                            }}
                            className={`w-full bg-slate-50 dark:bg-slate-900 border rounded-xl px-3.5 py-3 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none transition-all duration-200 ${
                              isUserIdFocused
                                ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                                : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                            }`}
                            placeholder=""
                            autoComplete="username"
                          />
                          <label
                            htmlFor="login-user-id"
                            className={`absolute left-3.5 pointer-events-none transition-all duration-200 ease-out select-none ${
                              isUserIdFloating
                                ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 z-10 ' +
                                  (isUserIdFocused ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400')
                                : 'top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 dark:text-slate-400 tracking-wider bg-transparent'
                            }`}
                          >
                            {activeTab === 'Canteen' ? 'MEMBER ID' : 'USER ID'}
                          </label>
                        </div>

                        {recentLogins.length > 0 && isUserIdFocused && (
                          <div className="mt-2 p-2 bg-slate-100 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
                            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 px-1">Recent Accounts</div>
                            {recentLogins.map((id) => (
                              <div key={id} className="flex items-center justify-between p-1.5 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-lg group transition-colors">
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => {
                                    setBdInput(id.replace(/[^0-9]/g, ''));
                                    setIsUserIdFocused(false);
                                    setIsPasswordFocused(true);
                                    if (activeTab === 'Canteen') {
                                      saveLastUsedIdForPortal('Canteen', id);
                                    } else {
                                      saveLastUsedIdForPortal('Office', id);
                                      const found = airmen.find((a) => a.bdNo === id);
                                      setTargetAirman(found || null);
                                    }
                                  }}
                                  className="flex-1 text-left font-mono text-xs text-slate-700 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white flex items-center space-x-2"
                                >
                                  <Lock className="w-3 h-3 text-slate-400 dark:text-slate-500 group-hover:text-emerald-500 dark:group-hover:text-emerald-400" />
                                  <span>{id}</span>
                                </button>
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => removeRecent(id)}
                                  className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-500 dark:hover:text-red-400 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors ml-2"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {shouldShowPinBox && (
                        <div className="text-left relative pt-1 animate-fadeIn">
                          <div className="relative">
                            <input
                              id="login-pin"
                              type="text"
                              style={{ WebkitTextSecurity: showPin ? 'none' : 'disc' }}
                              inputMode="numeric"
                              pattern="[0-9]*"
                              value={passwordInput}
                              onChange={(e) => {
                                setPasswordInput(e.target.value.replace(/[^0-9]/g, ''));
                                setErrorMsg('');
                              }}
                              onKeyDown={(e) => {
                                if (
                                  ['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) ||
                                  e.ctrlKey || e.metaKey
                                ) {
                                  return;
                                }
                                if (!/^[0-9]$/.test(e.key)) {
                                  e.preventDefault();
                                }
                              }}
                              onPaste={(e) => {
                                e.preventDefault();
                                const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                                if (pasted) {
                                  setPasswordInput(pasted);
                                  setErrorMsg('');
                                }
                              }}
                              onFocus={() => {
                                setIsPasswordFocused(true);
                                setIsUserIdFocused(false);
                              }}
                              onBlur={() => {
                                setIsPasswordFocused(false);
                              }}
                              className={`w-full bg-slate-50 dark:bg-slate-900 border rounded-xl px-3.5 py-3 pr-11 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none transition-all duration-200 ${
                                isPasswordFocused
                                  ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                                  : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                              }`}
                              placeholder=""
                              autoComplete="current-password"
                            />
                            <label
                              htmlFor="login-pin"
                              className={`absolute left-3.5 pointer-events-none transition-all duration-200 ease-out select-none ${
                                isPinFloating
                                  ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 z-10 ' +
                                    (isPasswordFocused ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400')
                                  : 'top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 dark:text-slate-400 tracking-wider bg-transparent'
                              }`}
                            >
                              PIN
                            </label>
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setShowPin(!showPin)}
                              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer z-10"
                            >
                              {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
                
                <button
                  type="submit"
                  disabled={isLoading || !!successAirman}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold tracking-wide uppercase transition-all flex items-center justify-center space-x-2 cursor-pointer shadow-lg disabled:opacity-50"
                >
                  {isLoading ? (
                    <span className="flex items-center justify-center space-x-2">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-200" />
                      <span className="tracking-widest animate-pulse">VERIFYING PIN...</span>
                    </span>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      <span>Login</span>
                    </>
                  )}
                </button>

                {activeTab !== 'Canteen' && (<div className="text-center mt-3">
                  <button
                    type="button"
                    onClick={() => { setIsResetMode(true); setErrorMsg(''); }}
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer underline"
                  >
                    Forgot Login PIN?
                  </button>
                </div>)}
              </form>
            ) : (
              /* PIN Reset Flow */
              <form onSubmit={handleNextStep} className="space-y-4 animate-fadeIn">
                {resetStep === 1 && (
                  <div className="space-y-1.5 text-left">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Step 1: Enter User ID (User ID)</label>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={resetBd}
                        onChange={(e) => setResetBd(e.target.value.replace(/[^0-9]/g, ''))}
                        onKeyDown={(e) => {
                          if (
                            ['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) ||
                            e.ctrlKey || e.metaKey
                          ) {
                            return;
                          }
                          if (!/^[0-9]$/.test(e.key)) {
                            e.preventDefault();
                          }
                        }}
                        onPaste={(e) => {
                          e.preventDefault();
                          const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                          if (pasted) setResetBd(pasted);
                        }}
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-all text-sm"
                        placeholder=""
                        required
                        autoFocus
                      />
                    </div>
                  </div>
                )}
                
                {resetStep === 2 && (
                  <div className="space-y-1.5 text-left">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Step 2: Enter Your Full Name</label>
                    <input
                      type="text"
                      value={resetName}
                      onChange={(e) => setResetName(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-bold placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-all text-sm"
                      placeholder="e.g. Rasel"
                      required
                      autoFocus
                    />
                  </div>
                )}

                {resetStep === 3 && (
                  <div className="space-y-1.5 text-left">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Step 3: Enter Your Mobile Number</label>
                    <input
                      type="tel"
                      value={resetMobile}
                      onChange={(e) => setResetMobile(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-all text-sm"
                      placeholder="e.g. 01711223344"
                      required
                      autoFocus
                    />
                  </div>
                )}

                {resetStep === 4 && (
                  <div className="space-y-3.5 text-left">
                    <div className="space-y-1.5" ref={resetPinRef}>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Enter New PIN</label>
                      <input
                        type="text"
                        style={{ WebkitTextSecurity: "disc" }}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={newPass}
                        onChange={(e) => { setNewPass(e.target.value.replace(/[^0-9]/g, '')); setErrorMsg(''); }}
                        onKeyDown={(e) => {
                          if (
                            ['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) ||
                            e.ctrlKey || e.metaKey
                          ) {
                            return;
                          }
                          if (!/^[0-9]$/.test(e.key)) {
                            e.preventDefault();
                          }
                        }}
                        onPaste={(e) => {
                          e.preventDefault();
                          const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                          if (pasted) {
                            setNewPass(pasted);
                            setErrorMsg('');
                          }
                        }}
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-all text-sm"
                        placeholder="Enter New PIN"
                        required
                      />
                    </div>
                    <div className="space-y-1.5" ref={confirmPinRef}>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Confirm Your PIN</label>
                      <input
                        type="text"
                        style={{ WebkitTextSecurity: "disc" }}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={confirmPass}
                        onChange={(e) => { setConfirmPass(e.target.value.replace(/[^0-9]/g, '')); setErrorMsg(''); }}
                        onKeyDown={(e) => {
                          if (
                            ['Backspace', 'Delete', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) ||
                            e.ctrlKey || e.metaKey
                          ) {
                            return;
                          }
                          if (!/^[0-9]$/.test(e.key)) {
                            e.preventDefault();
                          }
                        }}
                        onPaste={(e) => {
                          e.preventDefault();
                          const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                          if (pasted) {
                            setConfirmPass(pasted);
                            setErrorMsg('');
                          }
                        }}
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-all text-sm"
                        placeholder="Confirm New PIN"
                        required
                      />
                    </div>
                  </div>
                )}

                <div className="flex space-x-2.5 pt-1">
                  <button
                    type="button"
                    onClick={cancelReset}
                    className="flex-1 py-2.5 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-white rounded-xl font-bold transition-colors shadow-sm cursor-pointer text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold transition-colors shadow-lg flex items-center justify-center space-x-1 cursor-pointer text-xs"
                  >
                    <span>{resetStep === 4 ? 'Save PIN' : 'Next'}</span>
                    {resetStep < 4 && <ChevronRight className="w-4 h-4" />}
                  </button>
                </div>
              </form>
            )}
            <AppDownloadBlock />
          </div>
        )}

        {activeTab === 'Canteen' && isCanteenAuth && (
          <Suspense fallback={null}>
            <CanteenLayout 
               initialMember={successAirman ? { 
                 name: (successAirman.rank && successAirman.name) ? (successAirman.rank + ' ' + successAirman.name) : (successAirman.name || successAirman.fullName || 'Guest'), 
                 bdNo: successAirman.bdNo, 
                 role: (isCanteenManagerMode || (successAirman as any)?.role === 'manager') ? 'manager' : 'employee', 
                 photoUrl: successAirman.photoUrl,
                 due: (successAirman as any)?.due
               } : undefined}
               onBack={() => { 
                 try {
                   sessionStorage.removeItem('baf_canteen_auth_state_v1');
                 } catch {}
                 setIsCanteenAuth(false); 
                 setIsCanteenManagerMode(false); 
                 setBdInput((getLastUsedIdForPortal('Canteen') || canteenRecentLogins[0] || '').replace(/[^0-9]/g, '')); 
                 setPasswordInput(''); 
                 setSuccessAirman(null); 
                 setTargetAirman(null); 
                 setLastUsedPortal('Canteen');
               }} 
            />
          </Suspense>
        )}
      </div>

      {/* In-App Software Update Modal on Login Screen - ONLY in APK */}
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
};
