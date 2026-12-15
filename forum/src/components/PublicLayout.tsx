import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Menu, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { getSeoPagesByCategory } from '../data/seoPages';
import { FAQ_GUIDES } from '../data/faqPages';
import { cn } from '../lib/utils';
import { issueRoomCreatorToken } from '../utils/tabSessionLock';
import { X_URL, X_HANDLE } from '../data/publicRoutesMeta';

interface PublicLayoutProps {
  children: React.ReactNode;
  onStartMeeting?: () => void;
}

export default function PublicLayout({ children, onStartMeeting }: PublicLayoutProps) {
  const { user, login, isLoggingIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const lastScrollY = useRef(0);

  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY < 10) {
        setIsVisible(true);
      } else if (currentScrollY > lastScrollY.current && currentScrollY > 70) {
        setIsVisible(false);
      } else {
        setIsVisible(true);
      }
      lastScrollY.current = currentScrollY;
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const handlePrimaryAction = () => {
    if (user) {
      navigate('/dashboard');
      return;
    }
    if (onStartMeeting) {
      onStartMeeting();
      return;
    }
    const randomCode = Math.random().toString(36).substring(2, 10);
    issueRoomCreatorToken(randomCode);
    navigate(`/meeting/${randomCode}`);
  };

  const navItems = [
    { label: 'Features', to: '/features' },
    { label: 'Solutions', to: '/solutions' },
    { label: 'FAQ', to: '/faq' },
    { label: 'Security', to: '/security' },
    { label: 'Counter', to: '/count' },
  ];

  const isActivePath = (path: string) =>
    location.pathname === path ||
    (path === '/faq' && location.pathname.startsWith('/faq/')) ||
    (path === '/solutions' &&
      (location.pathname.startsWith('/use-cases/') ||
        location.pathname.startsWith('/compare/') ||
        location.pathname.startsWith('/integrations/')));

  return (
    <div className="min-h-screen bg-[#FBFBFA] text-slate-900 flex flex-col font-sans selection:bg-emerald-50 selection:text-emerald-900">
      {/* Three-Zone Top Bar Contract */}
      <header
        className={cn(
          'sticky top-0 z-50 bg-[#FBFBFA]/95 backdrop-blur-sm transition-transform duration-200',
          isVisible ? 'translate-y-0' : '-translate-y-full'
        )}
      >
        <div className="max-w-6xl mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src="/forum-logo.png?v=2"
              className="w-7 h-7 object-contain"
              alt="Komu Forum"
              referrerPolicy="no-referrer"
            />
            <span className="text-lg font-semibold tracking-tight text-slate-900">Komu Forum</span>
          </Link>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  'hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0',
                  isActivePath(item.to) && 'text-slate-900 underline underline-offset-4'
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action + Mobile Menu Trigger */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 rounded-xl text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                <LayoutDashboard size={14} />
                <span>Dashboard</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartMeeting ? login : handlePrimaryAction}
                disabled={onStartMeeting ? isLoggingIn : false}
                className="hidden md:inline-flex bg-slate-900 hover:bg-slate-800 text-white items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {onStartMeeting ? (
                  <>
                    {isLoggingIn ? (
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <img
                        src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
                        className="w-3.5 h-3.5 shrink-0 brightness-0 invert"
                        alt="Google"
                      />
                    )}
                    <span>Sign in</span>
                  </>
                ) : (
                  <span>Start Meeting</span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              className="md:hidden p-2 -mr-2 text-slate-700 hover:text-slate-900 rounded-xl hover:bg-stone-100 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>

        {/* Clean Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.15 }}
              className="md:hidden bg-white shadow-lg overflow-hidden"
            >
              <div className="px-6 py-5 space-y-4">
                <div className="flex flex-col space-y-3 text-sm font-medium text-slate-700">
                  {navItems.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      className="py-1 hover:text-slate-900"
                    >
                      {item.label}
                    </Link>
                  ))}
                  <Link
                    to="/feedback"
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-1 hover:text-slate-900"
                  >
                    Feedback
                  </Link>
                </div>
                <div className="pt-3 flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate('/dashboard');
                    }}
                    className="w-full py-3 px-4 bg-stone-100 hover:bg-stone-200/70 text-slate-900 rounded-xl text-xs font-medium flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <LayoutDashboard size={14} />
                    <span>Open Dashboard</span>
                  </button>
                  {!user && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        login();
                      }}
                      disabled={isLoggingIn}
                      className="w-full py-3 px-4 bg-stone-100 hover:bg-stone-200/70 text-slate-900 rounded-xl text-xs font-medium flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <img
                        src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
                        className="w-3.5 h-3.5 shrink-0"
                        alt="Google"
                      />
                      <span>Sign in with Google</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <div className="flex-1 flex flex-col">{children}</div>

      {/* Comprehensive Crawlable Cross-Linking Footer */}
      <footer className="bg-white text-slate-600 py-16 px-6 sm:px-10">
        <div className="max-w-6xl mx-auto space-y-12">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8 pb-12">
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-900">Platform</p>
              <ul className="space-y-2.5 text-xs text-slate-600">
                <li><Link to="/" className="hover:text-slate-900 transition-colors">Home</Link></li>
                <li><Link to="/features" className="hover:text-slate-900 transition-colors">Features & Specs</Link></li>
                <li><Link to="/solutions" className="hover:text-slate-900 transition-colors">Solutions Hub</Link></li>
                <li><Link to="/faq" className="hover:text-slate-900 transition-colors">Help Center & FAQ</Link></li>
                <li><Link to="/security" className="hover:text-slate-900 transition-colors">Security & Privacy</Link></li>
                <li><Link to="/count" className="hover:text-slate-900 transition-colors">Meetings Counter</Link></li>
                <li><Link to="/feedback" className="hover:text-slate-900 transition-colors">Community Ratings</Link></li>
                <li>
                  <a
                    href={X_URL}
                    target="_blank"
                    rel="noopener noreferrer me"
                    className="hover:text-slate-900 transition-colors inline-flex items-center gap-1.5"
                  >
                    <span>X ({X_HANDLE})</span>
                  </a>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-900">Use Cases</p>
              <ul className="space-y-2.5 text-xs text-slate-600">
                {getSeoPagesByCategory('use-cases').map((p) => (
                  <li key={p.slug}>
                    <Link to={`/use-cases/${p.slug}`} className="hover:text-slate-900 transition-colors">
                      {p.seoTitle.split('|')[0].trim()}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-900">Compare & Integrate</p>
              <ul className="space-y-2.5 text-xs text-slate-600">
                {getSeoPagesByCategory('compare').map((p) => (
                  <li key={p.slug}>
                    <Link to={`/compare/${p.slug}`} className="hover:text-slate-900 transition-colors">
                      {p.seoTitle.split('—')[0].trim()}
                    </Link>
                  </li>
                ))}
                {getSeoPagesByCategory('integrations').map((p) => (
                  <li key={p.slug}>
                    <Link to={`/integrations/${p.slug}`} className="hover:text-slate-900 transition-colors">
                      {p.seoTitle.split('|')[0].trim()}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-900">Help Guides</p>
              <ul className="space-y-2.5 text-xs text-slate-600">
                {FAQ_GUIDES.slice(0, 7).map((g) => (
                  <li key={g.slug}>
                    <Link to={`/faq/${g.slug}`} className="hover:text-slate-900 transition-colors">
                      {g.title}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link to="/faq" className="font-medium text-slate-900 hover:underline">
                    View all 11 guides
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2.5">
              <img src="/forum-logo.png?v=2" className="w-5 h-5 object-contain" alt="Komu Forum" referrerPolicy="no-referrer" />
              <span className="font-semibold text-slate-900">Komu Forum</span>
              <span aria-hidden="true">·</span>
              <span>Browser Video Meetings & Collaborative Workspace</span>
            </div>

            <div className="flex flex-wrap items-center gap-5">
              <a
                href={X_URL}
                target="_blank"
                rel="noopener noreferrer me"
                aria-label={`Komu Forum on X (${X_HANDLE})`}
                className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-900 font-medium transition-colors whitespace-nowrap"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="w-3.5 h-3.5 fill-current shrink-0">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
                <span>{X_HANDLE}</span>
              </a>
              <a href="/sitemap.xml" className="hover:text-slate-900 transition-colors">Sitemap</a>
              <a href="/llms.txt" className="hover:text-slate-900 transition-colors">LLMs.txt</a>
              <a href="mailto:komumech@gmail.com" className="hover:text-slate-900 transition-colors">Contact Support</a>
              <span>© 2026 Komu Forum</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
