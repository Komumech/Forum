import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ErrorFeedbackModal } from './components/ErrorFeedbackModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useAuth } from './context/AuthContext';
import { initPushSoundBridge } from './utils/pushNotifications';
import { recordSiteVisit } from './utils/siteAnalytics';

const Home = lazy(() => import('./pages/Home'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MeetingPage = lazy(() => import('./pages/MeetingPage'));
const IsolatedFeed = lazy(() => import('./pages/IsolatedFeed'));
const InvitePage = lazy(() => import('./pages/InvitePage'));
const SharedItemPage = lazy(() => import('./pages/SharedItemPage'));
const MeetingsCountPage = lazy(() => import('./pages/MeetingsCountPage'));
const FeedbackPage = lazy(() => import('./pages/FeedbackPage'));
const ProgrammaticSeoPage = lazy(() => import('./pages/ProgrammaticSeoPage'));
const SolutionsHubPage = lazy(() => import('./pages/SolutionsHubPage'));
const FaqHubPage = lazy(() => import('./pages/FaqHubPage'));
const FaqDetailPage = lazy(() => import('./pages/FaqDetailPage'));
const FeaturesPage = lazy(() => import('./pages/FeaturesPage'));
const SecurityPage = lazy(() => import('./pages/SecurityPage'));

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

export default function App() {
  useEffect(() => {
    initPushSoundBridge();
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <SiteVisitTracker />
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
