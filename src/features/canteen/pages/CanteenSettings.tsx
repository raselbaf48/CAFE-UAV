import { createPortal } from 'react-dom';
import React, { useState, useEffect } from 'react';
import { 
  Save, CheckCircle2, Loader2, Users, Search, 
  ShieldCheck, Phone, ArrowLeft, ChevronRight, 
  Cloud, Download, Upload, RefreshCw, Coffee, 
  Database, Settings, Sparkles, X, History,
  Layers, Check, Clock, Trash2, ArrowRight,
  Languages, Globe, RotateCcw, Flame, KeyRound, Eye, EyeOff, AlertTriangle, Lock
} from 'lucide-react';
import { localDb } from '../../../services/localDatabase';
import { 
  getCanteenConfig, saveCanteenConfig, resolveImageUrl, 
  fetchCanteenConfigFromCloud, checkPreOrderWindow, CanteenConfig,
  ItemDisplayLanguage, checkAndEnforceDailyMenuReset, isMasterManagerSession
} from '../utils/canteenSettings';
import { resetSelectedCanteenData, FactoryResetOptions } from '../utils/resetCanteenData';
import { 
  pullAllCanteenDataFromCloud, 
  pushAllLocalDataToCloud,
  syncCanteenMembersFromCloud,
  getCanteenSyncLogs, 
  clearCanteenSyncLogs, 
  CanteenSyncLog,
  queuePushKeyToCloud 
} from '../utils/canteenCloudSync';
import { getCanteenMembersCache, fetchCanteenMembersOnce, fetchCanteenMenuOnce } from '../utils/canteenMenuData';
import { supabase } from '../../../supabase';
import { SaveButton } from '../components/SaveButton';
import { CanteenMemberDB } from './CanteenMemberDB';
import { DueRegisterSettingsSection } from '../components/DueRegisterSettingsSection';
import { getDueShops, DueShopConfig } from '../utils/dueShopsConfig';
import { syncMasterPinEverywhere } from '../../../utils/authSession';
import { Store } from 'lucide-react';

export type CanteenSettingSection = 'identity' | 'display_lang' | 'timing' | 'due_register' | 'member_db' | 'cloudsync' | 'factory_reset';

interface SectionMeta {
  id: CanteenSettingSection;
  label: string;
  description: string;
  icon: React.ReactNode;
  color: string;
  badge?: string;
}

interface CanteenSettingsProps {
  onClose?: () => void;
  isMasterManager?: boolean;
}

