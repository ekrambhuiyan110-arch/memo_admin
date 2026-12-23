import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../lib/firebase';
import { isAuthorizedAdminUser } from '../utils/firestore';

const DRIVE_TOKEN_STORAGE_KEY = 'memorizer_admin_drive_token';
const DRIVE_TOKEN_META_STORAGE_KEY = 'memorizer_admin_drive_token_v2';
// Google OAuth access tokens expire after ~60 minutes; track 55m to avoid surprise 401 failures.
const DRIVE_TOKEN_TTL_MS = 55 * 60 * 1000;

interface StoredDriveToken {
  token: string;
  expiresAt: number;
  uid: string | null;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthorizedAdmin: boolean;
  authError: string | null;
  driveAccessToken: string | null;
  driveTokenExpiresAt: number | null;
  reconnectingDrive: boolean;
  signInWithGoogle: () => Promise<void>;
  signInBasicWithGoogle: () => Promise<User | null>;
  reconnectGoogleDrive: () => Promise<string | null>;
  clearDriveToken: () => void;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredDriveToken(): StoredDriveToken | null {
  try {
    const raw = window.localStorage.getItem(DRIVE_TOKEN_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredDriveToken>;
      if (
        typeof parsed.token === 'string' &&
        parsed.token.trim() &&
        typeof parsed.expiresAt === 'number' &&
        Date.now() < parsed.expiresAt
      ) {
        return {
          token: parsed.token,
          expiresAt: parsed.expiresAt,
          uid: typeof parsed.uid === 'string' ? parsed.uid : null,
        };
      }
      window.localStorage.removeItem(DRIVE_TOKEN_META_STORAGE_KEY);
    }

    // One-time fallback migration from legacy sessionStorage key
    const legacy = window.sessionStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
    if (legacy && legacy.trim()) {
      const migrated: StoredDriveToken = {
        token: legacy.trim(),
        expiresAt: Date.now() + DRIVE_TOKEN_TTL_MS,
        uid: null,
      };
      window.localStorage.setItem(DRIVE_TOKEN_META_STORAGE_KEY, JSON.stringify(migrated));
      window.sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
      return migrated;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredDriveToken(entry: StoredDriveToken | null) {
  try {
    if (entry && entry.token) {
      window.localStorage.setItem(DRIVE_TOKEN_META_STORAGE_KEY, JSON.stringify(entry));
    } else {
      window.localStorage.removeItem(DRIVE_TOKEN_META_STORAGE_KEY);
    }
    window.sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

function buildDriveReconnectProvider(emailHint?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.readonly');
  if (emailHint) {
    provider.setCustomParameters({ login_hint: emailHint });
  }
  return provider;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [driveTokenState, setDriveTokenState] = useState<StoredDriveToken | null>(() =>
    readStoredDriveToken()
  );
  const [reconnectingDrive, setReconnectingDrive] = useState(false);

  const persistDriveToken = useCallback((token: string, uid: string | null) => {
    const entry: StoredDriveToken = {
      token,
      expiresAt: Date.now() + DRIVE_TOKEN_TTL_MS,
      uid,
    };
    setDriveTokenState(entry);
    writeStoredDriveToken(entry);
  }, []);

  const clearDriveToken = useCallback(() => {
    setDriveTokenState(null);
    writeStoredDriveToken(null);
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return;
    }

    getRedirectResult(auth)
      .then((result) => {
        if (!result) return;
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (credential?.accessToken) {
          persistDriveToken(credential.accessToken, result.user?.uid ?? null);
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : '';
        if (msg) setAuthError(msg);
      });

    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        if (!nextUser) {
          clearDriveToken();
        } else {
          const stored = readStoredDriveToken();
          if (stored && stored.uid && stored.uid !== nextUser.uid) {
            clearDriveToken();
          } else if (stored && !stored.uid) {
            const bound: StoredDriveToken = { ...stored, uid: nextUser.uid };
            setDriveTokenState(bound);
            writeStoredDriveToken(bound);
          } else {
            setDriveTokenState(stored);
          }
        }
        setLoading(false);
      },
      (err) => {
        setAuthError(err.message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [clearDriveToken, persistDriveToken]);

  // Auto-expire token cleanly & keep multiple open tabs in sync
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DRIVE_TOKEN_META_STORAGE_KEY) {
        const stored = readStoredDriveToken();
        setDriveTokenState(stored);
      }
    };
    const checkExpiry = () => {
      setDriveTokenState((prev) => {
        if (!prev) return prev;
        if (Date.now() >= prev.expiresAt) {
          writeStoredDriveToken(null);
          return null;
        }
        return prev;
      });
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', checkExpiry);
    document.addEventListener('visibilitychange', checkExpiry);

    let timer: number | undefined;
    if (driveTokenState) {
      const remaining = driveTokenState.expiresAt - Date.now();
      if (remaining <= 0) {
        writeStoredDriveToken(null);
        setDriveTokenState(null);
      } else {
        timer = window.setTimeout(checkExpiry, remaining + 250);
      }
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', checkExpiry);
      document.removeEventListener('visibilitychange', checkExpiry);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [driveTokenState]);

  const signInWithGoogle = async () => {
    if (!auth) return;
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        persistDriveToken(credential.accessToken, result.user?.uid ?? null);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const isStandaloneWindow =
        typeof window !== 'undefined' && window.self === window.top;
      if (
        isStandaloneWindow &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/cancelled-popup-request')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(
            redirectErr instanceof Error
              ? redirectErr.message
              : 'Unable to sign in with Google.'
          );
          return;
        }
      }
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in was cancelled before completing Google authentication.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Pop-up was blocked by the browser. Please allow pop-ups and try again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    }
  };

  const signInBasicWithGoogle = async (): Promise<User | null> => {
    if (!auth) return null;
    setAuthError(null);
    const basicProvider = new GoogleAuthProvider();
    try {
      const result = await signInWithPopup(auth, basicProvider);
      return result.user ?? null;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('সাইন-ইন বাতিল করা হয়েছে।');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('ব্রাউজার পপ-আপ ব্লক করেছে। পপ-আপ অনুমতি দিয়ে আবার চেষ্টা করুন।');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google সাইন-ইন ব্যর্থ হয়েছে।');
      }
      return null;
    }
  };

  const reconnectGoogleDrive = async (): Promise<string | null> => {
    if (!auth) return null;
    setReconnectingDrive(true);
    setAuthError(null);
    try {
      const provider = auth.currentUser?.email
        ? buildDriveReconnectProvider(auth.currentUser.email)
        : googleProvider;
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken ?? null;
      if (token) {
        persistDriveToken(token, result.user?.uid ?? auth.currentUser?.uid ?? null);
      }
      return token;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google Drive authorization popup was closed.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Browser blocked the Google Drive authorization popup.');
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Unable to reconnect Google Drive.'
        );
      }
      return null;
    } finally {
      setReconnectingDrive(false);
    }
  };

  const signOutUser = async () => {
    if (!auth) return;
    setAuthError(null);
    clearDriveToken();
    await signOut(auth);
  };

  const isAuthorizedAdmin = isAuthorizedAdminUser(user);
  const driveAccessToken =
    driveTokenState && Date.now() < driveTokenState.expiresAt
      ? driveTokenState.token
      : null;
  const driveTokenExpiresAt = driveAccessToken ? driveTokenState?.expiresAt ?? null : null;

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthorizedAdmin,
        authError,
        driveAccessToken,
        driveTokenExpiresAt,
        reconnectingDrive,
        signInWithGoogle,
        signInBasicWithGoogle,
        reconnectGoogleDrive,
        clearDriveToken,
        signOutUser,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
