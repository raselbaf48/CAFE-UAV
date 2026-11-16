import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User as FirebaseUserType,
  Auth,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  enableNetwork,
  setLogLevel,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import firebaseConfigData from '../firebase-applet-config.json';

export const firebaseConfig = firebaseConfigData;

export const isFirebaseConfigured = Boolean(
  firebaseConfig &&
  firebaseConfig.projectId &&
  firebaseConfig.projectId !== 'remixed-project-id' &&
  firebaseConfig.apiKey
);

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

if (isFirebaseConfigured) {
  try {
    setLogLevel('silent');
    appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    try {
      dbInstance = initializeFirestore(
        appInstance,
        {
          experimentalAutoDetectLongPolling: true,
          useFetchStreams: true,
          ignoreUndefinedProperties: true,
        } as any,
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
    }
    authInstance = getAuth(appInstance);
  } catch (err) {
    console.warn('[Firebase] Initialization notice:', err);
  }
}

export const app = appInstance as FirebaseApp;
export const db = dbInstance as Firestore;
export const auth = authInstance as Auth;
export const googleAuthProvider = new GoogleAuthProvider();

export { GoogleAuthProvider, signInWithPopup, onAuthStateChanged };
export const firebaseSignOut = async () => {
  if (authInstance) {
    await signOut(authInstance);
  }
};
export type FirebaseUser = FirebaseUserType;

export const CLIENT_SESSION_ID: string = (() => {
  if (typeof window === 'undefined') return `srv_${Date.now()}`;
  try {
    const existing = window.sessionStorage.getItem('baf_client_session_id');
    if (existing) return existing;
    const generated = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    window.sessionStorage.setItem('baf_client_session_id', generated);
    return generated;
  } catch {
    return `sess_${Date.now().toString(36)}`;
  }
})();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const QUOTA_EXCEEDED_KEY = 'baf_firebase_quota_exceeded_at';
const QUOTA_MSG_KEY = 'baf_firebase_quota_error_msg';
const CONFIG_FINGERPRINT_KEY = 'baf_firebase_config_fingerprint';

// Reset stale sync cursors and old quota flags whenever Firebase project/database changes
if (typeof window !== 'undefined' && isFirebaseConfigured) {
  try {
    const fingerprint = `${firebaseConfig.projectId}::${firebaseConfig.firestoreDatabaseId || '(default)'}`;
    const prevFingerprint = window.localStorage.getItem(CONFIG_FINGERPRINT_KEY);
    if (prevFingerprint && prevFingerprint !== fingerprint) {
      window.localStorage.removeItem(QUOTA_EXCEEDED_KEY);
      window.localStorage.removeItem(QUOTA_MSG_KEY);
      window.localStorage.removeItem('canteen_last_firebase_pull_at');
      window.localStorage.removeItem('canteen_members_last_firebase_pull_at');
      window.localStorage.removeItem('canteen_last_handled_sync_revision');
      window.localStorage.removeItem('baf_pending_delta_queue_v1');
    }
    if (prevFingerprint !== fingerprint) {
      window.localStorage.setItem(CONFIG_FINGERPRINT_KEY, fingerprint);
    }
  } catch {}
}

let quotaExceededMemory: boolean = (() => {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(QUOTA_EXCEEDED_KEY);
    if (!saved) return false;
    const savedTime = Date.parse(saved);
    if (isNaN(savedTime)) return false;
    // Reset cached flag automatically if older than 12 hours or from previous UTC day
    const savedUtcDay = new Date(savedTime).toISOString().slice(0, 10);
    const currentUtcDay = new Date().toISOString().slice(0, 10);
    if (savedUtcDay !== currentUtcDay || Date.now() - savedTime > 12 * 60 * 60 * 1000) {
      window.localStorage.removeItem(QUOTA_EXCEEDED_KEY);
      window.localStorage.removeItem(QUOTA_MSG_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
})();

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const code = String((error as any)?.code || '').toLowerCase();
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('free daily read units') ||
    msg.includes('free daily write units') ||
    msg.includes('maximum backoff delay') ||
    msg.includes('429')
  );
}

export function isFirestoreQuotaExceeded(): boolean {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(QUOTA_EXCEEDED_KEY);
      if (saved) {
        const savedTime = Date.parse(saved);
        if (!isNaN(savedTime)) {
          const savedUtcDay = new Date(savedTime).toISOString().slice(0, 10);
          const currentUtcDay = new Date().toISOString().slice(0, 10);
          if (savedUtcDay !== currentUtcDay || Date.now() - savedTime > 12 * 60 * 60 * 1000) {
            window.localStorage.removeItem(QUOTA_EXCEEDED_KEY);
            window.localStorage.removeItem(QUOTA_MSG_KEY);
            quotaExceededMemory = false;
            return false;
          }
          quotaExceededMemory = true;
          return true;
        }
      }
    } catch {}
  }
  return quotaExceededMemory;
}

