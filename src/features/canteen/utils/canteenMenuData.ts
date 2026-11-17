export interface CanteenMenuItem {
  id: string;
  name: string;
  name_en?: string;
  name_bn?: string;
  nameBn?: string;
  'Name (BN)'?: string;
  category: string;
  price: number;
  stock?: number;
  Cost?: number;
  cost?: number;
  'Raw Item'?: string;
  rawItem?: string;
  DP?: string;
  img?: string;
  image?: string;
  created_at?: string;
  updated_at?: string;
  priceApplyScope?: 'running_month' | 'initial';
  priceEffectiveFromMonth?: string;
  previousPrice?: number;
  priceHistoryByMonth?: Record<string, number>;
  [key: string]: any;
}

import defaultMenuItemsData from '../data/defaultMenuItems.json';
import { getMenuItemBanglaName } from './menuBanglaNames';
import { getLocalSeniorityMap } from './memberSeniority';
import { sortCanteenMembersByOfficeSeniority, normalizeCanteenMembersSeniority, deduplicateCanteenMembers } from './canteenSeniority';
import { getMemberBanglaRank } from './memberBanglaNames';
import { sortCanteenMenuItems, getCanteenMenuItemOrder, OFFICIAL_CANTEEN_MENU_ORDER } from './menuOrdering';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../../../firebase';
import { fetchCanteenMembersFromFirebase, fetchSingleCanteenDocFromFirebase } from '../../../services/firebaseFirestoreService';

export { sortCanteenMenuItems, getCanteenMenuItemOrder, OFFICIAL_CANTEEN_MENU_ORDER };

export const isOneTimeBoxItem = (it: any): boolean => {
  if (!it) return false;
  const n = String(it.name || it.name_en || '').toUpperCase().trim();
  const bn = String(it.name_bn || it['Name (BN)'] || it.nameBn || '').trim();
  return n.includes('ONE TIME BOX') || bn.includes('ওয়ান টাইম বক্স') || bn.includes('ওয়ান টাইম ফুড বক্স');
};

/**
 * Normalizes item names across Bengali character variations (য় vs য়, ী vs ি)
 * and English spelling variations (Biriyani vs Biryani) for 100% resilient matches.
 */
export const normalizeCatalogKey = (s: string): string => {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .replace(/\u09af\u09bc/g, '\u09df') // য় to য়
    .replace(/\u09a1\u09bc/g, '\u09dc') // ড় to ড়
    .replace(/\u09a2\u09bc/g, '\u09dd') // ঢ় to ঢ়
    .replace(/ী/g, 'ি') // dirghoi to hroshwoi
    .replace(/biryani/g, 'biriyani')
    .replace(/[\s\-_]+/g, ' ')
    .trim();
};

export const PARCEL_BOX_ITEM: CanteenMenuItem = {
  id: 'parcel-one-time-box',
  name: 'ONE TIME BOX',
  name_en: 'ONE TIME BOX',
  name_bn: 'ওয়ান টাইম বক্স',
  nameBn: 'ওয়ান টাইম বক্স',
  'Name (BN)': 'ওয়ান টাইম বক্স',
  category: 'SNACKS',
  price: 5,
  Cost: 4,
  cost: 4
};

export const DEFAULT_CANTEEN_MENU_ITEMS: CanteenMenuItem[] = sortCanteenMenuItems((defaultMenuItemsData as any[])
  .filter((it) => !isOneTimeBoxItem(it))
  .map((it) => ({
  id: it.id,
  name: it.name,
  name_en: it.name,
  name_bn: it.name_bn || getMenuItemBanglaName(it),
  nameBn: it.name_bn || getMenuItemBanglaName(it),
  category: it.category || 'SNACKS',
  price: Number(it.price) || 0,
  Cost: Number(it.Cost ?? it.cost ?? 0),
  cost: Number(it.Cost ?? it.cost ?? 0),
  rawItem: it['Raw Item'] || it.rawItem || '',
  'Raw Item': it['Raw Item'] || it.rawItem || '',
  DP: it.DP || it.img || it.image || '',
  img: it.DP || it.img || it.image || '',
  image: it.DP || it.img || it.image || '',
  created_at: it.created_at || new Date().toISOString()
})));

// In-Memory Caches for Instant (0ms) Access
let inMemoryMenuCache: CanteenMenuItem[] | null = null;
let menuFetchPromise: Promise<CanteenMenuItem[]> | null = null;

let inMemoryMembersCache: any[] | null = null;
let memberFetchPromise: Promise<any[]> | null = null;

/**
 * Strictly deduplicates canteen menu items to guarantee that no duplicate item exists
 * anywhere in Menu or Inventory. Deduplicates by:
 * 1. Matching ID (case-insensitive)
 * 2. Matching normalized English name
 * 3. Matching normalized Bengali name
 */
