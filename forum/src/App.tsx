import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ErrorFeedbackModal } from './components/ErrorFeedbackModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useAuth } from './context/AuthContext';
import {
  initPushSoundBridge,
  syncPushSubscriptionIfGranted,
  triggerMeetingRemindersSweep,
} from './utils/pushNotifications';
import { recordSiteVisit } from './utils/siteAnalytics';

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        return await factory();
      } catch (secondErr) {
        if (typeof window !== 'undefined') {
          try {
            const lastReload = Number(sessionStorage.getItem('forum_chunk_reload_at') || '0');
            if (Date.now() - lastReload > 15000) {
              sessionStorage.setItem('forum_chunk_reload_at', String(Date.now()));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          } catch {}
        }
        throw secondErr || firstErr;
      }
    }
  });
}

const Home = lazyWithRetry(() => import('./pages/Home'));
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const MeetingPage = lazyWithRetry(() => import('./pages/MeetingPage'));
const IsolatedFeed = lazyWithRetry(() => import('./pages/IsolatedFeed'));
const InvitePage = lazyWithRetry(() => import('./pages/InvitePage'));
const SharedItemPage = lazyWithRetry(() => import('./pages/SharedItemPage'));
const MeetingsCountPage = lazyWithRetry(() => import('./pages/MeetingsCountPage'));
const FeedbackPage = lazyWithRetry(() => import('./pages/FeedbackPage'));
const ProgrammaticSeoPage = lazyWithRetry(() => import('./pages/ProgrammaticSeoPage'));
const SolutionsHubPage = lazyWithRetry(() => import('./pages/SolutionsHubPage'));
const FaqHubPage = lazyWithRetry(() => import('./pages/FaqHubPage'));
const FaqDetailPage = lazyWithRetry(() => import('./pages/FaqDetailPage'));
const FeaturesPage = lazyWithRetry(() => import('./pages/FeaturesPage'));
const SecurityPage = lazyWithRetry(() => import('./pages/SecurityPage'));

function RouteLoaderFallback() {
  return (
    <div className="min-h-screen bg-white flex items-center justify-center">
      <div className="w-7 h-7 border-2 border-slate-300 border-t-slate-700 rounded-full animate-spin" />
    </div>
  );
}

function hasCachedAuthSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem('forum_has_session') === '1';
  } catch {
    return false;
  }
}

function HomeRoute() {
  const { user, loading } = useAuth();
  if (user || (loading && hasCachedAuthSession())) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Home />;
}

function SiteVisitTracker() {
  const { user, loading } = useAuth();
  const location = useLocation();

  useEffect(() => {
    const triggerVisit = () => {
      void recordSiteVisit({
        pathname: location.pathname,
        isSignedIn: Boolean(user),
      });
    };

    const delayMs = loading ? 550 : 120;
    const timer = window.setTimeout(triggerVisit, delayMs);

    const handleWakeOrOnline = () => {
      if (document.visibilityState === 'visible') {
        triggerVisit();
      }
    };
    window.addEventListener('online', handleWakeOrOnline);
    document.addEventListener('visibilitychange', handleWakeOrOnline);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', handleWakeOrOnline);
      document.removeEventListener('visibilitychange', handleWakeOrOnline);
    };
  }, [loading, location.pathname, user]);

  return null;
}

function BackgroundReminderBridge() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    const syncAndSweep = () => {
      if (document.visibilityState === 'hidden') return;
      void user.getIdToken().then((token) => syncPushSubscriptionIfGranted(token)).catch(() => {});
      void triggerMeetingRemindersSweep();
    };
    const initTimer = window.setTimeout(syncAndSweep, 2000);
    const interval = window.setInterval(syncAndSweep, 120_000);
    window.addEventListener('online', syncAndSweep);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
      window.removeEventListener('online', syncAndSweep);
    };
  }, [user]);

  return null;
}

export default function App() {
  useEffect(() => {
    initPushSoundBridge();
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <SiteVisitTracker />
      <BackgroundReminderBridge />
      <Suspense fallback={<RouteLoaderFallback />}>
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/home" element={<Navigate to="/" replace />} />
          <Route path="/landing" element={<Navigate to="/" replace />} />
          <Route path="/welcome" element={<Navigate to="/" replace />} />

          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/meeting/:id" element={<MeetingPage />} />
          <Route path="/invite/:id" element={<InvitePage />} />
          <Route path="/shared/:shareId" element={<SharedItemPage />} />

          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/security" element={<SecurityPage />} />
          <Route path="/privacy" element={<Navigate to="/security" replace />} />
          <Route path="/trust" element={<Navigate to="/security" replace />} />
          <Route path="/encryption" element={<Navigate to="/security" replace />} />

          <Route path="/faq" element={<FaqHubPage />} />
          <Route path="/faq/:slug" element={<FaqDetailPage />} />
          <Route path="/help" element={<Navigate to="/faq" replace />} />
          <Route path="/support" element={<Navigate to="/faq" replace />} />
          <Route path="/guides" element={<Navigate to="/faq" replace />} />

          <Route path="/solutions" element={<SolutionsHubPage />} />
          <Route path="/workflows" element={<Navigate to="/solutions" replace />} />
          <Route path="/use-cases" element={<Navigate to="/solutions" replace />} />
          <Route path="/compare" element={<Navigate to="/solutions" replace />} />
          <Route path="/integrations" element={<Navigate to="/solutions" replace />} />
          <Route path="/use-cases/:slug" element={<ProgrammaticSeoPage category="use-cases" />} />
          <Route path="/compare/:slug" element={<ProgrammaticSeoPage category="compare" />} />
          <Route path="/integrations/:slug" element={<ProgrammaticSeoPage category="integrations" />} />

          <Route path="/count" element={<MeetingsCountPage />} />
          <Route path="/stats" element={<MeetingsCountPage />} />
          <Route path="/feedback" element={<FeedbackPage />} />

          <Route path="/isolated-feed/:room/:identity" element={<IsolatedFeed />} />
          <Route path="/feed/:room/:identity" element={<IsolatedFeed />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <OfflineIndicator />
      <ErrorFeedbackModal />
    </div>
  );
}
