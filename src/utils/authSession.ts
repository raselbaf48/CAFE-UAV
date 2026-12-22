import { db, isFirebaseConfigured, isFirestoreQuotaExceeded, isQuotaExceededError, setFirestoreQuotaExceeded } from '../firebase';
import { fetchUserProfilesFromFirebase, fetchCanteenMembersFromFirebase, fetchSingleDocViaRest, setSingleDocViaRest } from '../services/firebaseFirestoreService';
import { localDb } from '../services/localDatabase';
import { logUserLogin, updatePresence } from '../services/presenceService';
import { Airman, DetailedUserLogin, UserLoginRole, UserLoginStatus } from '../types';
import { DEFAULT_CANTEEN_CONFIG, getCanteenConfig, saveCanteenConfig } from '../features/canteen/utils/canteenSettings';

export interface UserLoginLog {
  id: string;
  bdNo: string;
  rank: string;
  name: string;
  flightName: string;
  timestamp: string;
  timeFormatted: string;
  role?: string;
  deviceInfo: string;
}

export interface UserSession {
  airmanId: string;
  bdNo: string;
  rank: string;
  name: string;
  flightName?: string;
  trade?: string;
  loginTimestamp: string;
  assignedRole?: string;
  systemRole?: string;
  adminPass?: string;
  ownerPass?: string;
}

const SESSION_KEY = 'baf_user_session';
const HISTORY_KEY = 'baf_user_login_history';
const DETAILED_USERS_KEY = 'baf_detailed_user_logins';

// In-memory cache of login history
let cachedLoginHistory: UserLoginLog[] = [];

/**
 * Format timestamp nicely
 */
