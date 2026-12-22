import { getMenuItemBanglaName } from './menuBanglaNames';
import { isFirebaseConfigured, isFirestoreQuotaExceeded } from '../../../firebase';
import {
  fetchSingleCanteenDocFromFirebase,
  pushCanteenDataKeyToFirebase,
  publishSyncManifest,
} from '../../../services/firebaseFirestoreService';

export type ItemDisplayLanguage = 'bn' | 'en' | 'both';

export interface DisplayedItemName {
  primary: string;
  secondary?: string;
  full: string;
}

export interface CanteenConfig {
  name: string;
  unitName?: string;
  baseName?: string;
  logoUrl: string;
  managerName: string;
  adminImage: string;
  phone: string;
  password: string;
  managerBdNo?: string;
  masterManagerName?: string;
  masterManagerBdNo?: string;
  masterPin?: string;
  masterPinCustomized?: boolean;
  masterPinUpdatedAt?: string;
  footer?: string;
  preOrderEnabled?: boolean;
  preOrderStartTime?: string; // HH:mm (24-hour format) e.g. "08:00"
  preOrderEndTime?: string;   // HH:mm (24-hour format) e.g. "16:00"
  dailyResetTime?: string;    // HH:mm (24-hour format) e.g. "15:00" (Default: 15:00 / 3:00 PM)
  itemDisplayLanguage?: ItemDisplayLanguage; // Master: 'bn' | 'en' | 'both'
  menuDisplayLanguage?: ItemDisplayLanguage; // Menu specific: 'bn' | 'en' | 'both'
  inventoryDisplayLanguage?: ItemDisplayLanguage; // Inventory specific: 'bn' | 'en' | 'both'
}

export const DEFAULT_CANTEEN_CONFIG: CanteenConfig = {
  name: 'CAFE UAV',
  unitName: '155 UASU',
  baseName: 'BAF BASE ZHR',
  logoUrl: '/155-uasu-baf-logo.png',
  managerName: '',
  adminImage: '',
  phone: '',
  password: '1111',
  managerBdNo: '',
  masterManagerName: 'LAC Rizwan Islam',
  masterManagerBdNo: '48456',
  masterPin: '53539919',
  footer: 'Official Canteen of UAV | Integrity and Service',
  preOrderEnabled: true,
  preOrderStartTime: '18:00',
  preOrderEndTime: '08:00',
  dailyResetTime: '16:00',
  itemDisplayLanguage: 'bn',
  menuDisplayLanguage: 'bn',
  inventoryDisplayLanguage: 'bn'
};

/**
 * Checks if the currently logged-in Canteen user is the Master Manager (BD/48456 LAC Rizwan Islam).
 */
export function isMasterManagerSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem('baf_canteen_auth_state_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.isMasterManager === true) return true;
      const bd = String(parsed?.member?.bdNo || parsed?.member?.code || '').replace(/\D/g, '');
      if (bd === '48456') return true;
    }
  } catch {}
  return false;
}

/**
 * Returns the clean canteen name without decorative plate emojis.
 */
export function getCleanCanteenName(config?: CanteenConfig): string {
  const cfg = config || getCanteenConfig();
  const cleaned = String(cfg?.name || '')
    .replace(/🍽️/g, '')
    .replace(/🍽/g, '')
    .trim();
  return cleaned || 'CAFE UAV';
}

/**
 * Returns the canteen title for Bengali statement slips/canvas.
 * Uses 'ক্যাফে ইউএভি' when the canteen name is the default 'CAFE UAV',
 * or the user's custom canteen name when changed.
 */
export function getCanteenStatementTitle(config?: CanteenConfig): string {
  const clean = getCleanCanteenName(config);
  const normalized = clean.replace(/\s+/g, '').toUpperCase();
  if (!normalized || normalized === 'CAFEUAV') {
    return 'ক্যাফে ইউএভি';
  }
  return clean;
}

/**
 * Returns formatted item name based on current or provided display language setting.
 * - 'bn': Displays Bengali name primarily.
 * - 'en': Displays English name primarily.
 * - 'both': Displays primary with secondary subtitle/parentheses.
 */
