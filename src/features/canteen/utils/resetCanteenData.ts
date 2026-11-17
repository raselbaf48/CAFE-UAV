import { supabase } from '../../../supabase';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../../../firebase';
import {
  pushCanteenDataKeyToFirebase,
  pushCanteenMembersToFirebase,
  publishSyncManifest,
} from '../../../services/firebaseFirestoreService';
import { pushKeyToCloud } from './canteenCloudSync';

export interface FactoryResetOptions {
  posTransactions?: boolean;      // POS Sales, Bill Transactions & Import History
  memberDueBalances?: boolean;    // Reset all Member Due Balances to 0 (keeps members intact)
  bazarExpenses?: boolean;        // Bazar & Daily Expenses + Bazar Advances
  preOrdersAndMenu?: boolean;     // Live Pre-Orders & Today's Curated Menu
  rawInventoryStock?: boolean;    // Raw Inventory Stock quantities (= 0) & Stock Logs
  fundRecords?: boolean;          // Canteen Fund Transfers, Unit Fund, and Others Fund records
}

async function syncResetKeyToCloud(key: string, value: any, ts: string) {
  try {
    await pushKeyToCloud(key, value);
  } catch {}
  try {
    if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
      await pushCanteenDataKeyToFirebase(key, value, ts);
    }
  } catch {}
}

/**
 * Resets selected canteen data categories based on toggle switches in Factory Reset.
 */