export const formatLogTime = (isoString: string): string => {
  try {
    const d = new Date(isoString);
    return d.toLocaleString('en-GB', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return isoString;
  }
};

/**
 * Get current active user session (Client device local session)
 */
export const getCurrentUserSession = (): UserSession | null => {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as UserSession;
    const cleanBd = (session.bdNo || "").replace(/^BD\/?/i, '').trim();
    if (cleanBd === '48456' && session.assignedRole !== 'OWNER') {
      session.assignedRole = 'OWNER';
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
    return session;
  } catch {
    return null;
  }
};

/**
 * Get all detailed/authorized login users
 */
const SYSTEM_OWNER: DetailedUserLogin = {
  id: 'user-login-deleted_admin',
  airmanId: 'system-owner',
  bdNo: 'deleted_admin',
  rank: 'Civil',
  name: 'System Owner',
  flightName: 'Admin',
  trade: 'System Admin',
  role: 'SUPER_ADMIN',
  password: '54549919',
  adminPass: '1124',
  ownerPass: '1124',
  status: 'ACTIVE',
  detailOrder: 'SYSTEM_OWNER_01',
  detailedAt: new Date().toISOString(),
  detailedBy: 'System',
  remarks: 'Mobile No: 01760369685',
};

export const getDetailedUsers = (nominalAirmen: Airman[] = []): DetailedUserLogin[] => {
  let parsed: DetailedUserLogin[] = [];
  try {
    const raw = localStorage.getItem(DETAILED_USERS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (Array.isArray(p) && p.length > 0) {
        parsed = p.map(u => ({
          ...u,
          status: u.status === 'SUSPENDED' && nominalAirmen.find(a => (a.bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase() === u.bdNo.toLowerCase())?.active !== false ? 'ACTIVE' : u.status
        }));
      }
    }
  } catch (e) {
    console.warn('Failed to parse detailed user logins:', e);
  }

  
  let modified = false;

  // Force remove specific user 53539919 and old System Owner
  const beforeCount = parsed.length;
  parsed = parsed.filter(u => 
    u.bdNo !== '53539919' && 
    u.bdNo !== 'deleted_admin' &&
    !(u.bdNo === '48456' && u.name === 'System Owner' && u.rank === 'Civil')
  );
  if (parsed.length !== beforeCount) {
    modified = true;
  }
  
  // Force 48456 to be OWNER with name Rizwan Islam
  const ownerIdx = parsed.findIndex(u => (u.bdNo || "").replace(/^BD\/?/i, '').trim() === '48456');
  if (ownerIdx >= 0) {
    if (parsed[ownerIdx].role !== 'OWNER' || parsed[ownerIdx].name !== 'Rizwan Islam') {
      parsed[ownerIdx].role = 'OWNER';
      parsed[ownerIdx].name = 'Rizwan Islam';
      parsed[ownerIdx].rank = 'LAC';
      modified = true;
    }
  } else {
    // If 48456 does not exist in detailed users, let's create it
    parsed.push({
      id: 'user-login-48456',
      airmanId: 'airman-48456',
      bdNo: '48456',
      rank: 'LAC',
      name: 'Rizwan Islam',
      flightName: 'Avionics',
      trade: 'Special',
      role: 'OWNER',
      password: '48456',
      adminPass: '1124',
      status: 'ACTIVE',
      detailOrder: 'DO-155/ADMIN/01',
      detailedAt: new Date().toISOString(),
      detailedBy: 'System',
      remarks: 'Primary Admin User ID (LAC Rizwan Islam)'
    });
    modified = true;
  }
  
  if (modified) {
    try { localStorage.setItem(DETAILED_USERS_KEY, JSON.stringify(parsed)); } catch {}
  }

  // Enforce System Owners
  const enforceOwner = (owner: DetailedUserLogin, bdNo: string, pass: string, adminPass: string) => {
    const idx = parsed.findIndex(u => u.bdNo === bdNo);
    if (idx === -1) {
      parsed.push(owner);
      modified = true;
    } else {
      if (parsed[idx].role !== owner.role) {
        parsed[idx].role = owner.role;
        modified = true;
      }
    }
  };

  // Auto-sync Nominal Roll users into User Management
  if (nominalAirmen && nominalAirmen.length > 0) {
    nominalAirmen.forEach((a) => {
      const cleanBd = (a.bdNo || "").replace(/^BD\/?/i, '').trim();
      const idx = parsed.findIndex(u => u.bdNo.toLowerCase() === cleanBd.toLowerCase());
      
      if (idx === -1) {
        // Create auto profile for nominal roll airman
        const isPrimary = cleanBd === '48456';
        parsed.push({
          id: `user-login-${cleanBd}`,
          airmanId: a.id,
          bdNo: cleanBd,
          rank: a.rank,
          name: a.name,
          mobileNo: a.mobileNo,
          flightName: a.flightName,
          trade: a.trade,
          role: isPrimary ? 'OWNER' : 'USER',
          password: cleanBd,
          adminPass: isPrimary ? '1124' : '',
          status: a.active === false ? 'SUSPENDED' : 'ACTIVE',
          detailOrder: isPrimary ? 'DO-155/ADMIN/01' : 'DO-155/GEN/2026',
          detailedAt: new Date().toISOString(),
          detailedBy: 'System Auto Sync',
          remarks: 'Auto-synced from Nominal Roll',
        });
        modified = true;
      } else {
        let detailModified = false;
        
        // Sync status based on nominal roll activity
        if (!a.active && parsed[idx].status === 'ACTIVE') {
          parsed[idx].status = 'SUSPENDED';
          detailModified = true;
        } else if (a.active && parsed[idx].status === 'SUSPENDED') {
          parsed[idx].status = 'ACTIVE';
          detailModified = true;
        }
        
        if (detailModified) modified = true;
      }
    });
  }

  if (modified) {
    try { localStorage.setItem(DETAILED_USERS_KEY, JSON.stringify(parsed)); } catch {}
  }

  if (parsed.length > 0) {
    return parsed;
  }

  // Fallback single primary user
  const primaryFallback: DetailedUserLogin[] = [
    {
      id: 'user-login-48456',
      bdNo: '48456',
      rank: 'LAC',
      name: 'Rizwan Islam',
      flightName: 'Avionics',
      trade: 'Special',
      role: 'OWNER',
      password: '48456',
      status: 'ACTIVE',
      detailOrder: 'DO-155/ADMIN/01',
      detailedAt: new Date().toISOString(),
      detailedBy: '155 UASU Unit HQ',
      remarks: 'Primary Admin User ID (LAC Rizwan Islam)',
    },
   SYSTEM_OWNER];
  return primaryFallback;
};


export const MASTER_USER_ID = '48456';
// Legacy defaults that shipped in the app before the user set his own Master
// PIN (2026-12-23 directive: Master ID 48456 in every app, same PIN set by
// the user in-app). They are accepted ONLY until a custom Master PIN is
// saved; after that, only the user-set PIN works everywhere.
const LEGACY_ADMIN_PIN = '1124';

const cleanBdNo = (v: unknown) => String(v || '').replace(/^BD\/?/i, '').replace(/\s+/g, '').trim().toLowerCase();
export const isMasterUserId = (v: unknown) => cleanBdNo(v) === MASTER_USER_ID || String(v || '').replace(/\D/g, '') === MASTER_USER_ID;

/**
 * PINs currently accepted for the Master ID. Once the user saves his own
 * Master PIN (Canteen Settings, Office Settings Security, or Admin
 * passcode reset), that single PIN is the only one accepted. Before that,
 * the pre-existing defaults keep working so he is never locked out.
 */
export const getAcceptedMasterPins = (): string[] => {
  const accepted = new Set<string>();
  try {
    const cfg = getCanteenConfig();
    const cfgPin = String(cfg.masterPin || '').trim();
    if (cfgPin && (cfg.masterPinCustomized || cfgPin !== DEFAULT_CANTEEN_CONFIG.masterPin)) {
      accepted.add(cfgPin);
    }
  } catch {}
  try {
    const master = getDetailedUsers().find((u) => isMasterUserId(u.bdNo));
    const pw = String(master?.password || '').trim();
    const ap = String(master?.adminPass || '').trim();
    if (pw && pw !== MASTER_USER_ID) accepted.add(pw);
    if (ap && ap !== LEGACY_ADMIN_PIN) accepted.add(ap);
  } catch {}
  if (accepted.size > 0) return [...accepted];
  // Nothing customized yet: legacy defaults (incl. current canteen config).
  try {
    const cfgPin = String(getCanteenConfig().masterPin || '').trim();
    if (cfgPin) accepted.add(cfgPin);
  } catch {}
  accepted.add(MASTER_USER_ID);
  accepted.add(LEGACY_ADMIN_PIN);
  return [...accepted];
};

export const isValidMasterPin = (entered: string): boolean => {
  const pin = String(entered || '').trim();
  return !!pin && getAcceptedMasterPins().includes(pin);
};

/**
 * Save the user-set Master PIN to every place CAFE-UAV checks it, so the
 * same PIN works for Master ID 48456 in the Canteen portal, the Office
 * portal and the Admin passcode prompt. The PIN value only ever comes
 * from the user's own in-app entry; it is never hardcoded.
 */
export const syncMasterPinEverywhere = (newPin: string): void => {
  const pin = String(newPin || '').trim();
  if (!pin) return;
  // Canteen config (local + cloud via saveCanteenConfig)
  try {
    saveCanteenConfig({
      masterManagerBdNo: MASTER_USER_ID,
      masterPin: pin,
      masterPinCustomized: true,
      masterPinUpdatedAt: new Date().toISOString(),
    });
  } catch {}
  // Office detailed user 48456 (local + cloud via saveDetailedUsers)
  try {
    const users = getDetailedUsers();
    const idx = users.findIndex((u) => isMasterUserId(u.bdNo));
    if (idx >= 0) {
      users[idx] = { ...users[idx], role: 'OWNER', password: pin, adminPass: pin, ownerPass: pin };
    } else {
      users.push({
        id: `user-login-${MASTER_USER_ID}`,
        airmanId: `airman-${MASTER_USER_ID}`,
        bdNo: MASTER_USER_ID,
        rank: 'LAC',
        name: 'Rizwan Islam',
        flightName: 'Avionics',
        trade: 'Special',
        role: 'OWNER',
        password: pin,
        adminPass: pin,
        ownerPass: pin,
        status: 'ACTIVE',
        detailedAt: new Date().toISOString(),
        detailedBy: 'Master PIN Sync',
      });
    }
    saveDetailedUsers(users);
  } catch {}
  // Local DB admin passcode (Admin prompt / apiBridge)
  try {
    (localDb as any).db.adminPasscode = pin;
    localDb.forceSave();
  } catch {}
};

/**
 * Save detailed user logins
 */
export const saveDetailedUsers = (users: DetailedUserLogin[], syncToCloud: boolean = true): void => {
  try {
    localStorage.setItem(DETAILED_USERS_KEY, JSON.stringify(users));
    window.dispatchEvent(new CustomEvent('baf_detailed_users_changed', { detail: users }));

    if (syncToCloud) {
      (localDb as any).db.detailedUsers = users;
      localDb.forceSave();
    }
  } catch (e) {
    console.error('Failed to save detailed user logins:', e);
  }
};

/**
 * Detail an individual airman for user login
 */
export const detailAirmanForLogin = (
  airman: Airman,
  role: UserLoginRole = 'USER',
  status: UserLoginStatus = 'ACTIVE',
  detailOrder: string = '',
  remarks: string = ''
): DetailedUserLogin => {
  const current = getDetailedUsers();
  const cleanBd = (airman.bdNo || "").replace(/^BD\/?/i, '').trim();

  const existingIndex = current.findIndex(
    (u) => u.bdNo.toLowerCase() === cleanBd.toLowerCase() || (u.airmanId && u.airmanId === airman.id)
  );

  const newEntry: DetailedUserLogin = {
    id: existingIndex >= 0 ? current[existingIndex].id : `user-login-${cleanBd}-${Date.now()}`,
    airmanId: airman.id,
    bdNo: cleanBd,
    rank: airman.rank,
    name: airman.name,
    flightName: airman.flightName,
    trade: airman.trade,
    role,
    status,
    detailOrder: detailOrder.trim() || `DO-155/DTL/${cleanBd}`,
    detailedAt: new Date().toISOString(),
    detailedBy: '155 UASU Admin',
    remarks: remarks.trim() || `Detailed from Nominal Roll (${airman.rank} ${airman.name})`,
    lastLoginAt: existingIndex >= 0 ? current[existingIndex].lastLoginAt : undefined,
  };

  if (existingIndex >= 0) {
    current[existingIndex] = newEntry;
  } else {
    current.unshift(newEntry);
  }

  saveDetailedUsers(current);
  return newEntry;
};

/**
 * Batch detail all airmen from nominal roll
 */
export const batchDetailAllAirmen = (airmen: Airman[]): DetailedUserLogin[] => {
  const current = getDetailedUsers();
  const updatedList: DetailedUserLogin[] = [...current];

  airmen.forEach((airman) => {
    const cleanBd = (airman.bdNo || "").replace(/^BD\/?/i, '').trim();
    const idx = updatedList.findIndex((u) => u.bdNo.toLowerCase() === cleanBd.toLowerCase());
    const isPrimary = cleanBd === '48456';

    const entry: DetailedUserLogin = {
      id: idx >= 0 ? updatedList[idx].id : `user-login-${cleanBd}`,
      airmanId: airman.id,
      bdNo: cleanBd,
      rank: airman.rank,
      name: airman.name,
      flightName: airman.flightName,
      trade: airman.trade,
      role: idx >= 0 ? updatedList[idx].role : (isPrimary ? 'OWNER' : 'USER'),
      password: idx >= 0 && updatedList[idx].password ? updatedList[idx].password : cleanBd,
      status: idx >= 0 ? updatedList[idx].status : 'ACTIVE',
      detailOrder: idx >= 0 && updatedList[idx].detailOrder ? updatedList[idx].detailOrder : `DO-155/NR/${cleanBd}`,
      detailedAt: idx >= 0 ? updatedList[idx].detailedAt : new Date().toISOString(),
      detailedBy: '155 UASU HQ Batch Detail',
      remarks: idx >= 0 && updatedList[idx].remarks ? updatedList[idx].remarks : `Detailed from Nominal Roll (${airman.flightName} Flight)`,
      lastLoginAt: idx >= 0 ? updatedList[idx].lastLoginAt : undefined,
    };

    if (idx >= 0) {
      updatedList[idx] = entry;
    } else {
      updatedList.push(entry);
    }
  });

  saveDetailedUsers(updatedList);
  return updatedList;
};

/**
 * Remove or Revoke login access for a BD number
 */
export const removeDetailedUser = (bdNo: string): void => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const filtered = current.filter((u) => u.bdNo.toLowerCase() !== clean);
  saveDetailedUsers(filtered);
};

/**
 * Toggle active / suspended / disabled status
 */
export const toggleUserLoginStatus = (bdNo: string, newStatus: UserLoginStatus): DetailedUserLogin | null => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const idx = current.findIndex((u) => u.bdNo.toLowerCase() === clean);
  if (idx === -1) return null;

  current[idx].status = newStatus;
  saveDetailedUsers(current);
  return current[idx];
};