export function getItemDisplayName(
  item: any,
  type: 'menu' | 'inventory' = 'menu',
  config?: CanteenConfig
): DisplayedItemName {
  if (!item) return { primary: '', full: '' };
  const cfg = config || getCanteenConfig();
  const lang: ItemDisplayLanguage = 
    (type === 'menu' ? cfg.menuDisplayLanguage : cfg.inventoryDisplayLanguage) 
    || cfg.itemDisplayLanguage 
    || 'bn';

  const enName = String(item.name_en || item.name || '').trim();
  let bnName = String(item.name_bn || item.nameBn || item['Name (BN)'] || (item as any).Name_BN || '').trim();
  
  if (!bnName && type === 'menu') {
    bnName = getMenuItemBanglaName(item);
  }

  if (lang === 'en') {
    const primary = enName || bnName;
    return { primary, full: primary };
  } else if (lang === 'both') {
    if (bnName && enName && bnName.toLowerCase() !== enName.toLowerCase()) {
      return { 
        primary: bnName, 
        secondary: enName, 
        full: `${bnName} (${enName})` 
      };
    }
    const val = bnName || enName;
    return { primary: val, full: val };
  } else {
    // Default 'bn'
    const primary = bnName || enName;
    return { primary, full: primary };
  }
}

export const CANTEEN_DAILY_MENU_KEY = 'canteen_daily_menu';
export const CANTEEN_DAILY_MENU_TIMESTAMP_KEY = 'canteen_daily_menu_updated_at';
export const CANTEEN_PRE_ORDERS_KEY = 'canteen_pre_orders';

/**
 * Determines the effective daily reset time from settings.
 * Strictly follows dailyResetTime (e.g. 16:00 / 03:00) so Menu & Live Pre-Orders
 * reset according to the Daily Auto-Reset setting, independently of Pre-Order Active Window.
 */
export function getEffectiveResetTime(config?: CanteenConfig): string {
  const cfg = config || getCanteenConfig();
  return cfg.dailyResetTime || '16:00';
}

/**
 * Computes the epoch timestamp of the most recent reset boundary in Asia/Dhaka time.
 */
export function getLastResetTimeDhaka(resetStr?: string, config?: CanteenConfig): number {
  let effectiveTime = resetStr;
  if (!effectiveTime && typeof window !== 'undefined') {
    try {
      effectiveTime = getEffectiveResetTime(config);
    } catch {}
  }
  if (!effectiveTime) effectiveTime = '16:00';

  const parts = effectiveTime.split(':').map(v => parseInt(v, 10));
  const rHour = isNaN(parts[0]) ? 16 : parts[0];
  const rMin = isNaN(parts[1]) ? 0 : parts[1];

  const now = new Date();
  
  // Format current date in Asia/Dhaka (BST, UTC+6)
  let year = now.getFullYear();
  let month = now.getMonth();
  let day = now.getDate();
  let hour = now.getHours();
  let minute = now.getMinutes();

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23'
    });
    const partsObj: Record<string, string> = {};
    formatter.formatToParts(now).forEach(p => { partsObj[p.type] = p.value; });

    year = parseInt(partsObj.year, 10);
    month = parseInt(partsObj.month, 10) - 1;
    day = parseInt(partsObj.day, 10);
    hour = parseInt(partsObj.hour, 10);
    minute = parseInt(partsObj.minute, 10);
  } catch {}

  // In Dhaka time, is current time past or equal to rHour:rMin?
  const isPastResetToday = (hour > rHour) || (hour === rHour && minute >= rMin);

  let resetDay = day;
  let resetMonth = month;
  let resetYear = year;

  if (!isPastResetToday) {
    const prevDay = new Date(Date.UTC(year, month, day - 1));
    resetYear = prevDay.getUTCFullYear();
    resetMonth = prevDay.getUTCMonth();
    resetDay = prevDay.getUTCDate();
  }

  // Dhaka is UTC+6 -> exact UTC epoch timestamp
  const d = new Date(Date.UTC(resetYear, resetMonth, resetDay, rHour, rMin, 0, 0));
  return d.getTime() - (6 * 60 * 60 * 1000);
}

/**
 * Checks if a given timestamp has passed the daily auto-reset threshold.
 * Uses the configured preOrderEndTime / dailyResetTime from Canteen Settings.
 * Everyday at that cutoff time, Curated Daily Menu and Pre-Orders automatically reset.
 */
