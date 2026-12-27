import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { collection, deleteDoc, doc, getDocs, limit, onSnapshot, orderBy, query, where, writeBatch } from 'firebase/firestore';
import { db, testConnection } from '../firebase';
import { useAuth } from './AuthContext';
import {
  extractFirestoreErrorMeta,
  FirestoreConnectionStatus,
  logFirestoreEvent,
  recordCollectionState,
} from '../lib/firestoreDiagnostics';
import { isGhostUserRecord, normalizeAndDeduplicateUsers } from '../utils/userHelpers';

export type AppCollectionKey = 'users' | 'tasks' | 'products' | 'phases' | 'dailyReports';

export interface CollectionErrorInfo {
  code: string;
  message: string;
  category: Exclude<FirestoreConnectionStatus, 'connecting' | 'connected'>;
  timestamp: string;
}

export interface AppDataContextValue {
  users: any[];
  tasks: any[];
  products: any[];
  phases: any[];
  dailyReports: any[];
  loading: Record<AppCollectionKey, boolean>;
  errors: Record<AppCollectionKey, CollectionErrorInfo | null>;
  connectionStatus: FirestoreConnectionStatus;
  isQuotaExceeded: boolean;
  lastSyncedAt: string | null;
  retryConnection: () => void;
}

const EMPTY_LOADING: Record<AppCollectionKey, boolean> = {
  users: true,
  tasks: true,
  products: true,
  phases: true,
  dailyReports: true,
};

const EMPTY_ERRORS: Record<AppCollectionKey, CollectionErrorInfo | null> = {
  users: null,
  tasks: null,
  products: null,
  phases: null,
  dailyReports: null,
};

const AppDataContext = createContext<AppDataContextValue>({
  users: [],
  tasks: [],
  products: [],
  phases: [],
  dailyReports: [],
  loading: EMPTY_LOADING,
  errors: EMPTY_ERRORS,
  connectionStatus: 'connecting',
  isQuotaExceeded: false,
  lastSyncedAt: null,
  retryConnection: () => {},
});