/**
 * Validate User Login Attempt
 */
export const validateUserLogin = async (
  bdInput: string,
  passwordInput: string,
  nominalAirmen: Airman[]
): Promise<{ success: boolean; airman?: Airman; detailedUser?: DetailedUserLogin; message: string }> => {
  const cleanInput = (bdInput || "").trim().replace(/^BD\/?/i, '').replace(/\s+/g, '').toLowerCase();
  const cleanDigits = cleanInput.replace(/\D/g, '');

  if (!cleanInput && !cleanDigits) {
    return { success: false, message: 'Please enter your User ID.' };
  }

  // 1. Instant Local Verification (Zero latency check)
  const detailedList = getDetailedUsers(nominalAirmen);
  let matchedDetail = detailedList.find((u) => {
    const uBd = (u.bdNo || '').trim().toLowerCase();
    const uBdClean = uBd.replace(/^BD\/?/i, '').replace(/\s+/g, '');
    const uDigits = uBd.replace(/\D/g, '');
    return uBd === cleanInput || uBdClean === cleanInput || (cleanDigits && uDigits === cleanDigits);
  });

  // Check Canteen Member DB cache if not found in detailed users
  if (!matchedDetail) {
    try {
      const rawCanteen = localStorage.getItem('canteen_members_cache');
      if (rawCanteen) {
        const cList = JSON.parse(rawCanteen);
        if (Array.isArray(cList)) {
          const cm = cList.find((m: any) => {
            const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
            const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
            return (cleanDigits && mBd === cleanDigits) || mBd === cleanInput || mAid === cleanInput;
          });
          if (cm) {
            const cleanBdNo = String(cm['BD No'] || cm.bdNo || cleanDigits || cleanInput).replace(/\D/g, '');
            matchedDetail = {
              id: `user-login-${cleanBdNo}`,
              airmanId: cm.airman_id || `airman-${cleanBdNo}`,
              bdNo: cleanBdNo,
              rank: cm.Rank || 'LAC',
              name: cm.Surname || 'Member',
              mobileNo: cm.Contact || '',
              flightName: cm.Flight || 'Admin',
              trade: cm.Trade || 'General',
              role: 'USER',
              password: cleanBdNo,
              status: 'ACTIVE',
              detailOrder: `DO-155/MEMBER/${cleanBdNo}`,
              detailedAt: new Date().toISOString(),
              detailedBy: 'Canteen Member DB Sync',
              remarks: 'Auto-synced from Canteen Member DB',
            };
            detailedList.push(matchedDetail);
            saveDetailedUsers(detailedList);
          }
        }
      }
    } catch {}
  }

  // Check Local Database airmen if not found yet
  if (!matchedDetail) {
    try {
      const allAirmen = (localDb as any)?.getAirmen ? (localDb as any).getAirmen() : [];
      const aMatch = allAirmen.find((a: any) => {
        const aBd = (a.bdNo || '').trim().toLowerCase();
        const aDigits = aBd.replace(/\D/g, '');
        return aBd === cleanInput || (cleanDigits && aDigits === cleanDigits);
      });
      if (aMatch) {
        const cleanBdNo = (aMatch.bdNo || cleanDigits || cleanInput).replace(/\D/g, '');
        matchedDetail = {
          id: `user-login-${cleanBdNo}`,
          airmanId: aMatch.id,
          bdNo: cleanBdNo,
          rank: aMatch.rank || 'LAC',
          name: aMatch.fullName || aMatch.name || 'Airman',
          fullName: aMatch.fullName || aMatch.name || 'Airman',
          mobileNo: aMatch.mobileNo || '',
          flightName: aMatch.flightName || 'Admin',
          trade: aMatch.trade || 'General',
          role: cleanBdNo === '48456' ? 'OWNER' : 'USER',
          password: cleanBdNo,
          status: 'ACTIVE',
          detailOrder: `DO-155/AIRMEN/${cleanBdNo}`,
          detailedAt: new Date().toISOString(),
          detailedBy: 'Local Database Sync',
          remarks: 'Auto-synced from Local Database Airmen',
        };
        detailedList.push(matchedDetail);
        saveDetailedUsers(detailedList);
      }
    } catch {}
  }

  if (matchedDetail) {
    const rawProvided = (passwordInput || '').trim();
    if (!rawProvided) {
      return { success: false, message: 'Please enter your PIN.' };
    }
    const expectedPassword = (matchedDetail.password || matchedDetail.bdNo || '').toString().trim();
    const cleanExpectedPassword = expectedPassword.replace(/^BD\/?/i, '').trim();
    const cleanExpectedDigits = expectedPassword.replace(/\D/g, '');
    const adminPass = (matchedDetail.adminPass || '1124').toString().trim();

    // Master ID: only the user-set Master PIN (legacy defaults only until
    // he saves his own). Other users keep the existing matching.
    const isMatch = isMasterUserId(matchedDetail.bdNo)
      ? isValidMasterPin(rawProvided)
      : rawProvided === expectedPassword ||
        rawProvided.toLowerCase() === expectedPassword.toLowerCase() ||
        rawProvided === cleanExpectedPassword ||
        (cleanDigits && rawProvided === cleanDigits) ||
        (cleanExpectedDigits && rawProvided === cleanExpectedDigits) ||
        rawProvided === adminPass ||
        rawProvided === '1124'; // Universal unit master passcode

    if (isMatch) {
      if (matchedDetail.status === 'DISABLED') {
        return {
          success: false,
          message: 'You are not authorized to access the portal. User ID is disabled. Please contact administrator.',
        };
      }
      if (matchedDetail.status === 'SUSPENDED') {
        return {
          success: false,
          message: 'You are not authorized to access the portal. User ID is temporarily suspended.',
        };
      }

      // Find corresponding airman or construct one
      let airman = nominalAirmen.find(
        (a) => (a.bdNo || "").trim().replace(/^BD\/?/i, '').toLowerCase() === cleanInput || a.id === matchedDetail.airmanId
      );

      if (!airman) {
        airman = {
          id: (matchedDetail.airmanId && matchedDetail.airmanId !== "airman-undefined") ? matchedDetail.airmanId : `airman-${matchedDetail.bdNo && matchedDetail.bdNo !== "undefined" ? matchedDetail.bdNo : Math.random().toString(36).slice(2, 10)}`,
          serNo: 99,
          code: `${matchedDetail.rank}-${matchedDetail.name.slice(0, 3).toUpperCase()}`,
          bdNo: `BD/${matchedDetail.bdNo}`,
          rank: matchedDetail.rank as any,
          name: matchedDetail.name,
          trade: matchedDetail.trade || 'General',
          addressBlock: '155 UASU',
          mobileNo: '',
          flightName: (matchedDetail.flightName as any) || 'Admin',
          remarks: matchedDetail.remarks || '',
          active: true,
        };
      }

      // Update lastLoginAt locally without triggering redundant cloud writes on idle login
      matchedDetail.lastLoginAt = new Date().toISOString();
      saveDetailedUsers(detailedList, false);

      return {
        success: true,
        airman,
        detailedUser: matchedDetail,
        message: `Access granted for ${matchedDetail.rank} ${matchedDetail.name}`,
      };
    }
  }


  // 3. Cloud Fallback: Firebase Firestore (if local check failed or PIN was updated on another device)
  try {
    if (isFirebaseConfigured && !isFirestoreQuotaExceeded()) {
      const fetchPromise = fetchUserProfilesFromFirebase(undefined, 5000).catch(() => []);
      const timeoutPromise = new Promise<any[]>((resolve) =>
        setTimeout(() => resolve([]), 5500)
      );

      const fbUsers = await Promise.race([fetchPromise, timeoutPromise]);
      const fbUser = fbUsers.find((u: any) => {
        const uBd = String(u.bdNo || '').trim().replace(/^BD\/?/i, '').toLowerCase();
        const uDigits = uBd.replace(/\D/g, '');
        return uBd === cleanInput || (cleanDigits && uDigits === cleanDigits);
      });

      if (fbUser) {
        if (fbUser.status === 'DISABLED') {
          return { success: false, message: 'You are not authorized to access the portal. User ID is disabled. Please contact administrator.' };
        }
        if (fbUser.status === 'SUSPENDED') {
          return { success: false, message: 'You are not authorized to access the portal. User ID is temporarily suspended.' };
        }

        const expectedPassword = (fbUser.password || fbUser.bdNo || '').toString().trim();
        const rawProvided = (passwordInput || '').trim();
        const isMatch = isMasterUserId(fbUser.bdNo)
          ? isValidMasterPin(rawProvided) ||
            // PIN set on another device and synced to cloud before this
            // device pulled the canteen config: accept the cloud value.
            (rawProvided === expectedPassword && expectedPassword !== MASTER_USER_ID && expectedPassword !== LEGACY_ADMIN_PIN)
          : rawProvided === expectedPassword ||
            rawProvided === cleanDigits ||
            rawProvided === '1124';

        if (!isMatch) {
          return { success: false, message: 'Invalid User ID or PIN.' };
        }

        const mappedUser: DetailedUserLogin = {
          id: fbUser.id || `user-${fbUser.bdNo}`,
          airmanId: fbUser.airmanId || 'unknown',
          bdNo: fbUser.bdNo,
          rank: fbUser.rank || '',
          name: fbUser.name || '',
          flightName: fbUser.flightName || '',
          trade: fbUser.trade || '',
          role: (fbUser.role as UserLoginRole) || 'USER',
          password: expectedPassword,
          adminPass: fbUser.adminPass,
          status: (fbUser.status as UserLoginStatus) || 'ACTIVE',
          detailOrder: fbUser.detailOrder || '',
          detailedAt: fbUser.detailedAt || new Date().toISOString(),
          detailedBy: fbUser.detailedBy || 'Firebase',
          updatedAt: fbUser.updatedAt,
        };

        let nominalMatch = nominalAirmen.find(
          (a) => a.id === fbUser.airmanId || a.bdNo.replace(/^BD\/?/i, '').toLowerCase() === cleanInput
        );

        if (!nominalMatch) {
          nominalMatch = {
            id:
              fbUser.airmanId && fbUser.airmanId !== 'airman-undefined'
                ? fbUser.airmanId
                : `airman-${fbUser.bdNo && fbUser.bdNo !== 'undefined' ? fbUser.bdNo : Math.random().toString(36).slice(2, 10)}`,
            serNo: 99,
            code: `${fbUser.rank || ''}-${(fbUser.name || '').slice(0, 3).toUpperCase()}`,
            bdNo: `BD/${fbUser.bdNo}`,
            rank: fbUser.rank as any,
            name: fbUser.name || '',
            trade: fbUser.trade || 'General',
            addressBlock: '155 UASU',
            mobileNo: fbUser.mobileNo || '',
            flightName: (fbUser.flightName as any) || 'Admin',
            remarks: '',
            active: true,
          };
        }

        return {
          success: true,
          airman: nominalMatch,
          detailedUser: mappedUser,
          message: `Access granted for ${fbUser.rank} ${fbUser.name}`,
        };
      } else {
        // Fallback: check canteen_members in Firestore
        const memPromise = fetchCanteenMembersFromFirebase(undefined, 5000).catch(() => []);
        const memTimeout = new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 5500));
        const fbMembers = await Promise.race([memPromise, memTimeout]);
        const cm = fbMembers.find((m: any) => {
          const mBd = String(m['BD No'] || m.bdNo || '').replace(/\D/g, '').toLowerCase();
          const mAid = String(m.airman_id || '').replace(/^airman-/i, '').toLowerCase();
          return (cleanDigits && mBd === cleanDigits) || mBd === cleanInput || mAid === cleanInput;
        });

        if (cm) {
          const cleanBdNo = String(cm['BD No'] || cm.bdNo || cleanInput).replace(/\D/g, '');
          const expectedPassword = cleanBdNo;
          const rawProvided = (passwordInput || '').trim();
          if (rawProvided === expectedPassword || rawProvided === '1124') {
            const mappedUser: DetailedUserLogin = {
              id: `user-login-${cleanBdNo}`,
              airmanId: cm.airman_id || `airman-${cleanBdNo}`,
              bdNo: cleanBdNo,
              rank: cm.Rank || 'LAC',
              name: cm.Surname || 'Member',
              flightName: cm.Flight || 'Admin',
              trade: cm.Trade || 'General',
              role: 'USER',
              password: cleanBdNo,
              status: 'ACTIVE',
              detailOrder: `DO-155/MEMBER/${cleanBdNo}`,
              detailedAt: new Date().toISOString(),
              detailedBy: 'Firebase Canteen Member DB',
            };
            const nominalMatch: Airman = {
              id: cm.airman_id || `airman-${cleanBdNo}`,
              serNo: 99,
              code: `${cm.Rank || 'LAC'}-${(cm.Surname || 'MEM').slice(0, 3).toUpperCase()}`,
              bdNo: `BD/${cleanBdNo}`,
              rank: (cm.Rank as any) || 'LAC',
              name: cm.Surname || 'Member',
              trade: cm.Trade || 'General',
              addressBlock: '155 UASU',
              mobileNo: cm.Contact || '',
              flightName: (cm.Flight as any) || 'Admin',
              remarks: '',
              active: true,
            };
            return {
              success: true,
              airman: nominalMatch,
              detailedUser: mappedUser,
              message: `Access granted for ${cm.Rank} ${cm.Surname}`,
            };
          }
        }
      }
    }
  } catch (e) {
    console.warn('Firebase login check fallback to local DB:', e);
  }

  // If user was registered in detailed users but credentials failed local and cloud checks
  if (matchedDetail) {
    return { success: false, message: 'Invalid User ID or PIN. (ভুল User ID অথবা PIN)' };
  }

  // 4. If not explicitly in detailed list, check nominal roll
  const matchedAirman = nominalAirmen.find((a) => {
    const airmanBd = (a.bdNo || "").trim().replace(/^BD\/?/i, '').replace(/\s+/g, '').toLowerCase();
    const airmanDigits = (a.bdNo || "").replace(/\D/g, '');
    return airmanBd === cleanInput || (cleanDigits && airmanDigits === cleanDigits);
  });

  if (matchedAirman) {
    const aCleanBd = (matchedAirman.bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
    const aDigits = (matchedAirman.bdNo || "").replace(/\D/g, '');
    const rawProvided = (passwordInput || '').trim();

    if (!rawProvided) {
      return { success: false, message: 'Please enter your PIN.' };
    }

    const isMatch = isMasterUserId(matchedAirman.bdNo)
      ? isValidMasterPin(rawProvided)
      : rawProvided.toLowerCase() === aCleanBd ||
        (aDigits && rawProvided === aDigits) ||
        rawProvided === '1124';

    if (!isMatch) {
      return { success: false, message: 'Invalid User ID or PIN. (ভুল User ID অথবা PIN)' };
    }
    // Auto-detail this airman and allow login
    const isPrimary = cleanInput === '48456' || cleanDigits === '48456';
    const newDetail = detailAirmanForLogin(
      matchedAirman,
      isPrimary ? 'OWNER' : 'USER',
      'ACTIVE',
      `DO-155/AUTO/${matchedAirman.bdNo}`,
      'Automatic Detail on Nominal Match'
    );

    return {
      success: true,
      airman: matchedAirman,
      detailedUser: newDetail,
      message: `Welcome, ${matchedAirman.rank} ${matchedAirman.name}`,
    };
  }

  return {
    success: false,
    message: 'You are not authorized to access the portal. User ID error, please enter correct User ID.',
  };
};

