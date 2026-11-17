import { getCanteenMembersCache, getCanteenMenuCache, fetchCanteenMembersOnce, fetchCanteenMenuOnce } from './canteenMenuData';
import { getRawInventoryItems } from './recipeManager';
import { fetchCanteenConfigFromCloud } from './canteenSettings';
import { preloadAllCanteenMedia } from './canteenCloudSync';

let canteenLayoutPromise: Promise<any> | null = null;
let allTabsPreloadStarted = false;

/**
 * Preloads the main CanteenLayout chunk (deduplicated single-flight).
 */
export function preloadCanteenLayout(): Promise<any> {
  if (!canteenLayoutPromise) {
    canteenLayoutPromise = import('../components/CanteenLayout').catch((err) => {
      canteenLayoutPromise = null;
      throw err;
    });
  }
  return canteenLayoutPromise;
}

/**
 * Preloads all heavy Canteen sub-page chunks in background so tab switching
 * and portal entry are instant with zero loading screens.
 */
export function preloadAllCanteenModules(): void {
  if (allTabsPreloadStarted || typeof window === 'undefined') return;
  allTabsPreloadStarted = true;

  preloadCanteenLayout().catch(() => {});

  // Priority 1: Core entry dashboards & POS
  const priorityLoaders = [
    () => import('../pages/ManagerDashboard'),
    () => import('../pages/PersonalPortal'),
    () => import('../pages/PosSales'),
    () => import('../pages/CanteenInventory'),
    () => import('../pages/MemberDB'),
  ];

  // Priority 2: Secondary Canteen tabs & modals
  const secondaryLoaders = [
    () => import('../pages/DueRegister'),
    () => import('../pages/RawInventoryManagement'),
    () => import('../pages/Expenditures'),
    () => import('../pages/CanteenFund'),
    () => import('../pages/CanteenReports'),
    () => import('../pages/RawDistributionPage'),
    () => import('../pages/CanteenSettings'),
    () => import('../pages/EmployeeDashboard'),
    () => import('../components/DataRestoreModal'),
    () => import('../../../components/AirmanProfileModal'),
    () => import('../../../components/FirebaseQuotaPopupModal'),
  ];

  priorityLoaders.forEach((loader) => {
    try {
      loader().catch(() => {});
    } catch {}
  });

  const scheduleSecondary = () => {
    secondaryLoaders.forEach((loader) => {
      try {
        loader().catch(() => {});
      } catch {}
    });
  };

  if (typeof (window as any).requestIdleCallback === 'function') {
    (window as any).requestIdleCallback(scheduleSecondary, { timeout: 600 });
  } else {
    setTimeout(scheduleSecondary, 80);
  }
}

/**
 * Pre-warms both JS modules and local/cloud Canteen data & images right after initial paint.
 */
export function prewarmCanteenRuntime(): void {
  try {
    preloadAllCanteenModules();
    getCanteenMembersCache();
    getCanteenMenuCache();
    getRawInventoryItems();
    fetchCanteenMembersOnce(false).catch(() => {});
    fetchCanteenMenuOnce().catch(() => {});
    fetchCanteenConfigFromCloud().catch(() => {});
    preloadAllCanteenMedia();
  } catch {}
}
