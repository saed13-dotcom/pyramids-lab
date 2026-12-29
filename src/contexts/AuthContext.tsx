import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User, signOut } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { isPrimaryAdmin } from '../constants/auth';
import { extractFirestoreErrorMeta, logFirestoreEvent, recordCollectionState } from '../lib/firestoreDiagnostics';
import {
  clearDriveTokens,
  DRIVE_AUTH_UPDATED_EVENT,
  isStoredTokenExpired,
  setStoredDriveTokens,
} from '../lib/googleAuth';
import { looksLikeRawUid } from '../utils/userHelpers';

export type Role = 'admin' | 'hardware' | 'firmware' | 'cloud' | 'engineer' | 'designer';

export interface UserProfile {
  uid: string;
  name: string;
  role: Role;
  email: string;
  canViewAllReports?: boolean;
  isBlocked?: boolean;
  legacyUid?: string;
  isFallback?: boolean;
  [key: string]: any;
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  isAdmin: boolean;
  isHardware: boolean;
  canViewAllReports: boolean;
  isPreviewMode: boolean;
  blockedMessage: string | null;
  clearBlockedMessage: () => void;
  loginPreview: (role?: Role) => void;
  logoutPreview: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  isAdmin: false,
  isHardware: false,
  canViewAllReports: false,
  isPreviewMode: false,
  blockedMessage: null,
  clearBlockedMessage: () => {},
  loginPreview: () => {},
  logoutPreview: () => {},
  logout: async () => {},
});

export const useAuth = () => useContext(AuthContext);

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