export const resetSelectedCanteenData = async (options: FactoryResetOptions): Promise<boolean> => {
  try {
    const ts = new Date().toISOString();
    const cloudPromises: Promise<any>[] = [];
    let touchedMembers = false;

    // 1. POS Sales & Bill Transactions
    if (options.posTransactions) {
      const txKeys = [
        'canteen_txs',
        'canteen_transactions',
        'canteen_deleted_tx_ids',
        'canteen_bill_import_history',
        'canteen_pos_import_history',
        'canteen_import_history_batches',
      ];
      txKeys.forEach((k) => {
        localStorage.setItem(k, JSON.stringify([]));
        cloudPromises.push(syncResetKeyToCloud(k, [], ts));
      });
    }

    // 2. Member Due Balances (Due = 0)
    if (options.memberDueBalances) {
      touchedMembers = true;
      const rawMembers = localStorage.getItem('canteen_members_cache');
      if (rawMembers) {
        try {
          const members = JSON.parse(rawMembers);
          if (Array.isArray(members)) {
            const cleanedMembers = members.map((m: any) => ({
              ...m,
              Due: 0,
              due: 0,
              baki: 0,
            }));
            localStorage.setItem('canteen_members_cache', JSON.stringify(cleanedMembers));
            if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
              cloudPromises.push(pushCanteenMembersToFirebase(cleanedMembers).catch(() => {}));
            }
          }
        } catch {}
      }

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('canteen_member_') && key !== 'canteen_members_cache' && key !== 'canteen_member_seniority' && key !== 'canteen_member_bangla_names') {
          try {
            const val = JSON.parse(localStorage.getItem(key) || '{}');
            if (val && typeof val === 'object') {
              val.due = 0;
              val.Due = 0;
              val.baki = 0;
              localStorage.setItem(key, JSON.stringify(val));
            }
          } catch {}
        }
      }

      if (supabase) {
        cloudPromises.push(
          Promise.resolve(supabase.from('Canteen_Member').update({ Due: 0 }).neq('BD No', '0')).catch(() => {})
        );
      }
    }

    // 3. Bazar & Daily Expenses + Advances
    if (options.bazarExpenses) {
      const expKeys = [
        'canteen_expenses',
        'canteen_deleted_expense_ids',
        'canteen_bazar_advances',
        'canteen_deleted_advance_ids',
        'canteen_bazar_list',
      ];
      expKeys.forEach((k) => {
        localStorage.setItem(k, JSON.stringify([]));
        cloudPromises.push(syncResetKeyToCloud(k, [], ts));
      });
    }

    // 4. Pre-Orders & Today's Curated Menu
    if (options.preOrdersAndMenu) {
      localStorage.setItem('canteen_pre_orders', JSON.stringify([]));
      localStorage.setItem('canteen_daily_menu', JSON.stringify([]));
      localStorage.setItem('canteen_daily_menu_updated_at', ts);
      cloudPromises.push(syncResetKeyToCloud('canteen_pre_orders', [], ts));
      cloudPromises.push(syncResetKeyToCloud('canteen_daily_menu', [], ts));
      cloudPromises.push(syncResetKeyToCloud('canteen_daily_menu_updated_at', ts, ts));
    }

    // 5. Raw Inventory Stock (= 0) & Stock Logs
    if (options.rawInventoryStock) {
      const rawItemsStr = localStorage.getItem('canteen_raw_inventory_items_v2');
      if (rawItemsStr) {
        try {
          const items = JSON.parse(rawItemsStr);
          if (Array.isArray(items)) {
            const zeroedItems = items.map((item: any) => ({
              ...item,
              currentStock: 0,
            }));
            localStorage.setItem('canteen_raw_inventory_items_v2', JSON.stringify(zeroedItems));
            cloudPromises.push(syncResetKeyToCloud('canteen_raw_inventory_items_v2', zeroedItems, ts));
          }
        } catch {}
      }
      localStorage.setItem('canteen_raw_stock_logs_v2', JSON.stringify([]));
      cloudPromises.push(syncResetKeyToCloud('canteen_raw_stock_logs_v2', [], ts));
    }

    // 6. Canteen, Unit & Others Fund Records
    if (options.fundRecords) {
      const fundKeys = [
        'canteen_fund_transfers',
        'baf_unit_fund_inflows',
        'baf_unit_fund_expenses',
        'baf_unit_fund_transfers',
        'baf_others_fund_inflows',
        'baf_others_fund_expenses',
        'baf_others_fund_transfers',
      ];
      fundKeys.forEach((k) => {
        localStorage.setItem(k, JSON.stringify([]));
        cloudPromises.push(syncResetKeyToCloud(k, [], ts));
      });
    }

    await Promise.allSettled(cloudPromises);

    if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
      const scopes: Array<'canteen_data' | 'canteen_members'> = ['canteen_data'];
      if (touchedMembers) scopes.push('canteen_members');
      await publishSyncManifest(scopes, 'canteen_factory_reset').catch(() => {});
    }

    window.dispatchEvent(new Event('canteen_state_updated'));
    window.dispatchEvent(new Event('canteen_tx_updated'));
    window.dispatchEvent(new Event('canteen_expenses_updated'));
    window.dispatchEvent(new Event('canteen_members_updated'));
    window.dispatchEvent(new Event('canteen_daily_menu_updated'));
    window.dispatchEvent(new Event('canteen_pre_orders_updated'));
    window.dispatchEvent(new Event('canteen_raw_inventory_updated'));
    window.dispatchEvent(new Event('storage'));

    return true;
  } catch (err) {
    console.error('Error during selective factory reset:', err);
    return false;
  }
};

/**
 * Utility to reset all Canteen bills, transactions, expenses, and member dues to 0
 * while keeping Canteen Members, Menu Items, and Raw Inventory items intact.
 */
export const resetAllCanteenBillsAndExpenses = async (): Promise<boolean> => {
  return resetSelectedCanteenData({
    posTransactions: true,
    memberDueBalances: true,
    bazarExpenses: true,
    preOrdersAndMenu: true,
  });
};

export const autoCheckInitialCleanSlate = () => {
  const RESET_FLAG = 'canteen_clean_slate_v1_applied';
  if (!localStorage.getItem(RESET_FLAG)) {
    localStorage.setItem(RESET_FLAG, 'true');
    resetAllCanteenBillsAndExpenses();
  }
};
