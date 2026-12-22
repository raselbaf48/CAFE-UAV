import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck, Cloud, UserCheck, Users, UserCog, KeyRound, History,
  Search, RefreshCw, AlertTriangle, CheckCircle2, Eye, EyeOff, ArrowLeft,
} from 'lucide-react';
import {
  MASTER_USER_ID, getDetailedUsers, isMasterUserId, isValidMasterPin,
  syncMasterPinEverywhere, changeUserRole, toggleUserLoginStatus,
  getLoginHistory, UserLoginLog,
} from '../../../utils/authSession';
import { refreshLoginHistoryFromCloud } from '../../../services/presenceService';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../../../firebase';
import { getCanteenCloudSyncStatus } from '../utils/canteenCloudSync';
import { UserManagementTab } from '../../../components/UserManagementTab';
import { INITIAL_AIRMEN } from '../../../data/initialAirmen';
import { DetailedUserLogin } from '../../../types';

/**
 * Master Control Panel — same system/naming/flow in every app
 * (user directive 2026-12-23, OfficeMate is the reference):
 * Master ID 48456 + user-set PIN; Cloud Admin section, Approvals,
 * Cloud Users, User Management, Master PIN change, Login History.
 *
 * CAFE-UAV backend reality: shared Firebase cloud (canteen_data /
 * user_profiles / app_settings), no per-user cloud accounts and no
 * access-request (approved_users/access_requests) backend. Tabs that
 * need that backend show a clear not-connected state — never fake data.
 * Cloud Users / User Management / Master PIN / Login History below are
 * real, backed by the app's cloud-synced user profiles.
 */

type MasterTab = 'approvals' | 'cloud_users' | 'user_management' | 'master_pin' | 'login_history';

const TABS: Array<{ id: MasterTab; label: string; icon: React.ReactNode }> = [
  { id: 'approvals', label: 'Approvals', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'cloud_users', label: 'Cloud Users', icon: <Users className="w-4 h-4" /> },
  { id: 'user_management', label: 'User Management', icon: <UserCog className="w-4 h-4" /> },
  { id: 'master_pin', label: 'Master PIN', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'login_history', label: 'Login History', icon: <History className="w-4 h-4" /> },
];