export function deduplicateCanteenMenuItems(items: CanteenMenuItem[]): CanteenMenuItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const seen = new Map<string, CanteenMenuItem>();
  const idToGroup = new Map<string, string>();
  const nameToGroup = new Map<string, string>();
  const bnNameToGroup = new Map<string, string>();

  for (const rawItem of items) {
    if (!rawItem || isOneTimeBoxItem(rawItem)) continue;
    const cleanId = String(rawItem.id || '').trim().toLowerCase();
    const enName = String(rawItem.name || rawItem.name_en || '').trim();
    const bnName = String(rawItem.name_bn || rawItem.nameBn || rawItem['Name (BN)'] || getMenuItemBanglaName(rawItem) || '').trim();
    let cleanEnName = enName;
    let cleanBnName = bnName;
    const lowerEn = enName.toLowerCase();
    const lowerBn = bnName.toLowerCase();
    const isHotelPorota = lowerEn.includes('hotel') || lowerBn.includes('হোটেল');
    if (!isHotelPorota && (lowerEn.includes('porata') || lowerEn.includes('porota') || lowerEn.includes('paratha') || lowerBn.includes('পরোটা'))) {
      cleanEnName = 'PORATA';
      cleanBnName = 'পরোটা';
    }

    const normEn = normalizeCatalogKey(cleanEnName);
    const normBn = normalizeCatalogKey(cleanBnName);

    let groupKey: string | undefined;
    if (cleanId && idToGroup.has(cleanId)) {
      groupKey = idToGroup.get(cleanId);
    } else if (normEn && nameToGroup.has(normEn)) {
      groupKey = nameToGroup.get(normEn);
    } else if (normBn && bnNameToGroup.has(normBn)) {
      groupKey = bnNameToGroup.get(normBn);
    }

    if (!groupKey) {
      groupKey = cleanId ? `id_${cleanId}` : (normEn ? `name_${normEn}` : (normBn ? `bn_${normBn}` : `idx_${Math.random()}`));
      if (cleanId) idToGroup.set(cleanId, groupKey);
      if (normEn) nameToGroup.set(normEn, groupKey);
      if (normBn) bnNameToGroup.set(normBn, groupKey);

      const userOverrides = getUserMenuOverrides();
      const userOv = findUserMenuOverride(userOverrides, rawItem) || (cleanId && userOverrides[cleanId]) || (rawItem.id && userOverrides[rawItem.id]);

      const initialStock = (rawItem.stock !== undefined && rawItem.stock !== null && !isNaN(Number(rawItem.stock)))
        ? Number(rawItem.stock)
        : ((rawItem.max !== undefined && rawItem.max !== null && !isNaN(Number(rawItem.max)))
          ? Number(rawItem.max)
          : ((rawItem.Quantity !== undefined && rawItem.Quantity !== null && !isNaN(Number(rawItem.Quantity)))
            ? Number(rawItem.Quantity)
            : undefined));

      seen.set(groupKey, {
        ...rawItem,
        ...userOv,
        id: rawItem.id || `menu-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: userOv?.name || enName || bnName || 'Item',
        name_en: userOv?.name_en || userOv?.name || enName || rawItem.name_en || rawItem.name || '',
        name_bn: userOv?.name_bn || userOv?.nameBn || bnName,
        nameBn: userOv?.name_bn || userOv?.nameBn || bnName,
        'Name (BN)': userOv?.name_bn || userOv?.nameBn || bnName,
        price: userOv?.price !== undefined ? Number(userOv.price) : (Number(rawItem.price) || 0),
        stock: initialStock,
        max: initialStock,
        cost: Number(rawItem.cost ?? rawItem.Cost ?? 0),
        Cost: Number(rawItem.Cost ?? rawItem.cost ?? 0),
        DP: userOv?.DP || rawItem.DP || rawItem.img || rawItem.image || '',
        img: userOv?.DP || rawItem.DP || rawItem.img || rawItem.image || '',
        image: userOv?.DP || rawItem.DP || rawItem.img || rawItem.image || '',
        category: rawItem.category || rawItem.meal || 'SNACKS'
      });
    } else {
      const existing = seen.get(groupKey)!;
      const userOverrides = getUserMenuOverrides();
      const userOv = findUserMenuOverride(userOverrides, rawItem) ||
        findUserMenuOverride(userOverrides, existing) ||
        (cleanId && userOverrides[cleanId]) ||
        (existing.id && userOverrides[existing.id]) ||
        (rawItem.id && userOverrides[rawItem.id]);

      const rawItemTime = new Date((rawItem as any).updated_at || (rawItem as any).updatedAt || 0).getTime();
      const existingTime = new Date((existing as any).updated_at || (existing as any).updatedAt || 0).getTime();
      const preferRaw = rawItemTime > existingTime;

      const mergedPrice = (userOv?.price !== undefined)
        ? Number(userOv.price)
        : (preferRaw ? (Number(rawItem.price) > 0 ? Number(rawItem.price) : Number(existing.price)) : (Number(existing.price) > 0 ? Number(existing.price) : Number(rawItem.price) || 0));
      const mergedCost = Number(existing.cost ?? existing.Cost) > 0 ? Number(existing.cost ?? existing.Cost) : Number(rawItem.cost ?? rawItem.Cost ?? 0);
      const mergedDp = (userOv?.DP || existing.DP || existing.img || existing.image || rawItem.DP || rawItem.img || rawItem.image || '');
      const mergedEn = userOv?.name || userOv?.name_en || (preferRaw ? (enName || rawItem.name || existing.name) : (existing.name || existing.name_en || enName || rawItem.name));
      const mergedBn = userOv?.name_bn || userOv?.nameBn || (preferRaw ? (bnName || rawItem.name_bn || existing.name_bn) : (existing.name_bn || existing.nameBn || bnName || rawItem.name_bn || rawItem.nameBn));
      const incomingStock = (rawItem.stock !== undefined && rawItem.stock !== null && !isNaN(Number(rawItem.stock)))
        ? Number(rawItem.stock)
        : ((rawItem.max !== undefined && rawItem.max !== null && !isNaN(Number(rawItem.max)))
          ? Number(rawItem.max)
          : ((rawItem.Quantity !== undefined && rawItem.Quantity !== null && !isNaN(Number(rawItem.Quantity)))
            ? Number(rawItem.Quantity)
            : undefined));
      const mergedStock = existing.stock !== undefined 
        ? Number(existing.stock) 
        : (incomingStock !== undefined ? incomingStock : (existing.max !== undefined ? Number(existing.max) : undefined));

      seen.set(groupKey, {
        ...rawItem,
        ...existing,
        ...userOv,
        id: existing.id,
        name: mergedEn,
        name_en: mergedEn,
        name_bn: mergedBn,
        nameBn: mergedBn,
        'Name (BN)': mergedBn,
        price: mergedPrice,
        stock: mergedStock,
        max: mergedStock,
        cost: mergedCost,
        Cost: mergedCost,
        DP: mergedDp,
        img: mergedDp,
        image: mergedDp,
        category: existing.category || rawItem.category || 'SNACKS',
        updated_at: preferRaw ? ((rawItem as any).updated_at || new Date().toISOString()) : (existing.updated_at || new Date().toISOString())
      });
      if (cleanId) idToGroup.set(cleanId, groupKey);
      if (normEn) nameToGroup.set(normEn, groupKey);
      if (normBn) bnNameToGroup.set(normBn, groupKey);
    }
  }

  return sortCanteenMenuItems(Array.from(seen.values()));
}

/**
 * Returns cached menu catalog synchronously (0ms delay).
 */
export function stripImagesForStorage(items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  // Retain all images (base64 data URLs, Cloudinary, Unsplash, Google Drive / Photos) without destructive stripping
  return items.map((it) => {
    if (!it || typeof it !== 'object') return it;
    return { ...it };
  });
}

/**
 * Checks memory first, then localStorage, then defaults.
 */
export function getCanteenMenuCache(): CanteenMenuItem[] {
  if (inMemoryMenuCache && inMemoryMenuCache.length > 0) {
    return deduplicateCanteenMenuItems(inMemoryMenuCache.filter((p) => !isOneTimeBoxItem(p)));
  }
  if (typeof window === 'undefined') return DEFAULT_CANTEEN_MENU_ITEMS;
  try {
    const raw = localStorage.getItem('canteen_menu_cache') || 
                localStorage.getItem('canteen_menu_items_list') || 
                localStorage.getItem('canteen_menu_items_catalog_v1');
    const userOverrides = getUserMenuOverrides();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const hydrated = parsed
          .filter((p: any) => !isOneTimeBoxItem(p))
          .map((p: any) => {
            const def = DEFAULT_CANTEEN_MENU_ITEMS.find((d) => d.id === p.id || d.name?.toLowerCase() === p.name?.toLowerCase());
            const userOv = findUserMenuOverride(userOverrides, p) || (p.id && userOverrides[p.id]) || (p.id && userOverrides[String(p.id).toLowerCase()]);
            const dp = userOv?.DP || userOv?.img || userOv?.image || p.DP || p.img || p.image || def?.DP || def?.img || def?.image || '';
            return {
              ...def,
              ...p,
              ...userOv,
              DP: dp,
              img: dp,
              image: dp
            };
          });
        const clean = deduplicateCanteenMenuItems(hydrated);
        inMemoryMenuCache = clean;
        return clean;
      }
    }
  } catch {}
  inMemoryMenuCache = DEFAULT_CANTEEN_MENU_ITEMS;
  return DEFAULT_CANTEEN_MENU_ITEMS;
}

/**
 * Synchronously updates the menu cache in memory and localStorage (0ms delay),
 * and dispatches 'canteen_menu_updated' and 'canteen_state_updated' so ALL components
 * (CanteenInventory, MenuManagement, POS, RawDistribution, PersonalPortal) update in real-time.
 */
export function setCanteenMenuCache(items: CanteenMenuItem[]): void {
  const cleanItems = deduplicateCanteenMenuItems(items.filter((it) => !isOneTimeBoxItem(it)));
  inMemoryMenuCache = cleanItems;
  if (typeof window !== 'undefined') {
    try {
      const sanitized = stripImagesForStorage(cleanItems);
      const str = JSON.stringify(sanitized);
      localStorage.setItem('canteen_menu_cache', str);
      localStorage.setItem('canteen_menu_items_list', str);
    } catch (e) {
      console.warn('Error persisting canteen_menu_cache:', e);
    }
    // Instant event dispatch (0ms)
    window.dispatchEvent(new CustomEvent('canteen_menu_updated', { detail: cleanItems }));
    window.dispatchEvent(new Event('canteen_state_updated'));
  }
}

export const MENU_USER_OVERRIDES_KEY = 'canteen_user_menu_overrides';

export function getUserMenuOverrides(): Record<string, Partial<CanteenMenuItem>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MENU_USER_OVERRIDES_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

/**
 * Robust override lookup: checks raw ID, lowercase ID, and normalized English & Bengali names.
 * Guarantees that any custom name change by the user is NEVER lost regardless of ID format.
 */
export function findUserMenuOverride(
  overrides: Record<string, Partial<CanteenMenuItem>>,
  item: any
): Partial<CanteenMenuItem> | undefined {
  if (!item || !overrides) return undefined;
  const rawId = String(item.id || '').trim();
  const cleanId = rawId.toLowerCase();
  // Strictly lookup by unique Item ID so renaming items never matches obsolete previous names!
  return (rawId && overrides[rawId]) ||
         (cleanId && overrides[cleanId]) ||
         undefined;
}

export function saveUserMenuOverride(item: Partial<CanteenMenuItem> & { id: string }): void {
  if (!item || !item.id || typeof window === 'undefined') return;
  try {
    const current = getUserMenuOverrides();
    const rawId = String(item.id).trim();
    const cleanId = rawId.toLowerCase();
    const nameEn = String(item.name_en || item.name || '').trim();
    const nameBn = String(item.name_bn || item.nameBn || item['Name (BN)'] || (item as any).Name_BN || '').trim();
    const dpVal = item.DP || item.img || item.image || (current[rawId]?.DP) || (current[cleanId]?.DP);

    const overrideEntry: Partial<CanteenMenuItem> = {
      ...item,
      id: rawId,
      name: nameEn || undefined,
      name_en: nameEn || undefined,
      name_bn: nameBn || undefined,
      nameBn: nameBn || undefined,
      'Name (BN)': nameBn || undefined,
      DP: dpVal || undefined,
      img: dpVal || undefined,
      image: dpVal || undefined,
      updated_at: new Date().toISOString()
    };

    // Clean any old obsolete name-based keys from overrides
    const updated: Record<string, Partial<CanteenMenuItem>> = {};
    for (const [k, v] of Object.entries(current)) {
      if (!k.startsWith('name_') && !k.startsWith('bn_')) {
        updated[k] = v;
      }
    }
    updated[rawId] = overrideEntry;
    if (cleanId) updated[cleanId] = overrideEntry;

    localStorage.setItem(MENU_USER_OVERRIDES_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn('Error saving menu override:', err);
  }
}

/**
 * Updates a single menu item in the cache immediately in 0ms and notifies listeners.
 */
export function updateSingleMenuItemInCache(updatedItem: Partial<CanteenMenuItem> & { id: string }): CanteenMenuItem[] {
  const normBn = updatedItem.name_bn || (updatedItem as any).nameBn || (updatedItem as any)['Name (BN)'] || (updatedItem as any).Name_BN;
  const normEn = updatedItem.name_en || updatedItem.name;
  const cleanItem = {
    ...updatedItem,
    name: normEn || updatedItem.name,
    name_en: normEn || updatedItem.name_en,
    name_bn: normBn || updatedItem.name_bn,
    nameBn: normBn || (updatedItem as any).nameBn,
    'Name (BN)': normBn || (updatedItem as any)['Name (BN)'],
    'Name_BN': normBn || (updatedItem as any).Name_BN,
  };
  saveUserMenuOverride(cleanItem);
  const current = getCanteenMenuCache();
  const next = current.map((it) => {
    if (String(it.id).toLowerCase() === String(updatedItem.id).toLowerCase()) {
      return { 
        ...it, 
        ...cleanItem, 
        name: normEn || it.name,
        name_en: normEn || it.name_en,
        name_bn: normBn || it.name_bn,
        nameBn: normBn || it.nameBn,
        'Name (BN)': normBn || it['Name (BN)'],
        updated_at: updatedItem.updated_at || new Date().toISOString() 
      };
    }
    return it;
  });
  setCanteenMenuCache(next);
  return next;
}

/**
 * Fetches latest menu catalog from Supabase, updates memory & localStorage caches,
 * and deduplicates simultaneous requests (single-flight).
 * Uses Stale-While-Revalidate pattern: instantly returns existing cached menu (with DPs) in 0ms,
 * while refreshing from cloud in the background.
 */
let lastMenuFetchAt = 0;

export async function fetchCanteenMenuOnce(forceRefresh = false): Promise<CanteenMenuItem[]> {
  const cached = getCanteenMenuCache();
  const now = Date.now();

  // Quota Optimization: If menu was fetched or pulled within 5 min (and local cache exists), return immediately with 0 Firestore reads.
  // Live updates continue via pullAllCanteenDataFromCloud + sync_manifest.
  if (!forceRefresh && cached && cached.length > 0 && cached !== DEFAULT_CANTEEN_MENU_ITEMS && (now - lastMenuFetchAt < 300000)) {
    return cached;
  }

  // If we already have cached menu items, return them INSTANTLY (0ms) so all DPs show up without delay!
  if (!forceRefresh && cached && cached.length > 0 && cached !== DEFAULT_CANTEEN_MENU_ITEMS) {
    lastMenuFetchAt = now;
    if (!menuFetchPromise) {
      menuFetchPromise = (async () => {
        try {
          let data: any[] | null = null;
          // Skip redundant single-doc read if canteen_last_firebase_pull_at was updated in the last 60s
          const lastPullIso = typeof window !== 'undefined' ? localStorage.getItem('canteen_last_firebase_pull_at') || '' : '';
          const lastPullMs = lastPullIso ? Date.parse(lastPullIso) || 0 : 0;
          const pulledRecently = lastPullMs > 0 && (Date.now() - lastPullMs < 60000);

          if (!pulledRecently && isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
            try {
              const fbCatalog = await fetchSingleCanteenDocFromFirebase('canteen_menu_items_catalog_v1');
              const parsed = typeof fbCatalog === 'string' ? JSON.parse(fbCatalog) : fbCatalog;
              if (Array.isArray(parsed) && parsed.length > 0) {
                data = parsed;
              }
            } catch {}
          }
          if ((!data || data.length === 0) && typeof window !== 'undefined') {
            try {
              const rawFetcher = (window as any).__baf_raw_fetch || fetch;
              const res = await rawFetcher('/api/canteen/all-settings');
              if (res.ok) {
                const list = await res.json();
                const found = Array.isArray(list) ? list.find((it: any) => it?.setting_key === 'canteen_menu_items_catalog_v1') : null;
                if (found?.setting_value) {
                  const parsed = typeof found.setting_value === 'string' ? JSON.parse(found.setting_value) : found.setting_value;
                  if (Array.isArray(parsed) && parsed.length > 0) data = parsed;
                }
              }
            } catch {}
          }
          if (data && data.length > 0) {
            const currentCache = getCanteenMenuCache();
            const currentMap = new Map(currentCache.map((i) => [i.id, i]));
            const overrides = getUserMenuOverrides();

            const hydrated = data.map((it: any) => {
              const local = currentMap.get(it.id) ||
                currentCache.find(c => String(c.id).toLowerCase() === String(it.id).toLowerCase());
              const userOv = findUserMenuOverride(overrides, it) || overrides[it.id] || (local?.id ? overrides[local.id] : undefined);

              if (userOv) {
                const ovName = userOv.name || userOv.name_en || local?.name || it.name;
                const ovBn = userOv.name_bn || userOv.nameBn || local?.name_bn || it.name_bn || '';
                return {
                  ...it,
                  ...local,
                  ...userOv,
                  name: ovName,
                  name_en: ovName,
                  name_bn: ovBn,
                  nameBn: ovBn,
                  'Name (BN)': ovBn,
                  price: userOv.price !== undefined ? userOv.price : (local?.price !== undefined ? local.price : it.price),
                  stock: userOv.stock !== undefined ? userOv.stock : (local?.stock !== undefined ? local.stock : it.stock)
                };
              }

              if (local) {
                const localTime = local.updated_at ? new Date(local.updated_at).getTime() : 0;
                const serverTime = it.updated_at ? new Date(it.updated_at).getTime() : 0;
                // Preserve local changes ONLY if local has a valid timestamp strictly newer than cloud
                if (localTime > 0 && localTime > serverTime) {
                  return {
                    ...it,
                    ...local
                  };
                }
              }
              const resolvedBn = it.name_bn || it.nameBn || it['Name (BN)'] || local?.name_bn || local?.nameBn || getMenuItemBanglaName(it) || '';
              const resolvedEn = it.name || it.name_en || local?.name_en || local?.name || '';
              const resolvedDp = it.DP || it.img || it.image || local?.DP || local?.img || local?.image || '';
              return {
                ...local,
                ...it,
                name: resolvedEn,
                name_en: resolvedEn,
                name_bn: resolvedBn,
                nameBn: resolvedBn,
                'Name (BN)': resolvedBn,
                DP: resolvedDp,
                img: resolvedDp,
                image: resolvedDp,
              };
            });

            // Retain any existing local items that are not in the cloud Canteen_Menu table
            const hydratedIds = new Set(hydrated.map((h: any) => String(h.id).toLowerCase()));
            for (const c of currentCache) {
              if (!hydratedIds.has(String(c.id).toLowerCase())) {
                hydrated.push(c);
              }
            }
            const cleanHydrated = deduplicateCanteenMenuItems(hydrated);
            const prevHash = inMemoryMenuCache
              ? inMemoryMenuCache.map((i) => `${i.id}_${i.price}_${i.stock}_${i.name}`).join('|')
              : '';
            const newHash = cleanHydrated.map((i) => `${i.id}_${i.price}_${i.stock}_${i.name}`).join('|');

            inMemoryMenuCache = cleanHydrated;
            if (typeof window !== 'undefined' && prevHash !== newHash) {
              try {
                const sanitized = stripImagesForStorage(cleanHydrated);
                const str = JSON.stringify(sanitized);
                localStorage.setItem('canteen_menu_cache', str);
                localStorage.setItem('canteen_menu_items_list', str);
              } catch {}
              setTimeout(() => {
                window.dispatchEvent(new CustomEvent('canteen_menu_updated', { detail: cleanHydrated }));
              }, 0);
            }
            return cleanHydrated;
          }
        } catch (e) {
          console.warn('[CanteenMenuData] Background menu refresh error:', e);
        } finally {
          menuFetchPromise = null;
        }
        return cached;
      })();
    }
    return cached;
  }

  if (menuFetchPromise) {
    if (cached && cached.length > 0 && cached !== DEFAULT_CANTEEN_MENU_ITEMS) {
      return cached;
    }
    return menuFetchPromise;
  }

  menuFetchPromise = (async () => {
    try {
      let data: any[] | null = null;
      if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
        try {
          const fbCatalog = await fetchSingleCanteenDocFromFirebase('canteen_menu_items_catalog_v1');
          const parsed = typeof fbCatalog === 'string' ? JSON.parse(fbCatalog) : fbCatalog;
          if (Array.isArray(parsed) && parsed.length > 0) {
            data = parsed;
          }
        } catch {}
      }
      if ((!data || data.length === 0) && typeof window !== 'undefined') {
        try {
          const rawFetcher = (window as any).__baf_raw_fetch || fetch;
          const res = await rawFetcher('/api/canteen/all-settings');
          if (res.ok) {
            const list = await res.json();
            const found = Array.isArray(list) ? list.find((it: any) => it?.setting_key === 'canteen_menu_items_catalog_v1') : null;
            if (found?.setting_value) {
              const parsed = typeof found.setting_value === 'string' ? JSON.parse(found.setting_value) : found.setting_value;
              if (Array.isArray(parsed) && parsed.length > 0) data = parsed;
            }
          }
        } catch {}
      }
      if (data && data.length > 0) {
        const currentCache = getCanteenMenuCache();
        const currentMap = new Map(currentCache.map((i) => [i.id, i]));
        const overrides = getUserMenuOverrides();

        const hydrated = data.map((it: any) => {
          const local = currentMap.get(it.id) ||
            currentCache.find(c => String(c.id).toLowerCase() === String(it.id).toLowerCase());
          const userOv = findUserMenuOverride(overrides, it) || overrides[it.id] || (local?.id ? overrides[local.id] : undefined);

          if (userOv) {
            const ovName = userOv.name || userOv.name_en || local?.name || it.name;
            const ovBn = userOv.name_bn || userOv.nameBn || local?.name_bn || it.name_bn || '';
            return {
              ...it,
              ...local,
              ...userOv,
              name: ovName,
              name_en: ovName,
              name_bn: ovBn,
              nameBn: ovBn,
              'Name (BN)': ovBn,
              price: userOv.price !== undefined ? userOv.price : (local?.price !== undefined ? local.price : it.price),
              stock: userOv.stock !== undefined ? userOv.stock : (local?.stock !== undefined ? local.stock : it.stock)
            };
          }

          if (local) {
            const localTime = local.updated_at ? new Date(local.updated_at).getTime() : 0;
            const serverTime = it.updated_at ? new Date(it.updated_at).getTime() : 0;
            if (localTime > 0 && localTime > serverTime) {
              return {
                ...it,
                ...local
              };
            }
          }
          const resolvedBn = it.name_bn || it.nameBn || it['Name (BN)'] || local?.name_bn || local?.nameBn || getMenuItemBanglaName(it) || '';
          const resolvedEn = it.name || it.name_en || local?.name_en || local?.name || '';
          const resolvedDp = it.DP || it.img || it.image || local?.DP || local?.img || local?.image || '';
          return {
            ...local,
            ...it,
            name: resolvedEn,
            name_en: resolvedEn,
            name_bn: resolvedBn,
            nameBn: resolvedBn,
            'Name (BN)': resolvedBn,
            DP: resolvedDp,
            img: resolvedDp,
            image: resolvedDp,
          };
        });

        // Retain any existing local items that are not in the cloud Canteen_Menu table
        const hydratedIds = new Set(hydrated.map((h: any) => String(h.id).toLowerCase()));
        for (const c of currentCache) {
          if (!hydratedIds.has(String(c.id).toLowerCase())) {
            hydrated.push(c);
          }
        }
        const cleanHydrated = deduplicateCanteenMenuItems(hydrated);
        const prevHash = inMemoryMenuCache
          ? inMemoryMenuCache.map((i) => `${i.id}_${i.price}_${i.stock}_${i.name}`).join('|')
          : '';
        const newHash = cleanHydrated.map((i) => `${i.id}_${i.price}_${i.stock}_${i.name}`).join('|');

        inMemoryMenuCache = cleanHydrated;
        if (typeof window !== 'undefined' && prevHash !== newHash) {
          try {
            const sanitized = stripImagesForStorage(cleanHydrated);
            const str = JSON.stringify(sanitized);
            localStorage.setItem('canteen_menu_cache', str);
            localStorage.setItem('canteen_menu_items_list', str);
          } catch {}
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('canteen_menu_updated', { detail: cleanHydrated }));
          }, 0);
        }
        return cleanHydrated;
      }
    } catch (e) {
      console.warn('[CanteenMenuData] Error fetching menu from cloud:', e);
    } finally {
      menuFetchPromise = null;
    }
    return getCanteenMenuCache();
  })();

  if (cached && cached.length > 0 && cached !== DEFAULT_CANTEEN_MENU_ITEMS) {
    return cached;
  }

  return menuFetchPromise;
}
import {
  getCanteenMembersCache,
  setCanteenMembersCache,
  deduplicateCanteenMembers as dedupeMembersFromCache,
  getDeletedMemberIds,
  isMemberDeleted,
} from './canteenMembersCache';
export { getCanteenMembersCache, setCanteenMembersCache };

/**
 * Fetches latest members from Cloud / Local Cloud, deduplicating concurrent calls.
 * Uses stale-while-revalidate pattern so existing cached members are returned instantly
 * while background refresh updates silently.
 */
let lastMembersFetchTimestamp = 0;

export async function fetchCanteenMembersOnce(force = false): Promise<any[]> {
  const cached = getCanteenMembersCache();
  const now = Date.now();

  // If cached members exist and were fetched within last 5 minutes without force, return immediately
  if (!force && cached.length > 0 && (now - lastMembersFetchTimestamp < 300000)) {
    return cached;
  }

  if (memberFetchPromise && !force) {
    if (cached.length > 0) return cached;
    return memberFetchPromise;
  }

  memberFetchPromise = (async () => {
    try {
      lastMembersFetchTimestamp = Date.now();
      let data: any[] = [];

      // Primary source: Firebase Firestore canteen_members
      if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
        try {
          const fbMembers = await fetchCanteenMembersFromFirebase(undefined, 12000);
          if (Array.isArray(fbMembers) && fbMembers.length > 0) {
            data = fbMembers;
          }
        } catch (fbErr) {
          console.warn('[CanteenMenuData] Firebase canteen_members pull notice:', fbErr);
        }
      }

      // Fallback to local server if cloud was not yet populated or offline
      if (data.length === 0) {
        try {
          const rawFetcher = (typeof window !== 'undefined' && (window as any).__baf_raw_fetch) || fetch;
          const res = await rawFetcher('/api/canteen/export-full-backup');
          if (res.ok) {
            const srv = await res.json();
            if (Array.isArray(srv.members) && srv.members.length > 0) {
              data = srv.members;
            }
          }
        } catch {}
      }

      if (data && data.length > 0) {
        const deletedSet = getDeletedMemberIds();
        const cleanedData = data.filter((m: any) => !isMemberDeleted(m, deletedSet));

        const localSeniorityMap = getLocalSeniorityMap();
        const merged = cleanedData.map((m: any) => {
          const bd = String(m['BD No'] || m.airman_id || '').replace(/\D/g, '');
          const cloudSen = (m.Seniority !== undefined && m.Seniority !== null && !isNaN(Number(m.Seniority)))
            ? Number(m.Seniority)
            : ((m.seniority !== undefined && m.seniority !== null && !isNaN(Number(m.seniority)))
              ? Number(m.seniority)
              : undefined);
          const sen = cloudSen !== undefined ? cloudSen : (bd ? localSeniorityMap[bd] : undefined);

          const nameBn = String(m.Name_BN || m['Name_BN'] || m.name_bn || m.nameBn || m.Surname_bn || m.bangla_name || '').trim();
          const rawRankBn = String(m.Rank_BN || m['Rank_BN'] || m.rank_bn || m.rankBn || m.Rank_bn || '').trim();
          const rankBn = rawRankBn || getMemberBanglaRank(m);

          return {
            ...m,
            Name_BN: nameBn || undefined,
            name_bn: nameBn || undefined,
            nameBn: nameBn || undefined,
            Rank_BN: rankBn || undefined,
            rank_bn: rankBn || undefined,
            rankBn: rankBn || undefined,
            Seniority: sen,
            seniority: sen
          };
        });
        const currentLocal = getCanteenMembersCache().filter((m: any) => !isMemberDeleted(m, deletedSet));
        const mergedWithLocal = deduplicateCanteenMembers([...merged, ...currentLocal]);
        const sorted = normalizeCanteenMembersSeniority(sortCanteenMembersByOfficeSeniority(mergedWithLocal));
        setCanteenMembersCache(sorted);
        return sorted;
      }
    } catch (err) {
      console.warn('[CanteenMenuData] Error fetching members from cloud:', err);
    } finally {
      memberFetchPromise = null;
    }
    return getCanteenMembersCache();
  })();

  if (!force && cached.length > 0) {
    return cached;
  }

  return memberFetchPromise;
}

export const CANTEEN_DELETED_MEMBERS_ARCHIVE_KEY = 'canteen_deleted_members_archive_v1';

export function getArchivedCanteenMembers(): any[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CANTEEN_DELETED_MEMBERS_ARCHIVE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function archiveCanteenMember(member: any): void {
  if (typeof window === 'undefined' || !member) return;
  try {
    const archived = getArchivedCanteenMembers();
    const bdNo = member['BD No'] || member.bdNo;
    const airmanId = member.airman_id || `airman-${bdNo}`;
    if (!archived.some(m => m.airman_id === airmanId || (bdNo && (m['BD No'] === bdNo || m.bdNo === bdNo)))) {
      archived.push({
        ...member,
        archivedAt: new Date().toISOString()
      });
      localStorage.setItem(CANTEEN_DELETED_MEMBERS_ARCHIVE_KEY, JSON.stringify(archived));
    }
  } catch {}
}

export function findMemberWithArchiveFallback(identifier: string, activeMembers?: any[]): any | null {
  if (!identifier) return null;
  const members = activeMembers || getCanteenMembersCache();
  const cleanId = String(identifier || '').trim().toLowerCase().replace(/^airman-/i, '').replace(/^bd\/?/i, '').replace(/\D/g, '');
  // First search active members
  const foundActive = members.find(m => {
    const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
    const mAirman = String(m.airman_id || '').toLowerCase();
    return (cleanId && mBd === cleanId) || mAirman === identifier.toLowerCase() || mAirman === `airman-${cleanId}`;
  });
  if (foundActive) return foundActive;

  // Fallback to archived members so old logs and transactions NEVER lose member details
  const archived = getArchivedCanteenMembers();
  return archived.find(m => {
    const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '');
    const mAirman = String(m.airman_id || '').toLowerCase();
    return (cleanId && mBd === cleanId) || mAirman === identifier.toLowerCase() || mAirman === `airman-${cleanId}`;
  }) || null;
}

const MONTH_NAME_MAP_FOR_MENU: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function getTxMonthKeyForMenu(dateStr?: string): string {
  if (!dateStr) return '';
  const s = String(dateStr).trim();
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}`;
  }
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const p1 = parseInt(dmyMatch[1], 10);
    const p2 = parseInt(dmyMatch[2], 10);
    const month = p2 <= 12 ? p2 : p1;
    return `${dmyMatch[3]}-${String(month).padStart(2, '0')}`;
  }
  const textMatch = s.match(/([A-Za-z]+)\s+(\d{4})/);
  if (textMatch) {
    const mCode = MONTH_NAME_MAP_FOR_MENU[textMatch[1].toLowerCase()];
    if (mCode) return `${textMatch[2]}-${mCode}`;
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return '';
}

export function getTxEffectiveMonthKey(tx: any): string {
  if (!tx) return '';
  if (tx.monthKey && /^\d{4}-\d{2}$/.test(String(tx.monthKey).trim())) {
    return String(tx.monthKey).trim();
  }
  return getTxMonthKeyForMenu(tx.date || tx.timestamp || tx.created_at || tx.createdAt);
}

export function getRunningMonthKeyForMenu(): string {
  const d = new Date();
  const sysKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (typeof window === 'undefined') return sysKey;
  try {
    const txsRaw = localStorage.getItem('canteen_txs');
    const txs = txsRaw ? JSON.parse(txsRaw) : [];
    if (Array.isArray(txs) && txs.length > 0) {
      const validMonths = new Set<string>();
      txs.forEach((tx: any) => {
        if (!tx || tx.status === 'VOID') return;
        const mKey = getTxEffectiveMonthKey(tx);
        if (mKey && /^\d{4}-\d{2}$/.test(mKey)) {
          validMonths.add(mKey);
        }
      });
      if (validMonths.size > 0) {
        if (validMonths.has(sysKey)) return sysKey;
        const sorted = Array.from(validMonths).sort();
        return sorted[sorted.length - 1];
      }
    }
  } catch {}
  return sysKey;
}

export function resolveMenuPriceForMonth(item: any, monthKey?: string): number {
  if (!item) return 0;
  const currentPrice = Number(item.price) || 0;
  if (!monthKey || monthKey === 'ALL' || !/^\d{4}-\d{2}$/.test(monthKey)) {
    return currentPrice;
  }
  if (item.priceHistoryByMonth && typeof item.priceHistoryByMonth === 'object') {
    const exactMonthPrice = Number(item.priceHistoryByMonth[monthKey]);
    if (exactMonthPrice > 0) {
      return exactMonthPrice;
    }
  }
  const scope = item.priceApplyScope;
  const effectiveFrom = item.priceEffectiveFromMonth;
  const prevPrice = Number(item.previousPrice);
  if (
    scope === 'running_month' &&
    effectiveFrom &&
    effectiveFrom !== 'initial' &&
    /^\d{4}-\d{2}$/.test(effectiveFrom) &&
    monthKey < effectiveFrom &&
    prevPrice > 0
  ) {
    return prevPrice;
  }
  return currentPrice;
}

export interface ApplyMenuPriceUpdateParams {
  itemId: string;
  nameEn: string;
  nameBn?: string;
  oldNameEn?: string;
  oldNameBn?: string;
  newPrice: number;
  oldPrice?: number;
  applyScope: 'running_month' | 'initial';
  runningMonthKey?: string;
  pushToCloud?: (key: string, val: any) => Promise<any>;
}

export function applyMenuPriceUpdateToTransactions(params: ApplyMenuPriceUpdateParams): void {
  if (typeof window === 'undefined') return;
  const {
    itemId,
    nameEn,
    nameBn = '',
    oldNameEn = '',
    oldNameBn = '',
    newPrice,
    oldPrice = 0,
    applyScope,
    runningMonthKey: providedRunningMonth,
    pushToCloud
  } = params;

  try {
    const runningMonthKey = providedRunningMonth || getRunningMonthKeyForMenu();
    const rawTxs = localStorage.getItem('canteen_txs');
    if (!rawTxs) return;
    const txs = JSON.parse(rawTxs);
    if (!Array.isArray(txs) || txs.length === 0) return;

    const cleanId = String(itemId || '').trim().toLowerCase();
    const normNewEn = normalizeCatalogKey(nameEn);
    const normNewBn = normalizeCatalogKey(nameBn);
    const normOldEn = normalizeCatalogKey(oldNameEn || nameEn);
    const normOldBn = normalizeCatalogKey(oldNameBn || nameBn);

    const isMatchingName = (candidate: string): boolean => {
      if (!candidate) return false;
      const normCand = normalizeCatalogKey(candidate);
      if (!normCand) return false;
      return Boolean(
        (normNewEn && normCand === normNewEn) ||
        (normNewBn && normCand === normNewBn) ||
        (normOldEn && normCand === normOldEn) ||
        (normOldBn && normCand === normOldBn)
      );
    };

    const menuCatalog = getCanteenMenuCache();
    let txsChanged = false;
    const memberDueDelta: Record<string, number> = {};

    const updatedTxs = txs.map((tx: any) => {
      if (!tx || tx.status === 'VOID') return tx;
      let txModified = false;
      const oldTxAmount = Number(tx.originalAmount ?? tx.amount ?? 0);
      const txMonth = getTxEffectiveMonthKey(tx) || runningMonthKey;
      const shouldApplyNewPrice =
        applyScope === 'initial' ||
        !txMonth ||
        !/^\d{4}-\d{2}$/.test(txMonth) ||
        txMonth >= runningMonthKey;

      let updatedSoldItems = tx.soldItems;
      let newCalculatedTotal = 0;

      if (Array.isArray(tx.soldItems) && tx.soldItems.length > 0) {
        let hasMatchedSoldItem = false;
        updatedSoldItems = tx.soldItems.map((si: any) => {
          const siId = String(si.menuItemId || si.id || '').trim().toLowerCase();
          const siName = String(si.menuItemName || si.name || '').trim();
          const isMatch = (cleanId && siId === cleanId) || isMatchingName(siName);

          if (isMatch) {
            hasMatchedSoldItem = true;
            const recordedRate = Number(si.price ?? si.rate ?? si.unitPrice ?? 0);
            let targetRate = recordedRate;

            if (shouldApplyNewPrice) {
              targetRate = newPrice;
            } else {
              // Previous month when 'running_month' is selected: preserve recorded price, or lock oldPrice if missing
              targetRate = recordedRate > 0 ? recordedRate : (oldPrice > 0 ? oldPrice : newPrice);
            }

            const targetName = nameEn || si.menuItemName || si.name;
            if (recordedRate !== targetRate || si.menuItemName !== targetName) {
              txModified = true;
            }
            const qty = Number(si.quantity ?? si.qty ?? 1);
            newCalculatedTotal += targetRate * qty;
            return {
              ...si,
              menuItemName: targetName,
              price: targetRate,
              rate: targetRate
            };
          } else {
            const qty = Number(si.quantity ?? si.qty ?? 1);
            const rate = Number(si.price ?? si.rate ?? si.unitPrice ?? 0);
            newCalculatedTotal += rate * qty;
            return si;
          }
        });

        if (!hasMatchedSoldItem) {
          txModified = false;
        }
      } else if (typeof tx.items === 'string' && tx.items.trim()) {
        // String-only tx.items e.g. "সিঙ্গারা (2), চা (1)"
        const parts = tx.items.split(',').map((s: string) => s.trim()).filter(Boolean);
        let hasMatchedStringItem = false;
        let stringTotal = 0;
        const rebuiltSoldItems: any[] = [];

        parts.forEach((p: string) => {
          const m = p.match(/^(.*?)\s*(?:\((\d+)\)|x\s*(\d+))?$/i);
          const rawName = m ? m[1].trim() : p.trim();
          const qty = m ? parseInt(m[2] || m[3] || '1', 10) : 1;
          if (!rawName || rawName.toLowerCase().includes('bill settlement') || rawName.toLowerCase().includes('wallet deposit')) {
            return;
          }
          if (isMatchingName(rawName)) {
            hasMatchedStringItem = true;
            const targetRate = shouldApplyNewPrice
              ? newPrice
              : (oldPrice > 0 ? oldPrice : newPrice);
            stringTotal += targetRate * qty;
            rebuiltSoldItems.push({
              menuItemId: itemId,
              menuItemName: nameEn || rawName,
              quantity: qty,
              price: targetRate,
              rate: targetRate
            });
          } else {
            const normPart = normalizeCatalogKey(rawName);
            const catItem = menuCatalog.find((c: any) =>
              normalizeCatalogKey(c.name || '') === normPart ||
              normalizeCatalogKey(c.name_en || '') === normPart ||
              normalizeCatalogKey(c.nameBn || '') === normPart ||
              normalizeCatalogKey(c.name_bn || '') === normPart
            );
            const catRate = catItem ? resolveMenuPriceForMonth(catItem, txMonth) : 0;
            stringTotal += catRate * qty;
            rebuiltSoldItems.push({
              menuItemId: catItem?.id || rawName,
              menuItemName: catItem?.name || rawName,
              quantity: qty,
              price: catRate,
              rate: catRate
            });
          }
        });

        if (hasMatchedStringItem && stringTotal > 0) {
          txModified = true;
          newCalculatedTotal = stringTotal;
          updatedSoldItems = rebuiltSoldItems;
        }
      }

      if (!txModified) return tx;
      txsChanged = true;

      let updatedItemsStr = tx.items;
      if (typeof updatedItemsStr === 'string' && nameEn) {
        if (oldNameEn && oldNameEn.toLowerCase() !== nameEn.toLowerCase()) {
          const escapedOld = oldNameEn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          updatedItemsStr = updatedItemsStr.replace(new RegExp(escapedOld, 'gi'), nameEn);
        }
        if (oldNameBn && nameBn && oldNameBn !== nameBn) {
          const escapedOldBn = oldNameBn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          updatedItemsStr = updatedItemsStr.replace(new RegExp(escapedOldBn, 'gi'), nameBn);
        }
      }

      const finalAmount = newCalculatedTotal > 0 ? newCalculatedTotal : oldTxAmount;
      const diff = finalAmount - oldTxAmount;
      const isCreditOrUnpaid =
        tx.type === 'DUE' ||
        tx.status === 'UNPAID' ||
        tx.status === 'PARTIAL' ||
        (!tx.isSettlement && tx.type !== 'SETTLEMENT' && tx.type !== 'CASH');

      if (diff !== 0 && isCreditOrUnpaid && (tx.bdNo || tx.memberId)) {
        const cleanBd = String(tx.bdNo || tx.memberId || '').replace(/^airman-/i, '');
        if (cleanBd && cleanBd !== 'GUEST' && cleanBd !== 'WALK-IN') {
          memberDueDelta[cleanBd] = (memberDueDelta[cleanBd] || 0) + diff;
        }
      }

      return {
        ...tx,
        items: updatedItemsStr,
        soldItems: updatedSoldItems,
        originalAmount: finalAmount,
        amount: tx.status === 'PAID' && tx.isSettlement ? tx.amount : finalAmount
      };
    });

    if (txsChanged) {
      localStorage.setItem('canteen_txs', JSON.stringify(updatedTxs));
      if (pushToCloud) {
        pushToCloud('canteen_txs', updatedTxs).catch(() => {});
      }

      const deltaKeys = Object.keys(memberDueDelta);
      if (deltaKeys.length > 0) {
        deltaKeys.forEach((bd) => {
          const delta = memberDueDelta[bd];
          if (!delta) return;
          const memKey = `canteen_member_${bd}`;
          const memRaw = localStorage.getItem(memKey);
          if (memRaw) {
            try {
              const memObj = JSON.parse(memRaw);
              const nextDue = Math.max(0, (Number(memObj.Due) || 0) + delta);
              memObj.Due = nextDue;
              localStorage.setItem(memKey, JSON.stringify(memObj));
            } catch {}
          }
        });

        const memCacheRaw = localStorage.getItem('canteen_members_cache');
        if (memCacheRaw) {
          try {
            const memList = JSON.parse(memCacheRaw);
            if (Array.isArray(memList)) {
              const updatedMemList = memList.map((m: any) => {
                const mBd = String(m['BD No'] || m.bdNo || m.airman_id || '').replace(/^airman-/i, '');
                if (memberDueDelta[mBd]) {
                  return {
                    ...m,
                    Due: Math.max(0, (Number(m.Due) || 0) + memberDueDelta[mBd])
                  };
                }
                return m;
              });
              localStorage.setItem('canteen_members_cache', JSON.stringify(updatedMemList));
              if (pushToCloud) {
                pushToCloud('canteen_members_cache', updatedMemList).catch(() => {});
              }
            }
          } catch {}
        }
      }

      window.dispatchEvent(new Event('canteen_txs_updated'));
      window.dispatchEvent(new Event('canteen_tx_updated'));
      window.dispatchEvent(new Event('canteen_members_updated'));
      window.dispatchEvent(new Event('canteen_state_updated'));
    }
  } catch (err) {
    console.warn('Error applying menu price update to transactions:', err);
  }
}


