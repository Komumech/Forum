import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User, onAuthStateChanged, GoogleAuthProvider } from 'firebase/auth';
import { auth, komuAuth, googleProvider, signInWithPopup, signOut, signInWithCredential } from '../firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

import { MeetingThemeMode, MeetingWaveColorId } from '../utils/meetingAppearance';
import { clearDriveAccessToken } from '../utils/googleDriveSync';
import {
  getNotificationSupportStatus,
  getPushPreferences,
  initPushSoundBridge,
  subscribeToBackgroundWebPush,
} from '../utils/pushNotifications';
import {
  NotificationSoundId,
  saveNotificationSoundPreference,
} from '../utils/notificationSounds';
import { getHighResAvatarUrl } from '../utils/avatarUrl';
import { isStatsOwnerUser } from '../utils/siteAnalytics';

interface UserPreferences {
  displayName: string;
  theme: 'light' | 'dark';
  meetingTheme?: MeetingThemeMode;
  meetingThemeRolloutV1?: boolean;
  seenThemeTipV1?: boolean;
  meetingWaveColor?: MeetingWaveColorId;
  ultraCleanAudio?: boolean;
  notificationSound?: NotificationSoundId;
  lastRoom?: string;
  lastJoinedAt?: string;
}

interface AuthContextType {
  user: User | null;
  komuUser: User | null;
  loading: boolean;
  isLoggingIn: boolean;
  authError: string | null;
  preferences: UserPreferences | null;
  login: () => Promise<void>;
  komuLogin: () => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
  updatePreferences: (prefs: Partial<UserPreferences>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [komuUser, setKomuUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);

  useEffect(() => {
    let active = true;
    let hydrated = false;

    initPushSoundBridge(async (renewedSub) => {
      try {
        const current = auth.currentUser;
        if (!current) return;
        const token = await current.getIdToken();
        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ subscription: renewedSub }),
        });
      } catch {}
    });

    // Extended fallback only in case IndexedDB/Firebase hangs completely
    const safetyTimeout = setTimeout(() => {
      if (active) setLoading(false);
    }, 5000);

    // Wait for persisted IndexedDB/localStorage Firebase session before resolving loading state
    const readyPromise: Promise<void> | undefined = (auth as any).authStateReady?.();
    if (readyPromise && typeof readyPromise.then === 'function') {
      void readyPromise
        .then(() => {
          if (!active) return;
          hydrated = true;
          clearTimeout(safetyTimeout);
          const current = auth.currentUser;
          setUser(current);
          setKomuUser(current);
          setLoading(false);
          try {
            if (current) localStorage.setItem('forum_has_session', '1');
            else localStorage.removeItem('forum_has_session');
            if (isStatsOwnerUser(current)) localStorage.setItem('forum_admin_manifest_hint', '1');
            else localStorage.removeItem('forum_admin_manifest_hint');
          } catch {}
        })
        .catch(() => {});
    }

    // Listen for main app auth changes
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      if (!active) return;
      // Ignore transient initial null emissions when a cached session is still hydrating via authStateReady
      let hasCached = false;
      try {
        hasCached = localStorage.getItem('forum_has_session') === '1';
      } catch {}

      const current = u || auth.currentUser;
      if (current || hydrated || !hasCached || !readyPromise) {
        clearTimeout(safetyTimeout);
        setUser(current);
        setKomuUser(current);
        setLoading(false);
      }

      try {
        if (u) {
          hydrated = true;
          localStorage.setItem('forum_has_session', '1');
          if (isStatsOwnerUser(u)) localStorage.setItem('forum_admin_manifest_hint', '1');
          else localStorage.removeItem('forum_admin_manifest_hint');
        } else if (hydrated || !hasCached || !readyPromise) {
          localStorage.removeItem('forum_has_session');
          localStorage.removeItem('forum_admin_manifest_hint');
        }
      } catch {}
      
      if (u) {
        setAuthError(null);
        // Non-blocking background sync for profile, presence status, and preferences
        (async () => {
          try {
            const profileRef = doc(db, 'userProfiles', u.uid);
            const existingProfile = await getDoc(profileRef);
            const existingData = existingProfile.exists() ? existingProfile.data() : undefined;
            const existingStatus = existingData?.status;
            const isCurrentlyInMeetingRoute =
              typeof window !== 'undefined' && window.location.pathname.startsWith('/meeting/');
            const prevNonMeetingStatus =
              existingData?.previousStatus &&
              existingData.previousStatus !== 'in_meeting' &&
              existingData.previousStatus !== 'offline'
                ? existingData.previousStatus
                : 'available';

            let resolvedStatus =
              existingStatus && existingStatus !== 'offline' ? existingStatus : 'available';
            if (resolvedStatus === 'in_meeting' && !isCurrentlyInMeetingRoute) {
              resolvedStatus = prevNonMeetingStatus;
            }

            await setDoc(profileRef, {
              uid: u.uid,
              displayName: u.displayName,
              email: u.email?.toLowerCase() || u.email,
              photoURL: getHighResAvatarUrl(u.photoURL) || u.photoURL,
              isOnline: true,
              status: resolvedStatus,
              ...(isCurrentlyInMeetingRoute ? {} : { currentRoomId: null, inMeetingHeartbeat: null }),
              lastSeen: new Date().toISOString()
            }, { merge: true });

            const docRef = doc(db, 'users', u.uid);
            const docSnap = await getDoc(docRef);
            if (docSnap.exists()) {
              const data = docSnap.data() as UserPreferences;
              setPreferences(data);
              if (data.notificationSound) {
                saveNotificationSoundPreference(data.notificationSound);
              }
            } else {
              const defaultPrefs: UserPreferences = {
                displayName: u.displayName || 'Guest',
                theme: 'light',
              };
              await setDoc(docRef, defaultPrefs);
              setPreferences(defaultPrefs);
            }

            if (getNotificationSupportStatus() === 'granted' && getPushPreferences().enabled) {
              const idToken = await u.getIdToken().catch(() => '');
              if (idToken) {
                void subscribeToBackgroundWebPush(idToken);
              }
            }
          } catch (error) {
            console.warn("Background preferences sync skipped:", error);
          }
        })();
      } else if (hydrated || !hasCached || !readyPromise) {
        setPreferences(null);
        clearDriveAccessToken();
      }
    });

    const handlePageHide = (e: PageTransitionEvent) => {
      if (e?.persisted) return;
      const current = auth.currentUser;
      if (current) {
        void setDoc(doc(db, 'userProfiles', current.uid), {
          isOnline: false,
          status: 'offline',
          currentRoomId: null,
          inMeetingHeartbeat: null,
          lastSeen: new Date().toISOString()
        }, { merge: true }).catch(() => {});
      }
    };
    const handleVisibilityWake = () => {
      if (document.visibilityState === 'visible' && auth.currentUser) {
        const inMeeting = typeof window !== 'undefined' && window.location.pathname.startsWith('/meeting/');
        void setDoc(doc(db, 'userProfiles', auth.currentUser.uid), {
          isOnline: true,
          ...(inMeeting ? {} : { status: 'available' }),
          lastSeen: new Date().toISOString()
        }, { merge: true }).catch(() => {});
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityWake);

    return () => {
      active = false;
      clearTimeout(safetyTimeout);
      unsubscribe();
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityWake);
    };
  }, []);

  const login = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: any) {
      console.error("Login failed:", error);
      if (error?.code === 'auth/unauthorized-domain') {
        setAuthError('This domain is not authorized for sign-in. Please add the app domain to Authentication authorized domains.');
      } else if (error?.code === 'auth/configuration-not-found' || error?.code === 'auth/operation-not-allowed') {
        setAuthError('Google sign-in is not currently enabled for this workspace. Please enable Google under authentication settings.');
      } else if (error?.code === 'auth/popup-blocked') {
        setAuthError('Sign-in popup was blocked by your browser. Please allow popups for this site and try again.');
      } else if (error?.code !== 'auth/popup-closed-by-user' && error?.code !== 'auth/cancelled-popup-request') {
        setAuthError(error?.message || 'Google sign-in could not be completed.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const komuLogin = async () => {
    if (!user) {
      await login();
    }
  };

  const logout = async () => {
    try {
      try {
        localStorage.removeItem('forum_has_session');
        localStorage.removeItem('forum_admin_manifest_hint');
      } catch {}
      clearDriveAccessToken();
      if (auth.currentUser) {
        await setDoc(doc(db, 'userProfiles', auth.currentUser.uid), {
          isOnline: false,
          status: 'offline',
          lastSeen: new Date().toISOString()
        }, { merge: true }).catch(() => {});
      }
      await signOut(auth);
      setAuthError(null);
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  const clearAuthError = () => {
    setAuthError(null);
  };

  const updatePreferences = async (newPrefs: Partial<UserPreferences>) => {
    if (!user) return;
    const path = `users/${user.uid}`;
    try {
      const docRef = doc(db, 'users', user.uid);
      setPreferences((prev) => ({
        ...(prev || {
          displayName: user.displayName || 'Guest',
          theme: 'light',
        }),
        ...newPrefs,
      }));
      await setDoc(docRef, newPrefs, { merge: true });
    } catch (error) {
      console.error('Firestore Error:', JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        operationType: 'update',
        path,
        authInfo: {
          userId: auth.currentUser?.uid,
          email: auth.currentUser?.email,
          emailVerified: auth.currentUser?.emailVerified,
        },
      }));
    }
  };

  return (
    <AuthContext.Provider value={{ user, komuUser, loading, isLoggingIn, authError, preferences, login, komuLogin, logout, clearAuthError, updatePreferences }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
