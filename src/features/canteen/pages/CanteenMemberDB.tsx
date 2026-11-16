import { createPortal } from 'react-dom';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Users,
  Search,
  UserPlus,
  FileSpreadsheet,
  Download,
  Upload,
  Trash2,
  Edit2,
  X,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Phone,
  Image as ImageIcon,
  Shield,
  ShieldCheck,
  Loader2,
  Save,
  Check,
  FileText,
  LayoutGrid,
  List,
  Award,
  Edit3,
  Sparkles,
  KeyRound,
  Eye,
  EyeOff,
  AlertTriangle
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../../../supabase';
import { getDetailedUsers, saveDetailedUsers } from '../../../utils/authSession';
import { localDb } from '../../../services/localDatabase';
import { resolveImageUrl, fetchDirectImageUrl, getCanteenConfig, saveCanteenConfig, CanteenConfig } from '../utils/canteenSettings';
import { processGalleryImage } from '../utils/imageUpload';
import { SaveButton } from '../components/SaveButton';
import { sortCanteenMembersByOfficeSeniority, normalizeCanteenMembersSeniority, getRankWeight } from '../utils/canteenSeniority';
import { EditMemberSeniorityModal } from '../components/EditMemberSeniorityModal';
import { saveMemberSeniority, getLocalSeniorityMap } from '../utils/memberSeniority';
import { 
  getMemberBanglaName, 
  saveMemberBanglaName,
  getMemberBanglaRank,
  saveMemberBanglaRank,
  BAF_RANKS_WITH_BN 
} from '../utils/memberBanglaNames';
import { 
  getCanteenMembersCache, 
  fetchCanteenMembersOnce, 
  setCanteenMembersCache,
  archiveCanteenMember 
} from '../utils/canteenMenuData';
import { isMemberDeleted, recordDeletedMember } from '../utils/canteenMembersCache';
import { playCelebrationSound } from '../utils/audioFeedback';
import { queuePushKeyToCloud, recordAndSyncMemberDelete, getDeletedTxIds } from '../utils/canteenCloudSync';

// Export getRankWeight from canteenSeniority
export { getRankWeight };

export interface ExcelMemberRow {
  bdNo: string;
  rank: string;
  surname: string;
  contact: string;
  role: string;
  isValid: boolean;
  error?: string;
}