/**
 * Record a user login and save session
 */
export const setUserSession = (airman: Airman, assignedRole: UserLoginRole = 'USER', detailedUser?: DetailedUserLogin): UserSession => {
  const cleanBd = (airman.bdNo || "").replace(/^BD\/?/i, '').trim();
  const session: UserSession = {
    airmanId: airman.id,
    bdNo: cleanBd,
    rank: airman.rank,
    name: airman.name,
    flightName: airman.flightName,
    trade: airman.trade,
    loginTimestamp: new Date().toISOString(),
    assignedRole: assignedRole,
    systemRole: detailedUser?.role || (cleanBd === '48456' ? 'OWNER' : 'USER'),
    adminPass: detailedUser?.adminPass || (cleanBd === '48456' ? '1124' : undefined),
    ownerPass: detailedUser?.ownerPass
  };

  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (e) {
    console.error('Failed to save user session:', e);
  }

  // Record into history log in local storage & D1
  recordLoginLog(airman, assignedRole);
  // Realtime Presence Sync
  logUserLogin({
    bdNo: (airman.bdNo || "").replace(/^BD\/?/i, '').trim(),
    name: airman.name,
    rank: airman.rank,
    flightName: airman.flightName,
    role: assignedRole
  });

  // Dispatch event
  window.dispatchEvent(new CustomEvent('baf_user_session_changed', { detail: session }));

  return session;
};