export function getQuotaConsoleUpgradeUrl(): string {
  return `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
}

export function setFirestoreQuotaExceeded(exceeded: boolean = false, errorMsg?: string): void {
  const prev = quotaExceededMemory;
  quotaExceededMemory = exceeded;

  if (typeof window !== 'undefined') {
    try {
      if (exceeded) {
        window.localStorage.setItem(QUOTA_EXCEEDED_KEY, new Date().toISOString());
        if (errorMsg) window.localStorage.setItem(QUOTA_MSG_KEY, errorMsg);
      } else {
        window.localStorage.removeItem(QUOTA_EXCEEDED_KEY);
        window.localStorage.removeItem(QUOTA_MSG_KEY);
      }
    } catch {}

    window.dispatchEvent(
      new CustomEvent('baf_firebase_quota_status', {
        detail: { exceeded, errorMsg: errorMsg || '' },
      })
    );

    if (exceeded && !prev) {
      window.dispatchEvent(
        new CustomEvent('baf_firebase_quota_exceeded', {
          detail: {
            exceeded: true,
            errorMsg: errorMsg || 'Firestore daily quota exceeded',
            upgradeUrl: getQuotaConsoleUpgradeUrl(),
          },
        })
      );
    } else if (!exceeded && prev) {
      window.dispatchEvent(
        new CustomEvent('baf_firebase_quota_recovered', {
          detail: { exceeded: false },
        })
      );
    }
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errorStr = error instanceof Error ? error.message : String(error);
  if (isQuotaExceededError(error)) {
    setFirestoreQuotaExceeded(true, errorStr);
  }

  const errInfo: FirestoreErrorInfo = {
    error: errorStr,
    authInfo: {
      userId: authInstance?.currentUser?.uid || null,
      email: authInstance?.currentUser?.email || null,
      emailVerified: authInstance?.currentUser?.emailVerified || null,
      isAnonymous: authInstance?.currentUser?.isAnonymous || null,
      tenantId: authInstance?.currentUser?.tenantId || null,
      providerInfo:
        authInstance?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let webChannelDegradedAt = 0;
const WEBCHANNEL_COOLDOWN_MS = 3 * 60 * 1000;

export function isFirestoreWebChannelDegraded(): boolean {
  if (!webChannelDegradedAt) return false;
  if (Date.now() - webChannelDegradedAt > WEBCHANNEL_COOLDOWN_MS) {
    webChannelDegradedAt = 0;
    return false;
  }
  return true;
}

export function setFirestoreWebChannelDegraded(degraded: boolean): void {
  webChannelDegradedAt = degraded ? Date.now() : 0;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    webChannelDegradedAt = 0;
  });
}

export async function testConnection(): Promise<boolean> {
  if (!isFirebaseConfigured || !dbInstance || isFirestoreQuotaExceeded()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      getDocFromServer(doc(dbInstance, 'test', 'connection')),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Firestore connection test timeout after 6500ms')), 6500);
      }),
    ]);
    setFirestoreWebChannelDegraded(false);
    if (isFirestoreQuotaExceeded()) {
      setFirestoreQuotaExceeded(false);
    }
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      const msg = error instanceof Error ? error.message : String(error);
      setFirestoreQuotaExceeded(true, msg);
      return false;
    }
    // Check HTTPS REST reachability; if REST works while WebChannel stalled, route queries directly via REST
    if (typeof fetch === 'function') {
      const controller = new AbortController();
      const restTimer = setTimeout(() => controller.abort(), 5000);
      try {
        const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          firebaseConfig.projectId
        )}/databases/${encodeURIComponent(
          firebaseConfig.firestoreDatabaseId
        )}/documents/test/connection?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
        const res = await fetch(restUrl, { method: 'GET', signal: controller.signal });
        if (res.ok || res.status === 404) {
          setFirestoreWebChannelDegraded(true);
          enableNetwork(dbInstance).catch(() => {});
          return true;
        }
        if (res.status === 429) {
          const text = await res.text().catch(() => 'Quota exceeded');
          setFirestoreQuotaExceeded(true, text);
          return false;
        }
      } catch {} finally {
        clearTimeout(restTimer);
      }
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore connection check: client offline.');
    }
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Quota Optimization: Skip unconditional testConnection() server read on every boot.
// Connectivity & quota are checked on-demand by sync_manifest / recovery probes only.

export default appInstance;