export function isTimestampPastResetThreshold(timestamp?: any, customResetTime?: string, config?: CanteenConfig): boolean {
  try {
    if (!timestamp) return true;
    let raw = timestamp;
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed) raw = parsed;
      } catch {}
    }

    const setTime = typeof raw === 'number' ? raw : new Date(raw).getTime();
    if (isNaN(setTime) || setTime <= 0) return true;

    const now = Date.now();
    // Safety guard: if set within the last 10 seconds (just saved by user), do not expire immediately
    if (now - setTime < 10 * 1000) return false;

    // Get the configured reset time from canteen settings (follows Pre-Order schedule end time)
    let resetStr = customResetTime;
    if (!resetStr && typeof window !== 'undefined') {
      try {
        resetStr = getEffectiveResetTime(config);
      } catch {}
    }
    if (!resetStr) resetStr = '16:00';

    const lastReset = getLastResetTimeDhaka(resetStr, config);
    return setTime <= lastReset + 1000;
  } catch {
    return true;
  }
}

/**
 * Checks if the daily curated menu has passed the auto-reset threshold.
 */
export function isDailyMenuExpired(timestamp?: any, config?: CanteenConfig): boolean {
  try {
    let raw = timestamp;
    if (raw === undefined && typeof window !== 'undefined') {
      raw = localStorage.getItem(CANTEEN_DAILY_MENU_TIMESTAMP_KEY);
    }
    if (!raw) {
      if (typeof window !== 'undefined') {
        const currentMenu = localStorage.getItem(CANTEEN_DAILY_MENU_KEY);
        if (currentMenu && currentMenu !== '[]') return true;
      }
      return false;
    }
    return isTimestampPastResetThreshold(raw, undefined, config);
  } catch {
    return false;
  }
}

function pushCanteenSettingKeysToCloud(entries: Array<{ key: string; value: any; updatedAt?: string }>, reason: string) {
  if (!isFirebaseConfigured || isFirestoreQuotaExceeded()) return;
  Promise.all(
    entries.map((entry) =>
      pushCanteenDataKeyToFirebase(entry.key, entry.value, entry.updatedAt || new Date().toISOString())
    )
  )
    .then((results) => {
      if (results.some(Boolean)) {
        publishSyncManifest(['canteen_data'], reason).catch(() => {});
      }
    })
    .catch((err) => {
      console.warn('Failed to push canteen setting to Firebase:', err);
    });
}

/**
 * Actively checks if the curated menu has expired past the Pre-Order schedule cutoff,
 * and if so, resets it to [] and notifies all components and cloud immediately.
 * If force=true, resets immediately regardless of time.
 */
export function checkAndEnforceDailyMenuReset(force = false, config?: CanteenConfig): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawMenu = localStorage.getItem(CANTEEN_DAILY_MENU_KEY);
    const hasItems = Boolean(rawMenu && rawMenu !== '[]' && rawMenu !== 'null');

    if (force || isDailyMenuExpired(undefined, config)) {
      if (hasItems || force) {
        localStorage.setItem(CANTEEN_DAILY_MENU_KEY, '[]');
        const resetTimestamp = new Date().toISOString();
        localStorage.setItem(CANTEEN_DAILY_MENU_TIMESTAMP_KEY, resetTimestamp);

        const cloudEntries: Array<{ key: string; value: any; updatedAt?: string }> = [
          { key: CANTEEN_DAILY_MENU_KEY, value: [], updatedAt: resetTimestamp },
          { key: CANTEEN_DAILY_MENU_TIMESTAMP_KEY, value: resetTimestamp, updatedAt: resetTimestamp },
        ];

        // Also clean up any active pre-orders from previous cycle
        if (force) {
          localStorage.setItem(CANTEEN_PRE_ORDERS_KEY, '[]');
          cloudEntries.push({ key: CANTEEN_PRE_ORDERS_KEY, value: [], updatedAt: resetTimestamp });
        } else {
          getCleanActivePreOrders();
        }

        pushCanteenSettingKeysToCloud(cloudEntries, 'canteen_daily_menu_reset');

        setTimeout(() => {
          window.dispatchEvent(new Event('canteen_daily_menu_updated'));
          window.dispatchEvent(new Event('canteen_menu_updated'));
          window.dispatchEvent(new Event('canteen_pre_orders_updated'));
          window.dispatchEvent(new Event('canteen_state_updated'));
        }, 0);
        return true;
      }
    }
  } catch {}
  return false;
}

/**
 * Loads the curated menu item IDs, automatically resetting to [] if pre-order schedule cutoff has passed.
 */