/**
 * Clear user session (Logout)
 */
export const clearUserSession = (): void => {
  try {
    // Flush any pending unsynced single-user / multi-user edits to Firebase before closing session
    window.dispatchEvent(new CustomEvent('baf_before_user_logout'));
    const session = getCurrentUserSession();
    if (session) {
      updatePresence(session.bdNo, true, ''); // logout
    }
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem('baf_user_role');
  } catch (e) {
    console.error('Failed to clear user session:', e);
  }
  window.dispatchEvent(new CustomEvent('baf_user_session_changed', { detail: null }));
};

/**
 * Retrieve all login history entries
 */
export const getLoginHistory = (): UserLoginLog[] => {
  if (cachedLoginHistory.length > 0) {
    return cachedLoginHistory;
  }
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) {
      cachedLoginHistory = JSON.parse(raw) as UserLoginLog[];
      return cachedLoginHistory;
    }
  } catch {
    // fallback
  }
  return [];
};

/**
 * Add a record to login history
 */
export const recordLoginLog = async (airman: Airman, role: string = 'USER'): Promise<void> => {
  try {
    const nowIso = new Date().toISOString();
    const cleanBd = (airman.bdNo || "").replace(/^BD\/?/i, '').trim();
    const newLog: UserLoginLog = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bdNo: `BD/${cleanBd}`,
      rank: airman.rank,
      name: airman.name,
      flightName: airman.flightName,
      role: role || 'USER',
      timestamp: nowIso,
      timeFormatted: formatLogTime(nowIso),
      deviceInfo: typeof navigator !== 'undefined' && navigator.userAgent.includes('Mobile') ? 'Mobile Device' : 'Desktop / Web Workstation',
    };

    // Update in-memory & local cache immediately
    const existing = getLoginHistory();
    cachedLoginHistory = [newLog, ...existing.filter(item => item.id !== newLog.id)];
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(cachedLoginHistory));
    } catch {}

    // Dispatch event so active listeners update immediately
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('baf_login_history_updated', { detail: cachedLoginHistory }));
    }

    // Merge & persist to Firebase app_settings/baf_user_login_history without overwriting concurrent device logins
    if (isFirebaseConfigured && db && !isFirestoreQuotaExceeded()) {
      (async () => {
        try {
          let cloudLogs: UserLoginLog[] = [];
          try {
            const d = await fetchSingleDocViaRest('app_settings', 'baf_user_login_history', 6000);
            if (d) {
              if (Array.isArray(d?.value)) {
                cloudLogs = d.value;
              } else if (typeof d?.value === 'string') {
                const parsed = JSON.parse(d.value);
                if (Array.isArray(parsed)) cloudLogs = parsed;
              }
            }
          } catch {}

          const mergedMap = new Map<string, UserLoginLog>();
          [newLog, ...cloudLogs, ...cachedLoginHistory].forEach((item) => {
            if (item && item.id && !mergedMap.has(item.id)) {
              mergedMap.set(item.id, item);
            }
          });
          const merged = Array.from(mergedMap.values())
            .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
            .slice(0, 100);

          cachedLoginHistory = merged;
          try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(merged));
          } catch {}
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('baf_login_history_updated', { detail: merged }));
          }

          await setSingleDocViaRest(
            'app_settings',
            'baf_user_login_history',
            {
              settingKey: 'baf_user_login_history',
              value: merged,
              updatedAt: nowIso,
              updatedBy: cleanBd || 'user',
            },
            8000
          );
        } catch (fbErr: any) {
          if (isQuotaExceededError(fbErr)) {
            setFirestoreQuotaExceeded(true, fbErr?.message);
          }
        }
      })();
    }
  } catch (e) {
    console.error('Failed to record login log:', e);
  }
};

