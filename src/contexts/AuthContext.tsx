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

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthorizedAdmin: boolean;
  authError: string | null;
  driveAccessToken: string | null;
  reconnectingDrive: boolean;
  signInWithGoogle: () => Promise<void>;
  reconnectGoogleDrive: () => Promise<string | null>;
  clearDriveToken: () => void;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredDriveToken(): string | null {
  try {
    return window.sessionStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredDriveToken(token: string | null) {
  try {
    if (token) {
      window.sessionStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(() =>
    readStoredDriveToken()
  );
  const [reconnectingDrive, setReconnectingDrive] = useState(false);

  const clearDriveToken = useCallback(() => {
    setDriveAccessToken(null);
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
          setDriveAccessToken(credential.accessToken);
          writeStoredDriveToken(credential.accessToken);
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
        }
        setLoading(false);
      },
      (err) => {
        setAuthError(err.message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [clearDriveToken]);

  const signInWithGoogle = async () => {
    if (!auth) return;
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setDriveAccessToken(credential.accessToken);
        writeStoredDriveToken(credential.accessToken);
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

  const reconnectGoogleDrive = async (): Promise<string | null> => {
    if (!auth) return null;
    setReconnectingDrive(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken ?? null;
      if (token) {
        setDriveAccessToken(token);
        writeStoredDriveToken(token);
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

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthorizedAdmin,
        authError,
        driveAccessToken,
        reconnectingDrive,
        signInWithGoogle,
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