export const MasterControlPanel: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const [tab, setTab] = useState<MasterTab>('cloud_users');
  const [users, setUsers] = useState<DetailedUserLogin[]>(() => getDetailedUsers());
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState<UserLoginLog[]>(() => getLoginHistory());
  const [historyLoading, setHistoryLoading] = useState(false);
  const [notice, setNotice] = useState('');

  // Master PIN change state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPins, setShowPins] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  const cloudStatus = getCanteenCloudSyncStatus();

  useEffect(() => {
    const onUsers = (e: any) => {
      if (Array.isArray(e?.detail)) setUsers(e.detail);
    };
    const onHistory = (e: any) => {
      if (Array.isArray(e?.detail)) setHistory(e.detail);
    };
    window.addEventListener('baf_detailed_users_changed', onUsers);
    window.addEventListener('baf_login_history_updated', onHistory);
    return () => {
      window.removeEventListener('baf_detailed_users_changed', onUsers);
      window.removeEventListener('baf_login_history_updated', onHistory);
    };
  }, []);

  const visibleUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...users].sort((a, b) => {
      if (isMasterUserId(a.bdNo)) return -1;
      if (isMasterUserId(b.bdNo)) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    if (!q) return list;
    return list.filter((u) =>
      `${u.bdNo} ${u.rank} ${u.name} ${u.role} ${u.status}`.toLowerCase().includes(q)
    );
  }, [users, search]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const handleRoleToggle = (u: DetailedUserLogin) => {
    if (isMasterUserId(u.bdNo)) return;
    const next = u.role === 'ADMIN' || u.role === 'SUPER_ADMIN' ? 'USER' : 'ADMIN';
    changeUserRole(u.bdNo, next);
    setUsers(getDetailedUsers());
    flash(`${u.rank} ${u.name} (${u.bdNo}) এখন ${next}`);
  };

  const handleRemoveAccess = (u: DetailedUserLogin) => {
    if (isMasterUserId(u.bdNo)) return;
    if (!window.confirm(`${u.rank} ${u.name} (${u.bdNo})-এর login access বন্ধ করা হবে?`)) return;
    toggleUserLoginStatus(u.bdNo, 'DISABLED');
    setUsers(getDetailedUsers());
    flash(`${u.bdNo}-এর access বন্ধ করা হয়েছে`);
  };

  const handleRestoreAccess = (u: DetailedUserLogin) => {
    toggleUserLoginStatus(u.bdNo, 'ACTIVE');
    setUsers(getDetailedUsers());
    flash(`${u.bdNo}-এর access আবার চালু করা হয়েছে`);
  };

  const handleChangeMasterPin = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    setPinSuccess('');
    if (!isValidMasterPin(currentPin)) {
      setPinError('বর্তমান Master PIN ঠিক নয়।');
      return;
    }
    const cleanNew = newPin.replace(/\D/g, '');
    if (cleanNew.length < 4) {
      setPinError('নতুন Master PIN কমপক্ষে ৪ ডিজিটের হতে হবে।');
      return;
    }
    if (cleanNew !== confirmPin.replace(/\D/g, '')) {
      setPinError('নতুন PIN আর Confirm PIN মিলছে না।');
      return;
    }
    syncMasterPinEverywhere(cleanNew);
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinSuccess('Master PIN পরিবর্তন হয়েছে। এখন Canteen ও Office — দুই portal-এই Master ID 48456-তে এই PIN কাজ করবে।');
  };

  const handleRefreshHistory = async () => {
    setHistoryLoading(true);
    try {
      const logs = await refreshLoginHistoryFromCloud();
      if (Array.isArray(logs)) setHistory(logs as UserLoginLog[]);
    } catch {
      setHistory(getLoginHistory());
    } finally {
      setHistoryLoading(false);
    }
  };

  const pinInputCls =
    'w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-white outline-none focus:border-emerald-500';

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-600 cursor-pointer"
            title="Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-black text-slate-900 dark:text-white leading-tight">Master Control Panel</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Master ID <span className="font-mono font-bold">{MASTER_USER_ID}</span> • সব app-এ একই system
          </p>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-sm font-bold text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}

      {/* Cloud Admin section */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-2">
        <div className="flex items-center gap-2">
          <Cloud className="w-5 h-5 text-sky-500" />
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Cloud Admin</h3>
          <span
            className={`ml-auto px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${
              isFirebaseConfigured && !isFirestoreQuotaExceeded()
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
            }`}
          >
            {isFirebaseConfigured ? (isFirestoreQuotaExceeded() ? 'Cloud quota full' : 'Cloud connected') : 'Cloud not connected'}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          এই app-এর cloud হলো shared Firebase (canteen data + user profiles sync হয়
          {cloudStatus.lastSyncTime ? `, শেষ sync ${new Date(cloudStatus.lastSyncTime).toLocaleString()}` : ''})।
          OfficeMate-এর মতো আলাদা per-user Cloud Admin sign-in (approved users / access requests) এই app-এ
          এখনো connected নয় — এখানে Master ID {MASTER_USER_ID} + Master PIN-ই control-এর চাবি।
        </p>
      </div>

      {/* Tabs — same naming/order in every app */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-emerald-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-600'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* Approvals */}
      {tab === 'approvals' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
          <h3 className="font-black text-slate-900 dark:text-white">Approvals — backend connected নয়</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
            এই app-এ সদস্যদের আলাদা cloud account / access request পাঠানোর system নেই, তাই pending
            approval-এর কোনো list এখানে দেখানো হচ্ছে না। নতুন সদস্য যোগ ও access নিয়ন্ত্রণ
            User Management আর Cloud Users tab থেকেই হবে।
          </p>
          <button
            type="button"
            onClick={() => setTab('user_management')}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
          >
            User Management খুলুন
          </button>
        </div>
      )}

      {/* Cloud Users */}
      {tab === 'cloud_users' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3 sm:items-center">
            <div>
              <h3 className="font-black text-slate-900 dark:text-white">Cloud Users</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cloud-এ sync হওয়া user profiles ({users.length} জন) — role বদলানো ও access বন্ধ করা যাবে
              </p>
            </div>
            <div className="relative sm:ml-auto sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="BD No / নাম খুঁজুন"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-emerald-500"
              />
            </div>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[60vh] overflow-y-auto">
            {visibleUsers.length === 0 && (
              <p className="p-6 text-center text-sm text-slate-400">কোনো user পাওয়া যায়নি।</p>
            )}
            {visibleUsers.map((u) => {
              const master = isMasterUserId(u.bdNo);
              return (
                <div key={u.id || u.bdNo} className="p-3.5 flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {u.rank} {u.name}
                      {master && (
                        <span className="ml-2 px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                          Master
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      BD/{u.bdNo} • {u.role} • {u.status}
                      {u.lastLoginAt ? ` • শেষ login ${new Date(u.lastLoginAt).toLocaleString()}` : ''}
                    </p>
                  </div>
                  {!master && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRoleToggle(u)}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-emerald-950 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {u.role === 'ADMIN' || u.role === 'SUPER_ADMIN' ? 'Make User' : 'Make Admin'}
                      </button>
                      {u.status === 'DISABLED' ? (
                        <button
                          type="button"
                          onClick={() => handleRestoreAccess(u)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                        >
                          Restore Access
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRemoveAccess(u)}
                          className="px-3 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-950 text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
                        >
                          Remove Access
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* User Management */}
      {tab === 'user_management' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden h-[72vh]">
          <UserManagementTab nominalAirmen={INITIAL_AIRMEN} userSessionRole="OWNER" />
        </div>
      )}

      {/* Master PIN */}
      {tab === 'master_pin' && (
        <form
          onSubmit={handleChangeMasterPin}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-w-md"
        >
          <h3 className="font-black text-slate-900 dark:text-white">Master PIN Change</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Master ID <span className="font-mono font-bold">{MASTER_USER_ID}</span> — এখানে PIN বদলালে
            Canteen ও Office দুই portal-এই একই PIN হবে। অন্য সব app-এর একই PIN বসান।
          </p>
          <input
            type={showPins ? 'text' : 'password'}
            inputMode="numeric"
            value={currentPin}
            onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
            placeholder="বর্তমান Master PIN"
            className={pinInputCls}
          />
          <input
            type={showPins ? 'text' : 'password'}
            inputMode="numeric"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
            placeholder="নতুন Master PIN (কমপক্ষে ৪ ডিজিট)"
            className={pinInputCls}
          />
          <input
            type={showPins ? 'text' : 'password'}
            inputMode="numeric"
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
            placeholder="Confirm নতুন Master PIN"
            className={pinInputCls}
          />
          <button
            type="button"
            onClick={() => setShowPins(!showPins)}
            className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-emerald-600 cursor-pointer"
          >
            {showPins ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPins ? 'PIN লুকান' : 'PIN দেখুন'}
          </button>
          {pinError && <p className="text-xs font-bold text-rose-500">{pinError}</p>}
          {pinSuccess && <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">{pinSuccess}</p>}
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-black cursor-pointer"
          >
            Update Master PIN
          </button>
        </form>
      )}

      {/* Login History */}
      {tab === 'login_history' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
            <div>
              <h3 className="font-black text-slate-900 dark:text-white">Login History</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Office portal login-এর record (cloud থেকে sync হয়)</p>
            </div>
            <button
              type="button"
              onClick={handleRefreshHistory}
              disabled={historyLoading}
              className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[60vh] overflow-y-auto">
            {history.length === 0 && (
              <p className="p-6 text-center text-sm text-slate-400">এখনো কোনো login history নেই।</p>
            )}
            {history.map((h, i) => (
              <div key={h.id || i} className="p-3.5 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {h.rank} {h.name} <span className="font-mono text-xs text-slate-400">{h.bdNo}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {h.flightName} • {h.role || 'USER'} • {h.deviceInfo || ''}
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {h.timeFormatted || (h.timestamp ? new Date(h.timestamp).toLocaleString() : '')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