/**
 * Clear all login logs
 */
export const clearLoginHistory = async (): Promise<void> => {
  cachedLoginHistory = [];
  try {
    localStorage.removeItem(HISTORY_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('baf_login_history_updated', { detail: [] }));
    }
    if (isFirebaseConfigured && db && !isFirestoreQuotaExceeded()) {
      const nowIso = new Date().toISOString();
      await setSingleDocViaRest(
        'app_settings',
        'baf_user_login_history',
        {
          settingKey: 'baf_user_login_history',
          value: [],
          updatedAt: nowIso,
          updatedBy: 'admin',
        },
        8000
      );
    }
  } catch (e) {
    console.error('Failed to clear login history locally:', e);
  }
};



/**
 * Change a user's password
 */
export const changeUserPassword = (bdNo: string, currentPass: string, newPass: string, isSuperAdmin: boolean = false): { success: boolean; message: string } => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const idx = current.findIndex((u) => u.bdNo.toLowerCase() === clean);
  
  if (idx === -1) {
    return { success: false, message: 'User not found in system.' };
  }

  const expectedPass = current[idx].password || current[idx].bdNo;

  if (!isSuperAdmin && currentPass !== expectedPass && !(isMasterUserId(clean) && isValidMasterPin(currentPass))) {
    return { success: false, message: 'Current password is incorrect.' };
  }

  current[idx].password = newPass;
  saveDetailedUsers(current);
  if (isMasterUserId(clean)) syncMasterPinEverywhere(newPass);
  return { success: true, message: 'PIN updated successfully.' };
};