export function getCuratedDailyMenu(): string[] {
  try {
    if (typeof window === 'undefined') return [];
    const rawMenu = localStorage.getItem(CANTEEN_DAILY_MENU_KEY);
    if (!rawMenu) return [];

    let parsed: any[] = [];
    try {
      parsed = JSON.parse(rawMenu);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return [];

    // Check expiration against Pre-Order schedule cutoff threshold
    if (isDailyMenuExpired()) {
      const resetTimestamp = new Date().toISOString();
      localStorage.setItem(CANTEEN_DAILY_MENU_KEY, '[]');
      localStorage.setItem(CANTEEN_DAILY_MENU_TIMESTAMP_KEY, resetTimestamp);
      
      // Also push reset to Cloud so cloud does not hold stale items
      pushCanteenSettingKeysToCloud(
        [
          { key: CANTEEN_DAILY_MENU_KEY, value: [], updatedAt: resetTimestamp },
          { key: CANTEEN_DAILY_MENU_TIMESTAMP_KEY, value: resetTimestamp, updatedAt: resetTimestamp },
        ],
        'canteen_daily_menu_expired'
      );

      setTimeout(() => {
        window.dispatchEvent(new Event('canteen_daily_menu_updated'));
        window.dispatchEvent(new Event('canteen_menu_updated'));
        window.dispatchEvent(new Event('canteen_state_updated'));
      }, 0);
      return [];
    }

    return parsed;
  } catch {
    return [];
  }
}

/**
 * Loads active pre-orders, automatically filtering out orders that passed the daily 3:00 reset.
 */
export function getCleanActivePreOrders(): any[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = localStorage.getItem(CANTEEN_PRE_ORDERS_KEY);
    if (!raw) return [];

    let parsed: any[] = [];
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return [];

    // Filter out orders that passed the daily 3:00 reset boundary
    const active = parsed.filter(order => {
      if (!order || !order.timestamp) return false;
      return !isTimestampPastResetThreshold(order.timestamp);
    });

    if (active.length !== parsed.length) {
      const ts = new Date().toISOString();
      localStorage.setItem(CANTEEN_PRE_ORDERS_KEY, JSON.stringify(active));
      pushCanteenSettingKeysToCloud(
        [{ key: CANTEEN_PRE_ORDERS_KEY, value: active, updatedAt: ts }],
        'canteen_pre_orders_cleanup'
      );

      setTimeout(() => {
        window.dispatchEvent(new Event('canteen_pre_orders_updated'));
        window.dispatchEvent(new Event('canteen_state_updated'));
      }, 0);
    }

    return active;
  } catch {
    return [];
  }
}

/**
 * Saves newly curated menu item IDs with fresh timestamp so it remains active until the next 3:00 reset.
 * Syncs localStorage, dispatches local events, and instantly upserts to Cloud 'app_settings'.
 */
export function saveCuratedDailyMenu(itemIds: string[]): void {
  try {
    const timestamp = new Date().toISOString();
    localStorage.setItem(CANTEEN_DAILY_MENU_KEY, JSON.stringify(itemIds));
    localStorage.setItem(CANTEEN_DAILY_MENU_TIMESTAMP_KEY, timestamp);
    setTimeout(() => {
      window.dispatchEvent(new Event('canteen_daily_menu_updated'));
      window.dispatchEvent(new Event('canteen_menu_updated'));
      window.dispatchEvent(new Event('canteen_state_updated'));
      window.dispatchEvent(new Event('storage'));
    }, 0);

    // Directly push to Firebase Firestore canteen_data collection so it persists immediately across devices
    pushCanteenSettingKeysToCloud(
      [
        { key: CANTEEN_DAILY_MENU_KEY, value: itemIds, updatedAt: timestamp },
        { key: CANTEEN_DAILY_MENU_TIMESTAMP_KEY, value: timestamp, updatedAt: timestamp },
      ],
      'canteen_daily_menu_save'
    );
  } catch (e) {
    console.error('Failed to save curated daily menu:', e);
  }
}

export interface PreOrderTimeStatus {
  isOpen: boolean;
  isEnabled: boolean;
  startTime: string;
  endTime: string;
  message: string;
  timeRemainingText?: string;
}

