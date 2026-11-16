import { createPortal } from 'react-dom';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Search, Banknote, UserCheck, RefreshCw, Calendar, Filter, 
  AlertCircle, FileText, CheckCircle2, Store, ShoppingCart, 
  Utensils, Layers, Check, X, ArrowRight, DollarSign, Wallet,
  Upload, Download, FileSpreadsheet, Plus, Trash2, HelpCircle,
  Coins, ChevronRight, ChevronLeft, Edit2, History, Edit3
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import * as XLSX from 'xlsx';
import { formatCanteenDate } from '../utils/dateUtils';
import { ExpenseRecord, DUE_SHOPS, DueShopName as StaticDueShopName } from './Expenditures';
export type DueShopName = string;
export type { ExpenseRecord };
export { DUE_SHOPS };
import { pushKeyToCloud } from '../utils/canteenCloudSync';
import { getRunningMonthKey, formatMonthOnlyUpper } from './MemberDB';
import { formatBengaliMonthYear } from '../utils/exportCanteenBillExcel';
import { SetShopInitialDueModal, getExpenseMonthKey } from '../components/SetShopInitialDueModal';
import { ShopPayBillModal } from '../components/ShopPayBillModal';
import { ShopStatementModal } from '../components/ShopStatementModal';
import { ShopPaymentHistoryModal } from '../components/ShopPaymentHistoryModal';
import { DueRegisterSettingsSection } from '../components/DueRegisterSettingsSection';
import { 
  getDueShops, 
  DueShopConfig, 
  getShopDisplayNameBn, 
  getShopEmoji, 
  getShopColor 
} from '../utils/dueShopsConfig';

const EXPENSES_STORAGE_KEY = 'canteen_expenses';

export const resolveExpenseDueShop = (expense: Partial<ExpenseRecord>): string => {
  if (expense.dueShop) {
    if (String(expense.dueShop).toLowerCase().includes('adjutant') || String(expense.dueShop).toLowerCase().includes('prev manager')) {
      return 'Adjutant';
    }
    return expense.dueShop;
  }
  const desc = String(expense.desc || '').toLowerCase();
  const cat = String(expense.category || '').toLowerCase();
  const subdesc = String(expense.subdesc || '').toLowerCase();

  // Unit Fund, Others Bill, or Adjutant:
  if (
    desc.includes('adjutant') || 
    desc.includes('unit fund') || 
    desc.includes('others bill') || 
    desc.includes('others fund') ||
    cat.includes('unit fund') || 
    cat.includes('others') ||
    subdesc.includes('adjutant') ||
    subdesc.includes('prev manager')
  ) {
    return 'Adjutant';
  }

  const currentShops = getDueShops();
  for (const shop of currentShops) {
    const sName = shop.name.toLowerCase();
    const bName = (shop.banglaName || '').toLowerCase();
    if (desc.includes(sName) || (bName && desc.includes(bName))) {
      return shop.name;
    }
  }
  if (
    desc.includes('bake') || 
    desc.includes('bite') || 
    desc.includes('bread') || 
    desc.includes('biscuit') || 
    desc.includes('cake') || 
    desc.includes('toast') || 
    desc.includes('patties') || 
    desc.includes('bakery')
  ) {
    return 'Bake & Bite';
  }
  if (
    desc.includes('poultry') || 
    desc.includes('chicken') || 
    desc.includes('broiler') || 
    desc.includes('murgi') || 
    desc.includes('egg') || 
    desc.includes('dim') || 
    desc.includes('cock') || 
    desc.includes('meat')
  ) {
    return 'Poultry Shop';
  }
  return currentShops[0]?.name || 'Grocessary Shop';
};

interface ParsedDueRow {
  id: string;
  date: string;
  shop: DueShopName;
  desc: string;
  qty: number;
  unit: string;
  unitPrice: number;
  amount: number;
  detailedPerson: string;
}