export const AppDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAdmin, loading: authLoading } = useAuth();
  const [rawUsers, setRawUsers] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [phases, setPhases] = useState<any[]>([]);
  const [dailyReports, setDailyReports] = useState<any[]>([]);
  const [loading, setLoading] = useState<Record<AppCollectionKey, boolean>>(EMPTY_LOADING);
  const [errors, setErrors] = useState<Record<AppCollectionKey, CollectionErrorInfo | null>>(EMPTY_ERRORS);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const cleanupRanForAdminRef = useRef<string | null>(null);

  const retryConnection = useCallback(() => {
    logFirestoreEvent({
      level: 'info',
      source: 'AppDataContext',
      operation: 'reconnect',
      path: 'all-collections',
      code: 'retry',
      message: 'Retrying Firestore server probe and collection listeners',
    });
    void testConnection();
    setRetryTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setRawUsers([]);
      setTasks([]);
      setProducts([]);
      setPhases([]);
      setDailyReports([]);
      setErrors(EMPTY_ERRORS);
      setLoading({
        users: false,
        tasks: false,
        products: false,
        phases: false,
        dailyReports: false,
      });
      cleanupRanForAdminRef.current = null;
      (['users', 'tasks', 'products', 'phases', 'dailyReports'] as AppCollectionKey[]).forEach((key) => {
        recordCollectionState(key, 'idle', { docCount: 0, source: 'AppDataContext' });
      });
      return;
    }

    setLoading({
      users: true,
      tasks: true,
      products: true,
      phases: true,
      dailyReports: true,
    });
    setErrors(EMPTY_ERRORS);

    (['users', 'tasks', 'products', 'phases', 'dailyReports'] as AppCollectionKey[]).forEach((key) => {
      recordCollectionState(key, 'loading', { source: 'AppDataContext' });
    });

    const handleSuccess = (key: AppCollectionKey, count: number) => {
      setErrors((prev) => (prev[key] ? { ...prev, [key]: null } : prev));
      setLoading((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
      setLastSyncedAt(new Date().toISOString());
      recordCollectionState(key, 'live', { docCount: count, source: 'AppDataContext' });
    };

    const handleError = (key: AppCollectionKey, err: unknown) => {
      const meta = extractFirestoreErrorMeta(err);
      console.error(`[AppDataContext] ${key} listener error (${meta.code}):`, err);
      setErrors((prev) => ({
        ...prev,
        [key]: {
          code: meta.code,
          message: meta.message,
          category: meta.category,
          timestamp: new Date().toISOString(),
        },
      }));
      setLoading((prev) => ({ ...prev, [key]: false }));
      recordCollectionState(key, 'error', { error: err, source: 'AppDataContext' });
    };

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(200)),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, uid: d.id, ...d.data() }));
        setRawUsers(docs);
        handleSuccess('users', docs.length);
      },
      (err) => handleError('users', err)
    );

    const unsubTasks = onSnapshot(
      query(collection(db, 'tasks'), limit(500)),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setTasks(docs);
        handleSuccess('tasks', docs.length);
      },
      (err) => handleError('tasks', err)
    );

    const unsubProducts = onSnapshot(
      query(collection(db, 'products'), limit(200)),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setProducts(docs);
        handleSuccess('products', docs.length);
      },
      (err) => handleError('products', err)
    );

    const unsubPhases = onSnapshot(
      query(collection(db, 'phases'), limit(500)),
      (snap) => {
        const docs = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a: any, b: any) => (Number(a.order ?? 9999) - Number(b.order ?? 9999)));
        setPhases(docs);
        handleSuccess('phases', docs.length);
      },
      (err) => handleError('phases', err)
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'dailyReports'), orderBy('date', 'desc'), limit(1000)),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setDailyReports(docs);
        handleSuccess('dailyReports', docs.length);
      },
      (err) => handleError('dailyReports', err)
    );

    return () => {
      unsubUsers();
      unsubTasks();
      unsubProducts();
      unsubPhases();
      unsubReports();
    };
  }, [user?.uid, authLoading, retryTick]);

  // Normalized, deduplicated users list (filters out { lastSeen }-only ghosts and merges legacy duplicates)
  const users = useMemo(() => normalizeAndDeduplicateUsers(rawUsers), [rawUsers]);

  // Safe one-time-per-admin-session cleanup for orphaned { lastSeen }-only ghost docs & explicitly linked legacy duplicates
  useEffect(() => {
    if (!isAdmin || !user?.uid) return;
    if (loading.users || loading.tasks || loading.dailyReports) return;
    if (rawUsers.length === 0) return;
    if (cleanupRanForAdminRef.current === user.uid) return;

    cleanupRanForAdminRef.current = user.uid;

    const reconcileGhostAndLegacyUsers = async () => {
      try {
        // 1. Delete pure empty ghost docs (no name, no displayName, no email, 0 tasks, 0 reports)
        const ghostDocs = rawUsers.filter((u) => isGhostUserRecord(u));
        for (const ghost of ghostDocs) {
          const ghostId = ghost.id;
          if (!ghostId) continue;

          const [assignedSnap, createdSnap, reportsSnap] = await Promise.all([
            getDocs(query(collection(db, 'tasks'), where('assignedTo', '==', ghostId))),
            getDocs(query(collection(db, 'tasks'), where('createdBy', '==', ghostId))),
            getDocs(query(collection(db, 'dailyReports'), where('uid', '==', ghostId))),
          ]);

          if (assignedSnap.empty && createdSnap.empty && reportsSnap.empty) {
            await deleteDoc(doc(db, 'users', ghostId));
          }
        }

        // 2. Re-link & remove legacy duplicate user records explicitly referenced by legacyUid
        const byId = new Map(rawUsers.map((u) => [u.id, u]));
        for (const activeDoc of rawUsers) {
          const legacyId = activeDoc.legacyUid;
          if (!legacyId || legacyId === activeDoc.id) continue;
          const legacyDoc = byId.get(legacyId);
          if (!legacyDoc) continue;

          const activeEmail = typeof activeDoc.email === 'string' ? activeDoc.email.trim().toLowerCase() : '';
          const legacyEmail = typeof legacyDoc.email === 'string' ? legacyDoc.email.trim().toLowerCase() : '';
          if (activeEmail && legacyEmail && activeEmail !== legacyEmail) continue;

          const [assignedSnap, createdSnap, reportsSnap] = await Promise.all([
            getDocs(query(collection(db, 'tasks'), where('assignedTo', '==', legacyId))),
            getDocs(query(collection(db, 'tasks'), where('createdBy', '==', legacyId))),
            getDocs(query(collection(db, 'dailyReports'), where('uid', '==', legacyId))),
          ]);

          const batch = writeBatch(db);
          let opCount = 0;

          assignedSnap.docs.forEach((tDoc) => {
            if (opCount < 450) {
              batch.update(doc(db, 'tasks', tDoc.id), { assignedTo: activeDoc.id });
              opCount++;
            }
          });
          createdSnap.docs.forEach((tDoc) => {
            if (opCount < 450) {
              batch.update(doc(db, 'tasks', tDoc.id), { createdBy: activeDoc.id });
              opCount++;
            }
          });
          reportsSnap.docs.forEach((rDoc) => {
            if (opCount < 450) {
              batch.update(doc(db, 'dailyReports', rDoc.id), {
                uid: activeDoc.id,
                userName: rDoc.data().userName || activeDoc.name,
                userEmail: rDoc.data().userEmail || activeDoc.email,
              });
              opCount++;
            }
          });

          if (opCount < 450) {
            batch.delete(doc(db, 'users', legacyId));
            opCount++;
          }

          if (opCount > 0) {
            await batch.commit();
          }
        }
      } catch (err) {
        console.warn('[AppDataContext] Ghost/legacy user reconciliation skipped:', err);
      }
    };

    void reconcileGhostAndLegacyUsers();
  }, [isAdmin, user?.uid, loading.users, loading.tasks, loading.dailyReports, rawUsers]);

  const activeErrors = Object.values(errors).filter(Boolean) as CollectionErrorInfo[];
  const isQuotaExceeded = activeErrors.some((e) => e.category === 'quota_exceeded');
  const isAnyLoading = Object.values(loading).some(Boolean);

  let connectionStatus: FirestoreConnectionStatus = 'connected';
  if (isQuotaExceeded) {
    connectionStatus = 'quota_exceeded';
  } else if (activeErrors.some((e) => e.category === 'permission_denied')) {
    connectionStatus = 'permission_denied';
  } else if (activeErrors.some((e) => e.category === 'offline')) {
    connectionStatus = 'offline';
  } else if (activeErrors.length > 0) {
    connectionStatus = 'error';
  } else if (isAnyLoading) {
    connectionStatus = 'connecting';
  }

  const contextValue = useMemo(
    () => ({
      users,
      tasks,
      products,
      phases,
      dailyReports,
      loading,
      errors,
      connectionStatus,
      isQuotaExceeded,
      lastSyncedAt,
      retryConnection,
    }),
    [
      users,
      tasks,
      products,
      phases,
      dailyReports,
      loading,
      errors,
      connectionStatus,
      isQuotaExceeded,
      lastSyncedAt,
      retryConnection,
    ]
  );

  return (
    <AppDataContext.Provider value={contextValue}>
      {children}
    </AppDataContext.Provider>
  );
};

export function useAppData() {
  return useContext(AppDataContext);
}

export function useUsers() {
  const { users, loading, errors } = useAppData();
  return { users, loading: loading.users, error: errors.users };
}

export function useTasks() {
  const { tasks, loading, errors } = useAppData();
  return { tasks, loading: loading.tasks, error: errors.tasks };
}

export function useProductsAndPhases() {
  const { products, phases, loading, errors } = useAppData();
  return {
    products,
    phases,
    loading: loading.products || loading.phases,
    error: errors.products || errors.phases,
  };
}

export function useDailyReports() {
  const { dailyReports, loading, errors } = useAppData();
  return { dailyReports, loading: loading.dailyReports, error: errors.dailyReports };
}