export const CanteenMemberDB: React.FC = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'OFFICER' | 'AIRMEN' | 'CIV'>('ALL');
  const [viewMode, setViewMode] = useState<'BOX' | 'TABLE'>('BOX');
  
  // Active Canteen Manager State (Managed directly from Member DB)
  const [canteenConfig, setCanteenConfig] = useState<CanteenConfig>(() => getCanteenConfig());
  const [showManagerModal, setShowManagerModal] = useState(false);
  const [managerSearchTerm, setManagerSearchTerm] = useState('');
  const [systemKeyInput, setSystemKeyInput] = useState<string>(() => (getCanteenConfig()?.password || '1111'));
  const [showSystemKeyInModal, setShowSystemKeyInModal] = useState<boolean>(false);
  const [keySaveSuccess, setKeySaveSuccess] = useState<boolean>(false);

  useEffect(() => {
    if (showManagerModal) {
      setSystemKeyInput(canteenConfig?.password || '1111');
      setKeySaveSuccess(false);
    }
  }, [showManagerModal, canteenConfig?.password]);

  const handleSaveSystemKey = () => {
    const cleanKey = systemKeyInput.trim();
    if (!cleanKey || cleanKey.length < 4) {
      showToast('সিস্টেম কি অবশ্যই কমপক্ষে ৪ ডিজিটের হতে হবে (System Key must be at least 4 digits)', 'error');
      return;
    }
    const updated: CanteenConfig = {
      ...canteenConfig,
      password: cleanKey
    };
    setCanteenConfig(updated);
    saveCanteenConfig(updated);
    setKeySaveSuccess(true);
    showToast(`ম্যানেজার সিস্টেম কি সফলভাবে পরিবর্তন করা হয়েছে: ${cleanKey}`);
    setTimeout(() => setKeySaveSuccess(false), 3000);
  };

  const [members, setMembers] = useState<any[]>(() => {
    const cached = getCanteenMembersCache();
    if (cached && cached.length > 0) return cached;
    try {
      const stored = localStorage.getItem('canteen_members_cache');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState<boolean>(() => {
    const cached = getCanteenMembersCache();
    return !(cached && cached.length > 0);
  });

  // Calculate total counts for filter pills: All, Officer, Airmen, Civ
  const roleCounts = useMemo(() => {
    let officerCount = 0;
    let airmenCount = 0;
    let civCount = 0;
    members.forEach((m) => {
      const weight = getRankWeight(m['Rank']);
      if (weight >= 1 && weight <= 11) {
        officerCount++;
      } else if (weight >= 20 && weight <= 39) {
        airmenCount++;
      } else {
        civCount++;
      }
    });
    return {
      ALL: members.length,
      OFFICER: officerCount,
      AIRMEN: airmenCount,
      CIV: civCount,
    };
  }, [members]);

  // Add Member Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState<'single' | 'excel'>('single');

  // Single Member Form State (All boxes blank by default)
  const [singleMember, setSingleMember] = useState({
    bdNo: '',
    rank: '',
    rankBn: '',
    surname: '',
    nameBn: '',
    contact: '',
    dp: ''
  });
  const [isSavingSingle, setIsSavingSingle] = useState(false);
  const [isSavedSingle, setIsSavedSingle] = useState(false);
  const [resolvingDp, setResolvingDp] = useState(false);

  // Excel Bulk Import State
  const [excelRows, setExcelRows] = useState<ExcelMemberRow[]>([]);
  const [excelFileName, setExcelFileName] = useState('');
  const [excelPasteText, setExcelPasteText] = useState('');
  const [isSavingExcel, setIsSavingExcel] = useState(false);
  const [excelSaveSuccess, setExcelSaveSuccess] = useState(false);
  const [excelSaveProgress, setExcelSaveProgress] = useState({ saved: 0, total: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Edit Member Modal State
  const [editMember, setEditMember] = useState<any | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isSavedEdit, setIsSavedEdit] = useState(false);

  // Seniority Management Modal State
  const [seniorityEditMember, setSeniorityEditMember] = useState<any | null>(null);

  // Delete Member Confirm State
  const [deleteConfirmMember, setDeleteConfirmMember] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const [saveSuccessBanner, setSaveSuccessBanner] = useState<{
    bdNo: string;
    name: string;
    rank: string;
    nameBn?: string;
  } | null>(null);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastType(type);
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Real-time checks for BD Number Uniqueness
  const isDuplicateAddBd = useMemo(() => {
    const clean = String(singleMember.bdNo || '').replace(/\D/g, '').trim();
    if (!clean) return false;
    return members.some(m => {
      const mBd = String(m['BD No'] || m.bdNo || m.airman_id || '').replace(/\D/g, '');
      return mBd === clean;
    });
  }, [singleMember.bdNo, members]);

  const isDuplicateEditBd = useMemo(() => {
    if (!editMember) return false;
    const clean = String(editMember['BD No'] || '').replace(/\D/g, '').trim();
    if (!clean) return false;
    const originalAirmanId = editMember.originalAirmanId || editMember.airman_id;
    const originalBdClean = String(editMember.originalBdNo || originalAirmanId || '').replace(/\D/g, '');
    return members.some(m => {
      const origAid = String(originalAirmanId || '').toLowerCase();
      const mAid = String(m.airman_id || '').toLowerCase();
      if (origAid && mAid && origAid === mAid) return false;
      const mBd = String(m['BD No'] || '').replace(/\D/g, '');
      if (originalBdClean && mBd === originalBdClean) return false;
      return mBd === clean;
    });
  }, [editMember, members]);

  // Helper to format & sort members with strictly normalized seniority numbers
  const sortMembers = (data: any[]) => {
    const localSeniorityMap = getLocalSeniorityMap();
    const formatted = (data || [])
      .filter((m: any) => {
        if (!m || typeof m !== 'object') return false;
        if (m.setting_key || m.setting_value) return false;
        if (isMemberDeleted(m)) return false;
        const bd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
        const rawSur = String(m['Surname'] || m.surname || m.Name || '').trim();
        if (!bd && !rawSur) return false;
        return bd !== '48456';
      })
      .map((m: any) => {
        const cleanBd = String(m['BD No'] || m.airman_id || '').replace(/\D/g, '');
        const cloudSen = (m.Seniority !== undefined && m.Seniority !== null && !isNaN(Number(m.Seniority)))
          ? Number(m.Seniority)
          : ((m.seniority !== undefined && m.seniority !== null && !isNaN(Number(m.seniority)))
            ? Number(m.seniority)
            : undefined);
        const manualSen = cloudSen !== undefined ? cloudSen : (cleanBd ? localSeniorityMap[cleanBd] : undefined);
        const cloudRankBn = String(m.Rank_BN || m['Rank_BN'] || m.rank_bn || m.rankBn || '').trim();
        const rankBn = cloudRankBn || getMemberBanglaRank(m);
        return {
          ...m,
          airman_id: m.airman_id || (cleanBd ? `airman-${cleanBd}` : `mem_${Math.random().toString(36).slice(2)}`),
          "BD No": String(m['BD No'] || cleanBd || '').trim(),
          "Rank": String(m['Rank'] || 'LAC').trim(),
          "Surname": String(m['Surname'] || '').trim(),
          "Contact": String(m['Contact'] || m['Mobile No'] || '').trim(),
          Role: m.Role ?? m.role ?? 'Member',
          Due: Number(m.Due ?? m.due ?? m.baki ?? 0),
          DP: m.DP || '',
          seniority: manualSen,
          Seniority: manualSen,
          Rank_BN: rankBn,
          rank_bn: rankBn,
          rankBn: rankBn
        };
      });

    return normalizeCanteenMembersSeniority(sortCanteenMembersByOfficeSeniority(formatted));
  };

  // Fetch Members from Supabase Cloud (Protected against infinite loops)
  const isFetchingRef = useRef(false);
  const fetchMembersFromCloud = async (showLoader = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (showLoader && members.length === 0) setLoading(true);
    try {
      const data = await fetchCanteenMembersOnce(showLoader);
      if (data && data.length > 0) {
        setMembers((prevMembers) => {
          const currentContactMap = new Map<string, string>();
          (prevMembers || []).forEach(m => {
            const k = String(m.airman_id || m['BD No'] || '').trim();
            const c = String(m.Contact || m['Mobile No'] || '').trim();
            if (k && c) currentContactMap.set(k, c);
          });

          const mergedData = data.map((cloudM: any) => {
            const k = String(cloudM.airman_id || cloudM['BD No'] || '').trim();
            const existingContact = currentContactMap.get(k) || '';
            const cloudContact = String(cloudM.Contact || cloudM['Mobile No'] || '').trim();
            return {
              ...cloudM,
              Contact: cloudContact || existingContact || ''
            };
          });

          const sorted = sortMembers(mergedData);
          try {
            localStorage.setItem('canteen_members_cache', JSON.stringify(sorted));
          } catch {}
          return sorted;
        });
      }
    } catch (err) {
      console.warn('Error fetching Canteen members:', err);
    } finally {
      isFetchingRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMembersFromCloud();

    const handleSync = (e: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setMembers(sortMembers(e.detail));
        setLoading(false);
      }
    };
    window.addEventListener('canteen_members_updated', handleSync);

    const handleSettingsUpdate = (e: any) => {
      if (e?.detail) setCanteenConfig(e.detail);
      else setCanteenConfig(getCanteenConfig());
    };
    window.addEventListener('canteen_settings_updated', handleSettingsUpdate);

    return () => {
      window.removeEventListener('canteen_members_updated', handleSync);
      window.removeEventListener('canteen_settings_updated', handleSettingsUpdate);
    };
  }, []);

  const handleAssignManager = (targetMember: any) => {
    const rank = targetMember['Rank'] || 'LAC';
    const surname = targetMember['Surname'] || '';
    const fullName = `${rank && rank !== '-' ? rank + ' ' : ''}${surname}`.trim();
    const bd = String(targetMember['BD No'] || targetMember.airman_id?.replace(/\D/g, '') || '').trim();
    const contact = String(targetMember['Contact'] || targetMember['Mobile No'] || canteenConfig?.phone || '').trim();
    const dp = targetMember.DP || canteenConfig?.adminImage || '';

    const updated: CanteenConfig = {
      ...canteenConfig,
      managerName: fullName,
      managerBdNo: bd,
      phone: contact || canteenConfig?.phone,
      adminImage: dp || canteenConfig?.adminImage
    };

    setCanteenConfig(updated);
    saveCanteenConfig(updated);
    showToast(`${fullName} (${bd ? `BD: ${bd}` : ''}) কে সক্রিয় ক্যান্টিন ম্যানেজার নির্ধারণ করা হয়েছে!`);
  };

  // Filter members by search and role (All, Officer, Airmen, Civ)
  const filteredMembers = useMemo(() => {
    const list = members.filter((m) => {
      if (!searchTerm.trim()) {
        if (roleFilter === 'ALL') return true;
        const weight = getRankWeight(m['Rank']);
        if (roleFilter === 'OFFICER') return weight >= 1 && weight <= 11;
        if (roleFilter === 'AIRMEN') return weight >= 20 && weight <= 39;
        if (roleFilter === 'CIV') {
          const r = String(m['Role'] || '').toLowerCase();
          const rk = String(m['Rank'] || '').toLowerCase();
          return weight >= 40 || r.includes('civ') || r.includes('staff') || r.includes('cook') || rk.includes('civ');
        }
        return true;
      }

      const term = searchTerm.toLowerCase().trim();
      const matchSearch =
        (m['BD No'] || '').toLowerCase().includes(term) ||
        (m['Rank'] || '').toLowerCase().includes(term) ||
        (m['Surname'] || '').toLowerCase().includes(term) ||
        (m['Contact'] || '').toLowerCase().includes(term) ||
        (m['Role'] || '').toLowerCase().includes(term) ||
        getMemberBanglaName(m).toLowerCase().includes(term);

      // Support bill search
      const normalizedDigits = term.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const cleanNum = normalizedDigits.replace(/[^0-9.]/g, '');
      const totalDue = Number(m.Due ?? m.due ?? m.baki ?? 0);
      const matchBill = cleanNum.length > 0 && (
        cleanNum === '0' ? totalDue === 0 : (String(totalDue) === cleanNum || String(totalDue).includes(cleanNum))
      );

      if (!matchSearch && !matchBill) return false;

      if (roleFilter === 'ALL') return true;
      const weight = getRankWeight(m['Rank']);
      if (roleFilter === 'OFFICER') return weight >= 1 && weight <= 11;
      if (roleFilter === 'AIRMEN') return weight >= 20 && weight <= 39;
      if (roleFilter === 'CIV') {
        const r = String(m['Role'] || '').toLowerCase();
        const rk = String(m['Rank'] || '').toLowerCase();
        return weight >= 40 || r.includes('civ') || r.includes('staff') || r.includes('cook') || rk.includes('civ');
      }
      return true;
    });

    // Enforce 100% strictly unique keys in filtered list
    const seenKeys = new Set<string>();
    return list.filter((m) => {
      const cleanBd = String(m['BD No'] || '').replace(/\D/g, '');
      const aid = String(m.airman_id || (cleanBd ? `airman-${cleanBd}` : '')).trim().toLowerCase();
      const key = aid || (cleanBd ? `bd_${cleanBd}` : `s_${m.Surname}`);
      if (!key) return true;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
  }, [members, searchTerm, roleFilter]);

  // Handle single member image URL resolution
  const handleResolveImageUrl = async (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (trimmed.includes('photos.app.goo.gl') || trimmed.includes('drive.google.com')) {
      setResolvingDp(true);
      try {
        const direct = await fetchDirectImageUrl(trimmed);
        if (direct) {
          setSingleMember(prev => ({ ...prev, dp: direct }));
        }
      } catch (err) {
        console.warn('Failed to resolve URL:', err);
      } finally {
        setResolvingDp(false);
      }
    }
  };

  // Save Single Member to Cloud
  const handleSaveSingleMember = async () => {
    if (!singleMember.rank.trim()) {
      showToast('অনুগ্রহ করে পদবি (Rank) নির্বাচন করুন।', 'error');
      return;
    }
    const cleanBd = singleMember.bdNo.replace(/\D/g, '').trim();
    if (!cleanBd) {
      showToast('অনুগ্রহ করে সঠিক বিডি নম্বর দিন (শুধুমাত্র সংখ্যা)।', 'error');
      return;
    }
    if (!singleMember.surname.trim()) {
      showToast('সদস্যের নাম (Surname) প্রদান করা বাধ্যতামূলক।', 'error');
      return;
    }

    // Check BD Uniqueness: No 2 members can have the same BD number
    const isDuplicate = members.some(m => String(m['BD No'] || '').replace(/\D/g, '') === cleanBd);
    if (isDuplicate) {
      showToast(`বিডি নম্বর #${cleanBd} ইতিমধ্যে একজন সদস্যের জন্য নিবন্ধিত আছে! একই BD নম্বর দুইবার ব্যবহার করা যাবে না।`, 'error');
      return;
    }

    // Check Mobile Number: Optional, but if provided must be exactly 11 numeric digits
    const cleanContact = String(singleMember.contact || '').replace(/\D/g, '').trim();
    if (cleanContact.length > 0 && cleanContact.length !== 11) {
      showToast(`মোবাইল নম্বর প্রদান করলে অবশ্যই সঠিক ১১ ডিজিটের হতে হবে (যেমন: 017xxxxxxxx)। বর্তমানে ${cleanContact.length} ডিজিট রয়েছে।`, 'error');
      return;
    }

    setIsSavingSingle(true);
    let finalDp = singleMember.dp.trim();
    if (finalDp.includes('photos.app.goo.gl')) {
      finalDp = await fetchDirectImageUrl(finalDp);
    }

    const nameBn = singleMember.nameBn?.trim() || '';
    const rankBn = singleMember.rankBn?.trim() || '';

    const newLocalMember = {
      airman_id: `airman-${cleanBd}`,
      "BD No": cleanBd,
      "Rank": singleMember.rank === '-' ? '-' : singleMember.rank.trim(),
      "Surname": singleMember.surname.trim(),
      "Contact": cleanContact,
      "Role": 'Member',
      DP: finalDp || null,
      Due: 0,
      Name_BN: nameBn,
      Rank_BN: rankBn,
      active: true
    };

    // 1. Immediate Local Save
    const updated = sortMembers([
      newLocalMember,
      ...members.filter(m => {
        const mBd = String(m['BD No'] || '').replace(/\D/g, '');
        const mAid = String(m.airman_id || '').trim().toLowerCase();
        return mAid !== newLocalMember.airman_id.toLowerCase() && (!cleanBd || mBd !== cleanBd);
      })
    ]);
    setMembers(updated);
    setCanteenMembersCache(updated);
    localStorage.setItem('canteen_members_cache', JSON.stringify(updated));
    localStorage.setItem(`canteen_member_${cleanBd}`, JSON.stringify({
      dp: newLocalMember.DP || '',
      due: 0,
      rank: newLocalMember.Rank,
      surname: newLocalMember.Surname,
      contact: newLocalMember.Contact,
      bdNo: cleanBd
    }));
    queuePushKeyToCloud('canteen_members_cache', updated);
    window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: updated }));
    window.dispatchEvent(new Event('canteen_state_updated'));
    window.dispatchEvent(new Event('storage'));

    // 2. Direct Cloud Sync to Supabase Canteen_Member
    try {
      if (nameBn) {
        await saveMemberBanglaName(newLocalMember.airman_id, nameBn, [cleanBd, singleMember.surname.trim()]);
      }
      if (rankBn) {
        await saveMemberBanglaRank(newLocalMember.airman_id, rankBn, [cleanBd]);
      }
      const supabaseRecord = {
        airman_id: newLocalMember.airman_id,
        "BD No": cleanBd,
        Rank: newLocalMember.Rank,
        Surname: newLocalMember.Surname,
        Contact: newLocalMember.Contact,
        Role: newLocalMember.Role,
        DP: newLocalMember.DP,
        Due: 0,
        Name_BN: nameBn || null,
        Rank_BN: rankBn || null,
        active: true
      };
      const { error: upsertErr } = await supabase.from('Canteen_Member').upsert([supabaseRecord], { onConflict: 'airman_id' });
      if (upsertErr) {
        console.warn('Supabase Canteen_Member upsert warning:', upsertErr);
      }
      // Also optionally keep Canteen table in sync if exists
      try {
        await supabase.from('Canteen').upsert([{
          airman_id: newLocalMember.airman_id,
          "BD No": cleanBd,
          Rank: newLocalMember.Rank,
          Surname: newLocalMember.Surname,
          Name: newLocalMember.Surname,
          Contact: newLocalMember.Contact || '',
          Role: newLocalMember.Role,
          Due: 0
        }], { onConflict: 'airman_id' });
      } catch {}
    } catch (cloudErr) {
      console.warn('Cloud save warning for new member:', cloudErr);
    }

    // Force refresh cache and notify all components across the app
    try {
      const refreshedList = await fetchCanteenMembersOnce(true);
      window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: refreshedList || updated }));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('storage'));
    } catch {}

    setIsSavedSingle(true);
    showToast(`Member #${cleanBd} (${newLocalMember.Surname}) saved successfully!`);

    setTimeout(() => {
      setIsSavedSingle(false);
      setIsSavingSingle(false);
      setShowAddModal(false);
      setSingleMember({ bdNo: '', rank: '', rankBn: '', surname: '', nameBn: '', contact: '', dp: '' });
    }, 600);
  };

  // Download Sample Excel Template
  const handleDownloadExcelTemplate = () => {
    const templateData = [
      { 'BD No': '474455', 'Rank': 'LAC', 'Surname': 'Nishad', 'Contact': '01712345678', 'Role': 'Member' },
      { 'BD No': '482100', 'Rank': 'Cpl', 'Surname': 'Rahman', 'Contact': '01812345678', 'Role': 'Member' },
      { 'BD No': '491500', 'Rank': 'Sgt', 'Surname': 'Hossain', 'Contact': '01912345678', 'Role': 'Staff' },
      { 'BD No': '495800', 'Rank': 'WO', 'Surname': 'Karim', 'Contact': '01612345678', 'Role': 'Member' },
      { 'BD No': '501200', 'Rank': 'Flt Lt', 'Surname': 'Ahmed', 'Contact': '01512345678', 'Role': 'Member' }
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(templateData);
    
    // Column widths
    ws['!cols'] = [
      { wch: 12 }, // BD No
      { wch: 10 }, // Rank
      { wch: 20 }, // Surname
      { wch: 16 }, // Contact
      { wch: 14 }  // Role
    ];

    XLSX.utils.book_append_sheet(wb, ws, 'Members');
    XLSX.writeFile(wb, 'Canteen_Members_Template.xlsx');
  };

  // Parse Excel / CSV File
  const handleExcelFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setExcelFileName(file.name);
    const reader = new FileReader();

    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        processRawRows(data);
      } catch (err: any) {
        showToast('Failed to parse Excel file: ' + (err?.message || err), 'error');
      }
    };

    reader.readAsBinaryString(file);
  };

  // Parse Text Pasted from Excel
  const handleParsePastedText = () => {
    if (!excelPasteText.trim()) return;

    const lines = excelPasteText.trim().split('\n');
    const rowsData: any[] = [];

    // Check if first line contains header
    const firstTokens = lines[0].split(/\t|,/).map(t => t.trim().toLowerCase());
    const hasHeader = firstTokens.some(t => t.includes('bd') || t.includes('rank') || t.includes('name') || t.includes('surname'));

    const startIndex = hasHeader ? 1 : 0;

    for (let i = startIndex; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = line.split(/\t|,/).map(c => c.trim().replace(/^"|"$/g, ''));
      if (cols.length >= 2) {
        rowsData.push({
          'BD No': cols[0] || '',
          'Rank': cols[1] || 'LAC',
          'Surname': cols[2] || cols[1] || '',
          'Contact': cols[3] || '',
          'Role': cols[4] || 'Member'
        });
      }
    }

    processRawRows(rowsData);
  };

  // Normalize raw parsed rows from Excel
  const processRawRows = (data: any[]) => {
    const parsed: ExcelMemberRow[] = [];
    const seenBdsInFile = new Set<string>();

    data.forEach((row, idx) => {
      // Find keys case-insensitively
      const findVal = (keys: string[]) => {
        for (const k of Object.keys(row)) {
          const lk = k.trim().toLowerCase();
          if (keys.some(candidate => lk === candidate || lk.includes(candidate))) {
            return String(row[k]).trim();
          }
        }
        return '';
      };

      const bdNo = findVal(['bd no', 'bdno', 'bd', 'id', 'service no']).replace(/\D/g, '').trim();
      const rank = findVal(['rank', 'designation']) || 'LAC';
      const surname = findVal(['surname', 'name', 'full name', 'member name']) || '';
      const contact = findVal(['contact', 'mobile', 'phone', 'mobile no']).replace(/\D/g, '').trim();
      const role = findVal(['role', 'type']) || 'Member';

      let error: string | undefined = undefined;
      if (!bdNo) {
        error = 'সঠিক নিউমেরিক BD নম্বর আবশ্যক';
      } else if (!surname) {
        error = 'সদস্যের নাম (Surname) আবশ্যক';
      } else if (contact && contact.length !== 11) {
        error = `মোবাইল নম্বর ১১ ডিজিটের হতে হবে (রয়েছে ${contact.length})`;
      } else if (seenBdsInFile.has(bdNo)) {
        error = `ফাইলে একই BD নম্বর (#${bdNo}) একাধিকবার রয়েছে`;
      } else if (members.some(m => String(m['BD No'] || '').replace(/\D/g, '') === bdNo)) {
        error = `বিডি নম্বর #${bdNo} ইতিমধ্যে সিস্টেমে নিবন্ধিত আছে`;
      }

      if (bdNo) seenBdsInFile.add(bdNo);

      const isValid = !error;

      parsed.push({
        bdNo,
        rank,
        surname,
        contact,
        role,
        isValid,
        error
      });
    });

    setExcelRows(parsed);
  };

  // Upload parsed Excel members to Supabase Cloud
  const handleSaveExcelMembersToCloud = async () => {
    const validRows = excelRows.filter(r => r.isValid);
    if (validRows.length === 0) {
      showToast('No valid member records found to upload.', 'error');
      return;
    }

    setIsSavingExcel(true);
    setExcelSaveProgress({ saved: 0, total: validRows.length });

    try {
      const payloads = validRows.map(r => ({
        airman_id: `airman-${r.bdNo}`,
        "BD No": r.bdNo,
        "Rank": r.rank || 'LAC',
        "Surname": r.surname,
        "Contact": r.contact || '',
        "Role": r.role || 'Member',
        Due: 0,
        active: true,
        updatedAt: new Date().toISOString(),
      }));

      const nextList = sortMembers([...members, ...payloads]);
      setMembers(nextList);
      setCanteenMembersCache(nextList);
      localStorage.setItem('canteen_members_cache', JSON.stringify(nextList));
      setExcelSaveProgress({ saved: payloads.length, total: payloads.length });

      setExcelSaveSuccess(true);
      showToast(`Successfully added ${validRows.length} members!`);

      window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: nextList }));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('storage'));

      setTimeout(() => {
        setIsSavingExcel(false);
        setExcelSaveSuccess(false);
        setShowAddModal(false);
        setExcelRows([]);
        setExcelFileName('');
        setExcelPasteText('');
      }, 1200);
    } catch (err: any) {
      showToast('Error uploading members: ' + (err?.message || err), 'error');
      setIsSavingExcel(false);
    }
  };

  // Save Edited Member (Local-First, then Cloud sync)
  const handleSaveEditMember = async () => {
    if (!editMember) return;
    const cleanBd = String(editMember['BD No'] || '').replace(/\D/g, '').trim();
    if (!cleanBd) {
      showToast('অনুগ্রহ করে সঠিক বিডি নম্বর দিন (শুধুমাত্র সংখ্যা)।', 'error');
      return;
    }
    if (!editMember['Surname']) {
      showToast('সদস্যের নাম (Surname) প্রদান করা বাধ্যতামূলক।', 'error');
      return;
    }

    const originalAirmanId = editMember.originalAirmanId || editMember.airman_id;
    const originalBdClean = String(editMember.originalBdNo || originalAirmanId || '').replace(/\D/g, '');

    // Check BD Uniqueness: cannot conflict with another member's BD No
    const isDuplicate = members.some(m => {
      const origAid = String(originalAirmanId || '').toLowerCase();
      const mAid = String(m.airman_id || '').toLowerCase();
      if (origAid && mAid && origAid === mAid) return false;
      const mBd = String(m['BD No'] || '').replace(/\D/g, '');
      if (originalBdClean && mBd === originalBdClean) return false;
      return mBd === cleanBd;
    });
    if (isDuplicate) {
      showToast(`বিডি নম্বর #${cleanBd} ইতিমধ্যে অন্য একজন সদস্যের জন্য নিবন্ধিত আছে! একই BD নম্বর দুইবার ব্যবহার করা যাবে না।`, 'error');
      return;
    }

    // Check Mobile Number: Optional, but if provided must be exactly 11 numeric digits
    const cleanContact = String(editMember['Contact'] || '').replace(/\D/g, '').trim();
    if (cleanContact.length > 0 && cleanContact.length !== 11) {
      showToast(`মোবাইল নম্বর প্রদান করলে অবশ্যই সঠিক ১১ ডিজিটের হতে হবে (যেমন: 017xxxxxxxx)। বর্তমানে ${cleanContact.length} ডিজিট রয়েছে।`, 'error');
      return;
    }

    setIsSavingEdit(true);
    try {
      const isBdChanged = Boolean(originalBdClean && cleanBd && originalBdClean !== cleanBd);

      // Preserve existing airman_id unless BD No was deliberately changed
      const targetAirmanId = isBdChanged ? `airman-${cleanBd}` : (originalAirmanId || `airman-${cleanBd}`);

      const memberSeniority = editMember.Seniority !== undefined ? editMember.Seniority : editMember.seniority;
      const nameBn = String(editMember.nameBn !== undefined ? editMember.nameBn : (getMemberBanglaName(editMember) ?? '')).trim();
      const rankBn = String(editMember.rankBn !== undefined ? editMember.rankBn : (getMemberBanglaRank(editMember) ?? '')).trim();

      // 1. Prepare clean local member object with all metadata
      const updatedLocalMember: any = {
        ...editMember,
        airman_id: targetAirmanId,
        "BD No": cleanBd,
        "Rank": editMember['Rank'] || 'LAC',
        "Surname": String(editMember['Surname'] || '').trim(),
        "Contact": cleanContact,
        "Role": editMember['Role'] || 'Member',
        Due: Number(editMember.Due ?? editMember.due ?? editMember.baki ?? 0),
        DP: editMember.DP || null,
        Seniority: memberSeniority,
        seniority: memberSeniority,
        Name_BN: nameBn,
        name_bn: nameBn,
        nameBn: nameBn,
        Rank_BN: rankBn,
        rank_bn: rankBn,
        rankBn: rankBn,
        active: editMember.active ?? true
      };
      delete updatedLocalMember.originalAirmanId;
      delete updatedLocalMember.originalBdNo;

      // 2. IMMEDIATE LOCAL SAVE (First save to local / cache immediately!)
      // Ensure the old record is completely removed when BD No or ID changes
      const remainingMembers = members.filter(m => {
        const mAid = String(m.airman_id || '').trim().toLowerCase();
        const mBd = String(m['BD No'] || '').replace(/\D/g, '');
        if (originalAirmanId && mAid === String(originalAirmanId).toLowerCase()) return false;
        if (originalBdClean && (mBd === originalBdClean || mAid === `airman-${originalBdClean}`)) return false;
        if (cleanBd && (mBd === cleanBd || mAid === `airman-${cleanBd}`)) return false;
        return true;
      });

      const finalLocalList = sortMembers([updatedLocalMember, ...remainingMembers]);

      setMembers(finalLocalList);
      setCanteenMembersCache(finalLocalList);
      localStorage.setItem('canteen_members_cache', JSON.stringify(finalLocalList));
      localStorage.setItem(`canteen_member_${cleanBd}`, JSON.stringify({
        dp: updatedLocalMember.DP || '',
        due: updatedLocalMember.Due,
        rank: updatedLocalMember.Rank,
        surname: updatedLocalMember.Surname,
        contact: updatedLocalMember.Contact,
        bdNo: cleanBd
      }));

      // If BD changed, remove obsolete local storage keys of the old BD No & sync login records
      if (isBdChanged && originalBdClean) {
        localStorage.removeItem(`canteen_member_${originalBdClean}`);
        localStorage.removeItem(`member_bangla_name_${originalBdClean}`);
        localStorage.removeItem(`member_bangla_rank_${originalBdClean}`);
        localStorage.removeItem(`member_seniority_${originalBdClean}`);

        // Update recent login lists with new BD No
        try {
          const recentsRaw = localStorage.getItem('baf_canteen_recent_logins');
          if (recentsRaw) {
            const recents: string[] = JSON.parse(recentsRaw);
            const updatedRecents = recents.map(r => (r.toLowerCase() === originalBdClean.toLowerCase() ? cleanBd : r));
            localStorage.setItem('baf_canteen_recent_logins', JSON.stringify(updatedRecents));
          }
          const lastUsedCanteen = localStorage.getItem('baf_last_used_canteen_id');
          if (lastUsedCanteen && lastUsedCanteen.toLowerCase() === originalBdClean.toLowerCase()) {
            localStorage.setItem('baf_last_used_canteen_id', cleanBd);
          }
          const officeRecentsRaw = localStorage.getItem('baf_recent_logins');
          if (officeRecentsRaw) {
            const oRecents: string[] = JSON.parse(officeRecentsRaw);
            const updatedORecents = oRecents.map(r => (r.toLowerCase() === originalBdClean.toLowerCase() ? cleanBd : r));
            localStorage.setItem('baf_recent_logins', JSON.stringify(updatedORecents));
          }
        } catch {}

        // Sync detailed user login accounts
        try {
          const detailed = getDetailedUsers();
          const uIdx = detailed.findIndex(u => u.bdNo.toLowerCase() === originalBdClean.toLowerCase() || u.airmanId === originalAirmanId);
          if (uIdx >= 0) {
            detailed[uIdx].bdNo = cleanBd;
            detailed[uIdx].id = `user-login-${cleanBd}`;
            detailed[uIdx].airmanId = targetAirmanId;
            detailed[uIdx].name = updatedLocalMember.Surname;
            detailed[uIdx].rank = updatedLocalMember.Rank;
            if (detailed[uIdx].password === originalBdClean) {
              detailed[uIdx].password = cleanBd;
            }
            saveDetailedUsers(detailed);
          } else {
            detailed.push({
              id: `user-login-${cleanBd}`,
              airmanId: targetAirmanId,
              bdNo: cleanBd,
              rank: updatedLocalMember.Rank,
              name: updatedLocalMember.Surname,
              flightName: updatedLocalMember.Flight || 'Admin',
              trade: updatedLocalMember.Trade || 'General',
              role: 'USER',
              password: cleanBd,
              status: 'ACTIVE',
              detailOrder: `DO-155/MEMBER/${cleanBd}`,
              detailedAt: new Date().toISOString(),
              detailedBy: 'Member DB Update',
              remarks: 'Updated BD No from Member DB'
            });
            saveDetailedUsers(detailed);
          }
        } catch (e) {
          console.warn('Note syncing detailed users on BD change:', e);
        }

        // Sync localDb airmen if present
        try {
          const airmen = localDb.getAirmen();
          const target = airmen.find(a => (a.bdNo || '').replace(/\D/g, '') === originalBdClean || a.id === originalAirmanId);
          if (target) {
            localDb.updateAirman(target.id, {
              bdNo: `BD/${cleanBd}`,
              name: updatedLocalMember.Surname || target.name,
              rank: (updatedLocalMember.Rank as any) || target.rank,
              photoUrl: updatedLocalMember.DP || target.photoUrl
            });
          }
        } catch (e) {
          console.warn('Note updating localDb airman on BD change:', e);
        }
      }

      // Queue push to cloud app_settings cache
      queuePushKeyToCloud('canteen_members_cache', finalLocalList);

      window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: finalLocalList }));
      window.dispatchEvent(new Event('canteen_state_updated'));

      // Close modal and show feedback immediately
      setIsSavedEdit(true);
      setEditMember(null);
      playCelebrationSound();
      setSaveSuccessBanner({
        bdNo: cleanBd,
        name: updatedLocalMember.Surname,
        rank: updatedLocalMember.Rank,
        nameBn: nameBn || undefined
      });
      setTimeout(() => setSaveSuccessBanner(null), 4000);

      // 3. BACKGROUND CLOUD SYNC (Pore niyom onujayi cloud e save hbe)
      // Prepare strictly sanitized payload matching ONLY the Supabase Canteen_Member columns!
      const supabasePayload: any = {
        airman_id: targetAirmanId,
        "BD No": cleanBd,
        Rank: String(updatedLocalMember.Rank || 'LAC').trim(),
        Surname: String(updatedLocalMember.Surname || '').trim(),
        Contact: String(updatedLocalMember.Contact || '').trim(),
        Role: String(updatedLocalMember.Role || 'Member').trim(),
        Due: Number(updatedLocalMember.Due ?? 0),
        DP: updatedLocalMember.DP || null,
        Seniority: memberSeniority !== undefined && memberSeniority !== null ? Number(memberSeniority) : null,
        Name_BN: nameBn || null,
        Rank_BN: rankBn || null,
        Flight: updatedLocalMember.Flight || updatedLocalMember.flight || 'Admin',
        Trade: updatedLocalMember.Trade || updatedLocalMember.trade || '',
        Address: updatedLocalMember.Address || updatedLocalMember.address || '',
        is_officer: Boolean(updatedLocalMember.is_officer),
        active: updatedLocalMember.active ?? true
      };

      // Execute Cloud Save asynchronously
      (async () => {
        try {
          // If BD was changed, DELETE the obsolete old member from Supabase first
          if (isBdChanged) {
            try {
              if (originalAirmanId) {
                await supabase.from('Canteen_Member').delete().eq('airman_id', originalAirmanId);
                await supabase.from('Canteen').delete().eq('airman_id', originalAirmanId);
              }
              if (originalBdClean) {
                await supabase.from('Canteen_Member').delete().eq('BD No', originalBdClean);
                await supabase.from('Canteen_Member').delete().eq('airman_id', `airman-${originalBdClean}`);
                await supabase.from('Canteen').delete().eq('BD No', originalBdClean);
                await supabase.from('Canteen').delete().eq('airman_id', `airman-${originalBdClean}`);
                await supabase.from('user_profiles').delete().eq('User ID', originalBdClean);
              }
              await supabase.from('user_profiles').upsert([{
                'User ID': cleanBd,
                airman_id: targetAirmanId,
                Rank: updatedLocalMember.Rank,
                Name: updatedLocalMember.Surname,
                Role: 'USER',
                'User Login PIN': cleanBd,
                Status: 'ACTIVE'
              }]);
            } catch (delErr) {
              console.warn('Note deleting old member row on BD change:', delErr);
            }
          }

          if (nameBn) {
            await saveMemberBanglaName(targetAirmanId, nameBn, [cleanBd, updatedLocalMember.Surname]);
          }
          if (rankBn) {
            await saveMemberBanglaRank(targetAirmanId, rankBn, [cleanBd]);
          }
          if (memberSeniority !== undefined && memberSeniority !== null) {
            await saveMemberSeniority(cleanBd, Number(memberSeniority));
          }

          // Upsert to Supabase FIRST
          const { error: upsertErr } = await supabase
            .from('Canteen_Member')
            .upsert([supabasePayload], { onConflict: 'airman_id' });

          if (upsertErr) {
            console.warn('Supabase Canteen_Member background sync note:', upsertErr);
          }

          // Also keep Canteen table in sync if present
          try {
            await supabase
              .from('Canteen')
              .upsert([{
                airman_id: targetAirmanId,
                "BD No": cleanBd,
                Rank: supabasePayload.Rank,
                Surname: supabasePayload.Surname,
                Name: supabasePayload.Surname,
                Contact: supabasePayload.Contact,
                Role: supabasePayload.Role,
                Due: supabasePayload.Due,
                DP: supabasePayload.DP
              }], { onConflict: 'airman_id' });
          } catch {}
        } catch (cloudErr) {
          console.warn('Background cloud sync note:', cloudErr);
        }
      })();

    } catch (err: any) {
      console.error('Error saving member:', err);
      showToast('Error updating member: ' + (err?.message || err), 'error');
    } finally {
      setIsSavingEdit(false);
      setTimeout(() => setIsSavedEdit(false), 2000);
    }
  };

  // Helper to calculate a member's total due strictly by exact BD No / airman_id (no fuzzy rank/substring false positives)
  const getMemberTotalDue = (member: any): number => {
    if (!member) return 0;
    const profileDue = Math.max(0, Number(member.Due ?? member.due ?? member.baki ?? 0) || 0);
    try {
      const deletedTxIds = getDeletedTxIds();
      const mergedTxs: any[] = [];
      const seenTxIds = new Set<string>();
      for (const storageKey of ['canteen_txs', 'canteen_transactions']) {
        const raw = localStorage.getItem(storageKey);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            for (const t of parsed) {
              if (!t) continue;
              const tId = String(t.id || '');
              if (tId && deletedTxIds.has(tId)) continue;
              if (tId && seenTxIds.has(tId)) continue;
              if (tId) seenTxIds.add(tId);
              mergedTxs.push(t);
            }
          }
        } catch {}
      }
      if (mergedTxs.length === 0) return profileDue;

      const bdClean = String(member['BD No'] || member.bdNo || '').replace(/\D/g, '').trim();
      const airmanId = String(member.airman_id || (bdClean ? `airman-${bdClean}` : '')).trim().toLowerCase();
      const mSurname = String(member['Surname'] || member.surname || '').toLowerCase().trim();
      const mRank = String(member['Rank'] || member.rank || '').toLowerCase().trim();

      const memberTxs = mergedTxs.filter((t) => {
        if (!t || t.isReverted || t.status === 'REVERTED') return false;
        const tBd = String(t.bdNo || '').replace(/\D/g, '').trim();
        const tAid = String(t.airman_id || '').trim().toLowerCase();

        // Exact numeric BD match (only if non-empty digits)
        if (bdClean && tBd && tBd === bdClean) return true;
        // Exact airman_id match (only if non-empty and not an empty placeholder)
        if (airmanId && airmanId !== 'airman-' && tAid && tAid === airmanId) return true;
        // Only if BD is missing on this malformed record, allow exact full name match (never substring match on rank like "LAC")
        if (!bdClean && !tBd && mSurname.length >= 4 && mSurname !== mRank && t.memberName) {
          const tName = String(t.memberName).toLowerCase().trim();
          const fullLabel = `${mRank} ${mSurname}`.trim();
          if (tName === mSurname || (mRank && tName === fullLabel)) return true;
        }
        return false;
      });

      if (memberTxs.length > 0) {
        let charges = 0;
        let payments = 0;
        memberTxs.forEach((t) => {
          const amt = Number(t.amount || 0);
          if (t.type === 'BILL PAYMENT') {
            payments += amt;
          } else {
            charges += amt;
          }
        });
        const netDue = Math.max(0, charges - payments);
        return Math.max(profileDue, netDue);
      }
      return profileDue;
    } catch {
      return profileDue;
    }
  };

  // Delete Member from Cloud & Local Cloud (Instant optimistic removal + optional Force Delete when Due > 0)
  const handleConfirmDeleteMember = (forceDelete = false) => {
    if (!deleteConfirmMember) return;
    setDeleteError(null);
    const memberDue = getMemberTotalDue(deleteConfirmMember);
    if (memberDue > 0 && !forceDelete) {
      setDeleteError(`এই সদস্যের এখনো ৳${memberDue.toLocaleString()} বকেয়া রয়েছে! চাইলে নিচের "তবুও রিমুভ করুন" বাটনে চাপ দিয়ে ডিলিট করতে পারেন।`);
      return;
    }
    setIsDeleting(true);

    try {
      const target = deleteConfirmMember;
      const targetAid = String(target.airman_id || target.id || '').trim().toLowerCase();
      const targetBdDigits = String(target['BD No'] || target.bdNo || '').replace(/\D/g, '').trim();
      const targetRank = String(target['Rank'] || target.rank || '').trim().toLowerCase();
      const targetSurname = String(target['Surname'] || target.surname || '').trim().toLowerCase();
      const targetRawBd = String(target['BD No'] || target.bdNo || '').trim().toLowerCase();

      // 1. Record permanent local tombstone FIRST so cache/listeners filter immediately
      recordDeletedMember(target);

      const updated = members.filter((m) => {
        if (!m) return false;
        if (m === target) return false;
        if (isMemberDeleted(m)) return false;
        const mAid = String(m.airman_id || m.id || '').trim().toLowerCase();
        const mBdDigits = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').trim();
        const mRank = String(m['Rank'] || m.rank || '').trim().toLowerCase();
        const mSurname = String(m['Surname'] || m.surname || '').trim().toLowerCase();
        const mRawBd = String(m['BD No'] || m.bdNo || '').trim().toLowerCase();

        if (targetAid && targetAid !== 'airman-' && mAid && mAid === targetAid) return false;
        if (targetBdDigits && mBdDigits && mBdDigits === targetBdDigits) return false;
        if (!targetBdDigits && (mRank === targetRank || !mRank) && mSurname === targetSurname && (mRawBd === targetRawBd || !mRawBd)) {
          return false;
        }
        return true;
      });

      // 2. Instant UI & Local Cloud state update (0ms - never blocked by slow Firestore network)
      setMembers(updated);
      setCanteenMembersCache(updated);
      localStorage.setItem('canteen_members_cache', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: updated }));
      window.dispatchEvent(new Event('canteen_state_updated'));

      const label = target['BD No'] ? `#${target['BD No']}` : (target['Surname'] || target['Rank'] || 'Member');
      showToast(`Member (${label}) সফলভাবে রিমুভ করা হয়েছে!`);
      setDeleteConfirmMember(null);
      setDeleteError(null);
      setIsDeleting(false);

      // 3. Background Server & Firebase delete (or Pending Queue if offline/quota full)
      void recordAndSyncMemberDelete(target).catch((err) => {
        console.warn('Background delete sync note:', err);
      });
    } catch (err: any) {
      const msg = err?.message || String(err || 'Unknown error');
      setDeleteError('Error deleting member: ' + msg);
      showToast('ডিলিট করতে সমস্যা হয়েছে: ' + msg, 'error');
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed top-6 right-6 z-[300] text-white font-black px-5 py-3 rounded-2xl shadow-2xl border flex items-center space-x-2 animate-in slide-in-from-top-4 ${
            toastType === 'error'
              ? 'bg-rose-600 border-rose-400/40'
              : 'bg-emerald-600 border-emerald-400/40'
          }`}
        >
          {toastType === 'error' ? (
            <AlertTriangle className="w-5 h-5 text-white shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-white shrink-0" />
          )}
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 md:p-6 shadow-md">
        <div className="flex items-center space-x-3.5">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-300 dark:border-cyan-500/30 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0 shadow-inner">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white tracking-tight uppercase flex items-center gap-2">
              <span>MEMBER DATABASE</span>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-300 dark:border-cyan-500/40 font-mono">
                {members.length} Members
              </span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Manage member records, roles, contacts & bulk import via Excel (Cloud Synced)
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 w-full sm:w-auto">
          {/* Reload from Cloud */}
          <button
            type="button"
            onClick={() => fetchMembersFromCloud(true)}
            className="p-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-2xl border border-slate-300 dark:border-slate-700 transition-colors cursor-pointer shrink-0"
            title="Refresh from Supabase Cloud"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-cyan-600 dark:text-cyan-400' : ''}`} />
          </button>

          {/* Add Member Button */}
          <button
            type="button"
            onClick={() => {
              setSingleMember({ bdNo: '', rank: '', rankBn: '', surname: '', nameBn: '', contact: '', dp: '' });
              setExcelRows([]);
              setAddMode('single');
              setShowAddModal(true);
            }}
            className="flex-1 sm:flex-none flex items-center justify-center space-x-2 px-5 py-3.5 bg-gradient-to-r from-cyan-600 via-indigo-600 to-indigo-700 hover:from-cyan-500 hover:to-indigo-600 text-white rounded-2xl text-xs font-black tracking-wider uppercase transition-all shadow-lg shadow-cyan-600/20 active:translate-y-0.5 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>ADD MEMBER</span>
          </button>
        </div>
      </div>

      {/* Current Manager Banner Card (Only place to view & change Canteen Manager) */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-indigo-950/40 to-slate-200 dark:to-slate-900 border border-indigo-300 dark:border-indigo-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-lg">
        <div className="flex items-center space-x-3.5 min-w-0 flex-1">
          {/* Manager Avatar */}
          <div className="w-13 h-13 rounded-2xl bg-slate-50 dark:bg-slate-950 border-2 border-indigo-500/50 flex items-center justify-center font-black text-xl text-indigo-600 dark:text-indigo-400 overflow-hidden shrink-0 shadow-md">
            {canteenConfig?.adminImage ? (
              <img
                src={resolveImageUrl(canteenConfig.adminImage)}
                alt={canteenConfig.managerName || 'Manager'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
            ) : (
              <span>{(canteenConfig?.managerName || 'M').charAt(0)}</span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center space-x-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-indigo-500/25 border border-indigo-400/40 text-indigo-700 dark:text-indigo-300">
                CURRENT MANAGER
              </span>
              {canteenConfig?.managerBdNo && (
                <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                  BD: {canteenConfig.managerBdNo}
                </span>
              )}
            </div>
            <h3 className="text-base font-black text-slate-900 dark:text-white truncate leading-tight mt-0.5">
              {canteenConfig?.managerName || 'No Manager Assigned Yet'}
            </h3>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              {canteenConfig?.phone && (
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1">
                  <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  <span>{canteenConfig.phone}</span>
                </p>
              )}
              <span className="text-[10px] text-slate-500">•</span>
              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-mono font-bold flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                <span>System Key: {canteenConfig?.password || '1111'}</span>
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
          className="w-full sm:w-auto px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center space-x-2 shadow-md shadow-indigo-950 transition-all cursor-pointer active:scale-95 shrink-0 border border-indigo-400/30"
          title="Change Active Canteen Manager"
        >
          <ShieldCheck className="w-4 h-4 text-indigo-800 dark:text-indigo-200" />
          <span>Change Manager</span>
        </button>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 md:p-4 space-y-3 shadow-md">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600 dark:text-slate-400" />
            <input
              type="text"
              placeholder="Search by BD No, Rank, Surname, Due Bill, Role, or Contact..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-cyan-500 rounded-xl pl-11 pr-4 py-2.5 text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
          </div>

          {/* Role Filter Pills: All, Officer, Airmen, Civ with Total Numbers */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
            {([
              { id: 'ALL', label: 'All', count: roleCounts.ALL },
              { id: 'OFFICER', label: 'Officer', count: roleCounts.OFFICER },
              { id: 'AIRMEN', label: 'Airmen', count: roleCounts.AIRMEN },
              { id: 'CIV', label: 'Civ', count: roleCounts.CIV },
            ] as const).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRoleFilter(r.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer flex items-center space-x-1.5 ${
                  roleFilter === r.id
                    ? 'bg-cyan-600 text-white shadow-md shadow-cyan-600/30 ring-1 ring-cyan-400/50'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700/60'
                }`}
              >
                <span>{r.label}</span>
                <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-md ${
                  roleFilter === r.id ? 'bg-black/30 text-slate-900 dark:text-white font-bold' : 'bg-white/90 dark:bg-slate-900/80 text-slate-600 dark:text-slate-400 font-bold'
                }`}>
                  {r.count}
                </span>
              </button>
            ))}
          </div>

          {/* View Mode Toggle: Box vs Table */}
          <div className="flex items-center bg-slate-50 dark:bg-slate-950 rounded-xl p-0.5 border border-slate-200 dark:border-slate-800 shrink-0 self-end md:self-auto">
            <button
              type="button"
              onClick={() => setViewMode('BOX')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase flex items-center space-x-1.5 transition-all cursor-pointer ${
                viewMode === 'BOX'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Box / Card View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Box View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase flex items-center space-x-1.5 transition-all cursor-pointer ${
                viewMode === 'TABLE'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Table View"
            >
              <List className="w-3.5 h-3.5" />
              <span>Table View</span>
            </button>
          </div>
        </div>
      </div>

      {/* Member Cards Grid */}
      {loading && members.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <div key={k} className="bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 h-36 animate-pulse" />
          ))}
        </div>
      ) : filteredMembers.length === 0 ? (
        <div className="bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center space-y-3">
          <p className="text-slate-600 dark:text-slate-400 font-bold text-sm">No members found matching your search</p>
          <button
            onClick={() => {
              setSearchTerm('');
              setRoleFilter('ALL');
            }}
            className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            Clear Search
          </button>
        </div>
      ) : viewMode === 'BOX' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredMembers.map((member, i) => {
            const memberDp = resolveImageUrl(member.DP);
            const totalDue = Number(member.Due ?? member.due ?? member.baki ?? 0);

            return (
              <div
                key={member.airman_id ? `${member.airman_id}-${i}` : `box-${member['BD No'] || i}-${i}`}
                className="bg-gradient-to-b from-white dark:from-slate-900 via-slate-900/90 to-slate-100 dark:to-slate-950 rounded-3xl p-5 border border-slate-200 dark:border-slate-800/80 shadow-md hover:border-slate-400 dark:hover:border-slate-700 transition-all flex flex-col justify-between space-y-4 group"
              >
                <div className="flex items-start">
                  <div className="flex items-start space-x-4 flex-1 min-w-0">
                    {/* Left Column: Pic with #1 directly under it */}
                    <div className="flex flex-col items-center shrink-0 space-y-1.5">
                      {/* Avatar / Picture */}
                      <div className="w-14 h-14 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/80 flex items-center justify-center font-black text-xl text-cyan-600 dark:text-cyan-400 overflow-hidden shrink-0 shadow-inner">
                        {memberDp ? (
                          <img
                            src={memberDp}
                            alt={member['Surname']}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <span>{(member['Surname'] || 'U').charAt(0)}</span>
                        )}
                      </div>

                      {/* #1 (Pic er niche) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSeniorityEditMember(member);
                        }}
                        className="font-mono text-emerald-600 dark:text-emerald-400 font-black text-xs px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 hover:bg-emerald-500/30 hover:scale-105 active:scale-95 transition-all cursor-pointer shadow-xs"
                        title="Seniority / জ্যেষ্ঠতা নম্বর (Click to edit)"
                      >
                        #{member.seniority || member.Seniority || (i + 1)}
                      </button>
                    </div>

                    {/* Right Column: Member Information */}
                    <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1">
                      {/* Line 1: OIC / Manager er dan pase BD/9241 (NEVER show "MEMBER" badge) */}
                      <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                        {(() => {
                          const mBd = String(member['BD No'] || '').replace(/\D/g, '').trim();
                          const isMgr = mBd && mBd === String(canteenConfig?.managerBdNo || '').replace(/\D/g, '').trim();
                          const roleStr = String(member.Role || '').trim().toLowerCase();
                          const isOic = roleStr === 'oic';

                          if (isMgr) {
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-purple-500/25 text-purple-700 dark:text-purple-300 border border-purple-400/50 shadow-xs shrink-0">
                                Manager
                              </span>
                            );
                          }
                          if (isOic) {
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-400/50 shadow-xs shrink-0">
                                OIC
                              </span>
                            );
                          }
                          // Never show "Member" badge!
                          return null;
                        })()}
                        <span className="text-xs font-mono font-black text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
                          BD/{String(member['BD No'] || '').replace(/\D/g, '') || member['BD No'] || '-'}
                        </span>
                      </div>

                      {/* Line 2: er niche Wg Crd Aftab (Rank & English Surname) */}
                      <div className="text-sm md:text-base font-black text-slate-900 dark:text-white leading-tight group-hover:text-cyan-300 transition-colors truncate">
                        {member['Rank'] && member['Rank'] !== '-' ? `${member['Rank']} ` : ''}{member['Surname']}
                      </div>

                      {/* Line 3: tar niche bangla te উইং কমাঃ আফতাব */}
                      <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-sans leading-tight truncate">
                        {(() => {
                          const bnRank = getMemberBanglaRank(member);
                          const bnName = getMemberBanglaName(member);
                          if (bnRank && bnName) return `${bnRank} ${bnName}`;
                          if (bnName) return bnName;
                          if (bnRank) return bnRank;
                          return <span className="text-slate-600 text-[11px]">-</span>;
                        })()}
                      </div>

                      {/* Line 4: er niche Number */}
                      {member['Contact'] ? (
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono flex items-center gap-1.5 pt-0.5">
                          <Phone className="w-3 h-3 text-cyan-400/70 shrink-0" />
                          <span className="truncate">{member['Contact']}</span>
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-600 font-mono pt-0.5">-</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Card Actions: Edit & Delete */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => {
                      const bnName = getMemberBanglaName(member);
                      const bnRank = getMemberBanglaRank(member);
                      setEditMember({ 
                        ...member, 
                        originalAirmanId: member.airman_id || `airman-${member['BD No']}`,
                        originalBdNo: member['BD No'] || member.bdNo,
                        nameBn: bnName,
                        rankBn: bnRank
                      });
                    }}
                    className="flex-1 py-2 px-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center space-x-1.5 cursor-pointer border border-slate-300 dark:border-slate-700/60"
                  >
                    <Edit2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                    <span>Edit Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDeleteError(null); setDeleteConfirmMember(member); }}
                    className="p-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30 rounded-xl transition-all cursor-pointer"
                    title="Delete member"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-100/90 dark:bg-slate-950/90 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-3.5 text-center font-mono w-20">Seniority</th>
                  <th className="px-4 py-3.5">Rank & Name</th>
                  <th className="px-4 py-3.5 font-mono">BD No</th>
                  <th className="px-4 py-3.5">Role</th>
                  <th className="px-4 py-3.5">Contact</th>
                  <th className="px-4 py-3.5 text-right font-mono">Current Due</th>
                  <th className="px-4 py-3.5 text-center w-40">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
                {filteredMembers.map((member, i) => {
                  const memberDp = resolveImageUrl(member.DP);
                  const totalDue = Number(member.Due ?? member.due ?? member.baki ?? 0);

                  return (
                    <tr 
                      key={member.airman_id ? `${member.airman_id}-${i}` : `row-${member['BD No'] || i}-${i}`}
                      className="hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors group"
                    >
                      <td className="px-3 py-3 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSeniorityEditMember(member);
                          }}
                          className="font-mono text-emerald-600 dark:text-emerald-400 font-black text-xs px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 hover:bg-emerald-500/30 hover:scale-105 active:scale-95 transition-all cursor-pointer shadow-xs"
                          title="Click to Edit Seniority / জ্যেষ্ঠতা নম্বর পরিবর্তন করুন"
                        >
                          #{member.seniority || member.Seniority || (i + 1)}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center space-x-3">
                          <div className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700/80 flex items-center justify-center font-black text-xs text-cyan-600 dark:text-cyan-400 overflow-hidden shrink-0 shadow-inner">
                            {memberDp ? (
                              <img src={memberDp} alt={member['Surname']} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                            ) : (
                              <span>{(member['Surname'] || 'U').charAt(0)}</span>
                            )}
                          </div>
                          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-indigo-500/15 border border-indigo-400/30 text-indigo-700 dark:text-indigo-300 shrink-0">
                              {member['Rank']}
                              {getMemberBanglaRank(member) ? ` (${getMemberBanglaRank(member)})` : ''}
                            </span>
                            <span className="font-black text-slate-900 dark:text-white group-hover:text-cyan-300 transition-colors text-sm">
                              {member['Surname']}
                            </span>
                            {(() => {
                              const bn = getMemberBanglaName(member);
                              return bn ? (
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold text-xs font-sans">
                                  ({bn})
                                </span>
                              ) : null;
                            })()}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold font-mono text-slate-700 dark:text-slate-300 bg-slate-100/90 dark:bg-slate-950/70 border border-slate-300 dark:border-slate-700/60 inline-block shadow-inner">
                          #{member['BD No']}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {(() => {
                          const mBd = String(member['BD No'] || '').replace(/\D/g, '').trim();
                          const isMgr = mBd && mBd === String(canteenConfig?.managerBdNo || '').replace(/\D/g, '').trim();
                          const roleStr = String(member.Role || '').trim().toLowerCase();
                          const isOic = roleStr === 'oic';

                          if (isMgr) {
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase bg-purple-500/25 text-purple-700 dark:text-purple-300 border border-purple-400/50">
                                Manager
                              </span>
                            );
                          }
                          if (isOic) {
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-400/50">
                                OIC
                              </span>
                            );
                          }
                          return <span className="text-slate-600 font-mono text-xs">-</span>;
                        })()}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 text-xs">
                        {member['Contact'] || '-'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className={`px-2.5 py-1 rounded-xl border text-sm font-black font-mono inline-block ${
                          totalDue === 0 
                            ? 'bg-slate-100/90 dark:bg-slate-950/80 border-slate-300 dark:border-slate-700/80 text-emerald-600 dark:text-emerald-400' 
                            : 'bg-rose-50 dark:bg-rose-950/80 border-rose-500/60 text-rose-700 dark:text-rose-300'
                        }`}>
                          ৳{totalDue.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const bnName = getMemberBanglaName(member);
                              const bnRank = getMemberBanglaRank(member);
                              setEditMember({ 
                                ...member, 
                                originalAirmanId: member.airman_id || `airman-${member['BD No']}`,
                                originalBdNo: member['BD No'] || member.bdNo,
                                nameBn: bnName,
                                rankBn: bnRank
                              });
                            }}
                            className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-cyan-700 dark:text-cyan-300 hover:text-slate-900 dark:hover:text-white rounded-lg text-[11px] font-black uppercase flex items-center space-x-1 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer"
                            title="Edit Profile"
                          >
                            <Edit2 className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDeleteError(null); setDeleteConfirmMember(member); }}
                            className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30 rounded-lg transition-all cursor-pointer"
                            title="Delete Member"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD MEMBER MODAL (Single + Excel Format) */}
      {showAddModal && (
        (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/80 backdrop-blur-sm z-[220] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 md:p-8 w-full max-w-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[92vh] overflow-y-auto space-y-6 animate-in zoom-in-95">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-600/20 text-cyan-600 dark:text-cyan-400 border border-cyan-300 dark:border-cyan-500/30 flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">ADD NEW MEMBER</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Add single member or multiple members via Excel (.xlsx / .csv)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddModal(false);
                  setExcelRows([]);
                  setSingleMember({ bdNo: '', rank: '', rankBn: '', surname: '', nameBn: '', contact: '', dp: '' });
                }}
                className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mode Switch Tabs: Single vs Multiple (Excel) */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAddMode('single')}
                className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                  addMode === 'single'
                    ? 'bg-cyan-600 text-white shadow-md'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                <span>Single Member</span>
              </button>
              <button
                type="button"
                onClick={() => setAddMode('excel')}
                className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                  addMode === 'excel'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Multiple Members (Excel)</span>
              </button>
            </div>

            {/* TAB 1: SINGLE MEMBER FORM */}
            {addMode === 'single' && (
              <div className="space-y-4 pt-1">
                {/* Line 1: Rank (English) on Left, Rank in Bangla on Right - SIDE BY SIDE */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="relative pt-1">
                    <div className="relative">
                      <select
                        id="add-member-rank-en"
                        value={singleMember.rank}
                        onChange={(e) => {
                          const newRank = e.target.value;
                          const matchedBn = BAF_RANKS_WITH_BN.find(r => r.rank === newRank)?.bn || (newRank ? getMemberBanglaRank(newRank) : '');
                          setSingleMember({ 
                            ...singleMember, 
                            rank: newRank,
                            rankBn: newRank ? matchedBn : ''
                          });
                        }}
                        className="peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold border border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 transition-all cursor-pointer"
                      >
                        <option value="">Select Rank</option>
                        {BAF_RANKS_WITH_BN.map(item => (
                          <option key={item.rank} value={item.rank}>
                            {item.rank === '-' ? '- (Without Rank)' : item.rank}
                          </option>
                        ))}
                      </select>
                      <label
                        htmlFor="add-member-rank-en"
                        className="absolute left-3 top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 pointer-events-none transition-all duration-200 z-10"
                      >
                        RANK (ENGLISH) <span className="text-rose-500">*</span>
                      </label>
                    </div>
                  </div>

                  <div className="relative pt-1">
                    <div className="relative">
                      <input
                        id="add-member-rank-bn"
                        type="text"
                        placeholder=""
                        value={singleMember.rankBn}
                        onChange={(e) => setSingleMember({ ...singleMember, rankBn: e.target.value })}
                        className="peer w-full bg-slate-50 dark:bg-slate-950 text-emerald-700 dark:text-emerald-300 rounded-xl px-3.5 py-3 text-xs font-bold border border-emerald-300 dark:border-emerald-500/40 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-inner font-sans transition-all"
                      />
                      <label
                        htmlFor="add-member-rank-bn"
                        className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                          singleMember.rankBn.trim().length > 0
                            ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 z-10'
                            : 'top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600/80 dark:text-emerald-400/80 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-emerald-600 dark:peer-focus:text-emerald-400 peer-focus:z-10'
                        }`}
                      >
                        পদবি বাংলায় (RANK IN BN)
                      </label>
                    </div>
                  </div>
                </div>

                {/* Line 2: BD No (Only numeric digits, floating label) */}
                <div className="relative pt-1">
                  <div className="relative">
                    <input
                      id="add-member-bd-no"
                      type="text"
                      inputMode="numeric"
                      placeholder=""
                      value={singleMember.bdNo}
                      onChange={(e) => setSingleMember({ ...singleMember, bdNo: e.target.value.replace(/\D/g, '') })}
                      className={`peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold font-mono border focus:outline-none focus:ring-2 transition-all ${
                        isDuplicateAddBd 
                          ? 'border-rose-500/80 focus:border-rose-500 focus:ring-rose-500/20' 
                          : 'border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:ring-cyan-500/20'
                      }`}
                    />
                    <label
                      htmlFor="add-member-bd-no"
                      className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                        singleMember.bdNo.trim().length > 0
                          ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                          : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                      }`}
                    >
                      BD No / সার্ভিস নং <span className="text-rose-500">*</span>
                    </label>
                  </div>
                  {isDuplicateAddBd && (
                    <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1 animate-pulse">
                      ⚠️ এই BD নম্বর (#{singleMember.bdNo}) ইতিমধ্যে ব্যবহৃত হয়েছে!
                    </p>
                  )}
                </div>

                {/* Line 3: Surname / Name (English) on Left, Bangla Name on Right - SIDE BY SIDE */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="relative pt-1">
                    <div className="relative">
                      <input
                        id="add-member-surname"
                        type="text"
                        placeholder=""
                        value={singleMember.surname}
                        onChange={(e) => {
                          const newSurname = e.target.value;
                          const autoBn = getMemberBanglaName({ Surname: newSurname, "BD No": singleMember.bdNo });
                          setSingleMember({ 
                            ...singleMember, 
                            surname: newSurname,
                            nameBn: (!singleMember.nameBn || singleMember.nameBn === getMemberBanglaName({ Surname: singleMember.surname })) ? (autoBn || singleMember.nameBn || '') : singleMember.nameBn
                          });
                        }}
                        className="peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold border border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 transition-all"
                      />
                      <label
                        htmlFor="add-member-surname"
                        className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                          singleMember.surname.trim().length > 0
                            ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                            : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                        }`}
                      >
                        SURNAME / NAME (EN) <span className="text-rose-500">*</span>
                      </label>
                    </div>
                  </div>

                  <div className="relative pt-1">
                    <div className="relative">
                      <input
                        id="add-member-name-bn"
                        type="text"
                        placeholder=""
                        value={singleMember.nameBn}
                        onChange={(e) => setSingleMember({ ...singleMember, nameBn: e.target.value })}
                        className="peer w-full bg-slate-50 dark:bg-slate-950 text-emerald-700 dark:text-emerald-300 rounded-xl px-3.5 py-3 text-xs font-bold border border-emerald-300 dark:border-emerald-500/40 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-inner font-sans transition-all"
                      />
                      <label
                        htmlFor="add-member-name-bn"
                        className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                          singleMember.nameBn.trim().length > 0
                            ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 z-10'
                            : 'top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600/80 dark:text-emerald-400/80 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-emerald-600 dark:peer-focus:text-emerald-400 peer-focus:z-10'
                        }`}
                      >
                        বাংলা নাম (BANGLA NAME)
                      </label>
                    </div>
                  </div>
                </div>

                {/* Line 4: Contact (Optional, floating label) */}
                <div className="relative pt-1">
                  <div className="relative">
                    <input
                      id="add-member-contact"
                      type="tel"
                      inputMode="numeric"
                      maxLength={11}
                      placeholder=""
                      value={singleMember.contact}
                      onChange={(e) => setSingleMember({ ...singleMember, contact: e.target.value.replace(/\D/g, '').slice(0, 11) })}
                      className={`peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 pr-16 text-xs font-bold border font-mono focus:outline-none focus:ring-2 transition-all ${
                        singleMember.contact.length === 11
                          ? 'border-emerald-500/60 focus:border-emerald-500 focus:ring-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          : singleMember.contact.length > 0
                          ? 'border-amber-500/60 focus:border-amber-500 focus:ring-amber-500/20'
                          : 'border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:ring-cyan-500/20'
                      }`}
                    />
                    <label
                      htmlFor="add-member-contact"
                      className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                        singleMember.contact.trim().length > 0
                          ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                          : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                      }`}
                    >
                      CONTACT / মোবাইল নং (ঐচ্ছিক / OPTIONAL)
                    </label>
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-500 dark:text-slate-400 pointer-events-none">
                      {singleMember.contact ? `${singleMember.contact.length}/11` : 'OPTIONAL'}
                    </span>
                  </div>
                  {singleMember.contact.length > 0 && singleMember.contact.length < 11 && (
                    <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
                      ⚠️ মোবাইল নম্বর অবশ্যই ১১ ডিজিটের হতে হবে (বর্তমানে {singleMember.contact.length} ডিজিট)
                    </p>
                  )}
                  {singleMember.contact.length === 11 && (
                    <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
                      ✓ সঠিক ১১ ডিজিটের মোবাইল নম্বর
                    </p>
                  )}
                </div>

                  {/* Photo Import / Upload (No URL box) */}
                  <div className="sm:col-span-2 space-y-2">
                    <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                      Member Profile Photo
                    </label>
                    <div className="flex items-center space-x-3 bg-slate-100/90 dark:bg-slate-950/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-800">
                      <div className="w-12 h-12 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                        {singleMember.dp ? (
                          <img src={resolveImageUrl(singleMember.dp)} alt="Preview" className="w-full h-full object-cover" />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-slate-500" />
                        )}
                      </div>
                      
                      <label className="px-4 py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer border border-cyan-500/50 flex items-center space-x-1.5 shadow-md shadow-cyan-950 transition-all active:scale-95">
                        <Upload className="w-4 h-4" />
                        <span>Import Photo</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const base64 = await processGalleryImage(file);
                                setSingleMember(prev => ({ ...prev, dp: base64 }));
                              } catch (err) {
                                console.error('Image load failed:', err);
                              }
                            }
                          }}
                        />
                      </label>

                      {singleMember.dp && (
                        <button
                          type="button"
                          onClick={() => setSingleMember(prev => ({ ...prev, dp: '' }))}
                          className="px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center space-x-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                    <SaveButton
                      type="button"
                      onClick={handleSaveSingleMember}
                      disabled={isSavingSingle || isDuplicateAddBd || !singleMember.rank.trim() || !singleMember.surname.trim() || !singleMember.bdNo || (singleMember.contact.trim().length > 0 && singleMember.contact.replace(/\D/g, '').length !== 11)}
                      isSaving={isSavingSingle}
                      isSaved={isSavedSingle}
                      idleText="Save Member to Cloud"
                      savingText="Saving to Cloud..."
                      savedText="Member Saved to Cloud! ✓"
                      className="w-full py-3.5 text-xs font-black tracking-widest cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
              )}

            {/* TAB 2: MULTIPLE MEMBERS (EXCEL FORMAT) */}
            {addMode === 'excel' && (
              <div className="space-y-5">
                {/* Excel Info & Download Template Strip */}
                <div className="bg-slate-100/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase flex items-center gap-1.5">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Excel Format (.xlsx, .xls, .csv)</span>
                    </h4>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Columns: <strong>BD No, Rank, Surname, Contact, Role</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadExcelTemplate}
                    className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/40 rounded-xl text-xs font-black uppercase transition-all cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Template</span>
                  </button>
                </div>

                {/* Upload or Paste Area */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* File Upload Box */}
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 rounded-2xl p-6 text-center cursor-pointer transition-colors bg-slate-100/90 dark:bg-slate-950/40 hover:bg-slate-950/70 flex flex-col items-center justify-center space-y-2"
                  >
                    <Upload className="w-8 h-8 text-indigo-600 dark:text-indigo-400" />
                    <p className="text-xs font-black text-slate-900 dark:text-white uppercase">Upload Excel / CSV File</p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400">Click to browse .xlsx, .xls, or .csv</p>
                    {excelFileName && (
                      <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-bold mt-1 bg-emerald-50 dark:bg-emerald-950/80 px-2 py-0.5 rounded-md">
                        {excelFileName}
                      </span>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={handleExcelFileUpload}
                    />
                  </div>

                  {/* Paste from Excel Clipboard Box */}
                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                      Or Paste directly from Excel
                    </label>
                    <textarea
                      rows={4}
                      placeholder="Copy rows from Excel and paste here (tab-separated)..."
                      value={excelPasteText}
                      onChange={(e) => setExcelPasteText(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-white placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={handleParsePastedText}
                      disabled={!excelPasteText.trim()}
                      className="w-full py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-900 dark:text-white rounded-xl text-xs font-black uppercase transition-colors cursor-pointer"
                    >
                      Parse Pasted Rows
                    </button>
                  </div>
                </div>

                {/* Parsed Preview Table */}
                {excelRows.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                      <span>
                        Parsed Records: <strong className="text-slate-900 dark:text-white">{excelRows.length}</strong> (Valid: <strong className="text-emerald-600 dark:text-emerald-400">{excelRows.filter(r => r.isValid).length}</strong>, Invalid: <strong className="text-rose-600 dark:text-rose-400">{excelRows.filter(r => !r.isValid).length}</strong>)
                      </span>
                      <button
                        type="button"
                        onClick={() => setExcelRows([])}
                        className="text-xs text-rose-600 dark:text-rose-400 hover:underline"
                      >
                        Clear List
                      </button>
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                      <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                        <thead className="bg-white dark:bg-slate-900 text-[10px] font-black uppercase text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                          <tr>
                            <th className="px-3 py-2">#</th>
                            <th className="px-3 py-2">BD No</th>
                            <th className="px-3 py-2">Rank</th>
                            <th className="px-3 py-2">Surname</th>
                            <th className="px-3 py-2">Contact</th>
                            <th className="px-3 py-2">Role</th>
                            <th className="px-3 py-2 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-mono text-[11px]">
                          {excelRows.map((row, idx) => (
                            <tr key={idx} className={row.isValid ? 'hover:bg-slate-100 dark:hover:bg-slate-900/50' : 'bg-rose-50 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300'}>
                              <td className="px-3 py-1.5">{idx + 1}</td>
                              <td className="px-3 py-1.5 font-bold text-slate-900 dark:text-white">#{row.bdNo || '-'}</td>
                              <td className="px-3 py-1.5 font-sans font-bold">{row.rank}</td>
                              <td className="px-3 py-1.5 font-sans font-bold text-slate-800 dark:text-slate-200">{row.surname || '-'}</td>
                              <td className="px-3 py-1.5">{row.contact || '-'}</td>
                              <td className="px-3 py-1.5 font-sans">{row.role}</td>
                              <td className="px-3 py-1.5 text-center font-sans">
                                {row.isValid ? (
                                  <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded">
                                    Valid
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-black text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 rounded" title={row.error}>
                                    {row.error}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Progress Bar when uploading to Cloud */}
                    {isSavingExcel && (
                      <div className="space-y-1.5 py-2">
                        <div className="flex justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                          <span>Uploading to Cloud...</span>
                          <span>{excelSaveProgress.saved} / {excelSaveProgress.total}</span>
                        </div>
                        <div className="w-full bg-slate-50 dark:bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-300 dark:border-slate-700">
                          <div
                            className="bg-emerald-500 h-full transition-all duration-300"
                            style={{ width: `${(excelSaveProgress.saved / Math.max(1, excelSaveProgress.total)) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Save All to Cloud Button */}
                    <button
                      type="button"
                      onClick={handleSaveExcelMembersToCloud}
                      disabled={isSavingExcel || excelRows.filter(r => r.isValid).length === 0}
                      className="w-full py-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white rounded-2xl text-xs font-black uppercase tracking-wider flex items-center justify-center space-x-2 shadow-lg shadow-emerald-600/30 transition-all cursor-pointer"
                    >
                      {isSavingExcel ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Saving to Cloud ({excelSaveProgress.saved}/{excelSaveProgress.total})...</span>
                        </>
                      ) : excelSaveSuccess ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                          <span>Successfully Saved to Cloud! ✓</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          <span>Save {excelRows.filter(r => r.isValid).length} Members to Cloud</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>, document.body) : null)
      )}

      {/* EDIT MEMBER MODAL */}
      {editMember && (
        (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/80 backdrop-blur-sm z-[220] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 md:p-8 w-full max-w-lg shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2.5 min-w-0 flex-1 pr-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/20 border border-cyan-300 dark:border-cyan-500/30 flex items-center justify-center text-cyan-600 dark:text-cyan-400 shrink-0">
                  <Edit2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                      Edit Member:
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white truncate">
                      {editMember['Rank'] && editMember['Rank'] !== '-' ? `${editMember['Rank']} ` : ''}
                      {editMember['Surname'] || ''}
                    </span>
                    {(() => {
                      const bn = editMember.nameBn || getMemberBanglaName(editMember);
                      return bn ? (
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-sans">
                          ({bn})
                        </span>
                      ) : null;
                    })()}
                  </div>
                  <p className="text-[10px] text-slate-600 dark:text-slate-400 font-mono mt-0.5">
                    BD No: BD/{String(editMember['BD No'] || '').replace(/\D/g, '') || editMember['BD No'] || '-'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditMember(null)}
                className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Seniority Order Setting Card (Synced with Cloud & Office Biodata Register) */}
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-500/30 rounded-2xl flex items-center justify-between flex-wrap gap-2.5 shadow-inner">
                <div className="flex items-center space-x-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-300 dark:border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0 shadow-sm">
                    <Award className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2 flex-wrap">
                      <label className="text-[10px] font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                        Seniority Number:
                      </label>
                      <span className="font-mono text-emerald-600 dark:text-emerald-400 font-black text-sm px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30">
                        #{editMember.seniority || editMember.Seniority || '-'}
                      </span>
                    </div>
                    <p className="text-[10px] text-emerald-600 dark:text-emerald-300/80 font-medium mt-0.5">
                      Synced with Canteen database.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSeniorityEditMember(editMember)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase tracking-wider flex items-center space-x-1.5 shadow-sm transition-all cursor-pointer active:scale-95"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Change Seniority</span>
                </button>
              </div>

              {/* Line 1: Rank (English) on Left, Rank in Bangla on Right - SIDE BY SIDE */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="relative pt-1">
                  <div className="relative">
                    <select
                      id="edit-member-rank-en"
                      value={editMember['Rank'] === 'Civilian' || editMember['Rank'] === 'CIV' ? 'Civ' : (editMember['Rank'] ?? '-')}
                      onChange={(e) => {
                        const newRank = e.target.value;
                        const matchedBn = BAF_RANKS_WITH_BN.find(r => r.rank === newRank)?.bn || getMemberBanglaRank(newRank);
                        setEditMember({ 
                          ...editMember, 
                          Rank: newRank,
                          rankBn: matchedBn
                        });
                      }}
                      className="peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold border border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 transition-all cursor-pointer"
                    >
                      {BAF_RANKS_WITH_BN.map(item => (
                        <option key={item.rank} value={item.rank}>
                          {item.rank === '-' ? '- (Without Rank)' : item.rank}
                        </option>
                      ))}
                    </select>
                    <label
                      htmlFor="edit-member-rank-en"
                      className="absolute left-3 top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 pointer-events-none transition-all duration-200 z-10"
                    >
                      RANK (ENGLISH)
                    </label>
                  </div>
                </div>

                <div className="relative pt-1">
                  <div className="relative">
                    {(() => {
                      const valRankBn = String(editMember.rankBn ?? getMemberBanglaRank(editMember) ?? '');
                      return (
                        <>
                          <input
                            id="edit-member-rank-bn"
                            type="text"
                            placeholder=""
                            value={valRankBn}
                            onChange={(e) => setEditMember({ ...editMember, rankBn: e.target.value })}
                            className="peer w-full bg-slate-50 dark:bg-slate-950 text-emerald-700 dark:text-emerald-300 rounded-xl px-3.5 py-3 text-xs font-bold border border-emerald-300 dark:border-emerald-500/40 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-inner font-sans transition-all"
                          />
                          <label
                            htmlFor="edit-member-rank-bn"
                            className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                              valRankBn.trim().length > 0
                                ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 z-10'
                                : 'top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600/80 dark:text-emerald-400/80 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-emerald-600 dark:peer-focus:text-emerald-400 peer-focus:z-10'
                            }`}
                          >
                            পদবি বাংলায় (RANK IN BN)
                          </label>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Line 2: BD No (Only numeric digits, floating label) */}
              <div className="relative pt-1">
                <div className="relative">
                  {(() => {
                    const valBd = String(editMember['BD No'] || '');
                    return (
                      <>
                        <input
                          id="edit-member-bd-no"
                          type="text"
                          inputMode="numeric"
                          placeholder=""
                          value={valBd}
                          onChange={(e) => {
                            const clean = e.target.value.replace(/\D/g, '');
                            setEditMember({ 
                              ...editMember, 
                              "BD No": clean,
                              airman_id: `airman-${clean}`
                            });
                          }}
                          className={`peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold font-mono border focus:outline-none focus:ring-2 transition-all ${
                            isDuplicateEditBd 
                              ? 'border-rose-500/80 focus:border-rose-500 focus:ring-rose-500/20' 
                              : 'border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:ring-cyan-500/20'
                          }`}
                        />
                        <label
                          htmlFor="edit-member-bd-no"
                          className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                            valBd.trim().length > 0
                              ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                              : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                          }`}
                        >
                          BD No / সার্ভিস নং <span className="text-rose-500">*</span>
                        </label>
                      </>
                    );
                  })()}
                </div>
                {isDuplicateEditBd && (
                  <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1 animate-pulse">
                    ⚠️ এই BD নম্বর (#{editMember['BD No']}) অন্য একজন সদস্যের রয়েছে!
                  </p>
                )}
              </div>

              {/* Line 3: Surname / Name (English) on Left, Bangla Name on Right - SIDE BY SIDE */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="relative pt-1">
                  <div className="relative">
                    {(() => {
                      const valSurname = String(editMember['Surname'] || '');
                      return (
                        <>
                          <input
                            id="edit-member-surname"
                            type="text"
                            placeholder=""
                            value={valSurname}
                            onChange={(e) => {
                              const newSurname = e.target.value;
                              const autoBn = getMemberBanglaName({ ...editMember, Surname: newSurname });
                              setEditMember({ 
                                ...editMember, 
                                Surname: newSurname,
                                nameBn: (!editMember.nameBn || editMember.nameBn === getMemberBanglaName(editMember)) ? (autoBn || editMember.nameBn || '') : editMember.nameBn
                              });
                            }}
                            className="peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-xs font-bold border border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20 transition-all"
                          />
                          <label
                            htmlFor="edit-member-surname"
                            className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                              valSurname.trim().length > 0
                                ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                                : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                            }`}
                          >
                            SURNAME / NAME (EN)
                          </label>
                        </>
                      );
                    })()}
                  </div>
                </div>

                <div className="relative pt-1">
                  <div className="relative">
                    {(() => {
                      const valNameBn = String(editMember.nameBn ?? getMemberBanglaName(editMember) ?? '');
                      return (
                        <>
                          <input
                            id="edit-member-name-bn"
                            type="text"
                            placeholder=""
                            value={valNameBn}
                            onChange={(e) => setEditMember({ ...editMember, nameBn: e.target.value })}
                            className="peer w-full bg-slate-50 dark:bg-slate-950 text-emerald-700 dark:text-emerald-300 rounded-xl px-3.5 py-3 text-xs font-bold border border-emerald-300 dark:border-emerald-500/40 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-inner font-sans transition-all"
                          />
                          <label
                            htmlFor="edit-member-name-bn"
                            className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                              valNameBn.trim().length > 0
                                ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 z-10'
                                : 'top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600/80 dark:text-emerald-400/80 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-emerald-600 dark:peer-focus:text-emerald-400 peer-focus:z-10'
                            }`}
                          >
                            বাংলা নাম (BANGLA NAME)
                          </label>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Line 4: Contact (Optional, floating label) */}
              <div className="relative pt-1">
                <div className="relative">
                  {(() => {
                    const valContact = String(editMember['Contact'] || '');
                    const cleanDigitsLen = valContact.replace(/\D/g, '').length;
                    return (
                      <>
                        <input
                          id="edit-member-contact"
                          type="tel"
                          inputMode="numeric"
                          maxLength={11}
                          placeholder=""
                          value={valContact}
                          onChange={(e) => {
                            const cleanNum = e.target.value.replace(/\D/g, '').slice(0, 11);
                            setEditMember({ ...editMember, Contact: cleanNum });
                          }}
                          className={`peer w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 pr-16 text-xs font-bold border font-mono focus:outline-none focus:ring-2 transition-all ${
                            cleanDigitsLen === 11
                              ? 'border-emerald-500/60 focus:border-emerald-500 focus:ring-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                              : cleanDigitsLen > 0
                              ? 'border-amber-500/60 focus:border-amber-500 focus:ring-amber-500/20'
                              : 'border-slate-300 dark:border-slate-700 focus:border-cyan-500 focus:ring-cyan-500/20'
                          }`}
                        />
                        <label
                          htmlFor="edit-member-contact"
                          className={`absolute left-3 pointer-events-none transition-all duration-200 ease-out select-none ${
                            valContact.trim().length > 0
                              ? 'top-0 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider px-1.5 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 z-10'
                              : 'top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-400 bg-transparent peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:text-[10px] peer-focus:font-black peer-focus:uppercase peer-focus:tracking-wider peer-focus:px-1.5 peer-focus:bg-white dark:peer-focus:bg-slate-900 peer-focus:text-cyan-600 dark:peer-focus:text-cyan-400 peer-focus:z-10'
                          }`}
                        >
                          CONTACT / মোবাইল নং (ঐচ্ছিক / OPTIONAL)
                        </label>
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-500 dark:text-slate-400 pointer-events-none">
                          {cleanDigitsLen > 0 ? `${cleanDigitsLen}/11` : 'OPTIONAL'}
                        </span>
                      </>
                    );
                  })()}
                </div>
                {String(editMember['Contact'] || '').replace(/\D/g, '').length > 0 && String(editMember['Contact'] || '').replace(/\D/g, '').length < 11 && (
                  <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
                    ⚠️ মোবাইল নম্বর অবশ্যই ১১ ডিজিটের হতে হবে (বর্তমানে {String(editMember['Contact'] || '').replace(/\D/g, '').length} ডিজিট)
                  </p>
                )}
                {String(editMember['Contact'] || '').replace(/\D/g, '').length === 11 && (
                  <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
                    ✓ সঠিক ১১ ডিজিটের মোবাইল নম্বর
                  </p>
                )}
              </div>

              {/* Photo: Import Icon only, NO URL box */}
              <div className="space-y-1.5 pt-1">
                <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider block">Photo</label>
                <div className="flex items-center space-x-3 bg-slate-100/90 dark:bg-slate-950/60 p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div className="w-12 h-12 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                    {editMember.DP ? (
                      <img src={resolveImageUrl(editMember.DP)} alt="DP" className="w-full h-full object-cover" />
                    ) : (
                      <ImageIcon className="w-5 h-5 text-slate-500" />
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="px-3.5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-black uppercase cursor-pointer flex items-center space-x-1.5 shadow-md shadow-cyan-950 transition-all active:scale-95">
                      <Upload className="w-4 h-4" />
                      <span>Import Photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            try {
                              const b64 = await processGalleryImage(file);
                              setEditMember(prev => prev ? ({ ...prev, DP: b64 }) : null);
                            } catch (err) {
                              console.error(err);
                            }
                          }
                        }}
                      />
                    </label>

                    {editMember.DP && (
                      <button
                        type="button"
                        onClick={() => setEditMember(prev => prev ? ({ ...prev, DP: null }) : null)}
                        className="px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center space-x-1"
                        title="Remove photo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2">
              <SaveButton
                type="button"
                onClick={handleSaveEditMember}
                disabled={isSavingEdit || isDuplicateEditBd || !editMember['Surname']?.trim() || !editMember['BD No'] || (String(editMember['Contact'] || '').trim().length > 0 && String(editMember['Contact'] || '').replace(/\D/g, '').length !== 11)}
                isSaving={isSavingEdit}
                isSaved={isSavedEdit}
                idleText="Save"
                savingText="Saving..."
                savedText="Saved! ✓"
                className="w-full py-3 text-xs font-black tracking-widest cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
          </div>
        </div>, document.body) : null)
      )}

      {/* DYNAMIC CELEBRATION ANIMATION BANNER WITH SOUND */}
      <AnimatePresence>
        {saveSuccessBanner && (
          <motion.div
            initial={{ opacity: 0, y: -50, scale: 0.85 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -40, scale: 0.85 }}
            transition={{ type: 'spring', stiffness: 500, damping: 25 }}
            className="fixed top-8 left-1/2 -translate-x-1/2 z-[100] max-w-md w-[92%] bg-gradient-to-r from-emerald-50 dark:from-emerald-950/95 via-slate-900/95 to-teal-50/50 dark:to-teal-950/95 border-2 border-emerald-400 rounded-3xl p-4 shadow-2xl shadow-emerald-950/80 flex items-center justify-between gap-3 overflow-hidden backdrop-blur-xl ring-2 ring-emerald-500/30"
          >
            <div className="flex items-center space-x-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0 border border-emerald-400/50 shadow-inner">
                <Check className="w-6 h-6 animate-bounce" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-mono border border-emerald-300 dark:border-emerald-500/30">
                    #{saveSuccessBanner.bdNo}
                  </span>
                  <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                    {saveSuccessBanner.rank} {saveSuccessBanner.name}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 mt-1 flex items-center gap-1.5 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0 animate-spin" />
                  <span>Saved successfully! {saveSuccessBanner.nameBn ? `(${saveSuccessBanner.nameBn})` : ''}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSaveSuccessBanner(null)}
              className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* DELETE CONFIRM / FORCE REMOVE MODAL */}
      {deleteConfirmMember && (() => {
        const memberDue = getMemberTotalDue(deleteConfirmMember);
        const isBlocked = memberDue > 0;

        return (
          typeof document !== 'undefined' ? createPortal(
            <div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/80 backdrop-blur-md z-[250] flex items-center justify-center p-4 animate-in fade-in">
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 w-full max-w-sm shadow-2xl border border-slate-200 dark:border-slate-800 text-center space-y-4 relative overflow-hidden animate-in zoom-in-95">
                <div className={`absolute top-0 left-0 right-0 h-1.5 ${
                  isBlocked 
                    ? 'bg-gradient-to-r from-amber-500 via-rose-500 to-amber-500' 
                    : 'bg-gradient-to-r from-rose-500 via-red-500 to-rose-500'
                }`} />
                <div className={`w-14 h-14 rounded-2xl mx-auto flex items-center justify-center border shadow-inner ${
                  isBlocked
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-500/30'
                    : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-500/30'
                }`}>
                  {isBlocked ? (
                    <AlertTriangle className="w-7 h-7 animate-pulse text-amber-600 dark:text-amber-400" />
                  ) : (
                    <Trash2 className="w-7 h-7 animate-pulse text-rose-600 dark:text-rose-400" />
                  )}
                </div>

                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white uppercase">
                    {isBlocked ? 'বকেয়া সতর্কতা (Due Warning)' : 'Delete Member?'}
                  </h3>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300 mt-1">
                    {deleteConfirmMember['Rank']} {deleteConfirmMember['Surname']} (#{deleteConfirmMember['BD No'] || '-'})
                  </p>
                </div>

                {isBlocked ? (
                  <div className="space-y-2.5 text-left">
                    <div className="p-3 bg-rose-500/10 border border-rose-300 dark:border-rose-500/30 rounded-2xl text-rose-700 dark:text-rose-300 text-xs font-bold space-y-1.5">
                      <p className="flex items-center gap-1.5 font-black text-rose-600 dark:text-rose-400">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>এই সদস্যের বকেয়া (Due) রয়েছে!</span>
                      </p>
                      <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                        সদস্যের একাউন্টে <strong className="text-amber-700 dark:text-amber-300 font-mono text-xs">৳{memberDue.toLocaleString()}</strong> বকেয়া দেখাচ্ছে। ভুল/ডুপ্লিকেট মেম্বার হলে নিচের <strong>&quot;তবুও রিমুভ&quot;</strong> বাটন দিয়ে ডিলিট করতে পারবেন।
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 text-left">
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed text-center">
                      Are you sure you want to delete this member from the Database?
                    </p>
                    <div className="p-2.5 bg-emerald-500/10 border border-emerald-300 dark:border-emerald-500/20 rounded-xl text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold leading-relaxed">
                      ✓ সদস্যকে রিমুভ করলেও পূর্ববর্তী কোনো মিল লগ, ভাউচার বা সেলস হিস্ট্রি থেকে তার নাম মুছে যাবে না (আর্কাইভে সংরক্ষিত থাকবে)।
                    </div>
                  </div>
                )}

                {deleteError && (
                  <div className="p-2.5 bg-rose-500/15 border border-rose-400/40 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-300 text-left">
                    {deleteError}
                  </div>
                )}

                <div className="flex items-center space-x-3 pt-2">
                  <button
                    type="button"
                    onClick={() => { setDeleteError(null); setDeleteConfirmMember(null); }}
                    className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer active:scale-95"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmDeleteMember(isBlocked)}
                    disabled={isDeleting}
                    className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-black uppercase transition-all cursor-pointer shadow-md shadow-rose-600/30 active:scale-95 disabled:opacity-50"
                  >
                    {isDeleting ? 'Deleting...' : (isBlocked ? 'তবুও রিমুভ করুন' : 'Delete')}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          ) : null
        );
      })()}

      {/* Edit Member Seniority Modal (Office App Biodata Register Style) */}
      {seniorityEditMember && (
        <EditMemberSeniorityModal
          isOpen={!!seniorityEditMember}
          onClose={() => setSeniorityEditMember(null)}
          member={seniorityEditMember}
          allMembers={members}
          onSuccess={(updatedMembers) => {
            setMembers(updatedMembers);
            setCanteenMembersCache(updatedMembers);
            window.dispatchEvent(new CustomEvent('canteen_members_updated', { detail: updatedMembers }));
            window.dispatchEvent(new Event('canteen_state_updated'));
            window.dispatchEvent(new Event('storage'));
            if (editMember) {
              const fresh = updatedMembers.find((m: any) => 
                (editMember['BD No'] && m['BD No'] === editMember['BD No']) || 
                (editMember.airman_id && m.airman_id === editMember.airman_id)
              );
              if (fresh) {
                setEditMember(fresh);
              }
            }
          }}
        />
      )}

      {/* CANTEEN MANAGER SELECTION MODAL */}
      {showManagerModal && (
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
                  {canteenConfig?.adminImage ? (
                    <img
                      src={resolveImageUrl(canteenConfig.adminImage)}
                      alt={canteenConfig.managerName || 'Manager'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : (
                    <span className="font-black text-slate-900 dark:text-white text-xl">
                      {(canteenConfig?.managerName || 'M').charAt(0)}
                    </span>
                  )}
                </div>

                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center flex-wrap gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[9px] font-black uppercase tracking-wider">
                      CURRENT ACTIVE MANAGER
                    </span>
                    {canteenConfig?.managerBdNo && (
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                        BD: {canteenConfig.managerBdNo}
                      </span>
                    )}
                  </div>
                  <h4 className="text-base font-black text-slate-900 dark:text-white truncate">
                    {canteenConfig?.managerName || 'No Manager Set Yet'}
                  </h4>
                  <div className="text-xs text-slate-700 dark:text-slate-300 font-mono">
                    {canteenConfig?.phone ? (
                      <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        <span>{canteenConfig.phone}</span>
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
                    if (!managerSearchTerm.trim()) return true;
                    const term = managerSearchTerm.toLowerCase().trim();
                    const bd = String(m['BD No'] || '').toLowerCase();
                    const name = String(m['Surname'] || '').toLowerCase();
                    const rank = String(m['Rank'] || '').toLowerCase();
                    return bd.includes(term) || name.includes(term) || rank.includes(term);
                  })
                  .slice(0, 60)
                  .map((m, i) => {
                    const isCurrent = String(m['BD No']).trim() === String(canteenConfig?.managerBdNo).trim();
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