export function checkPreOrderWindow(config?: CanteenConfig): PreOrderTimeStatus {
  const cfg = config || getCanteenConfig();
  const isEnabled = cfg.preOrderEnabled !== false;
  const startTime = cfg.preOrderStartTime || '08:00';
  const endTime = cfg.preOrderEndTime || '16:00';

  if (!isEnabled) {
    return {
      isOpen: false,
      isEnabled: false,
      startTime,
      endTime,
      message: 'প্রি-অর্ডার সার্ভিস বর্তমানে বন্ধ আছে (Service Disabled)',
      timeRemainingText: ''
    };
  }

  // Get current minutes in Asia/Dhaka time zone
  let currentMinutes = 0;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false
    });
    const parts = formatter.formatToParts(new Date());
    const h = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
    const m = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
    currentMinutes = h * 60 + m;
  } catch {
    const now = new Date();
    currentMinutes = now.getHours() * 60 + now.getMinutes();
  }

  const [startH, startM] = startTime.split(':').map(Number);
  const [endH, endM] = endTime.split(':').map(Number);

  const startMinutes = (isNaN(startH) ? 8 : startH) * 60 + (isNaN(startM) ? 0 : startM);
  const endMinutes = (isNaN(endH) ? 16 : endH) * 60 + (isNaN(endM) ? 0 : endM);

  let isOpen = false;
  let timeRemainingText = '';

  if (startMinutes <= endMinutes) {
    // Normal daytime window (e.g. 08:00 to 16:00)
    isOpen = currentMinutes >= startMinutes && currentMinutes < endMinutes;
    if (isOpen) {
      const diff = endMinutes - currentMinutes;
      const h = Math.floor(diff / 60);
      const m = diff % 60;
      timeRemainingText = h > 0 ? `${h}h ${m}m remaining` : `${m}m remaining`;
    }
  } else {
    // Overnight window (e.g. 18:00 to 08:00)
    isOpen = currentMinutes >= startMinutes || currentMinutes < endMinutes;
    if (isOpen) {
      const diff = currentMinutes >= startMinutes 
        ? (24 * 60 - currentMinutes + endMinutes)
        : (endMinutes - currentMinutes);
      const h = Math.floor(diff / 60);
      const m = diff % 60;
      timeRemainingText = h > 0 ? `${h}h ${m}m remaining` : `${m}m remaining`;
    }
  }

  let message = '';
  if (isOpen) {
    message = `Pre-Order is OPEN (${startTime} - ${endTime})`;
  } else {
    message = `Pre-Order is CLOSED (${startTime} - ${endTime})`;
  }

  return {
    isOpen,
    isEnabled,
    startTime,
    endTime,
    message,
    timeRemainingText
  };
}

const STORAGE_KEY = 'canteen_settings';
const RESOLVED_CACHE_KEY = 'canteen_image_resolutions';

// Pre-seeded known Google Photos links
const KNOWN_RESOLUTIONS: Record<string, string> = {
  'https://photos.app.goo.gl/ydicbnTyNZqrN1zT9': 'https://lh3.googleusercontent.com/pw/AP1GczPXDD5Dohq-6TWemgeYREoimsS-iXc6KjQoxxRgI0hjRf2tESul2P6eQYmPbFDBUzcP7tRKaBH8HkHHoBqJb83Ng8bbo5mKFhfT4YkiEcEVrCc3Nd39=s800'
};

let memoryResolvedCache: Record<string, string> | null = null;

function getResolvedCache(): Record<string, string> {
  if (memoryResolvedCache) return memoryResolvedCache;
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(RESOLVED_CACHE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : {};
    memoryResolvedCache = { ...KNOWN_RESOLUTIONS, ...parsed };
    return memoryResolvedCache;
  } catch {
    memoryResolvedCache = { ...KNOWN_RESOLUTIONS };
    return memoryResolvedCache;
  }
}

function setResolvedCache(url: string, resolvedUrl: string) {
  try {
    const cache = getResolvedCache();
    cache[url] = resolvedUrl;
    memoryResolvedCache = cache;
    if (typeof window !== 'undefined') {
      localStorage.setItem(RESOLVED_CACHE_KEY, JSON.stringify(cache));
    }
  } catch {}
}

/**
 * Asynchronously resolves shortened or album links (such as https://photos.app.goo.gl/...)
 * into direct CDN image URLs using the server resolver.
 */
