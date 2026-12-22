import React, { useState, useEffect, useRef, Suspense, lazy, startTransition } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../../../firebase';
import { fetchCanteenMembersFromFirebase, getPendingDeltaCount } from '../../../services/firebaseFirestoreService';
import { localDb } from '../../../services/localDatabase';
import { useTranslation } from 'react-i18next';
import { formatMoney } from '../i18n';
import { getCanteenConfig, resolveImageUrl, fetchCanteenConfigFromCloud, CanteenConfig, getCleanCanteenName } from '../utils/canteenSettings';
import { getCanteenMenuCache, fetchCanteenMenuOnce, getCanteenMembersCache, fetchCanteenMembersOnce } from '../utils/canteenMenuData';
import { getRawInventoryItems } from '../utils/recipeManager';
import { autoCheckInitialCleanSlate } from '../utils/resetCanteenData';
import { initCanteenCloudSync, pullAllCanteenDataFromCloud, getCanteenCloudSyncStatus, CloudSyncStatus, preloadImage, preloadAllCanteenMedia } from '../utils/canteenCloudSync';
import { preloadAllCanteenModules } from '../utils/preloadCanteen';
import { useGlobalTheme } from '../../../utils/themeManager';

const FirebaseQuotaPopupModal = lazy(() => import('../../../components/FirebaseQuotaPopupModal').then(m => ({ default: m.FirebaseQuotaPopupModal })));
const EmployeeDashboard = lazy(() => import('../pages/EmployeeDashboard').then(m => ({ default: m.EmployeeDashboard })));
const PersonalPortal = lazy(() => import('../pages/PersonalPortal').then(m => ({ default: m.PersonalPortal })));
const ManagerDashboard = lazy(() => import('../pages/ManagerDashboard').then(m => ({ default: m.ManagerDashboard })));
const PosSales = lazy(() => import('../pages/PosSales').then(m => ({ default: m.PosSales })));
const MemberDB = lazy(() => import('../pages/MemberDB').then(m => ({ default: m.MemberDB })));
const CanteenInventory = lazy(() => import('../pages/CanteenInventory').then(m => ({ default: m.CanteenInventory })));
const RawInventoryManagement = lazy(() => import('../pages/RawInventoryManagement').then(m => ({ default: m.RawInventoryManagement })));
const Expenditures = lazy(() => import('../pages/Expenditures').then(m => ({ default: m.Expenditures })));
const CanteenReports = lazy(() => import('../pages/CanteenReports').then(m => ({ default: m.CanteenReports })));
const CanteenSettings = lazy(() => import('../pages/CanteenSettings').then(m => ({ default: m.CanteenSettings })));
const MasterControlPanel = lazy(() => import('../pages/MasterControlPanel').then(m => ({ default: m.MasterControlPanel })));
const CanteenFund = lazy(() => import('../pages/CanteenFund').then(m => ({ default: m.CanteenFund })));
const DueRegister = lazy(() => import('../pages/DueRegister').then(m => ({ default: m.DueRegister })));
const RawDistributionPage = lazy(() => import('../pages/RawDistributionPage').then(m => ({ default: m.RawDistributionPage })));
const AirmanProfileModal = lazy(() => import('../../../components/AirmanProfileModal').then(m => ({ default: m.AirmanProfileModal })));
const DataRestoreModal = lazy(() => import('./DataRestoreModal').then(m => ({ default: m.DataRestoreModal })));

import { Wallet, LayoutDashboard, Coffee, Search, List, CreditCard, ArrowLeft, Utensils, Wifi, HelpCircle, LogIn, Grid, Package as Pkg, ShoppingCart, Users, Banknote, BarChart2, Settings as SettingsIcon, PieChart, Package, UserCircle, X, Menu, User, Eye, EyeOff, Lock, Phone, UtensilsCrossed, Boxes, ClipboardList, Cloud, RefreshCw, Receipt, KeyRound, ChefHat, Landmark, Layers, History, PanelLeft, PanelLeftClose, ChevronDown, LogOut, ShieldCheck } from 'lucide-react';

interface CanteenLayoutProps {
  initialMember?: { name: string, bdNo: string, role?: 'employee'|'manager', photoUrl?: string, due?: number };
  onBack: () => void;
}

