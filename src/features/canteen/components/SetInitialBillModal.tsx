import { createPortal } from 'react-dom';
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Receipt, 
  X, 
  Check, 
  AlertCircle, 
  Coins, 
  Layers, 
  RefreshCw,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { supabase } from '../../../supabase';
import { pushKeyToCloud } from '../utils/canteenCloudSync';
import { formatCanteenDate } from '../utils/dateUtils';
import { resolveImageUrl } from '../utils/canteenSettings';
import { getFormattedDateForMonth } from '../utils/importHistoryTxs';
import { formatBengaliMonthYear } from '../utils/exportCanteenBillExcel';
import { getTxMonthKey, getRunningMonthKey, formatMonthOnlyUpper } from '../pages/MemberDB';

interface SetInitialBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: any;
  onSuccess: (updatedMember: any) => void;
  initialMonth?: string;
  allTxs?: any[];
}

export const SetInitialBillModal: React.FC<SetInitialBillModalProps> = ({
  isOpen,
  onClose,
  member,
  onSuccess,
  initialMonth,
  allTxs
}) => {
  const currentDue = Number(member?.Due ?? member?.due ?? member?.baki ?? 0);
  const defaultRunningMonth = initialMonth && initialMonth !== 'ALL' ? initialMonth : getRunningMonthKey();

  const [billMonth, setBillMonth] = useState<string>(defaultRunningMonth);
  const [billAmount, setBillAmount] = useState<string>('');
  const [previousAmount, setPreviousAmount] = useState<number>(0);
  const [billMode, setBillMode] = useState<'SET' | 'ADD'>('SET');
  const [billNote, setBillNote] = useState<string>('');
  const [createTransaction, setCreateTransaction] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Month options list for dropdown: Next month, Current month, and past 12 months
  const monthOptions = useMemo(() => {
    const list: Array<{ key: string; label: string }> = [];
    const now = new Date();
    // Next month (in case user wants to schedule next month)
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const nextKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    list.push({ 
      key: nextKey, 
      label: `${formatBengaliMonthYear(nextKey)} (${next.toLocaleString('en', { month: 'short' })} ${next.getFullYear()})` 
    });

    // Current month and past 12 months
    for (let i = 0; i <= 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bnLabel = formatBengaliMonthYear(key);
      const enMonth = d.toLocaleString('en', { month: 'short' });
      list.push({
        key,
        label: `${bnLabel} (${enMonth} ${d.getFullYear()})${i === 0 ? ' • চলতি মাস (Current)' : ''}`
      });
    }
    return list;
  }, []);

  // Helper to find existing initial bill amount for this member in the specified month
  const findPreviousAmountForMonth = (targetM: string): number => {
    if (!member) return 0;
    try {
      const rawTxs = Array.isArray(allTxs) && allTxs.length > 0 
        ? allTxs 
        : (() => {
            try { 
              const parsed = JSON.parse(localStorage.getItem('canteen_txs') || '[]');
              return Array.isArray(parsed) ? parsed : [];
            } catch { return []; }
          })();
      const txs = Array.isArray(rawTxs) ? rawTxs : [];

      const cleanBdNo = String(member?.['BD No'] || member?.bdNo || member?.airman_id || '').replace(/\D/g, '');
      const mAirman = String(member?.airman_id || '').trim().toLowerCase();

      const memberInitialTx = txs.find((t: any) => {
        if (!t) return false;
        const isInit = t.type === 'INITIAL_BILL' || 
          String(t.id || '').startsWith('init-') || 
          String(t.id || '').startsWith('tx-init-') || 
          String(t.id || '').startsWith('tx-import-') ||
          String(t.items || '').includes('ক্যান্টিন বিল') || 
          String(t.items || '').includes('বকেয়া বিল') ||
          String(t.items || '').includes('Changed amount from');
        if (!isInit) return false;

        const tBd = String(t.bdNo || t['BD No'] || t.airman_id || '').replace(/\D/g, '');
        const tAirman = String(t.airman_id || '').trim().toLowerCase();
        const bdMatch = cleanBdNo && tBd && (cleanBdNo === tBd || cleanBdNo.replace(/^0+/, '') === tBd.replace(/^0+/, ''));
        const airmanMatch = mAirman && tAirman && mAirman === tAirman;
        if (!bdMatch && !airmanMatch) return false;

        const txMonth = t.monthKey || getTxMonthKey(t.date);
        return txMonth === targetM;
      });

      if (memberInitialTx && Number(memberInitialTx.amount) > 0) {
        return Number(memberInitialTx.amount);
      }
    } catch {}

    // Fallback if viewing current running month and member has profile due
    if (targetM === getRunningMonthKey()) {
      const rawDue = Number(member?.Due ?? member?.due ?? member?.baki ?? 0);
      if (rawDue > 0) return rawDue;
    }
    return 0;
  };

  // Sync state whenever member or modal open changes
  useEffect(() => {
    if (member) {
      const targetM = initialMonth && initialMonth !== 'ALL' ? initialMonth : getRunningMonthKey();
      setBillMonth(targetM);
      const prev = findPreviousAmountForMonth(targetM);
      setPreviousAmount(prev);
      setBillAmount(prev > 0 ? String(prev) : '');
      setBillMode('SET');
      setBillNote('');
      setErrorMessage(null);
    }
  }, [member, initialMonth]);

  // Handle month selection change: load that month's existing amount into the box
  const handleMonthChange = (newMonth: string) => {
    setBillMonth(newMonth);
    const prev = findPreviousAmountForMonth(newMonth);
    setPreviousAmount(prev);
    setBillAmount(prev > 0 ? String(prev) : '');
    setErrorMessage(null);
  };

  const memberDp = member?.DP ? resolveImageUrl(member.DP) : '';
  const numAmount = parseFloat(billAmount) || 0;
  
  // In SET mode, replacing previous month amount with new amount
  const resultingDue = billMode === 'SET' 
    ? Math.max(0, currentDue - previousAmount + numAmount)
    : currentDue + numAmount;

  const handleSaveInitialBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isNaN(numAmount) || numAmount < 0) {
      setErrorMessage('সঠিক টাকার পরিমাণ লিখুন।');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    try {
      // 1. Update Supabase Canteen_Member table
      const { error } = await supabase
        .from('Canteen_Member')
        .update({ Due: resultingDue })
        .eq('airman_id', member.airman_id);

      if (error) {
        console.warn('Failed by airman_id, attempting by BD No:', error);
        await supabase
          .from('Canteen_Member')
          .update({ Due: resultingDue })
          .eq('BD No', member['BD No']);
      }

      // 2. Synchronize transactions in canteen_txs
      const cleanBdNo = String(member['BD No'] || member.bdNo || member.airman_id || '').replace(/\D/g, '');
      const mAirman = String(member.airman_id || '').trim().toLowerCase();
      const isAmountChanged = previousAmount > 0 && previousAmount !== numAmount;
      // If changed, the change event date is TODAY so it shows as a new history record
      const txDate = isAmountChanged 
        ? formatCanteenDate(new Date()) 
        : getFormattedDateForMonth(billMonth, 28);
      
      // Determine description: if changed from previous amount, use exact format "Changed amount from X to Y"
      let defaultLabel = `বিল (${formatBengaliMonthYear(billMonth)})`;
      if (isAmountChanged) {
        defaultLabel = `Changed amount from ${previousAmount} to ${numAmount}`;
      } else if (billMonth === '2026-08') {
        defaultLabel = 'বকেয়া বিল (আগস্ট ২০২৬)';
      } else if (billMonth === '2026-09') {
        defaultLabel = 'ক্যান্টিন বিল (সেপ্টেম্বর ২০২৬)';
      } else if (billMonth === '2026-10') {
        defaultLabel = 'ক্যান্টিন বিল (অক্টোবর ২০২৬)';
      }

      const existingTxs = (() => {
        try { 
          const parsed = JSON.parse(localStorage.getItem('canteen_txs') || '[]');
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })();

      // Helper to match initial / imported bills belonging to this member for this specific target month
      const isThisMemberTxInTargetMonth = (t: any) => {
        if (!t) return false;
        const isInitType = t.type === 'INITIAL_BILL' || 
          String(t.id || '').startsWith('init-') || 
          String(t.id || '').startsWith('tx-init-') || 
          String(t.id || '').startsWith('tx-import-') ||
          String(t.items || '').includes('ক্যান্টিন বিল') || 
          String(t.items || '').includes('বকেয়া বিল') ||
          String(t.items || '').includes('Changed amount from');
        if (!isInitType) return false;

        const tBd = String(t.bdNo || t['BD No'] || t.airman_id || '').replace(/\D/g, '');
        const tAirman = String(t.airman_id || '').trim().toLowerCase();
        const bdMatch = cleanBdNo && tBd && (cleanBdNo === tBd || cleanBdNo.replace(/^0+/, '') === tBd.replace(/^0+/, ''));
        const airmanMatch = mAirman && tAirman && mAirman === tAirman;
        if (!bdMatch && !airmanMatch) return false;

        const txMonth = t.monthKey || getTxMonthKey(t.date);
        return txMonth === billMonth;
      };

      let updatedTxs: any[] = [];

      if (billMode === 'SET') {
        // In SET mode:
        // Replace previous initial bill for this member in this target month so only the corrected amount sits in the bill
        const preservedTxs = existingTxs.filter((t: any) => !isThisMemberTxInTargetMonth(t));

        if (createTransaction && numAmount > 0) {
          const now = Date.now();
          const cleanLabel = billNote.trim() || (billMonth === '2026-08' ? 'বকেয়া বিল (আগস্ট ২০২৬)' : `ক্যান্টিন বিল (${formatBengaliMonthYear(billMonth)})`);
          const newTx = {
            id: `tx-init-change-${cleanBdNo}-${billMonth}-${now}`,
            created_at: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            timestamp: now,
            date: getFormattedDateForMonth(billMonth, 28),
            monthKey: billMonth,
            airman_id: member.airman_id,
            bdNo: member['BD No'] || member.bdNo,
            memberName: `${member['Rank'] || ''} ${member['Surname'] || ''}`.trim(),
            rank: member['Rank'] || member.rank || '',
            items: cleanLabel,
            soldItems: [],
            amount: numAmount,
            type: 'INITIAL_BILL',
            gateway: 'DUE',
            billType: 'CANTEEN',
            isAmountChange: isAmountChanged,
            previousAmount: previousAmount
          };
          updatedTxs = [newTx, ...preservedTxs];
        } else {
          updatedTxs = preservedTxs;
        }
      } else {
        // In ADD mode, append a new initial bill transaction for the added amount
        if (createTransaction && numAmount > 0) {
          const now = Date.now();
          const newTx = {
            id: `tx-init-${cleanBdNo}-${billMonth}-${now}`,
            created_at: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            timestamp: now,
            date: txDate,
            monthKey: billMonth,
            airman_id: member.airman_id,
            bdNo: member['BD No'] || member.bdNo,
            memberName: `${member['Rank'] || ''} ${member['Surname'] || ''}`.trim(),
            rank: member['Rank'] || member.rank || '',
            items: billNote.trim() || `${defaultLabel} (বকেয়া যোগ)`,
            soldItems: [],
            amount: numAmount,
            type: 'INITIAL_BILL',
            gateway: 'DUE',
            billType: 'CANTEEN'
          };
          updatedTxs = [newTx, ...existingTxs];
        } else {
          updatedTxs = existingTxs;
        }
      }

      localStorage.setItem('canteen_txs', JSON.stringify(updatedTxs));
      await pushKeyToCloud('canteen_txs', updatedTxs);

      // 3. Update local member caches
      const updatedMember = {
        ...member,
        Due: resultingDue,
        due: resultingDue,
        baki: resultingDue
      };

      try {
        const cached = localStorage.getItem('canteen_members_cache');
        if (cached) {
          const parsed = JSON.parse(cached);
          const newCache = parsed.map((m: any) =>
            m.airman_id === member.airman_id || m['BD No'] === member['BD No'] ? updatedMember : m
          );
          localStorage.setItem('canteen_members_cache', JSON.stringify(newCache));
        }
      } catch {}

      window.dispatchEvent(new Event('canteen_txs_updated'));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('canteen_members_updated'));
      window.dispatchEvent(new Event('storage'));

      onSuccess(updatedMember);
      onClose();
    } catch (err: any) {
      setErrorMessage(`সংরক্ষণ করতে সমস্যা হয়েছে: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen || !member) return null;

  return (
    (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/75 backdrop-blur-sm z-[225] flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95">
        
        {/* Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white/95 dark:bg-slate-900/90">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-300 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white uppercase tracking-tight">
                SET INITIAL BILL
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 font-bold">
                সদস্যের প্রারম্ভিক বকেয়া বিল নির্ধারণ করুন
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSaveInitialBill} className="p-5 space-y-4">
          {errorMessage && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-500/40 rounded-xl flex items-center space-x-2 text-rose-800 dark:text-rose-200 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Member Card Summary */}
          <div className="flex items-center space-x-3 bg-slate-100/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 rounded-2xl p-3.5">
            <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
              {memberDp ? (
                <img src={memberDp} alt={member['Surname']} className="w-full h-full object-cover" />
              ) : (
                <span className="font-black text-indigo-600 dark:text-indigo-400 text-base">
                  {(member['Surname'] || 'U').charAt(0)}
                </span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-black text-slate-900 dark:text-white truncate">
                {member['Rank']} {member['Surname']}
              </h4>
              <p className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">
                BD No: #{member['BD No']}
              </p>
            </div>
            <div className="text-right">
              <span className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                TOTAL DUE
              </span>
              <span className="text-base font-black font-mono text-rose-600 dark:text-rose-400">
                ৳{currentDue.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Mode Switcher */}
          <div>
            <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block mb-1">
              হিসাবের ধরন (Action Mode)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setBillMode('SET')}
                className={`py-2 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
                  billMode === 'SET'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                বকেয়া প্রতিস্থাপন (Set Due)
              </button>
              <button
                type="button"
                onClick={() => setBillMode('ADD')}
                className={`py-2 px-3 rounded-xl text-xs font-black transition-all cursor-pointer ${
                  billMode === 'ADD'
                    ? 'bg-emerald-600 text-white shadow-md'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                বকেয়া যোগ (Add Due)
              </button>
            </div>
            <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 font-medium">
              {billMode === 'SET' 
                ? '💡 বকেয়া প্রতিস্থাপন: নির্বাচিত মাসের পূর্ববর্তী প্রারম্ভিক বিল মুছে নতুন পরিমাণ দিয়ে প্রতিস্থাপিত হবে।' 
                : `💡 বকেয়া যোগ: পূর্বের বকেয়া (৳${currentDue.toLocaleString()}) এর সাথে নতুন পরিমাণ যোগ হবে।`}
            </p>
          </div>

          {/* Month Selector: Bill er month option er moto navigation */}
          <div>
            <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block mb-1 flex items-center justify-between">
              <span>টার্গেট মাস (Target Month)</span>
              <span className="text-[10px] text-slate-500 font-mono normal-case">
                {formatBengaliMonthYear(billMonth)}
              </span>
            </label>
            <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-950 rounded-2xl p-1.5 border border-slate-200 dark:border-slate-800 shadow-inner">
              <button
                type="button"
                onClick={() => {
                  const idx = monthOptions.findIndex(o => o.key === billMonth);
                  if (idx !== -1 && idx < monthOptions.length - 1) {
                    handleMonthChange(monthOptions[idx + 1].key);
                  } else {
                    const [y, m] = billMonth.split('-').map(Number);
                    const d = new Date(y, m - 2, 1);
                    handleMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
                  }
                }}
                className="w-9 h-9 flex items-center justify-center bg-gradient-to-b from-slate-100 dark:from-slate-700 via-slate-100 dark:via-slate-800 to-slate-200 dark:to-slate-900 hover:from-slate-200 dark:hover:from-slate-600 hover:to-slate-300 dark:hover:to-slate-700 text-indigo-700 dark:text-indigo-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition-all cursor-pointer border-t border-slate-300 dark:border-slate-600/80 border-x border-slate-300 dark:border-slate-700/80 border-b-[2.5px] border-b-slate-300 dark:border-b-slate-950 shadow-[0_2px_4px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] active:border-b active:shadow-[0_0_1px_rgba(0,0,0,0.8),inset_0_1px_2px_rgba(0,0,0,0.6)]"
                title="পূর্ববর্তী মাস"
              >
                <ChevronLeft className="w-4 h-4 stroke-[2.5] drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]" />
              </button>

              <div className="flex-1 px-3 py-1 text-center select-none flex items-center justify-center space-x-2">
                <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="text-sm font-black uppercase font-mono tracking-wider text-slate-900 dark:text-white">
                  {formatMonthOnlyUpper(billMonth)}
                </span>
                <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-400">
                  {billMonth.split('-')[0]}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  const idx = monthOptions.findIndex(o => o.key === billMonth);
                  if (idx > 0) {
                    handleMonthChange(monthOptions[idx - 1].key);
                  } else {
                    const [y, m] = billMonth.split('-').map(Number);
                    const d = new Date(y, m, 1);
                    handleMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
                  }
                }}
                className="w-9 h-9 flex items-center justify-center bg-gradient-to-b from-slate-100 dark:from-slate-700 via-slate-100 dark:via-slate-800 to-slate-200 dark:to-slate-900 hover:from-slate-200 dark:hover:from-slate-600 hover:to-slate-300 dark:hover:to-slate-700 text-indigo-700 dark:text-indigo-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition-all cursor-pointer border-t border-slate-300 dark:border-slate-600/80 border-x border-slate-300 dark:border-slate-700/80 border-b-[2.5px] border-b-slate-300 dark:border-b-slate-950 shadow-[0_2px_4px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] active:border-b active:shadow-[0_0_1px_rgba(0,0,0,0.8),inset_0_1px_2px_rgba(0,0,0,0.6)]"
                title="পরবর্তী মাস"
              >
                <ChevronRight className="w-4 h-4 stroke-[2.5] drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]" />
              </button>
            </div>
            {previousAmount > 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1.5 font-bold flex items-center gap-1.5">
                <Coins className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>এই মাসের পূর্ববর্তী নির্ধারিত বিল: <strong className="font-mono text-slate-900 dark:text-white">৳{previousAmount}</strong></span>
              </p>
            )}
          </div>

          {/* Amount input */}
          <div>
            <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block mb-1">
              প্রারম্ভিক বিলের পরিমাণ (৳)
            </label>
            <input
              type="number"
              step="any"
              required
              min="0"
              placeholder="0.00"
              value={billAmount}
              onChange={(e) => setBillAmount(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-lg font-black rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {previousAmount > 0 && numAmount !== previousAmount && numAmount > 0 && (
              <p className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mt-1">
                লেনদেন ইতিহাসে সংরক্ষিত হবে: <span className="font-mono text-amber-700 dark:text-amber-300">Changed amount from {previousAmount} to {numAmount}</span>
              </p>
            )}
          </div>

          {/* Note / Remarks */}
          <div>
            <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block mb-1">
              বিবরণ / নোট (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={billNote}
              onChange={(e) => setBillNote(e.target.value)}
              placeholder={previousAmount > 0 && previousAmount !== numAmount ? `Changed amount from ${previousAmount} to ${numAmount}` : "e.g. পূর্ববর্তী বকেয়া বিল"}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-bold rounded-xl px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Resulting Due preview */}
          <div className="bg-slate-100/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex items-center justify-between">
            <span className="text-xs font-black text-slate-700 dark:text-slate-300">আপডেটের পর মোট বকেয়া:</span>
            <span className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400">
              ৳{resultingDue.toLocaleString()}
            </span>
          </div>

          {/* Create transaction checkbox */}
          <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={createTransaction}
              onChange={(e) => setCreateTransaction(e.target.checked)}
              className="w-4 h-4 rounded text-indigo-600 bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 focus:ring-indigo-500 cursor-pointer"
            />
            <span>মাসিক স্টেটমেন্টের জন্য ট্রানজেকশনে সেভ করুন</span>
          </label>

          {/* Buttons */}
          <div className="pt-2 flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black uppercase transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 py-3 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white rounded-xl text-xs font-black uppercase transition-all shadow-md shadow-indigo-500/20 flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Save Bill</span>
                </>
              )}
            </button>
          </div>
        </form>

      </div>
    </div>, document.body) : null)
  );
};

