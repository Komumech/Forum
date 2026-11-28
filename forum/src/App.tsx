import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ErrorFeedbackModal } from './components/ErrorFeedbackModal';
import { useAuth } from './context/AuthContext';

const Home = lazy(() => import('./pages/Home'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MeetingPage = lazy(() => import('./pages/MeetingPage'));
const IsolatedFeed = lazy(() => import('./pages/IsolatedFeed'));
const InvitePage = lazy(() => import('./pages/InvitePage'));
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

function HomeRoute() {
  const { user } = useAuth();
  if (user) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Home />;
}

export default function App() {
  return (
    <div className="min-h-screen bg-white">
      <Suspense fallback={<RouteLoaderFallback />}>
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/home" element={<Navigate to="/" replace />} />
          <Route path="/landing" element={<Navigate to="/" replace />} />
          <Route path="/welcome" element={<Navigate to="/" replace />} />

          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/meeting/:id" element={<MeetingPage />} />
          <Route path="/invite/:id" element={<InvitePage />} />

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
          <Route path="/stats" element={<Navigate to="/count" replace />} />
          <Route path="/feedback" element={<FeedbackPage />} />

          <Route path="/isolated-feed/:room/:identity" element={<IsolatedFeed />} />
          <Route path="/feed/:room/:identity" element={<IsolatedFeed />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <ErrorFeedbackModal />
    </div>
  );
}
