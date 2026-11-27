import { Routes, Route, Navigate } from 'react-router-dom';
import Home from './pages/Home';
import Dashboard from './pages/Dashboard';
import MeetingPage from './pages/MeetingPage';
import IsolatedFeed from './pages/IsolatedFeed';
import InvitePage from './pages/InvitePage';
import MeetingsCountPage from './pages/MeetingsCountPage';
import FeedbackPage from './pages/FeedbackPage';
import ProgrammaticSeoPage from './pages/ProgrammaticSeoPage';
import SolutionsHubPage from './pages/SolutionsHubPage';
import FaqHubPage from './pages/FaqHubPage';
import FaqDetailPage from './pages/FaqDetailPage';
import FeaturesPage from './pages/FeaturesPage';
import SecurityPage from './pages/SecurityPage';
import { ErrorFeedbackModal } from './components/ErrorFeedbackModal';
import { useAuth } from './context/AuthContext';

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-gray-400 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white">
      <Routes>
        <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <Home />} />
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
      <ErrorFeedbackModal />
    </div>
  );
}