export const DueRegister: React.FC = () => {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPerson, setSelectedPerson] = useState<string>('ALL');
  const [selectedShop, setSelectedShop] = useState<'ALL' | DueShopName>('ALL');

  // Settle modal state
  const [settleExpense, setSettleExpense] = useState<ExpenseRecord | null>(null);
  const [settleMethod, setSettleMethod] = useState<'Cash' | 'UCB'>('Cash');
  const [isSettling, setIsSettling] = useState(false);
  const [toastMessage, setToastMessage] = useState<string>('');

  // Bulk Import modal state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importInputMode, setImportInputMode] = useState<'paste' | 'file'>('paste');
  const [pastedText, setPastedText] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedDueRow[]>([]);
  const [defaultShop, setDefaultShop] = useState<DueShopName>('Grocessary Shop');
  const [defaultPerson, setDefaultPerson] = useState('Civ Tanvir');
  const [defaultDate, setDefaultDate] = useState(formatCanteenDate(new Date()));
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Shop Modals state (Initial Due, Pay Bill, Statement, Payment History)
  const [initialDueShop, setInitialDueShop] = useState<DueShopName | null>(null);
  const [payBillShop, setPayBillShop] = useState<DueShopName | null>(null);
  const [statementShop, setStatementShop] = useState<DueShopName | 'ALL' | null>(null);
  const [isPaymentHistoryOpen, setIsPaymentHistoryOpen] = useState(false);
  const [isDueSettingsModalOpen, setIsDueSettingsModalOpen] = useState(false);
  const [allShopPayments, setAllShopPayments] = useState<ExpenseRecord[]>([]);

  const loadDueExpenses = () => {
    try {
      const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
      const all: ExpenseRecord[] = raw ? JSON.parse(raw) : [];
      // Only keep records with paymentMethod === 'Due', or unsettled bills for Adjutant / Unit Fund / Others
      const dueRecords = all.filter(e => {
        if (e.settledDate) return false;
        const method = String(e.paymentMethod || '').trim().toLowerCase();
        if (method === 'due') return true;
        const shop = resolveExpenseDueShop(e);
        if (shop === 'Adjutant') {
          return method !== 'paid';
        }
        return false;
      });

      // Synthesize any Unit Fund & Others bills from canteen_txs that aren't already represented in dueRecords
      try {
        const txsRaw = localStorage.getItem('canteen_txs');
        if (txsRaw) {
          const txs: any[] = JSON.parse(txsRaw);
          if (Array.isArray(txs)) {
            const seenExpenseIds = new Set(dueRecords.map(e => String(e.id)));
            const fundGroups = new Map<string, any[]>();
            txs.forEach((tx) => {
              if (!tx) return;
              const isUnitFund = tx.billType === 'UNIT_FUND' || String(tx.category || '').toUpperCase() === 'UNIT_FUND' || String(tx.id || '').includes('unit_fund');
              const isOthers = tx.billType === 'OTHERS' || String(tx.category || '').toUpperCase().includes('OTHERS') || String(tx.source || '').toLowerCase().includes('prev manager') || String(tx.source || '').toLowerCase().includes('adjutant') || String(tx.id || '').includes('others');
              if (!isUnitFund && !isOthers) return;
              if (tx.type === 'BILL PAYMENT' || tx.gateway === 'PAID') return;

              const groupKey = tx.batchExpenseId || `group-${isUnitFund ? 'unit' : 'others'}-${tx.date || tx.monthKey || 'recent'}`;
              if (seenExpenseIds.has(groupKey)) return;

              if (!fundGroups.has(groupKey)) {
                fundGroups.set(groupKey, []);
              }
              fundGroups.get(groupKey)!.push(tx);
            });

            fundGroups.forEach((groupTxs, groupKey) => {
              const first = groupTxs[0];
              const isUnitFund = first.billType === 'UNIT_FUND' || String(first.category || '').toUpperCase() === 'UNIT_FUND' || String(first.id || '').includes('unit_fund');
              const totalAmt = groupTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
              const memberNames = groupTxs.map(t => `${t.memberName || t.name || t.bdNo || ''}${t.amount ? `: ৳${t.amount}` : ''}`).filter(Boolean).join(' • ');

              const synthDueExpense: ExpenseRecord = {
                id: groupKey,
                date: first.date || formatCanteenDate(new Date()),
                desc: isUnitFund ? 'UNIT FUND BILL' : `OTHERS BILL: ${first.purpose || first.items || 'Others'}`.toUpperCase(),
                subdesc: `Kar Jonno: ${memberNames}`,
                category: isUnitFund ? 'Unit Fund' : 'Others Bill',
                paymentMethod: 'Due',
                dueShop: 'Adjutant',
                amount: totalAmt,
                detailedPerson: groupTxs.length === 1 ? (groupTxs[0].memberName || 'Member') : `${groupTxs.length} Members`,
                monthKey: first.monthKey || getExpenseMonthKey(first.date),
                isCustom: true
              };
              dueRecords.push(synthDueExpense);
            });
          }
        }
      } catch (err) {
        console.warn('Error syncing Unit Fund / Others due bills to Adjutant in DueRegister:', err);
      }

      setExpenses(dueRecords);

      // Paid / settled shop records
      const paidRecords = all.filter(e => {
        const isDue = String(e.paymentMethod || '').trim().toLowerCase() === 'due';
        if (isDue) return false;
        if (e.settledDate) return true;
        if (e.dueShop) return true;
        if (String(e.id).startsWith('shop-pay-')) return true;
        const descLower = String(e.desc || '').toLowerCase();
        return (
          descLower.includes('grocessary') || 
          descLower.includes('poultry') || 
          descLower.includes('bake & bite') || 
          descLower.includes('bake and bite') ||
          descLower.includes('adjutant')
        );
      });
      setAllShopPayments(paidRecords);
    } catch {
      setExpenses([]);
      setAllShopPayments([]);
    }
  };

  useEffect(() => {
    loadDueExpenses();

    const handleSync = () => loadDueExpenses();
    window.addEventListener('canteen_expenses_updated', handleSync);
    window.addEventListener('canteen_state_updated', handleSync);
    window.addEventListener('storage', handleSync);

    return () => {
      window.removeEventListener('canteen_expenses_updated', handleSync);
      window.removeEventListener('canteen_state_updated', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  // Dynamic Due Shops list
  const [dueShopsList, setDueShopsList] = useState<DueShopConfig[]>(() => getDueShops());

  useEffect(() => {
    const handleShopsChange = (e: any) => {
      setDueShopsList(e?.detail || getDueShops());
    };
    window.addEventListener('canteen_due_shops_updated', handleShopsChange);
    return () => {
      window.removeEventListener('canteen_due_shops_updated', handleShopsChange);
    };
  }, []);

  // Month state & navigation (Identical to MemberDB / Bill)
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getRunningMonthKey());
  const [monthFilterMode, setMonthFilterMode] = useState<'ALL' | 'MONTH'>('ALL');

  // Compute dynamic shop-wise calculations
  const shopCalculations = useMemo(() => {
    return dueShopsList.map((shop) => {
      const sExpenses = expenses.filter(e => resolveExpenseDueShop(e) === shop.name);
      const totalDue = sExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const monthDue = sExpenses
        .filter(e => (e.monthKey || getExpenseMonthKey(e.date)) === selectedMonth)
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      return {
        shop,
        expenses: sExpenses,
        totalDue,
        monthDue
      };
    });
  }, [dueShopsList, expenses, selectedMonth]);

  const grandTotalDue = useMemo(() => {
    return expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  }, [expenses]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    const cur = getRunningMonthKey();
    set.add(cur);
    expenses.forEach((e) => {
      const mk = e.monthKey || getExpenseMonthKey(e.date);
      if (mk) set.add(mk);
    });
    return Array.from(set).sort().reverse();
  }, [expenses]);

  const handlePrevMonth = () => {
    setMonthFilterMode('MONTH');
    const idx = availableMonths.indexOf(selectedMonth);
    if (idx !== -1 && idx < availableMonths.length - 1) {
      setSelectedMonth(availableMonths[idx + 1]);
    } else {
      const [y, m] = selectedMonth.split('-').map(Number);
      const d = new Date(y, m - 2, 1);
      const prevKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      setSelectedMonth(prevKey);
    }
  };

  const handleNextMonth = () => {
    setMonthFilterMode('MONTH');
    const idx = availableMonths.indexOf(selectedMonth);
    if (idx > 0) {
      setSelectedMonth(availableMonths[idx - 1]);
    } else {
      const [y, m] = selectedMonth.split('-').map(Number);
      const d = new Date(y, m, 1);
      const nextKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      setSelectedMonth(nextKey);
    }
  };

  const selectedMonthLabel = useMemo(() => {
    return formatMonthOnlyUpper(selectedMonth);
  }, [selectedMonth]);

  const getShopTotalDue = (sName: string) => {
    return shopCalculations.find(sc => sc.shop.name === sName)?.totalDue || 0;
  };
  const getShopMonthDue = (sName: string) => {
    return shopCalculations.find(sc => sc.shop.name === sName)?.monthDue || 0;
  };

  const grocessaryTotal = getShopTotalDue('Grocessary Shop');
  const poultryTotal = getShopTotalDue('Poultry Shop');
  const bakeAndBiteTotal = getShopTotalDue('Bake & Bite');

  const grocessaryMonthDue = getShopMonthDue('Grocessary Shop');
  const poultryMonthDue = getShopMonthDue('Poultry Shop');
  const bakeAndBiteMonthDue = getShopMonthDue('Bake & Bite');

  // Filter list
  const filtered = expenses.filter((expense) => {
    const expenseShop = resolveExpenseDueShop(expense);

    const matchesSearch = 
      expense.desc.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (expense.detailedPerson && expense.detailedPerson.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (expense.date && expense.date.toLowerCase().includes(searchTerm.toLowerCase())) ||
      expenseShop.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesPerson = 
      selectedPerson === 'ALL' || (expense.detailedPerson || 'Civ Tanvir') === selectedPerson;

    const matchesShop = 
      selectedShop === 'ALL' || expenseShop === selectedShop;

    const matchesMonth = 
      monthFilterMode === 'ALL' || (expense.monthKey || getExpenseMonthKey(expense.date)) === selectedMonth;

    return matchesSearch && matchesPerson && matchesShop && matchesMonth;
  });

  const totalFilteredAmount = filtered.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  // Extract distinct detailed persons
  const distinctPersons = Array.from(new Set(expenses.map(e => e.detailedPerson || 'Civ Tanvir'))).filter(Boolean);

  const handleConfirmSettle = async () => {
    if (!settleExpense) return;
    setIsSettling(true);

    try {
      const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
      const all: ExpenseRecord[] = raw ? JSON.parse(raw) : [];

      // Update the settled record from Due to Cash/UCB
      const updated = all.map(e => {
        if (String(e.id) === String(settleExpense.id)) {
          return {
            ...e,
            paymentMethod: settleMethod,
            settledDate: formatCanteenDate(new Date()),
            settledMethod: settleMethod
          };
        }
        return e;
      });

      localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updated));
      try {
        await pushKeyToCloud(EXPENSES_STORAGE_KEY, updated);
      } catch (err) {
        console.warn('Could not push updated expenses to cloud:', err);
      }

      window.dispatchEvent(new CustomEvent('canteen_expenses_updated', { detail: updated }));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('storage'));

      const shopName = resolveExpenseDueShop(settleExpense);
      setToastMessage(`✅ ৳${settleExpense.amount.toLocaleString()} due for ${shopName} has been paid via ${settleMethod}!`);
      setTimeout(() => setToastMessage(''), 4500);

      setSettleExpense(null);
      loadDueExpenses();
    } catch (err: any) {
      alert(`Error settling due: ${err?.message || 'Failed'}`);
    } finally {
      setIsSettling(false);
    }
  };

  // Helper function to format various date representations into DD-MM-YYYY
  const parseRawDate = (raw: any): string => {
    if (!raw) return defaultDate;
    const str = String(raw).trim();
    if (!str) return defaultDate;

    // Excel serial number
    if (/^\d{5}$/.test(str)) {
      try {
        const dateObj = XLSX.SSF.parse_date_code(Number(str));
        if (dateObj) {
          const d = String(dateObj.d).padStart(2, '0');
          const m = String(dateObj.m).padStart(2, '0');
          const y = dateObj.y;
          return `${d}-${m}-${y}`;
        }
      } catch {}
    }

    // Match DD-MM-YYYY or DD/MM/YYYY
    const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (dmyMatch) {
      const day = dmyMatch[1].padStart(2, '0');
      const month = dmyMatch[2].padStart(2, '0');
      const year = dmyMatch[3];
      return `${day}-${month}-${year}`;
    }

    // Match YYYY-MM-DD
    const ymdMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (ymdMatch) {
      const year = ymdMatch[1];
      const month = ymdMatch[2].padStart(2, '0');
      const day = ymdMatch[3].padStart(2, '0');
      return `${day}-${month}-${year}`;
    }

    return str;
  };

  // Parse raw text (tab or comma separated rows)
  const parseTextToRows = (text: string) => {
    if (!text.trim()) {
      setParsedRows([]);
      return;
    }

    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const result: ParsedDueRow[] = [];

    // Check if line 1 is header
    const firstLine = lines[0]?.toLowerCase() || '';
    const hasHeader = 
      firstLine.includes('date') || 
      firstLine.includes('shop') || 
      firstLine.includes('item') || 
      firstLine.includes('desc') || 
      firstLine.includes('amount') ||
      firstLine.includes('তারিখ') ||
      firstLine.includes('বকেয়া');

    const dataLines = hasHeader ? lines.slice(1) : lines;

    dataLines.forEach((line, idx) => {
      // Split by tab or comma
      let cols: string[] = [];
      if (line.includes('\t')) {
        cols = line.split('\t').map(c => c.trim());
      } else if (line.includes(',')) {
        // Simple comma split
        cols = line.split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
      } else {
        // Space / delimiter fallback
        cols = line.split(/\s{2,}/).map(c => c.trim());
      }

      if (cols.length === 0 || !cols.some(c => c)) return;

      // Detect columns
      // Expected: Date | Shop | Item / Desc | Qty | Unit | Unit Price | Amount | Person
      // Positional fallbacks:
      let rowDate = '';
      let rowShopStr = '';
      let rowDesc = '';
      let rowQty = 0;
      let rowUnit = 'kg';
      let rowUnitPrice = 0;
      let rowAmount = 0;
      let rowPerson = defaultPerson;

      if (cols.length >= 7) {
        rowDate = cols[0];
        rowShopStr = cols[1];
        rowDesc = cols[2];
        rowQty = parseFloat(cols[3].replace(/[^\d.]/g, '')) || 0;
        rowUnit = cols[4] || 'kg';
        rowUnitPrice = parseFloat(cols[5].replace(/[^\d.]/g, '')) || 0;
        rowAmount = parseFloat(cols[6].replace(/[^\d.]/g, '')) || 0;
        if (cols[7]) rowPerson = cols[7];
      } else if (cols.length >= 4) {
        // Date | Item | Amount | Shop (or person)
        rowDate = cols[0];
        rowDesc = cols[1];
        rowAmount = parseFloat(cols[2].replace(/[^\d.]/g, '')) || 0;
        rowShopStr = cols[3] || '';
        if (cols[4]) rowPerson = cols[4];
      } else if (cols.length === 3) {
        // Date | Item | Amount
        rowDate = cols[0];
        rowDesc = cols[1];
        rowAmount = parseFloat(cols[2].replace(/[^\d.]/g, '')) || 0;
      } else if (cols.length === 2) {
        // Item | Amount
        rowDesc = cols[0];
        rowAmount = parseFloat(cols[1].replace(/[^\d.]/g, '')) || 0;
      } else {
        rowDesc = cols[0];
      }

      // If amount is 0 and qty & unitPrice provided, compute it
      if (rowAmount === 0 && rowQty > 0 && rowUnitPrice > 0) {
        rowAmount = rowQty * rowUnitPrice;
      }

      // Detect shop
      let detectedShop: DueShopName = defaultShop;
      const lowerShop = rowShopStr.toLowerCase();
      if (lowerShop.includes('poultry') || lowerShop.includes('chicken') || lowerShop.includes('murgi')) {
        detectedShop = 'Poultry Shop';
      } else if (lowerShop.includes('bake') || lowerShop.includes('bite') || lowerShop.includes('bread') || lowerShop.includes('bakery')) {
        detectedShop = 'Bake & Bite';
      } else if (lowerShop.includes('grocessary') || lowerShop.includes('grocery') || lowerShop.includes('দোকান')) {
        detectedShop = 'Grocessary Shop';
      } else {
        // Auto resolve from description
        detectedShop = resolveExpenseDueShop({ desc: rowDesc, dueShop: defaultShop });
      }

      const formattedDate = parseRawDate(rowDate);

      result.push({
        id: `due-import-row-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        date: formattedDate,
        shop: detectedShop,
        desc: rowDesc || 'Due item',
        qty: rowQty,
        unit: rowUnit || 'kg',
        unitPrice: rowUnitPrice,
        amount: rowAmount,
        detailedPerson: rowPerson || defaultPerson
      });
    });

    setParsedRows(result);
  };

  // Handle file upload (.xlsx, .xls, .csv)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        const workbook = XLSX.read(buffer, { type: 'binary' });
        const firstSheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheetName];
        const rawJson: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });

        if (!rawJson || rawJson.length === 0) {
          alert('Uploaded file is empty.');
          return;
        }

        // Convert 2D array to text lines
        const textLines = rawJson
          .filter(row => row && row.length > 0 && row.some(cell => cell !== undefined && cell !== ''))
          .map(row => row.map(cell => (cell !== undefined && cell !== null ? String(cell).trim() : '')).join('\t'));

        const combinedText = textLines.join('\n');
        setPastedText(combinedText);
        parseTextToRows(combinedText);
        setImportInputMode('paste');
      } catch (err: any) {
        alert(`Failed to parse file: ${err?.message || 'Invalid format'}`);
      }
    };
    reader.readAsBinaryString(file);
  };

  // Download Sample Excel Template
  const handleDownloadSampleExcel = () => {
    try {
      const sampleData = [
        {
          Date: '01-10-2026',
          Shop: 'Grocessary Shop',
          'Item Description': 'Nazirshail Rice (50kg Bag)',
          Qty: 50,
          Unit: 'kg',
          'Unit Price': 85,
          Amount: 4250,
          Person: 'Civ Tanvir'
        },
        {
          Date: '02-10-2026',
          Shop: 'Poultry Shop',
          'Item Description': 'Broiler Chicken',
          Qty: 25,
          Unit: 'kg',
          'Unit Price': 195,
          Amount: 4875,
          Person: 'Civ Tanvir'
        },
        {
          Date: '03-10-2026',
          Shop: 'Bake & Bite',
          'Item Description': 'Special Bread & Toast',
          Qty: 40,
          Unit: 'pkt',
          'Unit Price': 60,
          Amount: 2400,
          Person: 'Civ Tanvir'
        },
        {
          Date: '04-10-2026',
          Shop: 'Grocessary Shop',
          'Item Description': 'Soybean Oil (5L Cans)',
          Qty: 6,
          Unit: 'can',
          'Unit Price': 850,
          Amount: 5100,
          Person: 'Civ Nur Nabi'
        },
        {
          Date: '05-10-2026',
          Shop: 'Poultry Shop',
          'Item Description': 'Farm Eggs (Layer)',
          Qty: 100,
          Unit: 'pcs',
          'Unit Price': 12,
          Amount: 1200,
          Person: 'Civ Tanvir'
        }
      ];

      const ws = XLSX.utils.json_to_sheet(sampleData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Due_Register_Import');
      XLSX.writeFile(wb, 'Canteen_Due_Register_MultiDate_Sample.xlsx');
    } catch (err) {
      alert('Error creating sample Excel file');
    }
  };

  // Copy sample format text
  const handleCopySampleFormat = () => {
    const sample = [
      'Date\tShop\tItem Description\tQty\tUnit\tUnit Price\tAmount\tPerson',
      '01-10-2026\tGrocessary Shop\tNazirshail Rice\t50\tkg\t85\t4250\tCiv Tanvir',
      '02-10-2026\tPoultry Shop\tBroiler Chicken\t25\tkg\t195\t4875\tCiv Tanvir',
      '03-10-2026\tBake & Bite\tSpecial Bread & Toast\t40\tpkt\t60\t2400\tCiv Tanvir',
      '04-10-2026\tGrocessary Shop\tSoybean Oil 5L\t6\tcan\t850\t5100\tCiv Nur Nabi'
    ].join('\n');

    navigator.clipboard.writeText(sample);
    setPastedText(sample);
    parseTextToRows(sample);
    setToastMessage('📋 Sample format loaded into text area!');
    setTimeout(() => setToastMessage(''), 3000);
  };

  // Remove a row from parsed preview
  const handleRemoveParsedRow = (id: string) => {
    setParsedRows(prev => prev.filter(r => r.id !== id));
  };

  // Confirm and Import into Canteen Expenses
  const handleExecuteImport = async () => {
    if (parsedRows.length === 0) {
      alert('No valid due records to import.');
      return;
    }

    setIsImporting(true);
    try {
      const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
      const all: ExpenseRecord[] = raw ? JSON.parse(raw) : [];

      const newRecords: ExpenseRecord[] = parsedRows.map((r, idx) => ({
        id: `exp-due-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
        date: r.date || defaultDate,
        desc: r.desc,
        category: r.shop === 'Poultry Shop' ? 'Poultry' : r.shop === 'Bake & Bite' ? 'Bakery' : 'Grocery',
        paymentMethod: 'Due',
        dueShop: r.shop,
        qty: r.qty > 0 ? r.qty : undefined,
        unit: r.unit || 'kg',
        unitPrice: r.unitPrice > 0 ? r.unitPrice : undefined,
        amount: Number(r.amount) || (r.qty > 0 && r.unitPrice > 0 ? r.qty * r.unitPrice : 0),
        detailedPerson: r.detailedPerson || defaultPerson,
        isCustom: true
      }));

      // Combine existing with newly imported records
      const updated = [...newRecords, ...all];

      localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updated));

      try {
        await pushKeyToCloud(EXPENSES_STORAGE_KEY, updated);
      } catch (err) {
        console.warn('Cloud sync error during Due import:', err);
      }

      window.dispatchEvent(new CustomEvent('canteen_expenses_updated', { detail: updated }));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('storage'));

      const totalImportAmount = newRecords.reduce((s, r) => s + r.amount, 0);
      const distinctImportDates = Array.from(new Set(newRecords.map(r => r.date)));

      setToastMessage(`✅ Successfully imported ${newRecords.length} due records (৳${totalImportAmount.toLocaleString()}) across ${distinctImportDates.length} dates!`);
      setTimeout(() => setToastMessage(''), 5000);

      setIsImportModalOpen(false);
      setParsedRows([]);
      setPastedText('');
      loadDueExpenses();
    } catch (err: any) {
      alert(`Import failed: ${err?.message || 'Error saving due records'}`);
    } finally {
      setIsImporting(false);
    }
  };

  // Compute import statistics
  const importSummary = useMemo(() => {
    const totalAmount = parsedRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
    const grocCount = parsedRows.filter(r => r.shop === 'Grocessary Shop').length;
    const poultryCount = parsedRows.filter(r => r.shop === 'Poultry Shop').length;
    const bakeCount = parsedRows.filter(r => r.shop === 'Bake & Bite').length;
    const datesCount = new Set(parsedRows.map(r => r.date)).size;

    return { totalAmount, grocCount, poultryCount, bakeCount, datesCount };
  }, [parsedRows]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-16">
      
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-[200] bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-black px-5 py-3 rounded-2xl shadow-2xl border border-emerald-400/40 flex items-center space-x-2 animate-in slide-in-from-top-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-800 dark:text-emerald-200" />
          <span className="text-xs">{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50/90 dark:bg-slate-900/60 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-md">
        <div>
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-300 dark:border-amber-500/30 shadow-inner">
              <Banknote className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-2xl font-black text-slate-900 dark:text-white uppercase tracking-tight">
                  DUE REGISTER
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-black border border-amber-300 dark:border-amber-500/30">
                  3 SHOPS
                </span>
              </div>
              <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest mt-0.5">
                Grocessary Shop • Poultry Shop • Bake & Bite • বকেয়া খরচের রেজিস্টার
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          {/* PAYMENT HISTORY BUTTON (exactly like Bill) */}
          <button
            type="button"
            onClick={() => setIsPaymentHistoryOpen(true)}
            className="w-full sm:w-auto flex items-center justify-center space-x-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-indigo-900/40 transition-all cursor-pointer active:scale-95 border border-indigo-400/30 group"
            title="দোকানের পরিশোধিত বিল ও ভাউচার হিস্ট্রি দেখুন, সম্পাদনা বা বাতিল করুন"
          >
            <History className="w-4 h-4 text-indigo-800 dark:text-indigo-200 group-hover:rotate-[-45deg] transition-transform" />
            <span>PAYMENT HISTORY</span>
            <span className="px-1.5 py-0.5 rounded-full bg-black/30 text-[10px] font-mono font-black text-indigo-800 dark:text-indigo-200 border border-indigo-400/20">
              {allShopPayments.length}
            </span>
          </button>

          {/* MANAGE SHOPS / SETTINGS BUTTON */}
          <button
            type="button"
            onClick={() => setIsDueSettingsModalOpen(true)}
            className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white rounded-xl text-xs font-black tracking-wider uppercase transition-all flex items-center justify-center space-x-2 shadow-md border border-slate-300 dark:border-slate-700 cursor-pointer active:scale-95"
            title="দোকান ব্যবস্থাপনা - নতুন দোকান যোগ, পরিবর্তন (Edit) বা মুছে ফেলা (Remove)"
          >
            <Store className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>MANAGE SHOPS</span>
          </button>

          {/* IMPORT DUE DATA BUTTON */}
          <button
            type="button"
            onClick={() => {
              setIsImportModalOpen(true);
              setParsedRows([]);
              setPastedText('');
            }}
            className="w-full sm:w-auto px-4 py-2.5 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white rounded-xl text-xs font-black tracking-wider uppercase transition-all flex items-center justify-center space-x-2 shadow-md shadow-amber-600/30 cursor-pointer active:scale-95 border border-amber-400/40"
            title="Import multiple dates due records at once from Excel or text"
          >
            <Upload className="w-4 h-4" />
            <span>IMPORT DUE DATA</span>
          </button>
        </div>
      </div>

      {/* DYNAMIC SHOPS CARDS (Modeled exactly like Member Box in Bill - Click to open Statement / History) */}
      <div className={`grid grid-cols-1 ${dueShopsList.length === 1 ? 'md:grid-cols-1 max-w-md mx-auto' : dueShopsList.length === 2 ? 'md:grid-cols-2' : dueShopsList.length === 3 ? 'md:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-4`}>
        {shopCalculations.map(({ shop, expenses: sExpenses, totalDue, monthDue }) => {
          const isSelected = selectedShop === shop.name;
          return (
            <div 
              key={shop.id || shop.name}
              onClick={() => setStatementShop(shop.name)}
              className={`rounded-3xl p-5 border transition-all relative overflow-hidden group select-none shadow-lg flex flex-col justify-between cursor-pointer ${
                isSelected
                  ? 'bg-gradient-to-br from-indigo-50 dark:from-indigo-950/70 via-white dark:via-slate-900 to-slate-100 dark:to-slate-950 border-indigo-500 shadow-indigo-950/50 ring-2 ring-indigo-500/30'
                  : 'bg-white/95 dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 hover:bg-slate-100 dark:hover:bg-slate-900'
              }`}
              title="Click to view Statement / History"
            >
              <div>
                {/* Top Section: Shop Info (Left) + Total Due (Right) */}
                <div className="flex items-start justify-between gap-2">
                  <div 
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedShop(isSelected ? 'ALL' : shop.name);
                    }}
                    className="flex items-center space-x-3 min-w-0 cursor-pointer group/title"
                    title={`Click to filter table by ${shop.name}`}
                  >
                    <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 border border-indigo-300 dark:border-indigo-500/30 shadow-inner group-hover/title:scale-105 transition-transform text-2xl">
                      {shop.emoji || '🏪'}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center space-x-1.5 flex-wrap">
                        <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight uppercase truncate">
                          {shop.name}
                        </h3>
                        {isSelected && (
                          <span className="px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-mono text-[9px] font-black border border-indigo-300 dark:border-indigo-500/30">
                            Active ✓
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400 truncate">
                        {shop.banglaName || shop.name}{shop.location ? ` • ${shop.location}` : ''}{shop.contactNo ? ` • 📞 ${shop.contactNo}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Top-Right: TOTAL DUE (Click to set/change/replace/add Initial Due) */}
                  <div 
                    onClick={(e) => {
                      e.stopPropagation();
                      setInitialDueShop(shop.name);
                    }}
                    className="text-right shrink-0 pl-2 cursor-pointer group/due hover:scale-105 transition-transform"
                    title="সর্বমোট বকেয়া (Click to set/edit Initial Due - আগের বকেয়া পরিবর্তন বা নতুন বকেয়া যোগ করুন)"
                  >
                    <div className="flex items-center justify-end space-x-1 mb-0.5">
                      <Coins className="w-3 h-3 text-amber-600 dark:text-amber-400 group-hover/due:rotate-12 transition-transform" />
                      <p className="text-[10px] font-black text-slate-600 dark:text-slate-400 tracking-widest uppercase">
                        TOTAL DUE
                      </p>
                    </div>
                    <p className={`text-xl sm:text-2xl font-black font-mono tracking-tight leading-none ${
                      totalDue > 0 ? 'text-rose-600 dark:text-rose-400 group-hover/due:text-rose-300 underline decoration-dotted decoration-rose-400/50 underline-offset-2' : 'text-emerald-600 dark:text-emerald-400 group-hover/due:text-emerald-300'
                    }`}>
                      ৳{totalDue.toLocaleString('en-US')}
                    </p>
                    <span className="text-[9px] font-bold text-amber-400/80 group-hover/due:text-amber-300 flex items-center justify-end space-x-0.5 mt-0.5">
                      <span>Edit / Add Due</span>
                      <ChevronRight className="w-2.5 h-2.5" />
                    </span>
                  </div>
                </div>

                {/* Middle Row: Due Items Count & Month Bill Badge */}
                <div className="mt-3.5 pt-2.5 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedShop(isSelected ? 'ALL' : shop.name);
                    }}
                    className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold font-mono transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-500/40'
                        : 'bg-slate-100/90 dark:bg-slate-950/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                    }`}
                    title={`Filter table by ${shop.name}`}
                  >
                    {sExpenses.length} Due Items {isSelected ? '• Filtered' : ''}
                  </button>

                  <div className="px-2.5 py-1 rounded-xl bg-slate-100/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center space-x-1.5 text-[10px] font-bold font-mono">
                    <Calendar className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    <span className="text-slate-600 dark:text-slate-400 uppercase">{selectedMonthLabel} DUE:</span>
                    <span className="text-amber-700 dark:text-amber-300 font-black">৳{monthDue.toLocaleString()}</span>
                  </div>
                </div>
              </div>

              {/* Bottom Action Bar: Left side = Statement, Right side = Pay Bill */}
              <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center space-x-2.5">
                {/* Statement */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStatementShop(shop.name);
                  }}
                  className="flex-1 py-2 px-3 bg-slate-100/80 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700/90 text-indigo-700 dark:text-indigo-300 hover:text-slate-900 dark:hover:text-white rounded-xl text-xs font-black tracking-wider uppercase flex items-center justify-center space-x-1.5 border border-slate-300 dark:border-slate-700/70 transition-all shadow-sm active:translate-y-0.5 group/btn cursor-pointer"
                  title="View Statement & Items breakdown"
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 group-hover/btn:scale-110 transition-transform" />
                  <span>STATEMENT</span>
                </button>

                {/* Pay Bill */}
                <button
                  type="button"
                  disabled={totalDue <= 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (totalDue <= 0) return;
                    setPayBillShop(shop.name);
                  }}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-black tracking-wider uppercase flex items-center justify-center space-x-1.5 transition-all group/btn ${
                    totalDue > 0
                      ? 'bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-[0_4px_12px_rgba(16,185,129,0.3)] border-t border-emerald-300/40 active:translate-y-0.5 cursor-pointer'
                      : 'bg-slate-100/80 dark:bg-slate-800/50 text-slate-500 border border-slate-200 dark:border-slate-800/80 cursor-not-allowed opacity-50 shadow-none pointer-events-none'
                  }`}
                  title={totalDue > 0 ? "Direct Pay Bill to Shop" : "কোনো বকেয়া নেই"}
                >
                  <Banknote className={`w-3.5 h-3.5 ${totalDue > 0 ? 'group-hover/btn:scale-110 text-slate-900 dark:text-white' : 'text-slate-500'} transition-transform`} />
                  <span className="truncate">PAY BILL</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Month Selector & Filter Info Strip (Identical to Bill / MemberDB) */}
      <div className="bg-white/90 dark:bg-slate-900/85 border border-slate-200 dark:border-slate-800 rounded-2xl p-2.5 sm:p-3.5 shadow-md">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-400 gap-2.5">
          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>
              Showing: <strong className="text-slate-900 dark:text-white">{monthFilterMode === 'ALL' ? 'All Due Entries' : 'Monthly Due Entries'}</strong>
              {' • '}
              <strong className="text-amber-700 dark:text-amber-300 font-mono">{formatMonthOnlyUpper(selectedMonth)}</strong>
            </span>
            <span className="text-slate-500 hidden sm:inline">|</span>
            <span className="text-amber-600 dark:text-amber-400 font-mono font-black">
              Total Due: ৳{totalFilteredAmount.toLocaleString('en-US')}
            </span>
          </div>

          <div className="flex items-center justify-end space-x-2.5 shrink-0 flex-wrap gap-2">
            {/* Month Selector Box on the LEFT side of All/Month Toggle - Format: "OCTOBER" */}
            <div className="inline-flex items-center bg-slate-50 dark:bg-slate-950 rounded-xl p-0.5 border border-slate-200 dark:border-slate-800 shadow-xs">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="w-7 h-7 flex items-center justify-center bg-gradient-to-b from-slate-100 dark:from-slate-700 via-slate-100 dark:via-slate-800 to-slate-200 dark:to-slate-900 hover:from-slate-200 dark:hover:from-slate-600 hover:to-slate-300 dark:hover:to-slate-700 text-amber-700 dark:text-amber-300 hover:text-slate-900 dark:hover:text-white rounded-lg transition-all cursor-pointer border-t border-slate-300 dark:border-slate-600/80 border-x border-slate-300 dark:border-slate-700/80 border-b-[2.5px] border-b-slate-300 dark:border-b-slate-950 shadow-[0_2px_4px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] active:border-b active:shadow-[0_0_1px_rgba(0,0,0,0.8),inset_0_1px_2px_rgba(0,0,0,0.6)]"
                title="পূর্ববর্তী মাস"
              >
                <ChevronLeft className="w-3.5 h-3.5 stroke-[2.5] drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]" />
              </button>

              <div className="px-2.5 py-0.5 text-center select-none flex items-center space-x-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-xs sm:text-sm font-black uppercase font-mono tracking-wider text-slate-900 dark:text-white">
                  {formatMonthOnlyUpper(selectedMonth)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="w-7 h-7 flex items-center justify-center bg-gradient-to-b from-slate-100 dark:from-slate-700 via-slate-100 dark:via-slate-800 to-slate-200 dark:to-slate-900 hover:from-slate-200 dark:hover:from-slate-600 hover:to-slate-300 dark:hover:to-slate-700 text-amber-700 dark:text-amber-300 hover:text-slate-900 dark:hover:text-white rounded-lg transition-all cursor-pointer border-t border-slate-300 dark:border-slate-600/80 border-x border-slate-300 dark:border-slate-700/80 border-b-[2.5px] border-b-slate-300 dark:border-b-slate-950 shadow-[0_2px_4px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] active:translate-y-[1.5px] active:border-b active:shadow-[0_0_1px_rgba(0,0,0,0.8),inset_0_1px_2px_rgba(0,0,0,0.6)]"
                title="পরবর্তী মাস"
              >
                <ChevronRight className="w-3.5 h-3.5 stroke-[2.5] drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]" />
              </button>
            </div>

            {/* Quick Toggle: All vs Filtered Month */}
            <div className="flex items-center bg-slate-50 dark:bg-slate-950 rounded-xl p-0.5 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMonthFilterMode('ALL')}
                className={`px-3 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black uppercase transition-all cursor-pointer ${
                  monthFilterMode === 'ALL'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setMonthFilterMode('MONTH')}
                className={`px-3 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black uppercase transition-all cursor-pointer ${
                  monthFilterMode === 'MONTH'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Month ({formatMonthOnlyUpper(selectedMonth)})
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Shop Filter Tabs */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-1 scrollbar-none">
        <button
          type="button"
          onClick={() => setSelectedShop('ALL')}
          className={`px-4 py-2.5 rounded-2xl text-xs font-black tracking-wider uppercase transition-all shrink-0 cursor-pointer flex items-center space-x-2 border ${
            selectedShop === 'ALL'
              ? 'bg-indigo-600 text-white border-indigo-500 shadow-md shadow-indigo-600/30'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border-slate-200 dark:border-slate-800'
          }`}
        >
          <span>ALL SHOPS</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100/90 dark:bg-slate-950/80 font-mono">
            ৳{grandTotalDue.toLocaleString()}
          </span>
        </button>

        {shopCalculations.map(({ shop, totalDue }) => {
          const isSelected = selectedShop === shop.name;
          return (
            <button
              key={shop.id || shop.name}
              type="button"
              onClick={() => setSelectedShop(isSelected ? 'ALL' : shop.name)}
              className={`px-4 py-2.5 rounded-2xl text-xs font-black tracking-wider uppercase transition-all shrink-0 cursor-pointer flex items-center space-x-2 border ${
                isSelected
                  ? 'bg-indigo-600 text-white border-indigo-500 shadow-md shadow-indigo-600/30'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border-slate-200 dark:border-slate-800'
              }`}
            >
              <span className="text-sm">{shop.emoji || '🏪'}</span>
              <span>{shop.name}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100/90 dark:bg-slate-950/80 font-mono">
                ৳{totalDue.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600 dark:text-slate-400" />
            <input
              type="text"
              placeholder="Search due items, date, shop, or detailed person..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-100/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl pl-11 pr-4 py-3 text-sm font-bold text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500/60 transition-all"
            />
          </div>

          {/* Filter by detailed person */}
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest whitespace-nowrap hidden sm:inline">
              PERSON:
            </span>
            <select
              value={selectedPerson}
              onChange={(e) => setSelectedPerson(e.target.value)}
              className="bg-slate-100/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            >
              <option value="ALL">ALL CIVILIANS</option>
              {distinctPersons.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Main Table: Shop-Wise Due Expenditure records */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-widest">
              DUE EXPENDITURE RECORDS {selectedShop !== 'ALL' && `• ${selectedShop.toUpperCase()}`}
            </h3>
          </div>
          <div className="text-right">
            <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-300 dark:border-amber-500/20 px-2.5 py-1 rounded-lg">
              Showing {filtered.length} Due Entries • ৳{totalFilteredAmount.toLocaleString('en-US')}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-950/60">
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest">DATE</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest">SHOP / VENDOR</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest">ITEM NAME</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest text-center">QTY & UNIT</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest text-center">UNIT PRICE</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest text-center">DETAILED PERSON</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest text-right">AMOUNT</th>
                <th className="py-4 px-5 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest text-center">ACTION</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 text-center text-slate-600 dark:text-slate-400 text-xs font-bold uppercase tracking-wider">
                    {expenses.length === 0 ? (
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <Banknote className="w-8 h-8 text-slate-600 mb-1" />
                        <span className="text-slate-700 dark:text-slate-300 font-black">No due expenditure records found</span>
                        <span className="text-slate-500 text-[10px] normal-case">
                          When you add an expenditure with Payment Method "Due" and select a shop (Grocessary Shop, Poultry Shop, or Bake & Bite), or use the "IMPORT DUE DATA" button, it will appear here automatically.
                        </span>
                      </div>
                    ) : (
                      'No due records matching filter criteria'
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((expense) => {
                  const shopName = resolveExpenseDueShop(expense);
                  const isGrocessary = shopName === 'Grocessary Shop';
                  const isPoultry = shopName === 'Poultry Shop';

                  return (
                    <tr 
                      key={expense.id} 
                      className="hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors group"
                    >
                      {/* Date */}
                      <td className="py-4 px-5 text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatCanteenDate(expense.date)}
                      </td>

                      {/* Shop Name Badge */}
                      <td className="py-4 px-5">
                        <span className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-xl text-[10px] font-black tracking-wider uppercase border ${
                          isGrocessary
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/30'
                            : isPoultry
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-500/30'
                            : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-500/30'
                        }`}>
                          {isGrocessary ? (
                            <ShoppingCart className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          ) : isPoultry ? (
                            <Layers className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Utensils className="w-3 h-3 text-purple-600 dark:text-purple-400" />
                          )}
                          <span>{shopName}</span>
                        </span>
                      </td>

                      {/* Item Name */}
                      <td className="py-4 px-5">
                        <div className="flex items-center space-x-2">
                          <p className="text-xs font-black text-slate-900 dark:text-white uppercase group-hover:text-amber-300 transition-colors">
                            {expense.desc}
                          </p>
                          {expense.isCustom && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-300 dark:border-amber-500/20">
                              Custom
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Qty & Unit */}
                      <td className="py-4 px-5 text-center text-xs font-bold text-slate-700 dark:text-slate-300">
                        {expense.qty !== undefined ? (
                          <span>
                            {expense.qty} <span className="text-slate-500 text-[10px]">{expense.unit || 'kg'}</span>
                          </span>
                        ) : (
                          <span className="text-slate-600">-</span>
                        )}
                      </td>

                      {/* Unit Price */}
                      <td className="py-4 px-5 text-center text-xs font-mono font-bold text-amber-700 dark:text-amber-300">
                        {expense.unitPrice ? (
                          <span>৳{expense.unitPrice}</span>
                        ) : (
                          <span className="text-slate-600">-</span>
                        )}
                      </td>

                      {/* Detailed Person */}
                      <td className="py-4 px-5 text-center">
                        <span className="inline-flex items-center space-x-1 px-2.5 py-1 bg-emerald-500/10 border border-emerald-300 dark:border-emerald-500/20 text-emerald-600 dark:text-emerald-400 rounded-lg text-[10px] font-bold">
                          <UserCheck className="w-3 h-3 mr-1" />
                          <span>{expense.detailedPerson || 'Civ Tanvir'}</span>
                        </span>
                      </td>

                      {/* Amount */}
                      <td className="py-4 px-5 text-right text-sm font-black text-amber-600 dark:text-amber-400 font-mono">
                        ৳{Number(expense.amount).toLocaleString('en-US')}
                      </td>

                      {/* Action: Pay / Settle Due */}
                      <td className="py-4 px-5 text-center">
                        <button
                          type="button"
                          onClick={() => setSettleExpense(expense)}
                          className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-700 dark:text-emerald-300 hover:text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border border-emerald-300 dark:border-emerald-500/30 shadow-sm cursor-pointer active:scale-95 flex items-center space-x-1 mx-auto"
                          title="Settle / Pay this due bill"
                        >
                          <Check className="w-3 h-3" />
                          <span>Pay Due</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-950/80 font-black">
                  <td colSpan={6} className="py-4 px-5 text-right text-xs uppercase tracking-widest text-slate-600 dark:text-slate-400">
                    TOTAL DUE ({selectedShop === 'ALL' ? 'ALL SHOPS' : selectedShop.toUpperCase()}):
                  </td>
                  <td className="py-4 px-5 text-right text-base text-amber-600 dark:text-amber-400 font-mono font-black">
                    ৳{totalFilteredAmount.toLocaleString('en-US')}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* BULK IMPORT MODAL FOR MULTI-DATE DUE DATA */}
      <AnimatePresence>
        {isImportModalOpen && (
          (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/85 backdrop-blur-md z-[220] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-4xl shadow-2xl p-6 sm:p-7 space-y-6 my-auto"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center space-x-3">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-300 dark:border-amber-500/30">
                    <FileSpreadsheet className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2">
                      <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">
                        BULK IMPORT DUE RECORDS
                      </h3>
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-black border border-amber-300 dark:border-amber-500/30">
                        Multi-Date Support
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 font-bold">
                      একসাথে একাধিক তারিখের বকেয়া ডেটা (Excel / CSV / Copy-Paste) সরাসরি ইমপোর্ট করুন
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(false)}
                  className="p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Sample Actions Bar & Defaults */}
              <div className="bg-slate-100/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center space-x-2 flex-wrap gap-y-2">
                  <button
                    type="button"
                    onClick={handleDownloadSampleExcel}
                    className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-700 dark:text-emerald-300 hover:text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all border border-emerald-300 dark:border-emerald-500/30 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Sample Excel</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopySampleFormat}
                    className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider transition-all border border-slate-300 dark:border-slate-700 flex items-center space-x-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Load Demo Data</span>
                  </button>
                </div>

                {/* Default Fallback Settings */}
                <div className="flex items-center space-x-3 text-xs flex-wrap gap-y-2">
                  <div className="flex items-center space-x-1.5">
                    <span className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase">Default Shop:</span>
                    <select
                      value={defaultShop}
                      onChange={(e) => setDefaultShop(e.target.value as DueShopName)}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs font-bold text-amber-700 dark:text-amber-300 focus:outline-none"
                    >
                      {DUE_SHOPS.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <span className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase">Default Person:</span>
                    <input
                      type="text"
                      value={defaultPerson}
                      onChange={(e) => setDefaultPerson(e.target.value)}
                      className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-900 dark:text-white w-28 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Input Mode Selector */}
              <div className="flex items-center space-x-3">
                <button
                  type="button"
                  onClick={() => setImportInputMode('paste')}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all border flex items-center justify-center space-x-2 ${
                    importInputMode === 'paste'
                      ? 'bg-amber-600 text-white border-amber-500 shadow-md shadow-amber-600/30'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Paste Text / Excel Columns</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setImportInputMode('file');
                    fileInputRef.current?.click();
                  }}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all border flex items-center justify-center space-x-2 ${
                    importInputMode === 'file'
                      ? 'bg-amber-600 text-white border-amber-500 shadow-md shadow-amber-600/30'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload Excel / CSV File (.xlsx, .csv)</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx, .xls, .csv, .txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </div>

              {/* Text Area for Paste Mode */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-400">
                  <span>
                    Paste format: <code className="text-amber-700 dark:text-amber-300 font-mono text-[10px] bg-slate-50 dark:bg-slate-950 px-1.5 py-0.5 rounded">Date | Shop | Item | Qty | Unit | Rate | Amount | Person</code>
                  </span>
                  <span className="text-slate-500">Supports tab/comma separated multi-date data</span>
                </div>
                <textarea
                  rows={6}
                  value={pastedText}
                  onChange={(e) => {
                    setPastedText(e.target.value);
                    parseTextToRows(e.target.value);
                  }}
                  placeholder={`Example paste rows from Excel / Sheets:\n01-10-2026\tGrocessary Shop\tNazirshail Rice\t50\tkg\t85\t4250\tCiv Tanvir\n02-10-2026\tPoultry Shop\tBroiler Chicken\t25\tkg\t195\t4875\tCiv Tanvir\n03-10-2026\tBake & Bite\tSpecial Bread & Toast\t40\tpkt\t60\t2400\tCiv Tanvir`}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 text-xs font-mono text-slate-800 dark:text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              {/* Live Preview Table */}
              {parsedRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                        PREVIEW ({parsedRows.length} VALID ROWS)
                      </span>
                    </div>
                    <div className="flex items-center space-x-2 text-xs">
                      <span className="text-slate-600 dark:text-slate-400 font-bold">Total Due:</span>
                      <span className="text-amber-600 dark:text-amber-400 font-mono font-black text-sm">
                        ৳{importSummary.totalAmount.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* Summary badges */}
                  <div className="flex items-center space-x-2 text-[10px] font-black flex-wrap gap-y-1">
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-500/20">
                      Grocessary: {importSummary.grocCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-300 dark:border-amber-500/20">
                      Poultry: {importSummary.poultryCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-300 dark:border-purple-500/20">
                      Bake & Bite: {importSummary.bakeCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-300 dark:border-indigo-500/20">
                      Dates: {importSummary.datesCount}
                    </span>
                  </div>

                  <div className="max-h-56 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-950/60">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase">
                        <tr>
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Shop</th>
                          <th className="py-2.5 px-3">Item Description</th>
                          <th className="py-2.5 px-3 text-center">Qty</th>
                          <th className="py-2.5 px-3 text-center">Rate</th>
                          <th className="py-2.5 px-3 text-right">Amount</th>
                          <th className="py-2.5 px-3 text-center">Person</th>
                          <th className="py-2.5 px-3 text-center">Del</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-850">
                        {parsedRows.map((r, idx) => (
                          <tr key={r.id} className="hover:bg-slate-100 dark:hover:bg-slate-900/40">
                            <td className="py-2 px-3 text-slate-500 font-mono text-[10px]">{idx + 1}</td>
                            <td className="py-2 px-3 font-mono font-bold text-slate-700 dark:text-slate-300">{r.date}</td>
                            <td className="py-2 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                                r.shop === 'Grocessary Shop' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' :
                                r.shop === 'Poultry Shop' ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' :
                                'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                              }`}>
                                {r.shop}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-bold text-slate-900 dark:text-white">{r.desc}</td>
                            <td className="py-2 px-3 text-center text-slate-700 dark:text-slate-300 font-mono">
                              {r.qty > 0 ? `${r.qty} ${r.unit}` : '-'}
                            </td>
                            <td className="py-2 px-3 text-center text-amber-700 dark:text-amber-300 font-mono">
                              {r.unitPrice > 0 ? `৳${r.unitPrice}` : '-'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-black text-amber-600 dark:text-amber-400">
                              ৳{Number(r.amount).toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-center text-slate-700 dark:text-slate-300 text-[11px]">{r.detailedPerson}</td>
                            <td className="py-2 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveParsedRow(r.id)}
                                className="p-1 text-slate-500 hover:text-rose-400 rounded transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="pt-2 flex items-center space-x-3">
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(false)}
                  className="flex-1 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={parsedRows.length === 0 || isImporting}
                  onClick={handleExecuteImport}
                  className="flex-1 py-3 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-amber-600/30 cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {isImporting 
                      ? 'Importing Records...' 
                      : `Confirm & Import (${parsedRows.length} Rows • ৳${importSummary.totalAmount.toLocaleString()})`}
                  </span>
                </button>
              </div>

            </motion.div>
          </div>, document.body) : null)
        )}
      </AnimatePresence>

      {/* Settle Due Modal */}
      <AnimatePresence>
        {settleExpense && (
          (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 bg-slate-900/65 dark:bg-slate-950/80 backdrop-blur-md z-[220] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-300 dark:border-emerald-500/30">
                    <Banknote className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white uppercase tracking-tight">
                      Settle Due Bill (বকেয়া পরিশোধ)
                    </h3>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 font-bold">
                      {resolveExpenseDueShop(settleExpense)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSettleExpense(null)}
                  className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg bg-slate-100 dark:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Bill Details */}
              <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Item:</span>
                  <span className="font-black text-slate-900 dark:text-white">{settleExpense.desc}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Shop:</span>
                  <span className="font-bold text-amber-700 dark:text-amber-300">{resolveExpenseDueShop(settleExpense)}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Date:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">{formatCanteenDate(settleExpense.date)}</span>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-200 dark:border-slate-800/80">
                  <span className="text-slate-700 dark:text-slate-300 font-black uppercase">Payable Due Amount:</span>
                  <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono">
                    ৳{Number(settleExpense.amount).toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Settlement Payment Method Selection */}
              <div>
                <label className="text-[10px] font-black text-slate-600 dark:text-slate-400 uppercase tracking-widest block mb-2">
                  Select Payment Source (কোন মাধ্যমে পরিশোধ করবেন):
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSettleMethod('Cash')}
                    className={`p-3 rounded-2xl border text-xs font-black uppercase flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                      settleMethod === 'Cash'
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-md shadow-emerald-600/30'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Wallet className="w-4 h-4" />
                    <span>Cash (ক্যাশ)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettleMethod('UCB')}
                    className={`p-3 rounded-2xl border text-xs font-black uppercase flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                      settleMethod === 'UCB'
                        ? 'bg-cyan-600 text-white border-cyan-500 shadow-md shadow-cyan-600/30'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <DollarSign className="w-4 h-4" />
                    <span>UCB (ব্যাংক)</span>
                  </button>
                </div>
              </div>

              {/* Actions */}
              <div className="pt-2 flex items-center space-x-3">
                <button
                  type="button"
                  onClick={() => setSettleExpense(null)}
                  className="flex-1 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSettling}
                  onClick={handleConfirmSettle}
                  className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-emerald-600/30 cursor-pointer active:scale-95 disabled:opacity-50"
                >
                  {isSettling ? 'Processing...' : `Confirm Pay (৳${settleExpense.amount.toLocaleString()})`}
                </button>
              </div>

            </motion.div>
          </div>, document.body) : null)
        )}
      </AnimatePresence>

      {/* Set Shop Initial Due Modal */}
      {initialDueShop && (
        <SetShopInitialDueModal
          isOpen={!!initialDueShop}
          onClose={() => setInitialDueShop(null)}
          shopName={initialDueShop}
          currentTotalDue={
            initialDueShop === 'Grocessary Shop'
              ? grocessaryTotal
              : initialDueShop === 'Poultry Shop'
              ? poultryTotal
              : bakeAndBiteTotal
          }
          onSuccess={(_updatedDue) => {
            loadDueExpenses();
            setToastMessage(`✅ ${initialDueShop} এর প্রারম্ভিক বকেয়া সফলভাবে আপডেট করা হয়েছে!`);
            setTimeout(() => setToastMessage(''), 4500);
          }}
        />
      )}

      {/* Shop Pay Bill Modal */}
      {payBillShop && (
        <ShopPayBillModal
          isOpen={!!payBillShop}
          onClose={() => setPayBillShop(null)}
          shopName={payBillShop}
          initialMonth={selectedMonth}
          totalDue={getShopTotalDue(payBillShop)}
          onSuccess={(amt, method) => {
            loadDueExpenses();
            setToastMessage(`✅ ${payBillShop} এর ৳${amt.toLocaleString()} বিল পরিশোধ সফল হয়েছে (${method})!`);
            setTimeout(() => setToastMessage(''), 5000);
          }}
        />
      )}

      {/* Shop Statement Modal */}
      {statementShop && (
        <ShopStatementModal
          isOpen={!!statementShop}
          onClose={() => setStatementShop(null)}
          shopName={statementShop}
          onSettleIndividualExpense={(exp) => {
            setStatementShop(null);
            setSettleExpense(exp);
          }}
          onOpenPayBill={(s) => {
            setStatementShop(null);
            setPayBillShop(s);
          }}
        />
      )}

      {/* Shop Payment History Modal */}
      <ShopPaymentHistoryModal
        isOpen={isPaymentHistoryOpen}
        onClose={() => setIsPaymentHistoryOpen(false)}
        onPaymentUpdated={() => loadDueExpenses()}
      />

      {/* Due Register Settings / Shop Management Modal */}
      {isDueSettingsModalOpen && (
        (typeof document !== 'undefined' ? createPortal(<div className="fixed inset-0 z-[230] flex items-center justify-center bg-slate-900/65 dark:bg-slate-950/75 backdrop-blur-md p-2 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-6 shadow-2xl relative max-h-[92vh] overflow-y-auto">
            <DueRegisterSettingsSection onBack={() => setIsDueSettingsModalOpen(false)} />
          </div>
        </div>, document.body) : null)
      )}

    </div>
  );
};