export async function fetchDirectImageUrl(url: string): Promise<string> {
  if (!url) return '';
  const cleaned = url.trim();

  // If already a direct image format or data URI:
  if (cleaned.startsWith('data:image') || cleaned.endsWith('.png') || cleaned.endsWith('.jpg') || cleaned.endsWith('.jpeg') || cleaned.endsWith('.webp')) {
    // Check if it's not a webpage URL
    if (!cleaned.includes('photos.app.goo.gl') && !cleaned.includes('photos.google.com/share')) {
      return cleaned;
    }
  }

  // Check cache first
  const cache = getResolvedCache();
  if (cache[cleaned]) {
    return cache[cleaned];
  }

  // Google Drive
  const driveMatch = cleaned.match(/drive\.google\.com\/(?:file\/d\/([a-zA-Z0-9_-]+)|.*[?&]id=([a-zA-Z0-9_-]+))/);
  if (driveMatch) {
    const fileId = driveMatch[1] || driveMatch[2];
    if (fileId) {
      const direct = `https://lh3.googleusercontent.com/d/${fileId}`;
      setResolvedCache(cleaned, direct);
      return direct;
    }
  }

  // For photos.app.goo.gl or any web page URL
  try {
    const res = await fetch(`/api/resolve-image-url?url=${encodeURIComponent(cleaned)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.resolvedUrl && data.resolvedUrl !== cleaned) {
        setResolvedCache(cleaned, data.resolvedUrl);
        return data.resolvedUrl;
      }
    }
  } catch (e) {
    console.warn('Failed to resolve image URL on server:', e);
  }

  return cleaned;
}

/**
 * Resolves standard image URLs including Google Photos, Google Drive, PostImg, Imgur, etc.
 * Immediately returns cached resolution or triggers background resolution if needed.
 */
export function resolveImageUrl(url: string | undefined | null): string {
  if (!url) return '';
  let cleaned = url.trim();

  // 1. Google Drive direct link conversion
  const driveMatch = cleaned.match(/drive\.google\.com\/(?:file\/d\/([a-zA-Z0-9_-]+)|.*[?&]id=([a-zA-Z0-9_-]+))/);
  if (driveMatch) {
    const fileId = driveMatch[1] || driveMatch[2];
    if (fileId) {
      return `https://lh3.googleusercontent.com/d/${fileId}`;
    }
  }

  // 2. Check cached resolution for Google Photos or other shareable links
  const cache = getResolvedCache();
  if (cache[cleaned]) {
    return cache[cleaned];
  }

  // 3. If it is a photos.app.goo.gl or photos.google.com/share link, trigger background resolution
  if (cleaned.includes('photos.app.goo.gl') || cleaned.includes('photos.google.com/share')) {
    fetchDirectImageUrl(cleaned).then((resolved) => {
      if (resolved && resolved !== cleaned) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('canteen_settings_updated', { detail: getCanteenConfig() }));
        }, 0);
      }
    });
  }

  return cleaned;
}

export function getCanteenConfig(): CanteenConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CANTEEN_CONFIG;
    const parsed = JSON.parse(raw);
    const cfg = { ...DEFAULT_CANTEEN_CONFIG, ...parsed };
    // Clean out deprecated hardcoded placeholder images
    if (cfg.adminImage && cfg.adminImage.includes('AP1GczPXDD5Dohq')) {
      cfg.adminImage = '';
    }
    if (!cfg.logoUrl || cfg.logoUrl.includes('gcqqCXCL') || cfg.logoUrl.includes('Logo-(1).png')) {
      cfg.logoUrl = '/155-uasu-baf-logo.png';
    }
    if (cfg.managerName === 'LAC Nishad' && !cfg.managerBdNo) {
      cfg.managerName = '';
    }
    return cfg;
  } catch (e) {
    console.error('Failed to load canteen settings from storage:', e);
    return DEFAULT_CANTEEN_CONFIG;
  }
}

/**
 * Fetch settings from Firebase Firestore 'canteen_data' collection ('baf_canteen_settings_v1').
 * Syncs local storage and broadcasts updates in real-time.
 */