async function findExistingUserDocByEmail(
  email: string,
  excludeUid?: string
): Promise<{ id: string; data: Record<string, any> } | null> {
  const trimmed = email.trim();
  const lower = trimmed.toLowerCase();
  if (!lower) return null;

  const pickBest = (docs: Array<{ id: string; data: Record<string, any> }>) => {
    const candidates = docs.filter((d) => d.id !== excludeUid);
    if (candidates.length === 0) return null;
    // Prefer records that actually have name & role
    candidates.sort((a, b) => {
      const aComplete = (a.data.name && !looksLikeRawUid(a.data.name) ? 2 : 0) + (a.data.role ? 1 : 0);
      const bComplete = (b.data.name && !looksLikeRawUid(b.data.name) ? 2 : 0) + (b.data.role ? 1 : 0);
      return bComplete - aComplete;
    });
    return candidates[0];
  };

  try {
    const exactSnap = await getDocs(query(collection(db, 'users'), where('email', '==', trimmed)));
    const exactMatch = pickBest(exactSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, any> })));
    if (exactMatch) return exactMatch;

    if (lower !== trimmed) {
      const lowerSnap = await getDocs(query(collection(db, 'users'), where('email', '==', lower)));
      const lowerMatch = pickBest(lowerSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, any> })));
      if (lowerMatch) return lowerMatch;
    }

    // Fallback scan for case-insensitive match when email casing differs
    const allUsersSnap = await getDocs(collection(db, 'users'));
    const allMatches = allUsersSnap.docs
      .map((d) => ({ id: d.id, data: d.data() as Record<string, any> }))
      .filter((d) => typeof d.data.email === 'string' && d.data.email.trim().toLowerCase() === lower);
    return pickBest(allMatches);
  } catch {
    return null;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const clearBlockedMessage = useCallback(() => setBlockedMessage(null), []);

  const loginPreview = useCallback((role: Role = 'admin') => {
    const previewProfile: UserProfile = {
      uid: 'preview-admin-uid',
      name: role === 'admin' ? 'Renad (Admin)' : 'Hardware Specialist',
      role,
      email: 'wrenad24@gmail.com',
    };
    try {
      localStorage.setItem('sp_preview_mode_user', JSON.stringify(previewProfile));
    } catch {}
    setUser({
      uid: previewProfile.uid,
      displayName: previewProfile.name,
      email: previewProfile.email,
      emailVerified: true,
    } as any);
    setProfile(previewProfile);
    setIsPreviewMode(true);
    setLoading(false);
  }, []);

  const logoutPreview = useCallback(() => {
    try {
      localStorage.removeItem('sp_preview_mode_user');
      localStorage.removeItem('gcal_access_token');
    } catch {}
    clearDriveTokens(false);
    setUser(null);
    setProfile(null);
    setIsPreviewMode(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      localStorage.removeItem('sp_preview_mode_user');
      localStorage.removeItem('gcal_access_token');
    } catch {}
    clearDriveTokens(false);
    setUser(null);
    setProfile(null);
    setIsPreviewMode(false);
    try {
      await signOut(auth);
    } catch (e) {
      console.error('Sign out error:', e);
    }
  }, []);

  useEffect(() => {
    // Check if preview mode was saved locally
    try {
      const savedPreview = localStorage.getItem('sp_preview_mode_user');
      if (savedPreview) {
        const parsed = JSON.parse(savedPreview);
        if (parsed && parsed.email) {
          const normalizedPreview: UserProfile = {
            ...parsed,
            uid: parsed.uid || 'preview-admin-uid',
            name: parsed.name || 'Preview User',
            role: parsed.role || 'admin',
            email: parsed.email,
          };
          setUser({
            uid: normalizedPreview.uid,
            displayName: normalizedPreview.name,
            email: normalizedPreview.email,
            emailVerified: true,
          } as any);
          setProfile(normalizedPreview);
          setIsPreviewMode(true);
          setLoading(false);
        }
      }
    } catch {}

    let unsubscribeDrive: (() => void) | undefined;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubscribeDrive) {
        unsubscribeDrive();
        unsubscribeDrive = undefined;
      }

      if (currentUser) {
        setLoading(true);
        setIsPreviewMode(false);
        try {
          localStorage.removeItem('sp_preview_mode_user');
        } catch {}
        setUser(currentUser);

        // Start watching for drive configs
        unsubscribeDrive = onSnapshot(doc(db, 'settings', 'drive'), (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            if (data.isPermanentVault && data.encryptedRefreshToken) {
              // Server handles encrypted refresh_token vault 24/7 via Firebase ID token
              clearDriveTokens(false);
              window.dispatchEvent(new CustomEvent(DRIVE_AUTH_UPDATED_EVENT));
            } else if (data.tokens) {
              if (!isStoredTokenExpired(data.tokens, data.updatedAt)) {
                setStoredDriveTokens(data.tokens, data.updatedAt);
              } else {
                // Do not hydrate stale/expired OAuth tokens from Firestore
                clearDriveTokens(false);
              }
            }
          }
          recordCollectionState('settings/drive', 'live', { docCount: docSnap.exists() ? 1 : 0, source: 'AuthContext' });
        }, (err) => {
          console.log('Error fetching drive config', err);
          recordCollectionState('settings/drive', 'error', { error: err, source: 'AuthContext' });
        });

        try {
          const userRef = doc(db, 'users', currentUser.uid);
          const userSnap = await getDoc(userRef);
          const isInitialAdmin = currentUser.email?.toLowerCase() === 'wrenad24@gmail.com';
          const fallbackName =
            (currentUser.displayName && !looksLikeRawUid(currentUser.displayName) ? currentUser.displayName.trim() : '') ||
            (currentUser.email ? currentUser.email.split('@')[0] : '') ||
            'Team Member';

          if (userSnap.exists()) {
            const rawData = userSnap.data() as Record<string, any>;
            const rawNameValid = typeof rawData.name === 'string' && rawData.name.trim().length > 0 && !looksLikeRawUid(rawData.name);
            const rawEmailValid = typeof rawData.email === 'string' && rawData.email.trim().length > 0;
            const needsIdentityRepair = !rawData.uid || !rawEmailValid || !rawNameValid || !rawData.role;

            let matchedFields: Record<string, any> = {};
            if (needsIdentityRepair && currentUser.email) {
              const matchedDoc = await findExistingUserDocByEmail(currentUser.email, currentUser.uid);
              if (matchedDoc) {
                const matched = matchedDoc.data;
                matchedFields = stripUndefined({
                  name: matched.name && !looksLikeRawUid(matched.name) ? matched.name : undefined,
                  specialization: matched.specialization,
                  timezone: matched.timezone,
                  availability: matched.availability,
                  statusMessage: matched.statusMessage,
                  isBlocked: matched.isBlocked === true ? true : undefined,
                  role: isInitialAdmin
                    ? 'admin'
                    : matched.role && matched.role !== 'admin'
                      ? matched.role
                      : undefined,
                  legacyUid: matchedDoc.id,
                });
              }
            }

            const resolvedRole: Role = isInitialAdmin
              ? 'admin'
              : ((rawData.role || matchedFields.role || 'hardware') as Role);

            const googlePhoto = currentUser.photoURL || rawData.photoURL || rawData.photoUrl || undefined;
            const needsPhotoSync = Boolean(currentUser.photoURL && rawData.photoURL !== currentUser.photoURL);

            const data: UserProfile = {
              ...matchedFields,
              ...rawData,
              uid: rawData.uid || currentUser.uid,
              name: rawNameValid ? rawData.name.trim() : (matchedFields.name || fallbackName),
              email: rawEmailValid ? rawData.email.trim() : (currentUser.email || ''),
              role: resolvedRole,
              ...(googlePhoto ? { photoURL: googlePhoto } : {}),
            };

            // Check if user is banned or blocked
            if (data.isBlocked) {
              setBlockedMessage('Your account access has been restricted by an administrator. Please contact the lab admin for assistance.');
              await signOut(auth);
              setUser(null);
              setProfile(null);
              setLoading(false);
              return;
            }

            // Backfill missing identity fields & Gmail photoURL safely without touching restricted fields for non-admins
            if (needsIdentityRepair || needsPhotoSync || (isInitialAdmin && rawData.role !== 'admin')) {
              const repairPayload: Record<string, any> = stripUndefined({
                uid: currentUser.uid,
                name: data.name,
                email: data.email,
                photoURL: currentUser.photoURL || undefined,
                legacyUid: data.legacyUid,
                specialization: !rawData.specialization ? matchedFields.specialization : undefined,
                timezone: !rawData.timezone ? matchedFields.timezone : undefined,
                availability: !rawData.availability ? matchedFields.availability : undefined,
                statusMessage: !rawData.statusMessage ? matchedFields.statusMessage : undefined,
                lastSeen: new Date().toISOString(),
              });
              if (!rawData.role || isInitialAdmin) {
                repairPayload.role = resolvedRole;
              }
              await setDoc(userRef, repairPayload, { merge: true }).catch((err) => {
                console.warn('[AuthContext] Failed to repair incomplete user profile:', err);
              });
            }
            setProfile(data);
          } else {
            // Enforce employee roster sign-in policy before auto-creating a new user profile
            let restrictToEmployees = true;
            try {
              const policySnap = await getDoc(doc(db, 'settings', 'signInPolicy'));
              if (policySnap.exists() && policySnap.data()?.restrictToEmployees === false) {
                restrictToEmployees = false;
              }
            } catch {
              // Default to restricted employee sign-in when policy doc is not yet created
            }

            // Check if a pre-created or migrated profile already exists for this email (case-insensitive)
            let matchedEmployeeDoc: { id: string; data: Record<string, any> } | null = null;
            let inheritedFields: Record<string, any> = {};
            if (currentUser.email) {
              matchedEmployeeDoc = await findExistingUserDocByEmail(currentUser.email, currentUser.uid);
              if (matchedEmployeeDoc) {
                const matched = matchedEmployeeDoc.data;
                inheritedFields = stripUndefined({
                  name: matched.name && !looksLikeRawUid(matched.name) ? matched.name : undefined,
                  specialization: matched.specialization,
                  timezone: matched.timezone,
                  availability: matched.availability,
                  statusMessage: matched.statusMessage,
                  canViewAllReports: typeof matched.canViewAllReports === 'boolean' ? matched.canViewAllReports : undefined,
                  isBlocked: matched.isBlocked === true ? true : undefined,
                  role: isInitialAdmin
                    ? 'admin'
                    : matched.role && matched.role !== 'admin'
                      ? matched.role
                      : 'hardware',
                  legacyUid: matchedEmployeeDoc.id,
                });
              }
            }

            if (!isInitialAdmin && restrictToEmployees && !matchedEmployeeDoc) {
              setBlockedMessage(
                `Sign-in is restricted to registered Smart Pyramids Lab employees. "${currentUser.email || 'This email'}" is not listed in Team Hub. Please ask an administrator to add your email first.`
              );
              await signOut(auth);
              setUser(null);
              setProfile(null);
              setLoading(false);
              return;
            }

            // If pre-created account was already blocked, block sign-in immediately
            if (inheritedFields.isBlocked) {
              setBlockedMessage('Your account access has been restricted by an administrator. Please contact the lab admin for assistance.');
              await signOut(auth);
              setUser(null);
              setProfile(null);
              setLoading(false);
              return;
            }

            const nowIso = new Date().toISOString();
            const newProfilePayload = stripUndefined({
              ...inheritedFields,
              uid: currentUser.uid,
              name: inheritedFields.name || fallbackName,
              role: isInitialAdmin ? 'admin' : ((inheritedFields.role as Role) || 'hardware'),
              email: currentUser.email || '',
              photoURL: currentUser.photoURL || undefined,
              isBlocked: false,
              lastSeen: nowIso,
              createdAt: nowIso,
            }) as UserProfile;

            await setDoc(userRef, newProfilePayload);
            setProfile(newProfilePayload);
          }
        } catch (error) {
          console.error("Firestore Auth profile load fallback:", error);
          const meta = extractFirestoreErrorMeta(error);
          logFirestoreEvent({
            level: 'error',
            source: 'AuthContext',
            operation: 'getDoc',
            path: `users/${currentUser.uid}`,
            code: meta.code,
            message: meta.message,
          });
          const isInitialAdmin = currentUser.email?.toLowerCase() === 'wrenad24@gmail.com';
          const fallbackProfile: UserProfile = {
            uid: currentUser.uid,
            name: currentUser.displayName || currentUser.email?.split('@')[0] || 'User',
            role: isInitialAdmin ? 'admin' : 'hardware',
            email: currentUser.email || '',
            isFallback: true,
          };
          setProfile(fallbackProfile);
        }
      } else {
        let savedPreview: string | null = null;
        try {
          savedPreview = localStorage.getItem('sp_preview_mode_user');
        } catch {}
        if (!savedPreview) {
          setUser(null);
          setProfile(null);
          setIsPreviewMode(false);
        }
      }

      setLoading(false);
    });

    return () => {
      unsubscribe();
      if (unsubscribeDrive) unsubscribeDrive();
    };
  }, []);

  const isAdmin = profile?.role === 'admin' || isPrimaryAdmin(user?.email);
  const isHardware = profile?.role === 'hardware' || profile?.role === 'engineer' || profile?.role === 'firmware' || profile?.role === 'cloud' || isAdmin;
  const canViewAllReports = Boolean(profile && !profile.isBlocked);

  const contextValue = useMemo(
    () => ({
      user,
      profile,
      loading,
      isAdmin,
      isHardware,
      canViewAllReports,
      isPreviewMode,
      blockedMessage,
      clearBlockedMessage,
      loginPreview,
      logoutPreview,
      logout,
    }),
    [
      user,
      profile,
      loading,
      isAdmin,
      isHardware,
      canViewAllReports,
      isPreviewMode,
      blockedMessage,
      clearBlockedMessage,
      loginPreview,
      logoutPreview,
      logout,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};