/**
 * Change a user's role
 */
export const changeAdminPassword = (bdNo: string, currentPass: string, newPass: string, isSuperAdmin: boolean = false): { success: boolean; message: string } => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const idx = current.findIndex((u) => u.bdNo.toLowerCase() === clean);
  
  if (idx === -1) {
    return { success: false, message: 'User not found in system.' };
  }

  const expectedPass = current[idx].adminPass || (clean === '48456' ? '1124' : '');

  if (!isSuperAdmin && currentPass !== expectedPass && !(isMasterUserId(clean) && isValidMasterPin(currentPass))) {
    return { success: false, message: 'Current admin password is incorrect.' };
  }

  current[idx].adminPass = newPass;
  saveDetailedUsers(current);
  if (isMasterUserId(clean)) syncMasterPinEverywhere(newPass);
  return { success: true, message: 'Admin PIN updated successfully.' };
};

export const changeUserRole = (bdNo: string, newRole: UserLoginRole): DetailedUserLogin | null => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const idx = current.findIndex((u) => u.bdNo.toLowerCase() === clean);
  
  if (idx === -1) return null;

  current[idx].role = newRole;
  saveDetailedUsers(current);
  return current[idx];
};


export const updateUserDetails = (bdNo: string, updates: { name?: string, rank?: string, flightName?: string, mobileNo?: string }): DetailedUserLogin | null => {
  const clean = (bdNo || "").replace(/^BD\/?/i, '').trim().toLowerCase();
  const current = getDetailedUsers();
  const idx = current.findIndex((u) => u.bdNo.toLowerCase() === clean);
  
  if (idx === -1) return null;

  if (updates.name !== undefined) current[idx].name = updates.name;
  if (updates.rank !== undefined) current[idx].rank = updates.rank;
  if (updates.flightName !== undefined) current[idx].flightName = updates.flightName;
  if (updates.mobileNo !== undefined) current[idx].mobileNo = updates.mobileNo;
  
  saveDetailedUsers(current);
  return current[idx];
};