export async function fetchCanteenConfigFromCloud(): Promise<CanteenConfig> {
  try {
    let rawSettings: any = null;
    if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
      rawSettings = await fetchSingleCanteenDocFromFirebase('baf_canteen_settings_v1');
      if (!rawSettings) {
        rawSettings = await fetchSingleCanteenDocFromFirebase('canteen_settings');
      }
    }

    if (!rawSettings && typeof window !== 'undefined') {
      try {
        const rawFetcher = (window as any).__baf_raw_fetch || fetch;
        const res = await rawFetcher('/api/canteen/all-settings');
        if (res.ok) {
          const list = await res.json();
          const found = Array.isArray(list)
            ? list.find((s: any) => s?.setting_key === 'baf_canteen_settings_v1' || s?.setting_key === 'canteen_settings')
            : null;
          if (found?.setting_value) rawSettings = found.setting_value;
        }
      } catch {}
    }

    if (rawSettings) {
      const parsed = typeof rawSettings === 'string' ? JSON.parse(rawSettings) : rawSettings;
      const updated: CanteenConfig = { ...DEFAULT_CANTEEN_CONFIG, ...parsed };
      if (updated.adminImage && updated.adminImage.includes('AP1GczPXDD5Dohq')) {
        updated.adminImage = '';
      }
      if (!updated.logoUrl || updated.logoUrl.includes('gcqqCXCL') || updated.logoUrl.includes('Logo-(1).png')) {
        updated.logoUrl = '/155-uasu-baf-logo.png';
      }
      if (updated.managerName === 'LAC Nishad' && !updated.managerBdNo) {
        updated.managerName = '';
      }
      const jsonStr = JSON.stringify(updated);
      const prevStr = localStorage.getItem(STORAGE_KEY);
      localStorage.setItem(STORAGE_KEY, jsonStr);
      localStorage.setItem('baf_canteen_settings_v1', jsonStr);
      if (prevStr !== jsonStr) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('canteen_settings_updated', { detail: Object.assign(updated, { source: 'cloud_sync' }) }));
        }, 0);
      }
      return updated;
    }
  } catch (e) {
    console.warn('Could not pull canteen settings from cloud:', e);
  }
  return getCanteenConfig();
}

/**
 * Save settings to localStorage, local server, and Firebase Firestore 'canteen_data' collection.
 */
export function saveCanteenConfig(config: Partial<CanteenConfig>): CanteenConfig {
  try {
    const current = getCanteenConfig();
    const updated: CanteenConfig = { ...current, ...config };

    // Pre-order active window and daily menu reset times are separate settings
    if (config.preOrderStartTime !== undefined) {
      updated.preOrderStartTime = config.preOrderStartTime;
    }
    if (config.preOrderEndTime !== undefined) {
      updated.preOrderEndTime = config.preOrderEndTime;
    }
    if (config.dailyResetTime !== undefined) {
      updated.dailyResetTime = config.dailyResetTime;
    }

    const jsonStr = JSON.stringify(updated);
    localStorage.setItem(STORAGE_KEY, jsonStr);
    localStorage.setItem('baf_canteen_settings_v1', jsonStr);
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('canteen_settings_updated', { detail: updated }));
      window.dispatchEvent(new Event('storage'));
    }, 0);

    // Check if new schedule triggers an immediate menu reset
    checkAndEnforceDailyMenuReset(false, updated);

    // Non-blocking save to local server + Firebase Firestore
    if (typeof window !== 'undefined') {
      fetch('/api/canteen/save-setting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setting_key: 'baf_canteen_settings_v1', setting_value: jsonStr }),
      }).catch(() => {});
    }

    if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
      pushCanteenDataKeyToFirebase('baf_canteen_settings_v1', updated, new Date().toISOString())
        .then((ok) => {
          if (ok) {
            publishSyncManifest(['canteen_data'], 'canteen_settings_update').catch(() => {});
          }
        })
        .catch((err) => {
          console.warn('Network error saving canteen settings to Firebase:', err);
        });
    }

    return updated;
  } catch (e) {
    console.error('Failed to save canteen settings:', e);
    return DEFAULT_CANTEEN_CONFIG;
  }
}

/**
 * Initialize listener for canteen_settings updates (Firebase cloud sync + DOM updates).
 */
export function subscribeToCanteenSettingsRealtime(onUpdate?: (cfg: CanteenConfig) => void): () => void {
  // 1. Initial pull from cloud
  fetchCanteenConfigFromCloud().then((cfg) => {
    if (onUpdate) onUpdate(cfg);
  });

  // 2. Listen to DOM settings sync events triggered by manifest pulls
  const handleSettingsUpdate = (e: any) => {
    try {
      const cfg = e?.detail && typeof e.detail === 'object' ? { ...DEFAULT_CANTEEN_CONFIG, ...e.detail } : getCanteenConfig();
      if (onUpdate) onUpdate(cfg);
    } catch {}
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('canteen_settings_updated', handleSettingsUpdate);
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('canteen_settings_updated', handleSettingsUpdate);
    }
  };
}