export const CanteenLayout: React.FC<CanteenLayoutProps> = ({ onBack, initialMember }) => {
  const { isDark } = useGlobalTheme();
  const { t, i18n } = useTranslation();
  const [canteenConfig, setCanteenConfig] = useState<CanteenConfig>(() => getCanteenConfig());
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(() => getCanteenCloudSyncStatus());
  const [isQuotaFull, setIsQuotaFull] = useState<boolean>(() => isFirestoreQuotaExceeded());
  const [pendingDeltaCount, setPendingDeltaCount] = useState<number>(() => getPendingDeltaCount());

  const cleanBdInitial = initialMember?.bdNo ? initialMember.bdNo.replace(/^BD\/?/i, '').trim() : '';
  const currentMgrBd = (canteenConfig.managerBdNo || '475268').replace(/^BD\/?/i, '').trim().toLowerCase();
  const isMasterManager = cleanBdInitial.toLowerCase() === '48456';
  // Master ID 48456 or a designated Manager who authenticated with PIN on Login Portal enters Manager mode
  const isManager = isMasterManager || initialMember?.role === 'manager';

  const [activeTab, setActiveTab] = useState<string>(isManager ? 'manager_dashboard' : 'personal_portal');

  const switchTab = (tabId: string) => {
    startTransition(() => {
      setActiveTab(tabId);
    });
    try {
      const container = document.getElementById('canteen-main-content');
      if (container) container.scrollTop = 0;
    } catch {}
  };

  const cachedMember = (() => {
    if (!cleanBdInitial || isMasterManager) return null;
    try {
      const raw = localStorage.getItem(`canteen_member_${cleanBdInitial.toLowerCase()}`);
      if (raw) return JSON.parse(raw);
      // Secondary check: look up in full members cache
      const rawAll = localStorage.getItem('canteen_members_cache');
      if (rawAll) {
        const list = JSON.parse(rawAll);
        if (Array.isArray(list)) {
          const found = list.find((m: any) => String(m['BD No'] || m.airman_id || '').replace(/\D/g, '') === cleanBdInitial);
          if (found) {
            return {
              dp: found.DP || '',
              due: Number(found.Due) || 0,
              rank: found.Rank || '',
              surname: found.Surname || '',
              contact: found.Contact || found['Mobile No'] || '',
              bdNo: cleanBdInitial,
              role: found.Role || ''
            };
          }
        }
      }
    } catch { return null; }
    return null;
  })();

  // Check if current user is the designated Manager (Master ID 48456, Manager BD No, or Member with Manager role)
  const isDesignatedManager = (() => {
    const userBdClean = String(cleanBdInitial || initialMember?.bdNo || '').replace(/\D/g, '');
    const mgrBdClean = String(canteenConfig.managerBdNo || currentMgrBd || '475268').replace(/\D/g, '');
    if (userBdClean === '48456') return true;
    if (mgrBdClean && userBdClean === mgrBdClean) return true;
    if (String(initialMember?.role || '').toLowerCase() === 'manager') return true;
    if (String(cachedMember?.role || '').toLowerCase() === 'manager') return true;
    return false;
  })();

  const initialDp = isMasterManager 
    ? '' 
    : (initialMember?.photoUrl || cachedMember?.dp || '');
  const [customerDp, setCustomerDp] = useState<string>(initialDp);

  const initialName = isMasterManager
    ? 'LAC Rizwan Islam'
    : (initialMember ? initialMember.name : (cachedMember ? `${cachedMember.rank || ''} ${cachedMember.surname || ''}`.trim() : 'Guest'));

  const [currentUser, setCurrentUser] = useState<any>({ 
    name: initialName, 
    role: isManager ? 'manager' : 'employee', 
    bdNo: initialMember?.bdNo || cleanBdInitial, 
    DP: initialDp,
    due: isManager ? 0 : (initialMember?.due !== undefined ? initialMember.due : (cachedMember?.due !== undefined ? cachedMember.due : 0))
  });

  // Active manager view renders directly to prevent multi-tab background re-render lag
  const [showLogin, setShowLogin] = useState(false);
  const [loginTab, setLoginTab] = useState<'member'|'manager'>('manager');
  const [loginInput, setLoginInput] = useState('');
  const [managerOtp, setManagerOtp] = useState<string[]>(['', '', '', '']);
  const [isOtpError, setIsOtpError] = useState(false);
  const [isOtpSuccess, setIsOtpSuccess] = useState(false);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [showManagerPassword, setShowManagerPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    overview: true,
    billing: true,
    kitchen: true,
    finance: true,
    portal: true,
  });
  const toggleSection = (sec: string) => {
    setOpenSections((prev) => ({ ...prev, [sec]: !prev[sec] }));
  };
  const [showCustomerProfile, setShowCustomerProfile] = useState(false);
  const [currentCustomerAirman, setCurrentCustomerAirman] = useState<any>(null);
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  // Dynamic document title synced with Canteen Name
  useEffect(() => {
    document.title = `${getCleanCanteenName(canteenConfig)} | Canteen Management`;
  }, [canteenConfig.name]);

  // Cloud config synchronization & eager pre-warming on mount
  useEffect(() => {
    document.title = `${getCleanCanteenName(canteenConfig)} | Canteen Management`;
    autoCheckInitialCleanSlate();
    const cleanupCloudSync = initCanteenCloudSync({ isLoginSync: true });

    // Instant pre-warming of Members, Menu items (with DPs), Raw Inventory, Modules, and Media right after login
    preloadAllCanteenModules();
    getCanteenMembersCache();
    getCanteenMenuCache();
    getRawInventoryItems();
    fetchCanteenMembersOnce(false).catch(() => {});
    fetchCanteenMenuOnce().catch(() => {});
    preloadAllCanteenMedia();

    fetchCanteenConfigFromCloud().then(cfg => {
      if (cfg) setCanteenConfig(cfg);
    });

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'canteen_settings') {
        setTimeout(() => {
          setCanteenConfig(getCanteenConfig());
        }, 0);
      }
    };
    const handleSettingsUpdated = (e: any) => {
      setTimeout(() => {
        if (e.detail) {
          setCanteenConfig(e.detail);
        } else {
          setCanteenConfig(getCanteenConfig());
        }
      }, 0);
    };
    const handleCloudSyncStatus = (e: any) => {
      setTimeout(() => {
        if (e.detail) {
          setCloudSyncStatus(e.detail);
        }
        setIsQuotaFull(isFirestoreQuotaExceeded());
        setPendingDeltaCount(getPendingDeltaCount());
      }, 0);
    };
    const handleQuotaOrDeltaStatus = () => {
      setIsQuotaFull(isFirestoreQuotaExceeded());
      setPendingDeltaCount(getPendingDeltaCount());
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('canteen_settings_updated', handleSettingsUpdated);
    window.addEventListener('canteen_cloud_sync_status', handleCloudSyncStatus);
    window.addEventListener('baf_firebase_quota_status', handleQuotaOrDeltaStatus);
    window.addEventListener('baf_pending_delta_updated', handleQuotaOrDeltaStatus);

    return () => {
      cleanupCloudSync();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('canteen_settings_updated', handleSettingsUpdated);
      window.removeEventListener('canteen_cloud_sync_status', handleCloudSyncStatus);
      window.removeEventListener('baf_firebase_quota_status', handleQuotaOrDeltaStatus);
      window.removeEventListener('baf_pending_delta_updated', handleQuotaOrDeltaStatus);
    };
  }, []);

  // Fetch customer DP from Canteen table or local DB whenever currentUser changes
  useEffect(() => {
    let isMounted = true;
    if (currentUser.role !== 'manager') {
      const cleanBd = currentUser.bdNo ? currentUser.bdNo.replace(/^BD\/?/i, '').trim() : '';
      
      // 0. Instant synchronous display from local cache (0ms delay)
      if (cleanBd) {
        try {
          const rawMember = localStorage.getItem(`canteen_member_${cleanBd.toLowerCase()}`);
          if (rawMember) {
            const parsed = JSON.parse(rawMember);
            if (parsed.dp) {
              setCustomerDp(parsed.dp);
              setCurrentUser((prev: any) => ({ ...prev, DP: parsed.dp }));
              preloadImage(parsed.dp);
            }
          }
        } catch {}
      }

      const fetchCustomerPhoto = async () => {
        try {
          // 1. Check local cache & Firebase canteen_members
          let membersList: any[] = [];
          try {
            const rawAll = localStorage.getItem('canteen_members_cache');
            if (rawAll) {
              const parsed = JSON.parse(rawAll);
              if (Array.isArray(parsed)) membersList = parsed;
            }
          } catch {}

          if (membersList.length === 0 && isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
            membersList = await fetchCanteenMembersFromFirebase().catch(() => []);
          }

          if (cleanBd && membersList.length > 0) {
            const match = membersList.find((m: any) => {
              const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
              const mAid = String(m.airman_id || '').replace(/^airman-/i, '');
              return mBd === cleanBd || mAid === cleanBd;
            });
            if (match && match.DP) {
              if (isMounted) {
                setCustomerDp(match.DP);
                setCurrentUser((prev: any) => {
                  if (prev?.DP === match.DP) return prev;
                  return { ...prev, DP: match.DP };
                });
              }
              try {
                localStorage.setItem(`canteen_member_${cleanBd.toLowerCase()}`, JSON.stringify({
                  dp: match.DP,
                  due: Number(match.Due) || 0,
                  rank: match.Rank,
                  surname: match.Surname,
                  contact: match.Contact,
                  bdNo: cleanBd
                }));
              } catch {}
              return;
            }
          }

          // 2. Check by Surname/Name if BD No didn't yield a DP
          if (currentUser.name && currentUser.name !== 'Guest' && membersList.length > 0) {
            const parts = currentUser.name.trim().split(/\s+/);
            const surname = (parts[parts.length - 1] || '').toLowerCase();
            if (surname) {
              const match = membersList.find((m: any) => String(m.Surname || '').toLowerCase().includes(surname) && m.DP);
              if (match?.DP) {
                if (isMounted) setCustomerDp(match.DP);
                return;
              }
            }
          }

          // 3. Fallback to local airmen database
          const airmen = await localDb.getAirmen();
          const airman = airmen.find(a => (cleanBd && a.bdNo?.toLowerCase() === cleanBd.toLowerCase()) || (currentUser.name && a.name?.toLowerCase().includes(currentUser.name.toLowerCase())));
          if (airman?.photoUrl && isMounted) {
            setCustomerDp(airman.photoUrl);
          }
        } catch (err) {
          console.warn('Error fetching customer DP:', err);
        }
      };

      fetchCustomerPhoto();
    }
    return () => { isMounted = false; };
  }, [currentUser.bdNo, currentUser.name, currentUser.role]);

  const handleCustomerProfileClick = async () => {
    if (currentUser.role === 'manager') return;
    try {
      const cleanBd = currentUser.bdNo ? currentUser.bdNo.replace(/^BD\/?/i, '').trim() : '';
      
      // 1. Instant local resolution from cachedMember or local members cache (0ms latency)
      let canteenMember: any = cachedMember;
      if (!canteenMember && cleanBd) {
        try {
          const raw = localStorage.getItem('canteen_members_cache');
          if (raw) {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) {
              canteenMember = list.find((m: any) => String(m['BD No'] || m.airman_id || '').replace(/\D/g, '') === cleanBd);
            }
          }
        } catch {}
      }

      if (!canteenMember && isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
        const fbMembers = await fetchCanteenMembersFromFirebase().catch(() => []);
        if (cleanBd) {
          canteenMember = fbMembers.find((m: any) => {
            const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
            const mAid = String(m.airman_id || '').replace(/^airman-/i, '');
            return mBd === cleanBd || mAid === cleanBd;
          });
        }
        if (!canteenMember && currentUser.name && currentUser.name !== 'Guest') {
          const parts = currentUser.name.trim().split(/\s+/);
          const surname = (parts[parts.length - 1] || '').toLowerCase();
          if (surname) {
            canteenMember = fbMembers.find((m: any) => String(m.Surname || '').toLowerCase().includes(surname));
          }
        }
      }

      // Also get supplementary info from localDb airmen if available (e.g. trade, flight)
      const airmen = await localDb.getAirmen();
      let found = airmen.find(a => (cleanBd && a.bdNo?.toLowerCase() === cleanBd.toLowerCase()));
      if (!found && currentUser.bdNo) {
        found = airmen.find(a => a.bdNo?.toLowerCase() === cleanBd.toLowerCase() || a.bdNo?.toLowerCase() === currentUser.bdNo?.toLowerCase());
      }
      if (!found && currentUser.name) {
        const matchName = currentUser.name.toLowerCase();
        found = airmen.find(a => {
          const fullName = `${a.rank} ${a.name}`.toLowerCase();
          return fullName.includes(matchName) || matchName.includes(a.name.toLowerCase());
        });
      }

      let finalCustomerAirman: any = null;
      if (canteenMember) {
        const bdNum = canteenMember['BD No'] || cleanBd || 'N/A';
        const rank = canteenMember['Rank'] || found?.rank || 'LAC';
        const surname = canteenMember['Surname'] || found?.name || currentUser.name || 'Customer';
        const dp = canteenMember['DP'] || customerDp || found?.photoUrl || currentUser.DP || '';
        const contact = canteenMember['Contact'] || canteenMember['Mobile No'] || found?.mobileNo || 'N/A';
        const due = Number(canteenMember.Due ?? canteenMember.due ?? canteenMember.baki ?? 0);

        finalCustomerAirman = {
          id: canteenMember.airman_id || found?.id || `airman-${bdNum}`,
          serNo: found?.serNo || 1,
          code: bdNum,
          bdNo: bdNum,
          rank: rank,
          name: surname,
          fullName: `${rank} ${surname}`.trim(),
          trade: found?.trade || 'Canteen Member',
          addressBlock: found?.addressBlock || 'N/A',
          mobileNo: contact,
          flightName: found?.flightName || 'Admin',
          remarks: found?.remarks || 'Canteen Customer',
          active: true,
          photoUrl: dp,
          canteenDue: due,
          canteenMember: canteenMember
        };
      } else if (found) {
        finalCustomerAirman = {
          ...found,
          photoUrl: customerDp || currentUser.DP || found.photoUrl || '',
          canteenDue: 0
        };
      } else {
        finalCustomerAirman = {
          id: 'cust-' + (cleanBd || '1'),
          serNo: 1,
          code: cleanBd || 'CUST',
          bdNo: currentUser.bdNo || cleanBd || 'N/A',
          rank: (currentUser.name?.split(' ')[0] as any) || 'LAC',
          name: currentUser.name ? currentUser.name.replace(/^[A-Za-z\-]+\s+/, '') : 'Customer',
          fullName: currentUser.name || 'Customer',
          trade: 'Canteen Member',
          addressBlock: 'N/A',
          mobileNo: 'N/A',
          flightName: 'Admin',
          remarks: 'Canteen Customer',
          active: true,
          photoUrl: customerDp || currentUser.DP || '',
          canteenDue: 0
        };
      }

      setCurrentCustomerAirman(finalCustomerAirman);
      setShowCustomerProfile(true);
    } catch (e) {
      console.error('Error opening customer profile', e);
    }
  };

  
  useEffect(() => {
    if (showLogin && loginTab === 'manager') {
      setManagerOtp(['', '', '', '']);
      setIsOtpError(false);
      setIsOtpSuccess(false);
      setLoginError('');
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 100);
    }
  }, [showLogin, loginTab]);

  const verifyManagerOtp = (pin: string) => {
    const validKey = (canteenConfig.password || (canteenConfig as any).adminPassword || '1111').trim();
    const validMasterPin = String(canteenConfig.masterPin || '53539919').trim();
    const entered = pin.trim();
    const matchedMaster = entered === validMasterPin;

    if (entered === validKey || matchedMaster) {
      setIsOtpSuccess(true);
      setIsOtpError(false);
      setLoginError('✓ System Key Matched! Logging in...');
      setTimeout(() => {
        setCurrentUser({
          name: matchedMaster ? 'LAC Rizwan Islam' : (canteenConfig.managerName || 'Canteen Manager'),
          role: 'manager',
          bdNo: matchedMaster ? '48456' : (canteenConfig.managerBdNo || '')
        });
        setActiveTab('manager_dashboard');
        setShowLogin(false);
        setManagerOtp(['', '', '', '']);
        setIsOtpSuccess(false);
        setLoginInput('');
        setLoginError('');
      }, 350);
    } else {
      setIsOtpError(true);
      setLoginError('✗ Incorrect System Key. Auto resetting...');
      setTimeout(() => {
        setManagerOtp(['', '', '', '']);
        setIsOtpError(false);
        setLoginError('Incorrect 4-digit System Key. Default is 1111.');
        otpInputRefs.current[0]?.focus();
      }, 650);
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    const rawDigits = val.replace(/\D/g, '');
    if (!rawDigits) {
      const newOtp = [...managerOtp];
      newOtp[index] = '';
      setManagerOtp(newOtp);
      return;
    }

    if (rawDigits.length > 1) {
      const chars = rawDigits.slice(0, 4).split('');
      const newOtp = [...managerOtp];
      chars.forEach((c, i) => {
        if (i < 4) newOtp[i] = c;
      });
      setManagerOtp(newOtp);
      setIsOtpError(false);
      setLoginError('');
      const targetIdx = Math.min(chars.length, 3);
      otpInputRefs.current[targetIdx]?.focus();
      if (newOtp.every(d => d !== '') && newOtp.length === 4) {
        verifyManagerOtp(newOtp.join(''));
      }
      return;
    }

    const char = rawDigits.charAt(rawDigits.length - 1);
    const newOtp = [...managerOtp];
    newOtp[index] = char;
    setManagerOtp(newOtp);
    setIsOtpError(false);
    setLoginError('');

    if (index < 3) {
      otpInputRefs.current[index + 1]?.focus();
    }

    if (newOtp.every(d => d !== '')) {
      verifyManagerOtp(newOtp.join(''));
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (!managerOtp[index] && index > 0) {
        const newOtp = [...managerOtp];
        newOtp[index - 1] = '';
        setManagerOtp(newOtp);
        otpInputRefs.current[index - 1]?.focus();
      } else {
        const newOtp = [...managerOtp];
        newOtp[index] = '';
        setManagerOtp(newOtp);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      otpInputRefs.current[index + 1]?.focus();
    } else if (e.key === 'Enter') {
      const fullPin = managerOtp.join('');
      if (fullPin.length === 4) {
        verifyManagerOtp(fullPin);
      } else {
        setLoginError('Must enter all 4 digits.');
      }
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 4);
    if (!pasted) return;
    const chars = pasted.split('');
    const newOtp = ['', '', '', ''];
    chars.forEach((c, i) => {
      newOtp[i] = c;
    });
    setManagerOtp(newOtp);
    setIsOtpError(false);
    setLoginError('');
    const targetIdx = Math.min(chars.length, 3);
    otpInputRefs.current[targetIdx]?.focus();
    if (chars.length === 4) {
      verifyManagerOtp(pasted);
    }
  };

  const handleLogout = () => {
    window.dispatchEvent(new CustomEvent('baf_before_user_logout'));
    onBack();
  };

  const handleLogin = async () => {
    if (loginTab === 'member') {
      try {
        setLoginError('Checking...');
        const cleanLoginBd = loginInput.replace(/\D/g, '').trim();
        let data: any = null;
        try {
          const rawAll = localStorage.getItem('canteen_members_cache');
          if (rawAll) {
            const parsed = JSON.parse(rawAll);
            if (Array.isArray(parsed)) {
              data = parsed.find((m: any) => String(m['BD No'] || m.bdNo || '').replace(/\D/g, '') === cleanLoginBd || String(m['BD No'] || '') === loginInput.trim());
            }
          }
        } catch {}

        if (!data && isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
          const fbMembers = await fetchCanteenMembersFromFirebase().catch(() => []);
          data = fbMembers.find((m: any) => String(m['BD No'] || m.bdNo || '').replace(/\D/g, '') === cleanLoginBd || String(m['BD No'] || '') === loginInput.trim());
        }
          
        if (!data) {
          setLoginError('Member not found. Check BD No.');
        } else {
          setCurrentUser({ name: `${data.Rank || ''} ${data.Surname || ''}`.trim(), role: 'employee', bdNo: loginInput, DP: data.DP, due: data.Due });
          if (data.DP) setCustomerDp(data.DP);
          setActiveTab('personal_portal');
          setShowLogin(false);
          setLoginInput('');
          setLoginError('');
        }
      } catch (err) {
        setLoginError('Network Error.');
      }
    } else {
      const fullPin = managerOtp.join('');
      if (fullPin.length < 4) {
        setLoginError('Must enter all 4 digits of the PIN.');
        return;
      }
      verifyManagerOtp(fullPin);
    }
  };


  const mockUsers: Record<string, {name: string, role: 'employee'}> = {
    '469000': { name: 'LAC Nishad', role: 'employee' },
    '469001': { name: 'Sgt Hasan', role: 'employee' },
    '469002': { name: 'Cpl Jamil', role: 'employee' },
    '469003': { name: 'Flt Lt Robin', role: 'employee' }
  };

  const toggleLanguage = () => {
    const nextLang = i18n.language === 'bn' ? 'en' : 'bn';
    i18n.changeLanguage(nextLang);
    try {
      localStorage.setItem('canteen_explicit_lang', nextLang);
      localStorage.setItem('i18nextLng', nextLang);
    } catch {
      // ignore
    }
  };

  const renderManagerTab = (tabId: string) => {
    switch (tabId) {
      case 'manager_dashboard': return <ManagerDashboard />;
      case 'pos_sales': return <PosSales initialView="POS" />;
      case 'pos_history': return <PosSales initialView="HISTORY" onNavigateToPos={() => switchTab('pos_sales')} />;
      case 'unit_fund': return <MemberDB forcedCategory="UNIT_FUND" onNavigateToTab={(tab) => switchTab(tab)} />;
      case 'others': return <MemberDB forcedCategory="OTHERS" onNavigateToTab={(tab) => switchTab(tab)} />;
      case 'member_db': return <MemberDB initialCategory="ALL" hideFundTabs={true} onNavigateToTab={(tab) => switchTab(tab)} />;
      case 'due_register': return <DueRegister />;
      case 'menu': return <CanteenInventory readOnly={currentUser.role !== 'manager'} />;
      case 'inventory': return <RawInventoryManagement readOnly={currentUser.role !== 'manager'} />;
      case 'expenditures': return <Expenditures />;
      case 'reports': return <CanteenReports />;
      case 'fund': return <CanteenFund />;
      case 'raw_distribution': return <RawDistributionPage />;
      case 'settings': return <CanteenSettings onClose={() => switchTab('manager_dashboard')} isMasterManager={isMasterManager || String(currentUser?.bdNo || '').replace(/\D/g, '') === '48456'} />;
      case 'master_control':
        return (isMasterManager || String(currentUser?.bdNo || '').replace(/\D/g, '') === '48456')
          ? <MasterControlPanel onClose={() => switchTab('manager_dashboard')} />
          : <div className="text-center p-10 font-bold text-slate-400">Master Control Panel শুধু Master ID 48456-এর জন্য।</div>;
      default: return null;
    }
  };

  const renderContent = () => {
    // If not a manager, prevent access to any manager tabs
    const managerTabs = ['manager_dashboard', 'pos_sales', 'pos_history', 'unit_fund', 'others', 'member_db', 'due_register', 'expenditures', 'reports', 'fund', 'raw_distribution', 'settings', 'master_control'];
    if (currentUser.role !== 'manager' && managerTabs.includes(activeTab)) {
      return (
        <PersonalPortal 
          currentUser={currentUser} 
          customerDp={customerDp} 
          onCustomerProfileClick={handleCustomerProfileClick} 
        />
      );
    }

    if (currentUser.role !== 'manager') {
      switch(activeTab) {
        case 'dashboard': return <EmployeeDashboard currentUser={currentUser} />;
        case 'personal_portal': return (
          <PersonalPortal 
            currentUser={currentUser} 
            customerDp={customerDp} 
            onCustomerProfileClick={handleCustomerProfileClick} 
          />
        );
        case 'menu': return <CanteenInventory readOnly={true} />;
        case 'inventory': return <RawInventoryManagement readOnly={true} />;
        default: return <div className="text-center p-10 font-bold text-slate-400 animate-pulse">Under Construction ({activeTab})</div>;
      }
    }

    return <div className="w-full">{renderManagerTab(activeTab)}</div>;
  };

  const isSettingsActive = activeTab === 'settings';

  return (
    <div className={`fixed inset-0 z-[100] ${isDark ? 'dark' : ''} bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden flex flex-col md:flex-row transition-colors duration-200 ${i18n.language === 'bn' ? 'font-hind-siliguri text-[105%] leading-relaxed' : 'font-sans'}`}>
      
      {/* Dynamic Font Style Injection for the module */}
      <style>{`
        .font-hind-siliguri {
          font-family: 'Hind Siliguri', sans-serif;
        }
      `}</style>

      {/* Sidebar - Desktop (Office Sidebar System: Light Mint / Dark Forest Emerald, Collapsible w-[72px] vs w-64) */}
      {!isSettingsActive && (() => {
        const navSections = currentUser.role === 'manager'
          ? [
              {
                key: 'overview',
                title: 'OVERVIEW',
                items: [
                  { id: 'manager_dashboard', name: 'Dashboard', icon: Grid },
                  { id: 'pos_sales', name: 'POS Sales', icon: ShoppingCart },
                ],
              },
              {
                key: 'billing',
                title: 'BILLING & FUNDS',
                items: [
                  { id: 'unit_fund', name: 'Unit Fund', icon: Landmark },
                  { id: 'others', name: 'Others', icon: Layers },
                  { id: 'member_db', name: 'Bill', icon: Receipt },
                  { id: 'due_register', name: 'Due Register', icon: ClipboardList },
                ],
              },
              {
                key: 'kitchen',
                title: 'KITCHEN & STOCK',
                items: [
                  { id: 'menu', name: 'Menu', icon: UtensilsCrossed },
                  { id: 'inventory', name: 'Inventory', icon: Boxes },
                  { id: 'raw_distribution', name: 'Recipe Formulation', icon: ChefHat },
                ],
              },
              {
                key: 'finance',
                title: 'FINANCE & REPORTS',
                items: [
                  { id: 'expenditures', name: 'Expense Register', icon: Banknote },
                  { id: 'reports', name: 'Reports', icon: PieChart },
                  { id: 'fund', name: 'Capital', icon: Wallet },
                ],
              },
              ...((isMasterManager || String(currentUser?.bdNo || '').replace(/\D/g, '') === '48456')
                ? [{
                    key: 'master',
                    title: 'MASTER',
                    items: [
                      { id: 'master_control', name: 'Master Control', icon: ShieldCheck },
                    ],
                  }]
                : []),
            ]
          : [
              {
                key: 'portal',
                title: 'CANTEEN PORTAL',
                items: [
                  { id: 'dashboard', name: 'Home', icon: Grid },
                  { id: 'personal_portal', name: 'Personal Portal', icon: UserCircle },
                  { id: 'menu', name: 'Menu', icon: UtensilsCrossed },
                  { id: 'inventory', name: 'Inventory', icon: Boxes },
                ],
              },
            ];

        const renderCanteenSidebarContent = (isMobileDrawer: boolean) => {
          const isCollapsed = isMobileDrawer ? false : sidebarCollapsed;
          const brandName = getCleanCanteenName(canteenConfig);
          const unitLabel = (canteenConfig.unitName || '155 UASU').trim() || '155 UASU';
          const baseLabel = (canteenConfig.baseName || 'BAF BASE ZHR').trim() || 'BAF BASE ZHR';
          return (
            <div className="flex flex-col h-full overflow-hidden">
              {/* Brand Header (Matches Office Sidebar) */}
              {isCollapsed ? (
                <div className="flex flex-col items-center gap-2.5 py-3 px-2 bg-[#e4f3eb] dark:bg-[#052818] border-b border-[#cde7d8] dark:border-[#0d4f31] shrink-0 transition-colors duration-300">
                  <div className="w-9 h-9 rounded-xl bg-white dark:bg-[#084228] border border-[#d6eadf] dark:border-[#0d5635] flex items-center justify-center p-1 overflow-hidden shadow-xs shrink-0">
                    <img
                      src={canteenConfig.logoUrl ? resolveImageUrl(canteenConfig.logoUrl) : '/155-uasu-baf-logo.png'}
                      alt="Logo"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                      onError={(e) => {
                        const target = e.currentTarget as HTMLImageElement;
                        if (!target.src.includes('155-uasu-baf-logo.png')) {
                          target.src = '/155-uasu-baf-logo.png';
                        }
                      }}
                    />
                  </div>
                  {!isMobileDrawer && (
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed(false)}
                      className="hidden md:flex items-center justify-center w-10 h-10 rounded-xl bg-white dark:bg-[#0c4e2f]/70 text-slate-600 dark:text-emerald-200 hover:text-emerald-700 dark:hover:text-white hover:bg-emerald-50 dark:hover:bg-[#11643d] border border-[#d6eadf] dark:border-[#11643d] hover:border-emerald-300 shadow-2xs transition-all duration-300 cursor-pointer"
                      title="Expand Sidebar"
                    >
                      <PanelLeft className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between h-16 px-3.5 bg-[#e4f3eb] dark:bg-[#052818] border-b border-[#cde7d8] dark:border-[#0d4f31] shrink-0 transition-colors duration-300">
                  <div className="flex items-center space-x-2.5 min-w-0 overflow-hidden">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#084228] border border-[#d6eadf] dark:border-[#0d5635] flex items-center justify-center p-1 overflow-hidden shadow-xs shrink-0">
                      <img
                        src={canteenConfig.logoUrl ? resolveImageUrl(canteenConfig.logoUrl) : '/155-uasu-baf-logo.png'}
                        alt="Logo"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                        onError={(e) => {
                          const target = e.currentTarget as HTMLImageElement;
                          if (!target.src.includes('155-uasu-baf-logo.png')) {
                            target.src = '/155-uasu-baf-logo.png';
                          }
                        }}
                      />
                    </div>
                    <div className="leading-tight truncate">
                      <div className="font-black text-sm tracking-wide text-slate-900 dark:text-white truncate">
                        {brandName}
                      </div>
                      <div className="text-[10px] font-bold text-[#059669] dark:text-amber-400 uppercase tracking-wider truncate">
                        Canteen • {unitLabel}
                      </div>
                    </div>
                  </div>

                  {!isMobileDrawer && (
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed(true)}
                      className="hidden md:flex items-center justify-center shrink-0 w-8 h-8 rounded-lg bg-white/90 dark:bg-transparent border border-[#d6eadf] dark:border-transparent text-slate-600 dark:text-emerald-200/70 hover:text-emerald-700 dark:hover:text-white hover:bg-white dark:hover:bg-[#0c4e2f] shadow-2xs dark:shadow-none transition-all duration-300 cursor-pointer"
                      title="Collapse Sidebar"
                    >
                      <PanelLeftClose className="w-4 h-4" />
                    </button>
                  )}

                  {isMobileDrawer && (
                    <button
                      type="button"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center justify-center shrink-0 w-8 h-8 rounded-lg bg-white/90 dark:bg-transparent border border-[#d6eadf] dark:border-transparent text-slate-600 dark:text-emerald-200 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-[#0c4e2f] transition-colors cursor-pointer"
                      title="Close Menu"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  )}
                </div>
              )}

              {/* Cloud Sync Strip */}
              <div className={`${isCollapsed ? 'px-2 pt-2.5' : 'px-3 pt-3'} shrink-0`}>
                {isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('baf_open_standalone_view', { detail: 'backup' }))}
                    title={isQuotaFull ? 'Local Cloud (Quota Mode)' : 'Database Cloud Sync & Backup'}
                    className={`w-10 h-10 mx-auto flex items-center justify-center rounded-xl border transition-all cursor-pointer ${
                      isQuotaFull
                        ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-500/40'
                        : 'bg-white dark:bg-[#084228]/60 border-[#d6eadf] dark:border-[#0d5635]/60 hover:border-emerald-300 dark:hover:border-[#11643d]'
                    }`}
                  >
                    <Cloud className={`w-4 h-4 ${
                      cloudSyncStatus.status === 'syncing'
                        ? 'text-emerald-500 dark:text-emerald-400 animate-pulse'
                        : isQuotaFull
                        ? 'text-amber-500 dark:text-amber-400'
                        : cloudSyncStatus.status === 'error'
                        ? 'text-rose-500 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`} />
                  </button>
                ) : (
                  <div className={`flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-xl border shadow-2xs dark:shadow-none ${
                    isQuotaFull
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/40'
                      : 'bg-white dark:bg-[#084228]/50 border-[#d6eadf] dark:border-[#0d5635]/60'
                  }`}>
                    <button
                      type="button"
                      onClick={() => window.dispatchEvent(new CustomEvent('baf_open_standalone_view', { detail: 'backup' }))}
                      className="flex items-center space-x-2 min-w-0 text-left cursor-pointer hover:opacity-80 transition-opacity"
                      title="Database Cloud Sync & Backup খুলুন"
                    >
                      <Cloud className={`w-3.5 h-3.5 shrink-0 ${
                        cloudSyncStatus.status === 'syncing'
                          ? 'text-emerald-500 dark:text-emerald-400 animate-pulse'
                          : isQuotaFull
                          ? 'text-amber-500 dark:text-amber-400'
                          : cloudSyncStatus.status === 'error'
                          ? 'text-rose-500 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`} />
                      <div className="min-w-0">
                        <span className={`text-[10px] font-black uppercase tracking-wider block truncate ${
                          isQuotaFull ? 'text-amber-700 dark:text-amber-300' : 'text-slate-700 dark:text-emerald-100'
                        }`}>
                          {cloudSyncStatus.status === 'syncing'
                            ? 'Cloud Syncing...'
                            : isQuotaFull
                            ? `Local Cloud${pendingDeltaCount > 0 ? ` (${pendingDeltaCount})` : ''}`
                            : cloudSyncStatus.status === 'error'
                            ? 'Local Cloud'
                            : 'Firebase Synced'}
                        </span>
                        {cloudSyncStatus.lastSyncTime && (
                          <span className="text-[9px] text-slate-500 dark:text-emerald-300/60 block leading-tight">
                            {isQuotaFull ? 'Quota Exceeded Mode' : cloudSyncStatus.lastSyncTime}
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => pullAllCanteenDataFromCloud()}
                      title="Sync now from Firebase"
                      className="text-slate-500 dark:text-emerald-300/70 hover:text-emerald-700 dark:hover:text-white p-1 rounded-lg hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] transition-colors shrink-0 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${cloudSyncStatus.status === 'syncing' ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`} />
                    </button>
                  </div>
                )}
              </div>

              {/* Scrollable Navigation Sections (Matches Office Sidebar Box Shape & Accordion System) */}
              <div className={`flex-1 overflow-y-auto ${isCollapsed ? 'px-2 py-3 space-y-2.5' : 'px-3 py-3 space-y-3.5'}`}>
                {navSections.map((section, sIdx) => {
                  const isOpen = openSections[section.key] !== false;
                  return (
                    <div
                      key={section.key}
                      className={
                        sIdx > 0
                          ? isCollapsed
                            ? 'pt-2.5 border-t border-[#cde7d8] dark:border-[#0d4f31]/60'
                            : 'pt-2 border-t border-[#cde7d8]/80 dark:border-[#0d4f31]/40'
                          : ''
                      }
                    >
                      {!isCollapsed && (
                        <button
                          type="button"
                          onClick={() => toggleSection(section.key)}
                          className="w-full flex items-center justify-between px-1.5 py-1 text-[11px] font-black uppercase tracking-widest text-[#059669] dark:text-emerald-200/55 hover:text-[#047857] dark:hover:text-emerald-100 transition-colors cursor-pointer"
                        >
                          <span>{section.title}</span>
                          <motion.span
                            animate={{ rotate: isOpen ? 0 : -90 }}
                            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </motion.span>
                        </button>
                      )}

                      <AnimatePresence initial={false}>
                        {(isCollapsed || isOpen) && (
                          <motion.div
                            initial={isCollapsed ? false : { opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={isCollapsed ? undefined : { opacity: 0, height: 0 }}
                            transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
                            className={isCollapsed ? 'space-y-1.5' : 'mt-1.5 space-y-1.5 overflow-hidden'}
                          >
                            {section.items.map((item) => {
                              const isActive = activeTab === item.id;
                              const IconComp = item.icon;
                              return (
                                <button
                                  type="button"
                                  key={item.id}
                                  onClick={() => {
                                    switchTab(item.id);
                                    if (isMobileDrawer) setMobileMenuOpen(false);
                                  }}
                                  className={`relative flex items-center ${
                                    isCollapsed ? 'w-10 h-10 mx-auto justify-center p-0' : 'w-full justify-between px-3 py-2.5'
                                  } rounded-xl text-xs font-bold transition-colors duration-150 active:scale-[0.98] cursor-pointer overflow-hidden ${
                                    isActive
                                      ? 'bg-gradient-to-r from-[#059669] to-[#0d9488] dark:from-emerald-500 dark:to-teal-600 text-white shadow-md shadow-emerald-600/25 dark:shadow-emerald-900/50 border border-emerald-500/40 dark:border-emerald-400/30'
                                      : 'bg-white dark:bg-[#084228]/50 text-slate-700 dark:text-emerald-100 hover:bg-emerald-50/80 dark:hover:bg-[#0b4a2d] hover:text-emerald-950 dark:hover:text-white border border-[#d6eadf] dark:border-[#0d5635]/50 hover:border-emerald-300 dark:hover:border-[#11643d] shadow-2xs dark:shadow-none'
                                  }`}
                                  title={item.name}
                                >
                                  <div className={`relative z-10 flex items-center ${isCollapsed ? 'justify-center' : 'min-w-0 truncate'}`}>
                                    <span
                                      className={`shrink-0 flex items-center justify-center ${
                                        isActive ? 'text-white drop-shadow-sm' : 'text-slate-600 dark:text-emerald-300'
                                      }`}
                                    >
                                      <IconComp className="w-4 h-4 shrink-0" />
                                    </span>
                                    {!isCollapsed && <span className="ml-3 truncate">{item.name}</span>}
                                  </div>
                                </button>
                              );
                            })}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>

              {/* Manager Login Switch (Shown only for designated manager currently browsing customer portal) */}
              {currentUser.role !== 'manager' && isDesignatedManager && (
                <div className={`${isCollapsed ? 'px-2 py-2' : 'px-3 py-2'} border-t border-[#cde7d8] dark:border-[#0d4f31] bg-[#e4f3eb]/40 dark:bg-transparent shrink-0`}>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginTab('manager');
                      setShowLogin(true);
                      if (isMobileDrawer) setMobileMenuOpen(false);
                      setLoginError('');
                      setLoginInput('');
                    }}
                    className={`flex items-center ${
                      isCollapsed ? 'w-10 h-10 mx-auto justify-center p-0' : 'w-full justify-start px-3 py-2 space-x-2.5'
                    } rounded-xl bg-white dark:bg-[#084228]/50 border border-[#d6eadf] dark:border-[#0d5635]/50 text-slate-700 dark:text-emerald-100 hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] hover:border-emerald-300 shadow-2xs text-xs font-bold transition-colors duration-150 active:scale-[0.98] cursor-pointer`}
                    title="Manager Login"
                  >
                    <KeyRound className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                    {!isCollapsed && <span className="truncate">Manager Login</span>}
                  </button>
                </div>
              )}

              {/* Bottom User Session Profile + Logout Card (Exact Office Sidebar System) */}
              {!isCollapsed ? (
                <div className="px-3 py-2 border-t border-[#cde7d8] dark:border-[#0d4f31] bg-[#e4f3eb]/60 dark:bg-[#052818] shrink-0">
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-[#083822]/70 border border-[#d6eadf] dark:border-[#0d5635]/60 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => {
                        if (isMobileDrawer) setMobileMenuOpen(false);
                        handleCustomerProfileClick();
                      }}
                      className="flex items-center space-x-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                      title="View Profile"
                    >
                      <div className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-700/60 text-emerald-700 dark:text-emerald-200 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden">
                        {currentUser.role === 'manager' ? (
                          canteenConfig.adminImage ? (
                            <img
                              src={resolveImageUrl(canteenConfig.adminImage)}
                              alt="Admin"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            />
                          ) : (
                            <User className="w-3.5 h-3.5" />
                          )
                        ) : (customerDp || currentUser.DP) ? (
                          <img
                            src={resolveImageUrl(customerDp || currentUser.DP)}
                            alt={currentUser.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <User className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="truncate text-left leading-tight">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-200 transition-colors">
                          {currentUser.role === 'manager' ? (canteenConfig.managerName || 'LAC Nishad') : currentUser.name}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-emerald-300/80 truncate">
                          {currentUser.role === 'manager'
                            ? 'MANAGER'
                            : `${currentUser.bdNo || cleanBdInitial || 'GUEST'} • CUSTOMER`}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0c4e2f]/70 border border-slate-200 dark:border-[#11643d] text-slate-500 dark:text-emerald-300/80 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-[#0c4e2f] transition-colors cursor-pointer shrink-0 ml-2"
                      title="Logout User Session"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="px-2 py-2 border-t border-[#cde7d8] dark:border-[#0d4f31] bg-[#e4f3eb]/60 dark:bg-[#052818] shrink-0">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-10 h-10 mx-auto flex items-center justify-center rounded-xl bg-white dark:bg-[#084228]/50 border border-[#d6eadf] dark:border-[#0d5635]/50 text-slate-600 dark:text-emerald-200 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-[#0c4e2f] hover:border-rose-300 shadow-2xs transition-all cursor-pointer"
                    title="Logout User Session"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Settings Button in Sidebar Bottom (Exact Office Sidebar System) */}
              {currentUser.role === 'manager' && (
                <div className={`${isCollapsed ? 'px-2 py-2.5' : 'px-3 py-2'} border-t border-[#cde7d8] dark:border-[#0d4f31] bg-[#e4f3eb]/60 dark:bg-transparent shrink-0`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (isMobileDrawer) setMobileMenuOpen(false);
                      switchTab('settings');
                    }}
                    className={`flex items-center ${
                      isCollapsed ? 'w-10 h-10 mx-auto justify-center p-0' : 'w-full justify-start px-3 py-2.5 space-x-2.5'
                    } rounded-xl border shadow-2xs text-xs font-bold transition-colors duration-150 active:scale-[0.98] cursor-pointer ${
                      activeTab === 'settings'
                        ? 'bg-gradient-to-r from-[#059669] to-[#0d9488] text-white border-emerald-500/40 shadow-md shadow-emerald-600/25'
                        : 'bg-white dark:bg-[#084228]/50 border-[#d6eadf] dark:border-[#0d5635]/50 text-slate-700 dark:text-emerald-100/90 hover:text-emerald-950 dark:hover:text-white hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] hover:border-emerald-300'
                    }`}
                    title="Settings"
                  >
                    <SettingsIcon className={`w-4 h-4 shrink-0 ${activeTab === 'settings' ? 'text-white' : 'text-slate-600 dark:text-emerald-300'}`} />
                    {!isCollapsed && <span>Settings</span>}
                  </button>
                </div>
              )}

              {/* Footer Unit Info (Expanded only - Matches Office Sidebar) */}
              {!isCollapsed && (
                <div className="px-3 py-2 bg-[#dff0e7] dark:bg-[#042013] border-t border-[#cde7d8] dark:border-[#093c24] shrink-0">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-emerald-300/60">
                    <span className="font-semibold truncate">{brandName} • {baseLabel}</span>
                    <span className="text-[10px] text-[#059669] dark:text-emerald-400/70 font-mono font-bold">v2.5</span>
                  </div>
                </div>
              )}
            </div>
          );
        };

        return (
          <>
            {/* Desktop Sidebar (Office-matching) */}
            <aside
              className={`hidden md:flex flex-col shrink-0 h-full overflow-hidden bg-[#ebf7f1] dark:bg-[#083822] text-slate-800 dark:text-white border-r border-[#cde7d8] dark:border-[#0d4f31] transition-[width,background-color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] select-none print:hidden ${
                sidebarCollapsed ? 'w-[72px]' : 'w-64'
              }`}
            >
              {renderCanteenSidebarContent(false)}
            </aside>

            {/* Mobile Drawer Overlay (Office-matching) */}
            <AnimatePresence>
              {mobileMenuOpen && (
                <motion.div
                  key="canteen-mobile-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.4, ease: 'easeInOut' }}
                  className="fixed inset-0 bg-slate-900/40 dark:bg-black/55 backdrop-blur-[2px] z-[200] md:hidden"
                  onClick={() => setMobileMenuOpen(false)}
                />
              )}
              {mobileMenuOpen && (
                <motion.aside
                  key="canteen-mobile-drawer"
                  initial={{ x: '-100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '-100%' }}
                  transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                  className="fixed top-0 bottom-0 left-0 w-72 max-w-[85vw] h-full flex flex-col shadow-[12px_0_40px_rgba(15,23,42,0.22)] dark:shadow-[12px_0_40px_rgba(0,0,0,0.65)] bg-[#ebf7f1] dark:bg-[#083822] text-slate-800 dark:text-white border-r border-[#cde7d8] dark:border-[#0d4f31] z-[210] select-none md:hidden"
                  onClick={e => e.stopPropagation()}
                >
                  {renderCanteenSidebarContent(true)}
                </motion.aside>
              )}
            </AnimatePresence>
          </>
        );
      })()}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full overflow-hidden relative">
         
         {/* Top Header for Mobile only (Hidden when in Settings) */}
         {!isSettingsActive && (
         <div className="md:hidden h-16 border-b flex items-center justify-between px-4 z-10 sticky top-0 bg-[#ebf7f1] dark:bg-[#052818] border-[#cde7d8] dark:border-[#0d4f31] shadow-xs dark:shadow-none">
            <div className="flex items-center space-x-3">
              <button onClick={() => setMobileMenuOpen(true)} className="p-2 rounded-xl text-slate-600 dark:text-emerald-200 bg-white dark:bg-[#084228] border border-[#d6eadf] dark:border-[#0d5635]">
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center space-x-2">
                <img 
                  src={canteenConfig.logoUrl ? resolveImageUrl(canteenConfig.logoUrl) : '/155-uasu-baf-logo.png'} 
                  alt="Logo" 
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 object-contain shrink-0"
                  onError={(e) => {
                    const target = e.currentTarget as HTMLImageElement;
                    if (!target.src.includes('155-uasu-baf-logo.png')) {
                      target.src = '/155-uasu-baf-logo.png';
                    }
                  }}
                />
                <span className="font-black text-base text-slate-900 dark:text-white truncate max-w-[150px]">
                  {getCleanCanteenName(canteenConfig)}
                </span>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <button
                onClick={() => window.dispatchEvent(new CustomEvent('baf_open_standalone_view', { detail: 'backup' }))}
                title={isQuotaFull ? 'Firebase Quota Exceeded - Using Local Cloud' : 'Database Cloud Sync & Backup'}
                className={`w-8 h-8 rounded-full border flex items-center justify-center active:scale-95 transition-transform cursor-pointer ${
                  isQuotaFull
                    ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-500/40 text-amber-600 dark:text-amber-300'
                    : 'bg-white dark:bg-[#084228] border-[#d6eadf] dark:border-[#0d5635] text-slate-600 dark:text-emerald-200'
                }`}
              >
                <Cloud className={`w-4 h-4 ${
                  cloudSyncStatus.status === 'syncing'
                    ? 'text-emerald-500 dark:text-emerald-400 animate-pulse'
                    : isQuotaFull
                    ? 'text-amber-500 dark:text-amber-400'
                    : cloudSyncStatus.status === 'error'
                    ? 'text-rose-500 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`} />
              </button>
              <div 
                onClick={handleCustomerProfileClick}
                className="w-8 h-8 rounded-full bg-white dark:bg-[#084228] flex items-center justify-center border-2 border-[#059669] dark:border-emerald-400 cursor-pointer text-emerald-700 dark:text-emerald-300 overflow-hidden"
                title="Profile"
              >
              {currentUser.role === 'manager' && canteenConfig.adminImage ? (
                <img 
                  src={resolveImageUrl(canteenConfig.adminImage)} 
                  alt="Admin" 
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              ) : (customerDp || currentUser.DP) ? (
                <img 
                  src={resolveImageUrl(customerDp || currentUser.DP)} 
                  alt={currentUser.name} 
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              ) : (
                <User className="w-4 h-4" />
              )}
              </div>
            </div>
         </div>
         )}

         {/* Content View - Zero Black Screen, Instant Tab Display */}
         <div id="canteen-main-content" className={`flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 transition-colors ${activeTab === 'pos_sales' ? 'p-1.5 sm:p-2.5' : 'p-4 sm:p-8'}`}>
           <div className="w-full">
             <Suspense fallback={null}>
               {renderContent()}
             </Suspense>
           </div>
         </div>
      
      {showLogin && (
        <div className="fixed inset-0 bg-slate-950/60 dark:bg-slate-900/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="w-full max-w-md animate-in zoom-in-95 duration-200">
             
             <div className="text-center mb-8">
               <div className="inline-flex items-center justify-center w-16 h-16 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm mb-4 p-2 overflow-hidden">
                  {canteenConfig.logoUrl ? (
                    <img 
                      src={resolveImageUrl(canteenConfig.logoUrl)} 
                      alt="Logo" 
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : (
                    <Coffee className="w-8 h-8 text-[#4f46e5]" />
                  )}
               </div>
               <h2 className="text-2xl font-black text-white tracking-widest flex items-center justify-center space-x-2">
                 <span>{canteenConfig.name || '🍽️ CAFEUAV 🍽️'}</span>
               </h2>
             </div>

             

             <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white rounded-3xl p-8 shadow-2xl relative border border-slate-200 dark:border-slate-800">
                <button onClick={() => setShowLogin(false)} className="absolute top-6 right-6 text-slate-400 hover:text-slate-700 dark:hover:text-slate-300">
                  <X className="w-5 h-5" />
                </button>

                <div className="mb-6 mt-2">
                   <label className="block text-[11px] font-black text-slate-500 dark:text-slate-400 tracking-widest mb-3">
                     {loginTab === 'member' ? '# MEMBER ID' : '# MANAGER SYSTEM KEY (DEFAULT: 1111)'}
                   </label>
                   {loginTab === 'member' ? (
                       <input 
                         type="text"
                         value={loginInput}
                         onChange={e => { setLoginInput(e.target.value); setLoginError(''); }}
                         placeholder="e.g. 469000"
                         className="w-full bg-slate-50 dark:bg-[#0f172a] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white px-5 py-4 rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-[#4f46e5] placeholder:text-slate-400"
                         onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }}
                       />
                   ) : (
                       <div className="space-y-4">
                           <div className="flex items-center justify-center gap-3 sm:gap-4 my-2">
                               {[0, 1, 2, 3].map((idx) => {
                                   const val = managerOtp[idx];
                                   return (
                                       <input
                                           key={idx}
                                           ref={(el) => { otpInputRefs.current[idx] = el; }}
                                           type={showManagerPassword ? "text" : "password"}
                                           inputMode="numeric"
                                           pattern="[0-9]*"
                                           maxLength={1}
                                           value={val}
                                           disabled={isOtpSuccess}
                                           onChange={(e) => handleOtpChange(idx, e.target.value)}
                                           onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                                           onPaste={handleOtpPaste}
                                           className={`w-14 h-16 sm:w-16 sm:h-18 text-center text-2xl sm:text-3xl font-black font-mono rounded-2xl border-2 transition-all outline-none shadow-lg ${
                                               isOtpError
                                                   ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 ring-4 ring-rose-500/30 animate-shake'
                                                   : isOtpSuccess
                                                   ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-300 ring-4 ring-emerald-500/30 scale-105'
                                                   : val
                                                   ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30 text-slate-900 dark:text-white ring-2 ring-indigo-500/30'
                                                   : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0f172a] text-slate-900 dark:text-white hover:border-slate-400 dark:hover:border-slate-600 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/20'
                                           }`}
                                       />
                                   );
                               })}
                           </div>

                           <div className="flex items-center justify-between px-1">
                               <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                   Default: <span className="text-amber-600 dark:text-amber-400 font-bold">1111</span> • Configured in Canteen Settings
                               </p>
                               <button
                                   type="button"
                                   onClick={() => setShowManagerPassword(!showManagerPassword)}
                                   className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors text-xs flex items-center gap-1 font-bold cursor-pointer"
                               >
                                   {showManagerPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                   <span>{showManagerPassword ? 'Hide Key' : 'Show Key'}</span>
                               </button>
                           </div>
                       </div>
                   )}
                   {loginError && (
                     <p className={`text-xs font-bold mt-3 text-center ${isOtpSuccess ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                       {loginError}
                     </p>
                   )}
                </div>

                <button 
                   onClick={handleLogin}
                   disabled={isOtpSuccess}
                   className={`w-full text-white font-bold py-4 rounded-xl transition-all shadow-lg flex items-center justify-center space-x-2 ${
                     isOtpSuccess 
                       ? 'bg-emerald-600 shadow-emerald-500/30' 
                       : 'bg-[#4f46e5] hover:bg-[#4338ca] shadow-indigo-500/30 hover:shadow-indigo-500/50 active:scale-[0.98]'
                   }`}
                >
                   <Lock className="w-4 h-4" />
                   <span>
                     {loginTab === 'member' 
                       ? 'ESTABLISH SESSION' 
                       : isOtpSuccess 
                       ? 'VERIFIED! LOGGING IN...' 
                       : 'ENTER MANAGER PORTAL'}
                   </span>
                </button>
             </div>
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        {/* Customer Airman Profile Modal */}
        {showCustomerProfile && currentCustomerAirman && (
          <AirmanProfileModal
            airman={currentCustomerAirman}
            onClose={() => setShowCustomerProfile(false)}
            historyOnly={false}
            role="USER"
            allowEditDelete={false}
            canteenOnly={true}
          />
        )}

        {/* Cloud Quota & Data Recovery Center Modal */}
        {showRestoreModal && (
          <DataRestoreModal
            isOpen={showRestoreModal}
            onClose={() => setShowRestoreModal(false)}
            onDataRestored={() => {
              pullAllCanteenDataFromCloud().catch(() => {});
            }}
          />
        )}

        {/* Firebase Quota Exceeded Notification Modal */}
        <FirebaseQuotaPopupModal />
      </Suspense>
      </div>
    </div>
  );
};