export const CanteenSettings: React.FC<CanteenSettingsProps> = ({ onClose, isMasterManager }) => {
  // Navigation State: null = list of headline options ("niche niche"), string = dedicated separate page for clicked option
  const [activeSection, setActiveSection] = useState<CanteenSettingSection | null>(null);
  const canViewMasterAndManagerInfo = Boolean(isMasterManager || isMasterManagerSession());

  const [settings, setSettings] = useState<CanteenConfig>(() => getCanteenConfig());
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [dhakaTime, setDhakaTime] = useState(() => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: true }).format(new Date());
    } catch {
      return new Date().toLocaleTimeString();
    }
  });

  useEffect(() => {
    const clockTimer = setInterval(() => {
      try {
        setDhakaTime(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: true }).format(new Date()));
      } catch {
        setDhakaTime(new Date().toLocaleTimeString());
      }
    }, 1000);
    return () => clearInterval(clockTimer);
  }, []);

  const handleManualResetNow = () => {
    if (!window.confirm('আপনি কি নিশ্চিত যে এখনই আজকের কিউরেটেড মেনু এবং প্রি-অর্ডার সম্পূর্ণ রিসেট করতে চান?')) return;
    checkAndEnforceDailyMenuReset(true, settings);
    setResetSuccess(true);
    setTimeout(() => setResetSuccess(false), 3500);
  };

  // Cloud Sync state
  const [lastSyncedTime, setLastSyncedTime] = useState<string>(() => new Date().toLocaleTimeString());
  const [syncProgress, setSyncProgress] = useState<number>(0);
  const [syncStatusText, setSyncStatusText] = useState<string>('');
  const [isSyncingPush, setIsSyncingPush] = useState(false);
  const [isSyncingPull, setIsSyncingPull] = useState(false);

  // Database Row Counts
  const [tableCounts, setTableCounts] = useState({
    members: 0,
    transactions: 0,
    expenses: 0
  });

  const [syncLogs, setSyncLogs] = useState<CanteenSyncLog[]>(() => getCanteenSyncLogs());
  const [dueShopsList, setDueShopsList] = useState<DueShopConfig[]>(() => getDueShops());

  useEffect(() => {
    const handleShopsUpdated = (e: any) => {
      setDueShopsList(e?.detail || getDueShops());
    };
    window.addEventListener('canteen_due_shops_updated', handleShopsUpdated);
    return () => {
      window.removeEventListener('canteen_due_shops_updated', handleShopsUpdated);
    };
  }, []);

  useEffect(() => {
    const handleSyncLogsUpdated = (e: any) => {
      setSyncLogs(e?.detail || getCanteenSyncLogs());
    };
    window.addEventListener('canteen_sync_logs_updated', handleSyncLogsUpdated);
    return () => {
      window.removeEventListener('canteen_sync_logs_updated', handleSyncLogsUpdated);
    };
  }, []);

  const handleClearSyncLogs = () => {
    clearCanteenSyncLogs();
    setSyncLogs([]);
  };

  const loadTableCounts = () => {
    try {
      const rawMem = localStorage.getItem('canteen_members_cache');
      const memCount = rawMem ? JSON.parse(rawMem).length : 0;
      const rawTxs = localStorage.getItem('canteen_txs');
      const txCount = rawTxs ? JSON.parse(rawTxs).length : 0;
      const rawExp = localStorage.getItem('canteen_expenses');
      const expCount = rawExp ? JSON.parse(rawExp).length : 0;
      setTableCounts({
        members: memCount,
        transactions: txCount,
        expenses: expCount
      });
    } catch { /* empty */ }
  };

  const [members, setMembers] = useState<any[]>(() => getCanteenMembersCache() || []);
  const [showManagerModal, setShowManagerModal] = useState(false);
  const [managerSearchTerm, setManagerSearchTerm] = useState('');
  const [systemKeyInput, setSystemKeyInput] = useState<string>(() => (getCanteenConfig()?.password || '1111'));
  const [showSystemKeyInModal, setShowSystemKeyInModal] = useState<boolean>(false);
  const [keySaveSuccess, setKeySaveSuccess] = useState<boolean>(false);

  // Master PIN State
  const [masterPinInput, setMasterPinInput] = useState<string>(() => (getCanteenConfig()?.masterPin || '53539919'));
  const [showMasterPin, setShowMasterPin] = useState<boolean>(false);
  const [masterPinSaveSuccess, setMasterPinSaveSuccess] = useState<boolean>(false);

  // Factory Reset State (Toggle switches + Confirmation Popup with Master PIN)
  const [resetOptions, setResetOptions] = useState<FactoryResetOptions>({
    posTransactions: false,
    memberDueBalances: false,
    bazarExpenses: false,
    preOrdersAndMenu: false,
    rawInventoryStock: false,
    fundRecords: false,
  });
  const [showResetConfirmModal, setShowResetConfirmModal] = useState<boolean>(false);
  const [confirmMasterPin, setConfirmMasterPin] = useState<string>('');
  const [showConfirmPin, setShowConfirmPin] = useState<boolean>(false);
  const [resetPinError, setResetPinError] = useState<string>('');
  const [isResettingData, setIsResettingData] = useState<boolean>(false);
  const [factoryResetDone, setFactoryResetDone] = useState<boolean>(false);

  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMsg({ text, type });
    setTimeout(() => setToastMsg(null), 3500);
  };

  useEffect(() => {
    fetchCanteenConfigFromCloud().then((cloudCfg) => {
      setSettings(cloudCfg);
      setMasterPinInput(cloudCfg?.masterPin || '53539919');
      setLastSyncedTime(new Date().toLocaleTimeString());
    });
    loadTableCounts();
    fetchCanteenMembersOnce(false).then((data) => {
      if (Array.isArray(data) && data.length > 0) {
        setMembers(data);
      }
    }).catch(() => {});

    const handleMembersUpdated = (e: any) => {
      const updatedList = Array.isArray(e?.detail) ? e.detail : getCanteenMembersCache();
      if (Array.isArray(updatedList)) {
        setMembers(updatedList);
      }
      loadTableCounts();
    };
    const handleSettingsUpdated = (e: any) => {
      if (e?.detail && typeof e.detail === 'object') {
        setSettings((prev) => ({ ...prev, ...e.detail }));
        if (e.detail.masterPin) setMasterPinInput(e.detail.masterPin);
      } else {
        const cfg = getCanteenConfig();
        setSettings(cfg);
        setMasterPinInput(cfg?.masterPin || '53539919');
      }
    };
    window.addEventListener('canteen_members_updated', handleMembersUpdated);
    window.addEventListener('canteen_settings_updated', handleSettingsUpdated);
    return () => {
      window.removeEventListener('canteen_members_updated', handleMembersUpdated);
      window.removeEventListener('canteen_settings_updated', handleSettingsUpdated);
    };
  }, []);

  useEffect(() => {
    if (showManagerModal) {
      setSystemKeyInput(settings?.password || '1111');
      setMasterPinInput(settings?.masterPin || '53539919');
      setKeySaveSuccess(false);
      setMasterPinSaveSuccess(false);
    }
  }, [showManagerModal, settings?.password, settings?.masterPin]);

  const handleSaveSystemKey = () => {
    const cleanKey = systemKeyInput.trim();
    if (!cleanKey || cleanKey.length < 4) {
      showToast('সিস্টেম কি অবশ্যই কমপক্ষে ৪ ডিজিটের হতে হবে (System Key must be at least 4 digits)', 'error');
      return;
    }
    const updated: CanteenConfig = {
      ...settings,
      password: cleanKey
    };
    setSettings(updated);
    saveCanteenConfig(updated);
    setKeySaveSuccess(true);
    showToast(`ম্যানেজার সিস্টেম কি সফলভাবে পরিবর্তন করা হয়েছে: ${cleanKey}`);
    setTimeout(() => setKeySaveSuccess(false), 3000);
  };

  const handleSaveMasterPin = () => {
    const cleanPin = masterPinInput.replace(/\D/g, '').trim();
    if (!cleanPin || cleanPin.length < 4) {
      showToast('মাস্টার পিন অবশ্যই কমপক্ষে ৪ ডিজিটের সংখ্যা হতে হবে (Master PIN must be at least 4 digits)', 'error');
      return;
    }
    const updated: CanteenConfig = {
      ...settings,
      masterManagerName: 'LAC Rizwan Islam',
      masterManagerBdNo: '48456',
      masterPin: cleanPin,
      masterPinCustomized: true,
      masterPinUpdatedAt: new Date().toISOString()
    };
    setSettings(updated);
    setMasterPinInput(cleanPin);
    saveCanteenConfig(updated);
    // Same Master PIN for Office portal + Admin prompt (Master ID 48456)
    syncMasterPinEverywhere(cleanPin);
    setMasterPinSaveSuccess(true);
    showToast('মাস্টার পিন সফলভাবে পরিবর্তন করা হয়েছে। এখন Canteen ও Office — দুই জায়গাতেই Master ID 48456-তে এই PIN কাজ করবে।');
    setTimeout(() => setMasterPinSaveSuccess(false), 3000);
  };

  const selectedResetCount = Object.values(resetOptions).filter(Boolean).length;

  const handleOpenConfirmReset = () => {
    if (selectedResetCount === 0) {
      showToast('রিসেট করার জন্য কমপক্ষে একটি ডাটা অপশন সুইচ অন (ON) করুন।', 'error');
      return;
    }
    setConfirmMasterPin('');
    setResetPinError('');
    setShowConfirmPin(false);
    setShowResetConfirmModal(true);
  };

  const handleExecuteFactoryReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const expectedMasterPin = String(settings?.masterPin || '53539919').trim();
    const enteredPin = confirmMasterPin.trim();
    if (!enteredPin) {
      setResetPinError('রিসেট নিশ্চিত করতে Master PIN প্রদান করুন।');
      return;
    }
    if (enteredPin !== expectedMasterPin) {
      setResetPinError('ভুল মাস্টার পিন! সঠিক Master PIN প্রদান করুন (Invalid Master PIN).');
      return;
    }

    setIsResettingData(true);
    setResetPinError('');
    try {
      const ok = await resetSelectedCanteenData(resetOptions);
      if (ok) {
        loadTableCounts();
        setShowResetConfirmModal(false);
        setConfirmMasterPin('');
        setResetOptions({
          posTransactions: false,
          memberDueBalances: false,
          bazarExpenses: false,
          preOrdersAndMenu: false,
          rawInventoryStock: false,
          fundRecords: false,
        });
        setFactoryResetDone(true);
        showToast('নির্বাচিত ডাটা সফলভাবে ফ্যাক্টরি রিসেট করা হয়েছে!');
        setTimeout(() => setFactoryResetDone(false), 5000);
      } else {
        setResetPinError('রিসেট করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      }
    } catch {
      setResetPinError('রিসেট করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setIsResettingData(false);
    }
  };

  const handleAssignManager = (targetMember: any) => {
    const rank = targetMember['Rank'] || 'LAC';
    const surname = targetMember['Surname'] || '';
    const fullName = `${rank && rank !== '-' ? rank + ' ' : ''}${surname}`.trim();
    const bd = String(targetMember['BD No'] || targetMember.airman_id?.replace(/\D/g, '') || '').trim();
    const contact = String(targetMember['Contact'] || targetMember['Mobile No'] || settings?.phone || '').trim();
    const dp = targetMember.DP || settings?.adminImage || '';

    const updated: CanteenConfig = {
      ...settings,
      managerName: fullName,
      managerBdNo: bd,
      phone: contact || settings?.phone,
      adminImage: dp || settings?.adminImage
    };

    setSettings(updated);
    saveCanteenConfig(updated);
    showToast(`${fullName} (${bd ? `BD: ${bd}` : ''}) কে সক্রিয় ক্যান্টিন ম্যানেজার নির্ধারণ করা হয়েছে!`);
  };

  const handleNameChange = (newName: string) => {
    const updated = { ...settings, name: newName };
    setSettings(updated);
    saveCanteenConfig(updated);
  };

  const handleUnitChange = (newUnit: string) => {
    const updated = { ...settings, unitName: newUnit };
    setSettings(updated);
    saveCanteenConfig(updated);
  };

  const handleBaseChange = (newBase: string) => {
    const updated = { ...settings, baseName: newBase };
    setSettings(updated);
    saveCanteenConfig(updated);
  };

  const handleSaveAll = async () => {
    setIsSaving(true);
    saveCanteenConfig(settings);
    // Queue config to be backed up to Supabase
    queuePushKeyToCloud('baf_canteen_settings_v1', settings);
    setIsSaving(false);
    setLastSyncedTime(new Date().toLocaleTimeString());
    showSavedFeedback();
  };

  // Push to Cloud
  const handlePushToCloud = async () => {
    setIsSyncingPush(true);
    setSyncStatusText('Preparing local data for cloud upload...');
    setSyncProgress(25);
    await new Promise(r => setTimeout(r, 400));
    setSyncProgress(60);
    setSyncStatusText('Uploading configuration and tables to Supabase...');

    try {
      saveCanteenConfig(settings);
      const success = await pushAllLocalDataToCloud();
      if (success) {
        setSyncProgress(100);
        setSyncStatusText('Cloud Upload Completed Successfully! ✓');
        setLastSyncedTime(new Date().toLocaleTimeString());
        showSavedFeedback();
      } else {
        setSyncStatusText('Upload Failed. Check network connection.');
      }
      setTimeout(() => {
        setSyncProgress(0);
        setSyncStatusText('');
      }, 2500);
    } catch (err: any) {
      setSyncStatusText(`Upload Failed: ${err?.message || 'Network error'}`);
    } finally {
      setIsSyncingPush(false);
    }
  };

  // Pull from Cloud
  const handlePullFromCloud = async () => {
    setIsSyncingPull(true);
    setSyncStatusText('Connecting to central Supabase database...');
    setSyncProgress(20);
    await new Promise(r => setTimeout(r, 400));
    setSyncProgress(65);
    setSyncStatusText('Downloading latest members, configuration & transactions...');

    try {
      await Promise.all([
        pullAllCanteenDataFromCloud({ isLoginSync: true, forceFullPull: true }),
        syncCanteenMembersFromCloud(true),
        fetchCanteenMenuOnce(true),
      ]);
      const cloudCfg = await fetchCanteenConfigFromCloud();
      setSettings(cloudCfg);
      loadTableCounts();
      setSyncProgress(100);
      setSyncStatusText('Cloud Download Completed Successfully! ✓');
      setLastSyncedTime(new Date().toLocaleTimeString());
      showSavedFeedback();
      setTimeout(() => {
        setSyncProgress(0);
        setSyncStatusText('');
      }, 2500);
    } catch (err: any) {
      setSyncStatusText(`Download Failed: ${err?.message || 'Network error'}`);
    } finally {
      setIsSyncingPull(false);
    }
  };

  const showSavedFeedback = () => {
    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
    }, 3000);
  };

  // Settings Option Sections (Manager moved to Member DB, Danger Zone & PIN removed)
  const sections: SectionMeta[] = [
    {
      id: 'identity',
      label: 'Canteen Identity & Profile',
      description: 'Canteen name, unit tags, and general display configuration',
      icon: <Coffee className="w-5 h-5 text-amber-600 dark:text-amber-400" />,
      color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
      badge: settings.name || 'CAFE UAV'
    },
    {
      id: 'member_db',
      label: 'Member Database',
      description: 'Browse, search, edit member list, view dues, and manage members',
      icon: <Users className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />,
      color: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30',
      badge: `${tableCounts.members} Members`
    },
    {
      id: 'display_lang',
      label: 'Item Display Language (প্রদর্শনের ভাষা)',
      description: 'Set whether Menu & Raw Inventory display item names in Bangla (বাংলা) or English',
      icon: <Languages className="w-5 h-5 text-purple-600 dark:text-purple-400" />,
      color: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
      badge: (settings.itemDisplayLanguage || 'bn') === 'en' 
        ? 'English Only' 
        : (settings.itemDisplayLanguage || 'bn') === 'both' 
          ? 'Bilingual (উভয় ভাষা)' 
          : 'Bangla (বাংলা)'
    },
    {
      id: 'timing',
      label: 'Pre-Order Schedule',
      description: 'Configure auto-reset time & pre-order active window',
      icon: <Clock className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />,
      color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
      badge: `Reset: ${settings.dailyResetTime || '15:00'}`
    },
    {
      id: 'due_register',
      label: 'Due Register',
      description: 'ডিউ রেজিস্টার দোকান যোগ, পরিবর্তন (Edit) ও মুছে ফেলা (Remove)',
      icon: <Store className="w-5 h-5 text-amber-600 dark:text-amber-400" />,
      color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
      badge: `${dueShopsList.length} Shops`
    },
    {
      id: 'factory_reset',
      label: 'Factory Reset',
      description: 'নির্বাচিত ডাটা ক্যাটাগরি সুইচ অন করে রিসেট করুন (Master PIN আবশ্যক)',
      icon: <Flame className="w-5 h-5 text-rose-600 dark:text-rose-400" />,
      color: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
      badge: 'Master PIN Required'
    }
  ];

  const handleSelectSection = (secId: CanteenSettingSection) => {
    setActiveSection(secId);
    const mainEl = document.getElementById('canteen-main-content');
    if (mainEl) {
      mainEl.scrollTop = 0;
    }
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  const handleBackToMenu = () => {
    setActiveSection(null);
    const mainEl = document.getElementById('canteen-main-content');
    if (mainEl) {
      mainEl.scrollTop = 0;
    }
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 pb-16">
      
      {/* Toast Feedback */}
      {saveSuccess && (
        <div className="fixed top-6 right-6 z-[200] bg-emerald-600 text-white font-bold px-5 py-3 rounded-2xl shadow-xl border border-emerald-400/40 flex items-center space-x-2 animate-in slide-in-from-top-4">
          <CheckCircle2 className="w-5 h-5 text-white" />
          <span>Realtime Saved & Synced to Cloud!</span>
        </div>
      )}

      {toastMsg && (
        <div className={`fixed top-6 right-6 z-[250] text-white font-bold px-5 py-3 rounded-2xl shadow-xl border flex items-center space-x-2 animate-in slide-in-from-top-4 ${
          toastMsg.type === 'error' ? 'bg-rose-600 border-rose-400/40' : 'bg-emerald-600 border-emerald-400/40'
        }`}>
          {toastMsg.type === 'error' ? <AlertTriangle className="w-5 h-5 text-white shrink-0" /> : <CheckCircle2 className="w-5 h-5 text-white shrink-0" />}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* TOP VIEW 1: WHEN NO OPTION IS SELECTED, SHOW HEADLINES VERTICALLY ("niche niche sudhu headlines") */}
      {activeSection === null ? (
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/95 dark:bg-slate-900/90 backdrop-blur-xl p-5 sm:p-6 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl">
            <div className="flex items-center space-x-3.5 min-w-0">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-2xl text-xs font-black tracking-wider uppercase transition-all flex items-center gap-2 cursor-pointer shrink-0 active:scale-95 shadow-md group"
                  title="Back"
                >
                  <ArrowLeft className="w-4 h-4 text-indigo-600 dark:text-indigo-400 group-hover:-translate-x-0.5 transition-transform" />
                  <span>Back</span>
                </button>
              )}
              <div className="w-12 h-12 rounded-2xl bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-300 dark:border-indigo-500/30 flex items-center justify-center shrink-0">
                <Settings className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl sm:text-2xl md:text-3xl font-black text-slate-900 dark:text-white uppercase tracking-tighter truncate">
                  CANTEEN SETTINGS
                </h2>
                <p className="text-[10px] md:text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest mt-0.5">
                  SYSTEM & DATABASE CONFIGURATION
                </p>
              </div>
            </div>
          </div>

          {/* Vertical Headlines List ("niche niche option gula asbe, sudhu headlines") */}
          <div className="space-y-3">
            {sections.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => handleSelectSection(sec.id)}
                className="w-full bg-white/95 dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800/90 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 rounded-2xl p-4 sm:p-5 flex items-center justify-between group transition-transform active:scale-[0.99] touch-manipulation cursor-pointer shadow-sm hover:shadow-md"
              >
                <div className="flex items-center space-x-4 min-w-0">
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${sec.color} shadow-sm`}>
                    {sec.icon}
                  </div>
                  <div className="text-left min-w-0">
                    <h4 className="text-base font-black text-slate-900 dark:text-white group-hover:text-indigo-400 transition-colors truncate">
                      {sec.label}
                    </h4>
                  </div>
                </div>

                <div className="flex items-center space-x-3 shrink-0 ml-3">
                  {sec.badge && (
                    <span className="hidden sm:inline-block px-2.5 py-1 text-[10px] font-mono font-bold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                      {sec.badge}
                    </span>
                  )}
                  <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 group-hover:bg-indigo-600 text-slate-600 dark:text-slate-400 group-hover:text-white flex items-center justify-center transition-colors">
                    <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        /* TOP VIEW 2: WHEN AN OPTION IS CLICKED, ONLY THAT OPTION COMES ON A SEPARATE PAGE ("Je option a click korbo sudhu oita alada page a asbe") */
        <div className="space-y-6">
          {/* Subpage Top Bar with Back button ONLY (no other option tabs shown at top) */}
          <div className="bg-white/95 dark:bg-slate-900/90 backdrop-blur-xl p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center space-x-3 min-w-0">
                <button
                  type="button"
                  onClick={handleBackToMenu}
                  className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-black tracking-wider uppercase transition-transform active:scale-95 flex items-center gap-2 cursor-pointer shrink-0 touch-manipulation group"
                >
                  <ArrowLeft className="w-4 h-4 text-indigo-600 dark:text-indigo-400 group-hover:-translate-x-0.5 transition-transform" />
                  <span>Back</span>
                </button>
                <div className="h-6 w-px bg-slate-200 dark:bg-slate-800 shrink-0 hidden sm:block" />
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight truncate">
                  {sections.find(s => s.id === activeSection)?.label}
                </h3>
              </div>
            </div>
          </div>

          {/* DEDICATED PAGE 1: CANTEEN IDENTITY & PROFILE */}
          {activeSection === 'identity' && (
            <div className="bg-white dark:bg-slate-900 rounded-[2.5rem] p-6 md:p-10 shadow-sm border border-slate-200 dark:border-slate-800 space-y-7">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                <h3 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Coffee className="w-6 h-6 text-amber-600 dark:text-amber-400" />
                  <span>CANTEEN IDENTITY & PROFILE</span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Configure canteen name, squadron/unit, base, and active manager
                </p>
              </div>

              {/* Visible ONLY when Master Manager (BD/48456 LAC Rizwan Islam) is logged in */}
              {canViewMasterAndManagerInfo && (
                <div className="space-y-4">
                  {/* Current Manager & Change Manager Option Card */}
                  <div className="bg-gradient-to-r from-slate-50 dark:from-slate-950 via-indigo-950/30 to-slate-100 dark:to-slate-950 border border-indigo-300 dark:border-indigo-500/30 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-md">
                    <div className="flex items-center space-x-3.5 min-w-0 flex-1">
                      {/* Manager Avatar */}
                      <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-900 border-2 border-indigo-500/50 flex items-center justify-center font-black text-xl text-indigo-600 dark:text-indigo-400 overflow-hidden shrink-0 shadow-md">
                        {settings?.adminImage ? (
                          <img
                            src={resolveImageUrl(settings.adminImage)}
                            alt={settings.managerName || 'Manager'}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <span>{(settings?.managerName || 'M').charAt(0)}</span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center space-x-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-indigo-500/25 border border-indigo-400/40 text-indigo-700 dark:text-indigo-300">
                            CURRENT MANAGER
                          </span>
                          {settings?.managerBdNo && (
                            <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                              BD: {settings.managerBdNo}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-black text-slate-900 dark:text-white truncate leading-tight mt-0.5">
                          {settings?.managerName || 'No Manager Assigned Yet'}
                        </h3>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          {settings?.phone && (
                            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1">
                              <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              <span>{settings.phone}</span>
                            </p>
                          )}
                          {settings?.phone && <span className="text-[10px] text-slate-500">•</span>}
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 font-mono font-bold flex items-center gap-1">
                            <KeyRound className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            <span>System Key: {settings?.password || '1111'}</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Change Manager Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setManagerSearchTerm('');
                        setShowManagerModal(true);
                      }}
                      className="w-full sm:w-auto px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center space-x-2 shadow-md shadow-indigo-950/50 transition-all cursor-pointer active:scale-95 shrink-0 border border-indigo-400/30"
                      title="Change Active Canteen Manager"
                    >
                      <ShieldCheck className="w-4 h-4 text-indigo-100" />
                      <span>Change Manager</span>
                    </button>
                  </div>

                  {/* Master Manager & Master PIN Option Card (Visible ONLY to Master Manager BD/48456) */}
                  <div className="bg-gradient-to-r from-amber-50/90 dark:from-slate-950 via-amber-950/20 to-slate-100 dark:to-slate-950 border border-amber-300 dark:border-amber-500/40 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 shadow-md">
                    <div className="flex items-center space-x-3.5 min-w-0 flex-1">
                      <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border-2 border-amber-500/50 flex items-center justify-center font-black text-lg text-amber-600 dark:text-amber-400 shrink-0 shadow-md">
                        <Lock className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center space-x-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-amber-500/25 border border-amber-400/40 text-amber-800 dark:text-amber-300">
                            MASTER MANAGER
                          </span>
                          <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                            BD/48456
                          </span>
                        </div>
                        <h3 className="text-base font-black text-slate-900 dark:text-white truncate leading-tight mt-0.5">
                          LAC Rizwan Islam
                        </h3>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                          Master PIN দিয়ে Canteen ও Office — দুই portal-এই Master ID 48456 লগইন ও Factory Reset অনুমোদন করা যাবে
                        </p>
                      </div>
                    </div>

                    {/* Master PIN Change Controls */}
                    <div className="w-full lg:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                      <div className="relative min-w-[200px]">
                        <input
                          type={showMasterPin ? 'text' : 'password'}
                          inputMode="numeric"
                          value={masterPinInput}
                          onChange={(e) => setMasterPinInput(e.target.value.replace(/\D/g, ''))}
                          maxLength={12}
                          placeholder="53539919"
                          className="w-full bg-white dark:bg-slate-900 border border-amber-400/60 dark:border-amber-500/40 rounded-xl pl-3.5 pr-9 py-2.5 text-xs font-mono font-black text-slate-900 dark:text-white tracking-widest focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowMasterPin(!showMasterPin)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 dark:hover:text-white p-1 cursor-pointer"
                          title={showMasterPin ? 'Hide Master PIN' : 'Show Master PIN'}
                        >
                          {showMasterPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveMasterPin}
                        className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center space-x-1.5 shrink-0 cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Update Master PIN</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-5">
                <div>
                  <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block mb-2">
                    CANTEEN NAME *
                  </label>
                  <input
                    type="text"
                    value={settings.name}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder="e.g. CAFE UAV"
                    className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-2xl px-5 py-4 text-base font-black tracking-wide border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-mono"
                  />
                  <p className="text-[10px] text-slate-500 mt-1.5">
                    Displayed across the entire app, sidebar, login portal, POS, member portal, and bill receipts.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block mb-2">
                      SQN / UNIT NAME
                    </label>
                    <input
                      type="text"
                      value={settings.unitName ?? '155 UASU'}
                      onChange={(e) => handleUnitChange(e.target.value)}
                      placeholder="e.g. 155 UASU"
                      className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-2xl px-5 py-3.5 text-xs font-mono font-bold border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block mb-2">
                      BASE NAME
                    </label>
                    <input
                      type="text"
                      value={settings.baseName ?? 'BAF BASE ZHR'}
                      onChange={(e) => handleBaseChange(e.target.value)}
                      placeholder="e.g. BAF BASE ZHR"
                      className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-2xl px-5 py-3.5 text-xs font-mono font-bold border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block mb-2">
                    FOOTER / MEMO NOTE
                  </label>
                  <input
                    type="text"
                    value={settings.footer || ''}
                    onChange={(e) => {
                      const updated = { ...settings, footer: e.target.value };
                      setSettings(updated);
                      saveCanteenConfig(updated);
                    }}
                    placeholder="e.g. Official Canteen of UAV | Integrity and Service"
                    className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-2xl px-5 py-3.5 text-xs font-bold border border-slate-300 dark:border-slate-700/80 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <SaveButton
                  type="button"
                  onClick={handleSaveAll}
                  isSaving={isSaving}
                  isSaved={saveSuccess}
                  idleText="Save Identity Settings"
                  savingText="Saving..."
                  savedText="Identity Saved Successfully! ✓"
                  className="w-full py-4 text-xs font-black tracking-widest cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* DEDICATED PAGE: MENU & INVENTORY DISPLAY LANGUAGE */}
          {activeSection === 'display_lang' && (
            <div className="bg-white dark:bg-slate-900 rounded-[2.5rem] p-6 md:p-10 shadow-sm border border-slate-200 dark:border-slate-800 space-y-8">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
                <div className="flex items-center space-x-3">
                  <div className="w-12 h-12 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-300 dark:border-purple-500/20 flex items-center justify-center shrink-0">
                    <Languages className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                      <span>MENU & INVENTORY DISPLAY LANGUAGE</span>
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      মেনু এবং ইনভেন্টরি পেজে আইটেমের নাম বাংলায় (বাংলা) দেখাবে নাকি ইংরেজিতে (English) তা এখান থেকে সেট করুন
                    </p>
                  </div>
                </div>
              </div>

              {/* Master Presets (3 Big Interactive Cards) */}
              <div className="space-y-3">
                <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block">
                  পছন্দের ভাষা নির্বাচন করুন (SELECT DISPLAY LANGUAGE)
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Option 1: Bangla First / Only */}
                  {(() => {
                    const isSelected = (settings.itemDisplayLanguage || 'bn') === 'bn' && 
                                       (settings.menuDisplayLanguage || 'bn') === 'bn' && 
                                       (settings.inventoryDisplayLanguage || 'bn') === 'bn';
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const updated: CanteenConfig = {
                            ...settings,
                            itemDisplayLanguage: 'bn',
                            menuDisplayLanguage: 'bn',
                            inventoryDisplayLanguage: 'bn'
                          };
                          setSettings(updated);
                          saveCanteenConfig(updated);
                          showSavedFeedback();
                        }}
                        className={`p-5 rounded-3xl border text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                          isSelected
                            ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-500 text-slate-900 dark:text-white shadow-xl shadow-purple-950/40 ring-1 ring-purple-500'
                            : 'bg-slate-100/90 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-850'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-3">
                            <span className="text-2xl">🇧🇩</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase ${
                              isSelected ? 'bg-purple-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}>
                              {isSelected ? 'সক্রিয় (ACTIVE)' : 'সুপারিশকৃত'}
                            </span>
                          </div>
                          <h4 className="text-base font-black text-slate-900 dark:text-white mb-1">
                            বাংলায় প্রদর্শন (Bangla)
                          </h4>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-3">
                            মেনু এবং কাঁচামাল ইনভেন্টরির সকল আইটেমের নাম স্পষ্ট অক্ষরে বাংলায় প্রদর্শিত হবে।
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          যেমন: ডিম অমলেট, আলু, মুরগির মাংস
                        </div>
                      </button>
                    );
                  })()}

                  {/* Option 2: English Only */}
                  {(() => {
                    const isSelected = (settings.itemDisplayLanguage || 'bn') === 'en' && 
                                       (settings.menuDisplayLanguage || 'bn') === 'en' && 
                                       (settings.inventoryDisplayLanguage || 'bn') === 'en';
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const updated: CanteenConfig = {
                            ...settings,
                            itemDisplayLanguage: 'en',
                            menuDisplayLanguage: 'en',
                            inventoryDisplayLanguage: 'en'
                          };
                          setSettings(updated);
                          saveCanteenConfig(updated);
                          showSavedFeedback();
                        }}
                        className={`p-5 rounded-3xl border text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                          isSelected
                            ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-500 text-slate-900 dark:text-white shadow-xl shadow-purple-950/40 ring-1 ring-purple-500'
                            : 'bg-slate-100/90 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-850'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-3">
                            <span className="text-2xl">🇬🇧</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase ${
                              isSelected ? 'bg-purple-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}>
                              {isSelected ? 'ACTIVE' : 'STANDARD'}
                            </span>
                          </div>
                          <h4 className="text-base font-black text-slate-900 dark:text-white mb-1">
                            English Only (ইংরেজি)
                          </h4>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-3">
                            All Menu and Raw Inventory items will be presented in English only.
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                          Example: EGG MUMLET, POTATO, CHICKEN
                        </div>
                      </button>
                    );
                  })()}

                  {/* Option 3: Bilingual (BN + EN) */}
                  {(() => {
                    const isSelected = (settings.itemDisplayLanguage || 'bn') === 'both' && 
                                       (settings.menuDisplayLanguage || 'bn') === 'both' && 
                                       (settings.inventoryDisplayLanguage || 'bn') === 'both';
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const updated: CanteenConfig = {
                            ...settings,
                            itemDisplayLanguage: 'both',
                            menuDisplayLanguage: 'both',
                            inventoryDisplayLanguage: 'both'
                          };
                          setSettings(updated);
                          saveCanteenConfig(updated);
                          showSavedFeedback();
                        }}
                        className={`p-5 rounded-3xl border text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                          isSelected
                            ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-500 text-slate-900 dark:text-white shadow-xl shadow-purple-950/40 ring-1 ring-purple-500'
                            : 'bg-slate-100/90 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-850'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-3">
                            <span className="text-2xl">🌐</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase ${
                              isSelected ? 'bg-purple-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}>
                              {isSelected ? 'ACTIVE' : 'BILINGUAL'}
                            </span>
                          </div>
                          <h4 className="text-base font-black text-slate-900 dark:text-white mb-1">
                            উভয় ভাষা (Bilingual)
                          </h4>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-3">
                            বাংলা ও ইংরেজি উভয় নামই একসাথে শিরোনাম ও বন্ধনীতে প্রদর্শিত হবে।
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-purple-700 dark:text-purple-300 truncate">
                          যেমন: ডিম অমলেট (EGG MUMLET), আলু (POTATO)
                        </div>
                      </button>
                    );
                  })()}
                </div>
              </div>

              {/* Granular Individual Controls */}
              <div className="bg-slate-100/90 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-6">
                <div>
                  <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Globe className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                    <span>স্বতন্ত্র কাস্টমাইজেশন (SEPARATE SETTINGS FOR MENU & INVENTORY)</span>
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    আপনি চাইলে মেনু এবং ইনভেন্টরির জন্য আলাদা আলাদাও ভাষা নির্ধারণ করতে পারেন
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Menu Setting */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-2xl p-4 space-y-3">
                    <div>
                      <span className="text-xs font-black text-indigo-700 dark:text-indigo-300 uppercase tracking-wide block">
                        🍔 CANTEEN MENU ITEMS
                      </span>
                      <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                        মেনু কার্ড ও আইটেম তালিকা প্রদর্শনের ভাষা
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                      {(['bn', 'en', 'both'] as ItemDisplayLanguage[]).map((mode) => {
                        const active = (settings.menuDisplayLanguage || settings.itemDisplayLanguage || 'bn') === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              const updated: CanteenConfig = {
                                ...settings,
                                menuDisplayLanguage: mode
                              };
                              setSettings(updated);
                              saveCanteenConfig(updated);
                              showSavedFeedback();
                            }}
                            className={`py-2 px-1 text-center rounded-lg text-xs font-bold transition-all cursor-pointer ${
                              active
                                ? 'bg-indigo-600 text-white shadow-md'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-850'
                            }`}
                          >
                            {mode === 'bn' ? 'বাংলা (BN)' : mode === 'en' ? 'English (EN)' : 'উভয় (Both)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Inventory Setting */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-2xl p-4 space-y-3">
                    <div>
                      <span className="text-xs font-black text-emerald-700 dark:text-emerald-300 uppercase tracking-wide block">
                        📦 RAW INVENTORY ITEMS
                      </span>
                      <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                        কাঁচামাল ইনভেন্টরি ও বক্স/টেবিল ভিউয়ের ভাষা
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                      {(['bn', 'en', 'both'] as ItemDisplayLanguage[]).map((mode) => {
                        const active = (settings.inventoryDisplayLanguage || settings.itemDisplayLanguage || 'bn') === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              const updated: CanteenConfig = {
                                ...settings,
                                inventoryDisplayLanguage: mode
                              };
                              setSettings(updated);
                              saveCanteenConfig(updated);
                              showSavedFeedback();
                            }}
                            className={`py-2 px-1 text-center rounded-lg text-xs font-bold transition-all cursor-pointer ${
                              active
                                ? 'bg-emerald-600 text-white shadow-md'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-850'
                            }`}
                          >
                            {mode === 'bn' ? 'বাংলা (BN)' : mode === 'en' ? 'English (EN)' : 'উভয় (Both)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Interactive Live Preview Box */}
              <div className="bg-slate-100/90 dark:bg-slate-950/80 border border-purple-300 dark:border-purple-500/30 rounded-3xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-purple-600 dark:text-purple-400 uppercase tracking-widest flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                    <span>লাইভ প্রিভিউ (LIVE PREVIEW IN CANTEEN)</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    Realtime simulation
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Sample Menu Card Preview */}
                  {(() => {
                    const menuMode = settings.menuDisplayLanguage || settings.itemDisplayLanguage || 'bn';
                    const sampleMenu = {
                      name: 'COLD COFFEE',
                      nameBn: 'কোল্ড কফি'
                    };
                    const sampleMenuName = menuMode === 'bn' 
                      ? sampleMenu.nameBn 
                      : menuMode === 'en' 
                        ? sampleMenu.name 
                        : `${sampleMenu.nameBn} (${sampleMenu.name})`;
                    return (
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center space-x-3.5 shadow-md">
                        <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-300 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-black text-sm shrink-0">
                          ☕
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block">
                            Menu Item Card
                          </span>
                          <h4 className="text-base font-black text-slate-900 dark:text-white truncate text-indigo-700 dark:text-indigo-300">
                            {sampleMenuName}
                          </h4>
                          <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">৳30 • In Stock</span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Sample Inventory Box Preview */}
                  {(() => {
                    const invMode = settings.inventoryDisplayLanguage || settings.itemDisplayLanguage || 'bn';
                    const sampleInv = {
                      name: 'POTATO',
                      nameBn: 'গোল আলু'
                    };
                    const sampleInvName = invMode === 'bn' 
                      ? sampleInv.nameBn 
                      : invMode === 'en' 
                        ? sampleInv.name 
                        : `${sampleInv.name} (${sampleInv.nameBn})`;
                    return (
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center space-x-3.5 shadow-md">
                        <div className="w-12 h-12 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black text-sm shrink-0">
                          🥔
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block">
                            Inventory Box Card
                          </span>
                          <h4 className="text-base font-black text-slate-900 dark:text-white truncate text-amber-700 dark:text-amber-300">
                            {sampleInvName}
                          </h4>
                          <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-400">Stock: 45 kg • OK</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Save Button */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <SaveButton
                  type="button"
                  onClick={handleSaveAll}
                  isSaving={isSaving}
                  isSaved={saveSuccess}
                  idleText="Save Language Settings to Cloud"
                  savingText="Saving Language..."
                  savedText="Language Settings Saved & Synced! ✓"
                  className="w-full py-4 text-xs font-black tracking-widest cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* DEDICATED PAGE 2: PRE-ORDER SCHEDULE & AUTO-RESET */}
          {activeSection === 'timing' && (
            <div className="bg-white dark:bg-slate-900 rounded-[2.5rem] p-6 md:p-10 shadow-sm border border-slate-200 dark:border-slate-800 space-y-7">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                <h3 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                  <span>PRE-ORDER SCHEDULE</span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  প্রতিদিনের কিউরেটেড মেনু ও প্রি-অর্ডার রিসেটের সময় এবং প্রি-অর্ডারের সময়সূচি নির্ধারণ করুন
                </p>
              </div>

              {/* Status Banner */}
              {(() => {
                const status = checkPreOrderWindow(settings);
                return (
                  <div className={`p-5 rounded-3xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    status.isOpen 
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300' 
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
                  }`}>
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2">
                        <span className={`w-3 h-3 rounded-full ${status.isOpen ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'}`} />
                        <h4 className="text-base font-black uppercase tracking-wider">
                          {status.isOpen ? 'PRE-ORDER WINDOW IS CURRENTLY ACTIVE (OPEN)' : 'PRE-ORDER IS CURRENTLY CLOSED (LOCKED)'}
                        </h4>
                      </div>
                      <p className="text-xs opacity-90">
                        {status.timeRemainingText || status.message}
                      </p>
                    </div>

                    <div className="flex items-center space-x-3">
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.preOrderEnabled !== false}
                          onChange={(e) => {
                            const updated = { ...settings, preOrderEnabled: e.target.checked };
                            setSettings(updated);
                            saveCanteenConfig(updated);
                          }}
                          className="sr-only peer"
                        />
                        <div className="w-14 h-8 bg-slate-100 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-1 after:left-1 after:bg-white after:border-slate-300 after:border after:rounded-full after:h-6 after:w-6 after:transition-all peer-checked:bg-emerald-600"></div>
                        <span className="ml-3 text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                          {settings.preOrderEnabled !== false ? 'Service Enabled' : 'Disabled'}
                        </span>
                      </label>
                    </div>
                  </div>
                );
              })()}

              {/* 1. PRE-ORDER ACTIVE TIMING (মেম্বারদের প্রি-অর্ডার শুরু ও শেষ সময়) */}
              <div className="bg-slate-100/90 dark:bg-slate-950/80 p-6 sm:p-7 rounded-3xl border border-indigo-300 dark:border-indigo-500/30 shadow-lg space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <label className="text-sm font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center space-x-2">
                      <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>PRE-ORDER ACTIVE TIMING (মেম্বারদের প্রি-অর্ডার উন্মুক্ত সময়)</span>
                    </label>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      এই নির্ধারিত সময়ে সাধারণ মেম্বাররা তাদের পোর্টালে মেনু দেখতে পারবে এবং প্রি-অর্ডার করতে পারবে। সময় শেষ হলে মেম্বারদের জন্য প্রি-অর্ডার বন্ধ হয়ে যাবে ও মেনু আড়াল থাকবে (ম্যানেজার ড্যাশবোর্ড থেকে দেখতে ও ম্যানুয়াল প্রি-অর্ডার নিতে পারবেন)।
                    </p>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 shadow-inner">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span>ঢাকা সময়: {dhakaTime}</span>
                    </span>
                    <span className="px-3 py-1.5 bg-indigo-500/20 border border-indigo-300 dark:border-indigo-500/40 rounded-xl text-xs font-black text-indigo-700 dark:text-indigo-300 font-mono">
                      মেম্বার উইন্ডো: {settings.preOrderStartTime || '18:00'} - {settings.preOrderEndTime || '08:00'}
                    </span>
                  </div>
                </div>

                {/* Timing Inputs (Start and End) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2 bg-slate-50/90 dark:bg-slate-900/60 p-5 rounded-2xl border border-slate-200 dark:border-slate-800/80">
                    <label className="text-xs font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center space-x-1.5">
                      <Clock className="w-4 h-4" />
                      <span>PRE-ORDER START TIME (কখন থেকে শুরু হবে)</span>
                    </label>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                      এই নির্ধারিত সময়ে সাধারণ মেম্বারদের জন্য প্রি-অর্ডার মেনু উন্মুক্ত হবে।
                    </p>
                    <input
                      type="time"
                      value={settings.preOrderStartTime || '18:00'}
                      onChange={(e) => {
                        const updated = { ...settings, preOrderStartTime: e.target.value };
                        setSettings(updated);
                        saveCanteenConfig(updated);
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-2xl px-5 py-3.5 text-base font-bold text-slate-900 dark:text-white outline-none transition-all shadow-inner font-mono"
                    />
                  </div>

                  <div className="space-y-2 bg-slate-50/90 dark:bg-slate-900/60 p-5 rounded-2xl border border-slate-200 dark:border-slate-800/80">
                    <label className="text-xs font-black text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center space-x-1.5">
                      <Clock className="w-4 h-4" />
                      <span>PRE-ORDER END TIME (কখন মেম্বার প্রি-অর্ডার বন্ধ হবে)</span>
                    </label>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                      এই সময়ে সাধারণ মেম্বারদের প্রি-অর্ডার বন্ধ হবে ও মেনু আড়াল থাকবে (ম্যানেজার দেখতে পাবেন)।
                    </p>
                    <input
                      type="time"
                      value={settings.preOrderEndTime || '08:00'}
                      onChange={(e) => {
                        const updated = { ...settings, preOrderEndTime: e.target.value };
                        setSettings(updated);
                        saveCanteenConfig(updated);
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-amber-500 rounded-2xl px-5 py-3.5 text-base font-bold text-slate-900 dark:text-white outline-none transition-all shadow-inner font-mono"
                    />
                  </div>
                </div>

                {/* Shift Presets */}
                <div className="space-y-2.5 pt-1">
                  <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block">
                    কুইক প্রি-অর্ডার শিডিউল প্রিসেট (PRE-ORDER TIMING PRESETS)
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {[
                      { label: 'Morning & Lunch', start: '08:00', end: '14:00' },
                      { label: 'Full Day Regular', start: '08:00', end: '16:00' },
                      { label: 'Extended Daytime', start: '08:00', end: '18:00' },
                      { label: 'Overnight Shift', start: '18:00', end: '08:00' },
                      { label: 'Evening Snacks', start: '16:00', end: '21:00' },
                      { label: 'Night Shift', start: '20:00', end: '08:00' }
                    ].map((p, idx) => {
                      const isSelected = (settings.preOrderStartTime || '18:00') === p.start && (settings.preOrderEndTime || '08:00') === p.end;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            const updated = { 
                              ...settings, 
                              preOrderStartTime: p.start, 
                              preOrderEndTime: p.end, 
                              preOrderEnabled: true 
                            };
                            setSettings(updated);
                            saveCanteenConfig(updated);
                            showSavedFeedback();
                          }}
                          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                            isSelected 
                              ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500 text-emerald-700 dark:text-emerald-300 shadow-md shadow-emerald-950/50 ring-1 ring-emerald-500/40' 
                              : 'bg-slate-50/90 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-850'
                          }`}
                        >
                          <p className="text-xs font-bold truncate">{p.label}</p>
                          <p className="text-[10px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">{p.start} - {p.end}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. DAILY MENU & DASHBOARD AUTO-RESET (মেনু ও লাইভ প্রি-অর্ডার স্বয়ংক্রিয় রিসেট সময়) */}
              <div className="bg-slate-100/90 dark:bg-slate-950/80 p-6 sm:p-7 rounded-3xl border border-rose-300 dark:border-rose-500/30 shadow-lg space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <label className="text-sm font-black text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center space-x-2">
                      <RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>DAILY MENU & DASHBOARD AUTO-RESET (স্বয়ংক্রিয় মেনু ও প্রি-অর্ডার রিসেট সময়)</span>
                    </label>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      প্রতিদিন এই নির্ধারিত সময়ে ম্যানেজারের ড্যাশবোর্ড থেকে কিউরেটেড মেনু এবং লাইভ প্রি-অর্ডারের তালিকা সম্পূর্ণ রিসেট হয়ে খালি হবে। (যেসব প্রি-অর্ডার Complete করা হয়েছে সেগুলোর বিল ও ট্রানজাকশন মেম্বারের একাউন্টে সম্পূর্ণ সংরক্ষিত থাকবে)।
                    </p>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="px-3 py-1.5 bg-rose-500/20 border border-rose-300 dark:border-rose-500/40 rounded-xl text-xs font-black text-rose-700 dark:text-rose-300 font-mono">
                      রিসেট সময়: {settings.dailyResetTime || '16:00'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                  <div className="space-y-2 bg-slate-50/90 dark:bg-slate-900/60 p-5 rounded-2xl border border-slate-200 dark:border-slate-800/80">
                    <label className="text-xs font-black text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center space-x-1.5">
                      <RotateCcw className="w-4 h-4" />
                      <span>DAILY RESET TIME (দৈনিক মেনু অটো-রিসেট সময়)</span>
                    </label>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                      এই সময়ে ম্যানেজারের কিউরেটেড মেনু এবং লাইভ প্রি-অর্ডার তালিকা রিসেট হয়ে খালি হবে।
                    </p>
                    <input
                      type="time"
                      value={settings.dailyResetTime || '16:00'}
                      onChange={(e) => {
                        const updated = { ...settings, dailyResetTime: e.target.value };
                        setSettings(updated);
                        saveCanteenConfig(updated);
                      }}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-rose-500 rounded-2xl px-5 py-3.5 text-base font-bold text-slate-900 dark:text-white outline-none transition-all shadow-inner font-mono"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block">
                      কুইক রিসেট সময় প্রিসেট (RESET TIME PRESETS)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {['03:00', '08:00', '14:00', '16:00', '18:00', '23:59'].map((rTime, idx) => {
                        const isSelected = (settings.dailyResetTime || '16:00') === rTime;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              const updated = { ...settings, dailyResetTime: rTime };
                              setSettings(updated);
                              saveCanteenConfig(updated);
                              showSavedFeedback();
                            }}
                            className={`py-2 px-3 rounded-xl border text-center transition-all cursor-pointer font-mono font-bold text-xs ${
                              isSelected
                                ? 'bg-rose-50 dark:bg-rose-950/80 border-rose-500 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/40'
                                : 'bg-slate-50/90 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700 hover:bg-slate-850'
                            }`}
                          >
                            {rTime}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Instant Force Reset Card */}
                <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/20 border border-rose-300 dark:border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h5 className="text-xs font-black text-rose-700 dark:text-rose-300 uppercase tracking-wider flex items-center gap-2">
                      <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>ম্যানুয়াল মেনু ও লাইভ প্রি-অর্ডার রিসেট (FORCE RESET MENU NOW)</span>
                    </h5>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      অটো রিসেট সময়ের অপেক্ষা না করে যদি এখনই মেনু ও লাইভ প্রি-অর্ডার তালিকা রিসেট করতে চান।
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {resetSuccess && (
                      <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 animate-in fade-in">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>মেনু সফলভাবে রিসেট হয়েছে!</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleManualResetNow}
                      className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/80 hover:bg-rose-900 border border-rose-500/50 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-black tracking-wider uppercase transition-all shadow-md active:scale-95 cursor-pointer whitespace-nowrap"
                    >
                      এখনই মেনু রিসেট করুন (Reset Now)
                    </button>
                  </div>
                </div>
              </div>

              {/* Save Button */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <SaveButton
                  type="button"
                  onClick={handleSaveAll}
                  isSaving={isSaving}
                  isSaved={saveSuccess}
                  idleText="Save Pre-Order Timing & Auto-Reset to Cloud"
                  savingText="Saving Schedule..."
                  savedText="Timing Saved & Synced Successfully! ✓"
                  className="w-full py-4 text-xs font-black tracking-widest cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* DEDICATED PAGE: DUE REGISTER SHOPS MANAGEMENT */}
          {activeSection === 'due_register' && (
            <DueRegisterSettingsSection onBack={handleBackToMenu} />
          )}

          {/* DEDICATED PAGE 3: MEMBER DATABASE (Full, responsive MemberDB without hanging) */}
          {activeSection === 'member_db' && (
            <div className="space-y-6">
              <CanteenMemberDB />
            </div>
          )}

          {/* DEDICATED PAGE 4: FACTORY RESET (Selective ON/OFF Switches + Master PIN Confirmation Popup) */}
          {activeSection === 'factory_reset' && (
            <div className="bg-white dark:bg-slate-900 rounded-[2.5rem] p-6 md:p-10 shadow-sm border border-rose-200 dark:border-rose-900/50 space-y-7">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
                <div className="flex items-center space-x-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30 flex items-center justify-center shrink-0">
                    <Flame className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white tracking-tight uppercase">
                      FACTORY RESET
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      যে ডাটাগুলো রিসেট করতে চান সেগুলোর সুইচ অন (ON) করে Confirm Reset বাটনে ক্লিক করুন (Master PIN আবশ্যক)
                    </p>
                  </div>
                </div>

                {/* Select All / Deselect All Button */}
                {(() => {
                  const allOn = Object.values(resetOptions).every(Boolean);
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = !allOn;
                        setResetOptions({
                          posTransactions: nextVal,
                          memberDueBalances: nextVal,
                          bazarExpenses: nextVal,
                          preOrdersAndMenu: nextVal,
                          rawInventoryStock: nextVal,
                          fundRecords: nextVal,
                        });
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-all cursor-pointer shrink-0 self-start sm:self-auto"
                    >
                      {allOn ? 'সব সুইচ অফ করুন (Deselect All)' : 'সব সুইচ অন করুন (Select All)'}
                    </button>
                  );
                })()}
              </div>

              {factoryResetDone && (
                <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-500" />
                  <span className="text-xs font-bold">
                    নির্বাচিত ডাটা ক্যাটাগরিগুলো সফলভাবে রিসেট ও ক্লাউডে সিঙ্ক করা হয়েছে!
                  </span>
                </div>
              )}

              {/* Toggle Switch Options List */}
              <div className="space-y-3">
                {[
                  {
                    key: 'posTransactions' as keyof FactoryResetOptions,
                    title: 'POS Sales & Bill Transactions (POS সেলস ও বিল লেনদেন)',
                    desc: 'সকল POS বিক্রয় হিসাব, মেম্বার বিল লেনদেন এবং এক্সেল ইমপোর্ট হিস্ট্রি মুছে যাবে।',
                    badge: `${tableCounts.transactions} Records`
                  },
                  {
                    key: 'memberDueBalances' as keyof FactoryResetOptions,
                    title: 'Member Due Balances (সদস্যদের বকেয়া বিল • Due = 0)',
                    desc: 'সকল মেম্বারের প্রোফাইল ও ছবি অক্ষুণ্ণ রেখে শুধুমাত্র বকেয়া বিল (Due) শূন্য (0) করা হবে।',
                    badge: `${tableCounts.members} Members`
                  },
                  {
                    key: 'bazarExpenses' as keyof FactoryResetOptions,
                    title: 'Bazar & Daily Expenses (বাজার ও দৈনিক খরচ এবং অগ্রিম)',
                    desc: 'প্রতিদিনের বাজার খরচ, ডিউ শপের খরচ ও বাজার অগ্রিম (Advance) হিসাব মুছে যাবে।',
                    badge: `${tableCounts.expenses} Expenses`
                  },
                  {
                    key: 'preOrdersAndMenu' as keyof FactoryResetOptions,
                    title: "Live Pre-Orders & Today's Menu (প্রি-অর্ডার ও আজকের মেনু)",
                    desc: 'চলমান লাইভ প্রি-অর্ডার এবং আজকের কিউরেটেড ডেইলি মেনু রিসেট হয়ে খালি হবে।',
                    badge: 'Daily Reset'
                  },
                  {
                    key: 'rawInventoryStock' as keyof FactoryResetOptions,
                    title: 'Raw Inventory Stock & Logs (কাঁচামাল ইনভেন্টরি স্টক • Stock = 0)',
                    desc: 'কাঁচামালের তালিকা অক্ষুণ্ণ রেখে বর্তমান স্টক পরিমাণ শূন্য (0) এবং স্টক লগ রিসেট হবে।',
                    badge: 'Inventory Stock'
                  },
                  {
                    key: 'fundRecords' as keyof FactoryResetOptions,
                    title: 'Canteen, Unit & Others Fund (ক্যান্টিন, ইউনিট ও অন্যান্য ফান্ড হিসাব)',
                    desc: 'ক্যান্টিন ফান্ড ট্রান্সফার, ইউনিট ফান্ড এবং অন্যান্য ফান্ডের সকল ইনফ্লো ও খরচ মুছে যাবে।',
                    badge: 'All Funds'
                  }
                ].map((item) => {
                  const isChecked = Boolean(resetOptions[item.key]);
                  return (
                    <div
                      key={item.key}
                      onClick={() =>
                        setResetOptions((prev) => ({
                          ...prev,
                          [item.key]: !prev[item.key],
                        }))
                      }
                      className={`p-4 sm:p-5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-4 select-none ${
                        isChecked
                          ? 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-400 dark:border-rose-500/60 shadow-md'
                          : 'bg-slate-50/90 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            {item.title}
                          </h4>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                            isChecked
                              ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-400/40'
                              : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}>
                            {item.badge}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {item.desc}
                        </p>
                      </div>

                      {/* ON / OFF Switch */}
                      <div className="flex items-center space-x-2.5 shrink-0">
                        <span className={`text-[11px] font-mono font-black uppercase ${
                          isChecked ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500'
                        }`}>
                          {isChecked ? 'ON' : 'OFF'}
                        </span>
                        <div
                          className={`w-14 h-8 flex items-center rounded-full p-1 transition-colors duration-200 ${
                            isChecked ? 'bg-rose-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <div
                            className={`bg-white w-6 h-6 rounded-full shadow-md transform transition-transform duration-200 ${
                              isChecked ? 'translate-x-6' : 'translate-x-0'
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Footer Action */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  নির্বাচিত ক্যাটাগরি: <span className="font-mono font-black text-rose-600 dark:text-rose-400">{selectedResetCount}</span> টি • রিসেট নিশ্চিত করতে পপআপে <span className="font-bold text-slate-800 dark:text-slate-200">Master PIN</span> প্রয়োজন হবে।
                </div>
                <button
                  type="button"
                  disabled={selectedResetCount === 0}
                  onClick={handleOpenConfirmReset}
                  className="px-6 py-4 rounded-2xl bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-black uppercase tracking-widest shadow-lg shadow-rose-950/40 flex items-center justify-center space-x-2 cursor-pointer transition-all active:scale-95"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Confirm Reset ({selectedResetCount})</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* FACTORY RESET CONFIRMATION POPUP MODAL (Requires Master PIN) */}
      {showResetConfirmModal && (
        (typeof document !== 'undefined' ? createPortal(
          <div className="fixed inset-0 bg-slate-900/70 dark:bg-slate-950/85 backdrop-blur-sm z-[240] flex items-center justify-center p-4">
            <form
              onSubmit={handleExecuteFactoryReset}
              className="bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 rounded-3xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 space-y-5"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="flex items-center space-x-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white uppercase tracking-tight">
                      CONFIRM FACTORY RESET
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Master PIN প্রদান করে রিসেট নিশ্চিত করুন
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowResetConfirmModal(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 space-y-2">
                <p className="text-xs font-bold text-rose-800 dark:text-rose-200">
                  নিম্নোক্ত {selectedResetCount} টি ডাটা ক্যাটাগরি স্থায়ীভাবে রিসেট হয়ে যাবে:
                </p>
                <ul className="text-[11px] text-rose-700 dark:text-rose-300 space-y-1 list-disc list-inside font-medium">
                  {resetOptions.posTransactions && <li>POS Sales & Bill Transactions</li>}
                  {resetOptions.memberDueBalances && <li>Member Due Balances (Due = 0)</li>}
                  {resetOptions.bazarExpenses && <li>Bazar & Daily Expenses + Advances</li>}
                  {resetOptions.preOrdersAndMenu && <li>Live Pre-Orders & Today&apos;s Curated Menu</li>}
                  {resetOptions.rawInventoryStock && <li>Raw Inventory Stock (= 0) & Stock Logs</li>}
                  {resetOptions.fundRecords && <li>Canteen, Unit & Others Fund Records</li>}
                </ul>
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-500" />
                  <span>ENTER MASTER PIN *</span>
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoFocus
                    value={confirmMasterPin}
                    onChange={(e) => {
                      setConfirmMasterPin(e.target.value.replace(/\D/g, ''));
                      setResetPinError('');
                    }}
                    placeholder="Enter Master PIN..."
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-rose-500 rounded-xl pl-4 pr-10 py-3 text-sm font-mono font-black text-slate-900 dark:text-white tracking-widest focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPin(!showConfirmPin)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 dark:hover:text-white p-1 cursor-pointer"
                  >
                    {showConfirmPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {resetPinError && (
                  <p className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{resetPinError}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isResettingData}
                  onClick={() => setShowResetConfirmModal(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isResettingData || !confirmMasterPin.trim()}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-lg"
                >
                  {isResettingData ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Resetting...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      <span>Confirm & Reset Now</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>,
          document.body
        ) : null)
      )}

      {/* CANTEEN MANAGER SELECTION MODAL (Accessible to Master Manager) */}
      {showManagerModal && canViewMasterAndManagerInfo && (
        (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/80 backdrop-blur-sm z-[220] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 w-full max-w-2xl shadow-2xl animate-in zoom-in-95 max-h-[90vh] flex flex-col space-y-5">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-300 dark:border-indigo-500/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">
                    CANTEEN MANAGER SELECTION
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Select active Canteen Manager from member list
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowManagerModal(false)}
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Side-by-Side Row: Left = Current Active Manager, Right = Manager System Key */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
              {/* LEFT: Current Active Manager Card */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center space-x-3.5 h-full">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border-2 border-indigo-500/50 flex items-center justify-center overflow-hidden shrink-0 shadow-md">
                  {settings?.adminImage ? (
                    <img
                      src={resolveImageUrl(settings.adminImage)}
                      alt={settings.managerName || 'Manager'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : (
                    <span className="font-black text-slate-900 dark:text-white text-xl">
                      {(settings?.managerName || 'M').charAt(0)}
                    </span>
                  )}
                </div>

                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center flex-wrap gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[9px] font-black uppercase tracking-wider">
                      CURRENT ACTIVE MANAGER
                    </span>
                    {settings?.managerBdNo && (
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                        BD: {settings.managerBdNo}
                      </span>
                    )}
                  </div>
                  <h4 className="text-base font-black text-slate-900 dark:text-white truncate">
                    {settings?.managerName || 'No Manager Set Yet'}
                  </h4>
                  <div className="text-xs text-slate-700 dark:text-slate-300 font-mono">
                    {settings?.phone ? (
                      <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        <span>{settings.phone}</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 italic">No contact phone</span>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT: System Key Settings Section */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-2.5 h-full">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-1.5 min-w-0">
                    <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <label className="text-[11px] font-black text-slate-900 dark:text-white uppercase tracking-wider truncate">
                      MANAGER SYSTEM KEY
                    </label>
                  </div>
                  <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2 py-0.5 rounded-md shrink-0">
                    Default: 1111
                  </span>
                </div>
                
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <input
                      type={showSystemKeyInModal ? "text" : "password"}
                      value={systemKeyInput}
                      onChange={(e) => setSystemKeyInput(e.target.value)}
                      maxLength={10}
                      placeholder="1111"
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl pl-3 pr-8 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white tracking-widest focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSystemKeyInModal(!showSystemKeyInModal)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1 cursor-pointer"
                      title={showSystemKeyInModal ? "Hide Key" : "Show Key"}
                    >
                      {showSystemKeyInModal ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveSystemKey}
                    className="px-3 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-[11px] uppercase tracking-wider rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center space-x-1 shrink-0 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Update Key</span>
                  </button>
                </div>

                {keySaveSuccess ? (
                  <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center space-x-1 animate-fadeIn">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>সিস্টেম কি সফলভাবে পরিবর্তন ও সেভ করা হয়েছে!</span>
                  </p>
                ) : (
                  <p className="text-[10px] text-slate-600 dark:text-slate-400 leading-tight">
                    এই System Key ব্যবহার করে ম্যানেজার লগইন ও মোডে প্রবেশ করা যাবে।
                  </p>
                )}
              </div>
            </div>

            {/* Master Manager & Master PIN Row inside Manager Modal */}
            <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-slate-950 border border-amber-300 dark:border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-black uppercase tracking-wider">
                    MASTER MANAGER
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                    BD/48456
                  </span>
                </div>
                <p className="text-sm font-black text-slate-900 dark:text-white">
                  LAC Rizwan Islam
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <input
                    type={showMasterPin ? "text" : "password"}
                    inputMode="numeric"
                    value={masterPinInput}
                    onChange={(e) => setMasterPinInput(e.target.value.replace(/\D/g, ''))}
                    maxLength={12}
                    placeholder="53539919"
                    className="w-36 bg-white dark:bg-slate-900 border border-amber-400/60 dark:border-amber-500/40 rounded-xl pl-3 pr-8 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white tracking-widest focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMasterPin(!showMasterPin)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 dark:hover:text-white p-1 cursor-pointer"
                  >
                    {showMasterPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleSaveMasterPin}
                  className="px-3 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-[11px] uppercase tracking-wider rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center space-x-1 shrink-0 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{masterPinSaveSuccess ? 'Saved!' : 'Update Master PIN'}</span>
                </button>
              </div>
            </div>

            {/* Member Selection Section */}
            <div className="flex-1 overflow-hidden flex flex-col space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  SELECT NEW MANAGER FROM MEMBER DATABASE
                </label>
                <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 font-bold">
                  {members.length} Members
                </span>
              </div>

              {/* Search Box */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={managerSearchTerm}
                  onChange={(e) => setManagerSearchTerm(e.target.value)}
                  placeholder="Search by BD No, Rank, or Surname..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-bold"
                />
                {managerSearchTerm && (
                  <button
                    type="button"
                    onClick={() => setManagerSearchTerm('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white text-xs font-bold"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Filtered Members List */}
              <div className="flex-1 overflow-y-auto max-h-60 divide-y divide-slate-200 dark:divide-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-slate-100/90 dark:bg-slate-950/50 p-2 space-y-1">
                {members
                  .filter((m) => {
                    if (!m || typeof m !== 'object') return false;
                    const bd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
                    if (bd === '48456') return false;
                    if (!managerSearchTerm.trim()) return true;
                    const term = managerSearchTerm.toLowerCase().trim();
                    const rawBd = String(m['BD No'] || '').toLowerCase();
                    const name = String(m['Surname'] || '').toLowerCase();
                    const rank = String(m['Rank'] || '').toLowerCase();
                    return rawBd.includes(term) || name.includes(term) || rank.includes(term);
                  })
                  .slice(0, 80)
                  .map((m, i) => {
                    const isCurrent = String(m['BD No']).trim() === String(settings?.managerBdNo).trim();
                    return (
                      <div key={m.airman_id ? `${m.airman_id}-${i}` : `mgr_m_${m['BD No'] || i}_${i}`} className="p-2.5 flex items-center justify-between gap-3 hover:bg-slate-100 dark:hover:bg-slate-900/70 rounded-xl transition-colors">
                        <div className="flex items-center space-x-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center font-bold text-xs text-indigo-600 dark:text-indigo-400 overflow-hidden shrink-0">
                            {m.DP ? (
                              <img src={resolveImageUrl(m.DP)} alt="" className="w-full h-full object-cover" />
                            ) : (
                              (m['Surname'] || 'U').charAt(0)
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {m['Rank'] && m['Rank'] !== '-' ? `${m['Rank']} ` : ''}{m['Surname']}
                            </p>
                            <p className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                              BD: {m['BD No']} {m.Contact ? `• ${m.Contact}` : ''}
                            </p>
                          </div>
                        </div>

                        {isCurrent ? (
                          <span className="px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-500/40 text-[10px] font-black uppercase shrink-0">
                            Active Manager
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              handleAssignManager(m);
                              setShowManagerModal(false);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer shadow-xs active:scale-95 shrink-0"
                          >
                            Set as Manager
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Footer */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-[10px] text-slate-500">
              <span>Manager change will sync in real-time across the app.</span>
              <button
                type="button"
                onClick={() => setShowManagerModal(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold cursor-pointer transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>, document.body) : null)
      )}
    </div>
  );
};
