import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  Video, Plus, 
  Workflow, PenTool, FileText, Check,
  Lock, Monitor, LayoutDashboard,
  X, ArrowRight, Minus, Share2, AlertCircle, Menu
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/utils';
import { db } from '../firebase';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { SendErrorFeedbackButton } from '../components/ErrorFeedbackModal';
import { getSeoPagesByCategory } from '../data/seoPages';
import { useDocumentSeo } from '../utils/useDocumentSeo';

export default function Home() {
  const [roomCode, setRoomCode] = useState('');
  const [activeTab, setActiveTab] = useState<'video' | 'board' | 'notes'>('video');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const navigate = useNavigate();
  const { user, login, loading, isLoggingIn, authError, clearAuthError } = useAuth();

  // Guest Join / Create Modal State
  const [isGuestModalOpen, setIsGuestModalOpen] = useState(false);
  const [guestModalMode, setGuestModalMode] = useState<'create' | 'join'>('create');
  const [guestUsername, setGuestUsername] = useState(() => {
    return typeof window !== 'undefined' ? localStorage.getItem('forum_guest_username') || '' : '';
  });
  const [guestRoomCode, setGuestRoomCode] = useState('');
  const [usernameError, setUsernameError] = useState('');

  const [isVisible, setIsVisible] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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

  const openGuestModal = (mode: 'create' | 'join', initialCode = '') => {
    setGuestModalMode(mode);
    setGuestRoomCode(initialCode || roomCode);
    setUsernameError('');
    setIsGuestModalOpen(true);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = roomCode
      .trim()
      .replace(/^https?:\/\/[^/]+\/(?:meeting|invite)\//i, '')
      .replace(/[?#].*$/, '')
      .trim();
    if (!cleanCode) return;

    if (user) {
      navigate(`/meeting/${cleanCode}`);
    } else {
      openGuestModal('join', cleanCode);
    }
  };

  const handleNewMeeting = () => {
    const randomCode = Math.random().toString(36).substring(2, 10);
    const hostId = user ? user.uid : `guest_${randomCode}`;
    const hostEmail = user?.email || "";
    const hostName = user?.displayName || user?.email?.split('@')[0] || "Host";

    try {
      localStorage.setItem(`forum_room_host_${randomCode}`, 'true');
    } catch (e) {}

    // Persist meeting in Firestore so host is recognized across devices
    setDoc(doc(db, 'meetings', randomCode), {
      roomId: randomCode,
      title: `Meeting ${randomCode}`,
      hostId,
      hostEmail,
      hostName,
      createdBy: hostEmail || hostName,
      participants: user ? [user.uid] : [],
      createdAt: serverTimestamp(),
      startTime: serverTimestamp(),
      isMeeting: true,
      isInstant: true,
      status: 'active'
    }, { merge: true }).catch(err => console.warn("Firestore meeting registration:", err));

    setDoc(doc(db, 'rooms', randomCode), {
      hostId,
      hostEmail,
      hostName,
      createdAt: Date.now(),
      lobby: false,
      admittedList: [hostId, hostEmail, hostName].filter(Boolean)
    }, { merge: true }).catch(err => console.warn("Firestore room registration:", err));

    if (user) {
      navigate(`/meeting/${randomCode}`);
    } else {
      openGuestModal('create', randomCode);
    }
  };

  const handleGuestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = guestUsername.trim();
    if (!trimmedUser) {
      setUsernameError('Please enter a username or display name');
      return;
    }

    localStorage.setItem('forum_guest_username', trimmedUser);

    if (guestModalMode === 'create') {
      const randomCode = guestRoomCode || Math.random().toString(36).substring(2, 10);
      try {
        localStorage.setItem(`forum_room_host_${randomCode}`, 'true');
      } catch (e) {}

      // Persist meeting in Firestore with guest username as host
      setDoc(doc(db, 'meetings', randomCode), {
        roomId: randomCode,
        title: `Meeting ${randomCode}`,
        hostId: `guest_${randomCode}`,
        hostEmail: "",
        hostName: trimmedUser,
        createdBy: trimmedUser,
        participants: [],
        createdAt: serverTimestamp(),
        startTime: serverTimestamp(),
        isMeeting: true,
        isInstant: true,
        status: 'active'
      }, { merge: true }).catch(err => console.warn("Firestore guest meeting registration:", err));

      setDoc(doc(db, 'rooms', randomCode), {
        hostId: `guest_${randomCode}`,
        hostEmail: "",
        hostName: trimmedUser,
        createdAt: Date.now(),
        lobby: false,
        admittedList: [`guest_${randomCode}`, trimmedUser]
      }, { merge: true }).catch(err => console.warn("Firestore room registration:", err));

      navigate(`/meeting/${randomCode}?name=${encodeURIComponent(trimmedUser)}`);
    } else {
      const cleanCode = (guestRoomCode || roomCode)
        .trim()
        .replace(/^https?:\/\/[^/]+\/(?:meeting|invite)\//i, '')
        .replace(/[?#].*$/, '')
        .trim();
      if (!cleanCode) {
        setUsernameError('Please enter a valid room code or link');
        return;
      }
      navigate(`/meeting/${cleanCode}?name=${encodeURIComponent(trimmedUser)}`);
    }
    setIsGuestModalOpen(false);
  };

  const toggleFaq = (index: number) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  const features = {
    video: {
      title: "Crystal Clear HD Video & Audio",
      desc: "High-definition video calls with low-latency routing, active speaker highlighting, and automated bandwidth adaptation.",
      bullets: ["Adaptive 1080p stream resolution", "Low latency global edge-routed network", "Smart background noise suppression", "Intuitive layout adaptive grid system"]
    },
    board: {
      title: "Real-Time Collaborative Whiteboard",
      desc: "Brainstorm and sketch directly inside your active conference window with vector pens, shapes, and persistent canvasses.",
      bullets: ["Zero-latency drawing & shape tools", "Persistent auto-saving workspace canvasses", "Smooth cross-platform stylus and touch support", "One-click export to local vector image"]
    },
    notes: {
      title: "Synchronized Meeting Minutes",
      desc: "Capture decisions and action items collaboratively on the fly. Notes are saved directly with your room session.",
      bullets: ["Simultaneous real-time collaborative editing", "Clean checklists and markdown formatting", "Automatic session history storage", "Action item tracking"]
    }
  };

  const faqs = [
    {
      num: "01",
      q: "What is Forum, and what makes it different?",
      a: "Forum is a unified meeting and workspace platform. Instead of switching between disconnected apps, you get video conferencing, interactive whiteboards, collaborative meeting minutes, and Google Calendar sync in one single browser tab."
    },
    {
      num: "02",
      q: "Do guests need an account or app installation?",
      a: "No. Anyone can join with a link or meeting code directly from any modern web browser on desktop or mobile. No sign-ups, downloads, or plugins required."
    },
    {
      num: "03",
      q: "How are calls and collaborative data secured?",
      a: "All audio, video, and screen sharing streams are encrypted in transit using industry-standard WebRTC protocols. Whiteboard and notes data are isolated to your specific meeting room."
    },
    {
      num: "04",
      q: "Can I use Forum on mobile devices?",
      a: "Yes. Forum is fully responsive on mobile and tablet devices with portrait and landscape layouts, mobile-adapted camera controls, and touch-friendly whiteboard interactions."
    },
    {
      num: "05",
      q: "How does Google Calendar integration work?",
      a: "When signed in with your Google account, Forum can view and schedule events directly from your dashboard, letting you create instant or scheduled meeting links connected to your calendar."
    }
  ];

  useDocumentSeo({
    title: 'Komu Forum — Video Meetings, Whiteboards & Transcripts',
    description:
      'Direct, encrypted video meetings with real-time whiteboards, single-file speaker transcripts, OBS clean feeds, and Google Calendar scheduling.',
    canonicalPath: '/',
    keywords: [
      'browser video conferencing',
      'komu forum meetings',
      'collaborative meeting whiteboard',
      'meeting transcript download',
      'obs clean video feed',
    ],
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  });

  return (
    <div className="min-h-screen bg-[#FBFBFA] flex flex-col font-sans selection:bg-emerald-50 selection:text-emerald-900 text-slate-900">
      {/* Clean Three-Zone Header */}
      <header className={`sticky top-0 z-50 bg-[#FBFBFA]/95 backdrop-blur-sm border-b border-neutral-200/70 transition-transform duration-200 ${isVisible ? 'translate-y-0' : '-translate-y-full'}`}>
        <div className="max-w-6xl mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src="/forum-logo.png"
              className="w-7 h-7 object-contain"
              alt="Forum"
              referrerPolicy="no-referrer"
            />
            <span className="text-lg font-semibold tracking-tight text-slate-900">Forum</span>
          </Link>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#features" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">Features</a>
            <a href="#workspace" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">Workspace</a>
            <Link to="/solutions" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">Solutions</Link>
            <a href="#faq" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">FAQ</a>
            <button type="button" onClick={() => navigate('/count')} className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap shrink-0">Counter</button>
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
                onClick={login}
                disabled={isLoggingIn}
                className="hidden md:inline-flex bg-white hover:bg-stone-50 text-slate-900 border border-neutral-200 hover:border-slate-400 items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isLoggingIn ? (
                  <div className="w-3.5 h-3.5 border-2 border-slate-700 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-3.5 h-3.5 shrink-0" alt="Google" />
                )}
                <span>Sign in</span>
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

        {/* Clean Mobile Drawer Menu */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.15 }}
              className="md:hidden border-t border-neutral-200/70 bg-white overflow-hidden"
            >
              <div className="px-6 py-5 space-y-4">
                <div className="flex flex-col space-y-3 text-sm font-medium text-slate-700">
                  <a href="#features" onClick={() => setMobileMenuOpen(false)} className="py-1 hover:text-slate-900">Features</a>
                  <a href="#workspace" onClick={() => setMobileMenuOpen(false)} className="py-1 hover:text-slate-900">Workspace</a>
                  <Link to="/solutions" onClick={() => setMobileMenuOpen(false)} className="py-1 hover:text-slate-900">Solutions</Link>
                  <a href="#faq" onClick={() => setMobileMenuOpen(false)} className="py-1 hover:text-slate-900">FAQ</a>
                  <button
                    type="button"
                    onClick={() => { setMobileMenuOpen(false); navigate('/count'); }}
                    className="py-1 text-left hover:text-slate-900 cursor-pointer"
                  >
                    Counter
                  </button>
                </div>
                <div className="pt-3 border-t border-neutral-100 flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setMobileMenuOpen(false); navigate('/dashboard'); }}
                    className="w-full py-3 px-4 bg-stone-100 hover:bg-stone-200/70 text-slate-900 rounded-xl text-xs font-medium flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <LayoutDashboard size={14} />
                    <span>Open Dashboard</span>
                  </button>
                  {!user && (
                    <button
                      type="button"
                      onClick={() => { setMobileMenuOpen(false); login(); }}
                      disabled={isLoggingIn}
                      className="w-full py-3 px-4 bg-white hover:bg-stone-50 text-slate-900 border border-neutral-200 rounded-xl text-xs font-medium flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-3.5 h-3.5 shrink-0" alt="Google" />
                      <span>Sign in with Google</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Auth Error Notification Banner */}
      <AnimatePresence>
        {authError && (
          <motion.div 
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="max-w-4xl mx-auto px-6 pt-4 w-full"
          >
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-2xl flex items-center justify-between gap-3 flex-wrap text-xs sm:text-sm">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <AlertCircle size={16} className="text-rose-600 shrink-0" />
                <span>{authError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <SendErrorFeedbackButton errorMessage={authError} source="Sign In" />
                <button 
                  onClick={clearAuthError}
                  className="p-1 hover:bg-rose-100 rounded-lg transition-colors text-rose-700 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Plain, Direct Hero Section */}
      <section className="max-w-6xl mx-auto w-full px-6 sm:px-10 pt-10 pb-16 sm:pt-16 sm:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
          {/* Left: Bold Headline, 1 Clear Prompt, 1 Primary Button, Clean Code Input */}
          <div className="lg:col-span-6 space-y-6 sm:space-y-8 text-left">
            <h1 className="text-[2.5rem] sm:text-5xl lg:text-[3.5rem] font-semibold text-slate-900 leading-[1.08] tracking-tight text-balance">
              Meet and take notes in one place.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-md font-normal">
              Start an encrypted video call in your browser with live transcripts, shared whiteboards, and calendar sync.
            </p>

            {/* Primary CTA + Clean Meeting Code Input */}
            <div className="space-y-4 max-w-md pt-1">
              <div>
                <button
                  type="button"
                  onClick={user ? handleNewMeeting : () => openGuestModal('create')}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 text-white px-7 py-3.5 rounded-xl text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap"
                >
                  <span>Start a Meeting</span>
                </button>
              </div>

              <div className="pt-1">
                <label htmlFor="hero-room-code" className="block text-xs font-medium text-slate-500 mb-2">
                  Have a meeting code or invite link?
                </label>
                <form
                  onSubmit={handleJoin}
                  className="flex items-center gap-2 bg-white border border-neutral-200 rounded-xl p-1.5 focus-within:border-emerald-700/60 focus-within:ring-1 focus-within:ring-emerald-700/40 transition-colors"
                >
                  <input
                    id="hero-room-code"
                    type="text"
                    placeholder="Enter meeting code or link"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-transparent outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!roomCode.trim()}
                    className="px-5 py-2.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:bg-stone-100 disabled:text-slate-400 text-white transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    Join
                  </button>
                </form>
              </div>
            </div>
          </div>

          {/* Right: Clean Single-Elevation Product Preview */}
          <div className="lg:col-span-6 w-full">
            <div className="bg-stone-100/80 border border-neutral-200/70 rounded-2xl p-4 sm:p-6">
              <div className="bg-white rounded-2xl border border-neutral-200/80 overflow-hidden">
                {/* Preview Top Bar */}
                <div className="px-5 py-3.5 border-b border-neutral-100 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">Weekly Product Sync</p>
                    <p className="text-[11px] text-slate-400 tabular-nums">4 participants · 24:18</p>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-800 whitespace-nowrap shrink-0">
                    Recording MP4
                  </span>
                </div>

                {/* Participant Tiles */}
                <div className="p-4 sm:p-5 grid grid-cols-2 gap-3 bg-[#FBFBFA]">
                  <div className="aspect-[4/3] bg-slate-900 rounded-xl p-3 flex flex-col justify-between">
                    <div className="flex-1 flex items-center justify-center">
                      <div className="w-11 h-11 rounded-full bg-emerald-700 text-white text-sm font-medium flex items-center justify-center">
                        A
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-white/90 truncate">Amara</span>
                  </div>

                  <div className="aspect-[4/3] bg-slate-800 rounded-xl p-3 flex flex-col justify-between">
                    <div className="flex-1 flex items-center justify-center">
                      <div className="w-11 h-11 rounded-full bg-slate-600 text-white text-sm font-medium flex items-center justify-center">
                        D
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-white/90 truncate">Daniel</span>
                  </div>
                </div>

                {/* Live Transcript Strip */}
                <div className="px-5 py-4 border-t border-neutral-100 space-y-1.5 bg-white">
                  <p className="text-[11px] font-medium text-slate-400">Live transcript</p>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    <span className="font-medium text-slate-900">Amara:</span> Finalized the Q3 schedule and shared the updated notes link with everyone.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Guest Meeting Setup Modal */}
      <AnimatePresence>
        {isGuestModalOpen && (
          <>
            <div 
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[100] transition-opacity"
              onClick={() => setIsGuestModalOpen(false)} 
            />
            <div className="fixed inset-0 z-[110] flex sm:items-center justify-center p-0 sm:p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 15 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 15 }}
                transition={{ duration: 0.2 }}
                className="bg-white sm:rounded-3xl rounded-none shadow-2xl border-0 sm:border sm:border-gray-100 max-w-md w-full h-full sm:h-auto p-6 sm:p-8 relative overflow-y-auto flex flex-col justify-between sm:justify-start"
              >
                <div>
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="text-xl font-bold text-gray-900">
                        {guestModalMode === 'create' ? 'Start Instant Meeting' : 'Join with Code'}
                      </h3>
                      <p className="text-xs text-gray-500 font-medium mt-0.5">No account or password required</p>
                    </div>
                    <button 
                      onClick={() => setIsGuestModalOpen(false)}
                      className="w-9 h-9 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-colors"
                      title="Close"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  {/* Mode Selector Tabs */}
                  <div className="flex bg-gray-100 p-1 rounded-xl mb-6 text-xs font-semibold text-gray-600">
                    <button
                      type="button"
                      onClick={() => { setGuestModalMode('create'); setUsernameError(''); }}
                      className={cn(
                        "flex-1 py-2.5 rounded-lg text-center transition-all",
                        guestModalMode === 'create' ? "bg-white text-gray-900 shadow-sm font-bold" : "hover:text-gray-900"
                      )}
                    >
                      Create New Room
                    </button>
                    <button
                      type="button"
                      onClick={() => { setGuestModalMode('join'); setUsernameError(''); }}
                      className={cn(
                        "flex-1 py-2.5 rounded-lg text-center transition-all",
                        guestModalMode === 'join' ? "bg-white text-gray-900 shadow-sm font-bold" : "hover:text-gray-900"
                      )}
                    >
                      Join with Code
                    </button>
                  </div>

                  <form onSubmit={handleGuestSubmit} className="space-y-4">
                    {guestModalMode === 'join' && (
                      <div>
                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                          Meeting Code or Link
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. abc-def-ghi"
                          value={guestRoomCode}
                          onChange={(e) => setGuestRoomCode(e.target.value)}
                          className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-900 outline-none focus:bg-white focus:border-emerald-700 focus:ring-1 focus:ring-emerald-700/40 transition-all placeholder:text-gray-400"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                        Your Display Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        autoFocus
                        required
                        placeholder="e.g. Alex Johnson"
                        value={guestUsername}
                        onChange={(e) => { setGuestUsername(e.target.value); setUsernameError(''); }}
                        className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-900 outline-none focus:bg-white focus:border-accent-blue focus:ring-2 focus:ring-blue-100 transition-all placeholder:text-gray-400"
                      />
                      {usernameError && (
                        <p className="text-xs text-red-500 mt-1.5 font-semibold">{usernameError}</p>
                      )}
                    </div>

                    <div className="pt-3 space-y-3">
                      <button
                        type="submit"
                        disabled={!guestUsername.trim() || (guestModalMode === 'join' && !guestRoomCode.trim())}
                        className="w-full py-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-sm rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 active:scale-98 cursor-pointer"
                      >
                        <span>{guestModalMode === 'create' ? 'Start Meeting' : 'Join Room'}</span>
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </form>
                </div>

                <div className="pt-6 pb-2 space-y-3">
                  <div className="relative flex items-center justify-center">
                    <div className="border-t border-gray-200 w-full" />
                    <span className="bg-white px-3 text-[11px] font-medium text-gray-400 uppercase tracking-wider absolute">or</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => { setIsGuestModalOpen(false); login(); }}
                    className="w-full py-3 bg-stone-50 hover:bg-stone-100 text-gray-700 font-medium text-xs rounded-xl border border-gray-200 transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
                  >
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-4 h-4 shrink-0" alt="Google" />
                    <span>Sign in with Google account</span>
                  </button>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      {/* Feature Grid */}
      <section id="features" className="bg-[#f8f9fa] py-20 px-6 lg:px-16 border-y border-neutral-200/60">
        <div className="max-w-7xl mx-auto space-y-14">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-widest">Built for Fluid Collaboration</h2>
            <p className="text-2xl sm:text-4xl font-light text-slate-900 tracking-tight">Everything in one active window.</p>
            <p className="text-sm sm:text-base text-slate-500 font-normal">No external tools or complicated setups. Direct video, drawings, and notes together.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <Video size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">High Definition Video</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">Smart video routing adjusted dynamically depending on your connection. Smooth streams without voice dropouts.</p>
            </div>

            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <PenTool size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">Shared Whiteboard</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">Brainstorm visually with pens, sticky notes, and shapes on a live canvas embedded directly into the call.</p>
            </div>

            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <FileText size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">Collaborative Notes</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">Take structured meeting minutes as a team. Notes auto-save with your meeting records for easy review.</p>
            </div>

            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <Workflow size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">Calendar Integration</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">Schedule meetings directly with Google Calendar integration and view upcoming sessions in your dashboard.</p>
            </div>

            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <Lock size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">Encrypted Streams</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">WebRTC encrypted streams ensuring your meetings, audio, video, and screen shares remain strictly private.</p>
            </div>

            <div className="p-7 bg-white rounded-2xl border border-neutral-200/70 shadow-xs hover:border-slate-400 transition-all">
              <div className="w-11 h-11 bg-slate-100 text-slate-700 rounded-xl flex items-center justify-center mb-4">
                <Monitor size={20} />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">Screen & Media Sharing</h3>
              <p className="text-sm text-slate-500 leading-relaxed font-normal">Share your full desktop, application windows, or browser tabs with high-framerate audio streaming.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Workspace showcase */}
      <section id="workspace" className="py-20 px-6 lg:px-16 max-w-7xl mx-auto w-full">
        <div className="flex flex-col lg:flex-row items-center gap-12 lg:gap-16">
          <div className="flex-1 space-y-6">
            <div className="space-y-3">
              <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-widest text-center lg:text-left">Interactive Workspace</h2>
              <p className="text-2xl sm:text-4xl font-light text-slate-900 tracking-tight text-center lg:text-left">Engage beyond conversation.</p>
              <p className="text-slate-500 text-sm sm:text-base leading-relaxed text-center lg:text-left font-normal">
                Switch between video feeds, real-time whiteboards, and collaborative minutes in a single click.
              </p>
            </div>

            {/* Selector list */}
            <div className="flex bg-stone-100 p-1 rounded-xl w-full max-w-md mx-auto lg:mx-0 border border-neutral-200/60">
              <button 
                onClick={() => setActiveTab('video')}
                className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all cursor-pointer ${activeTab === 'video' ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900"}`}
              >
                Conferencing
              </button>
              <button 
                onClick={() => setActiveTab('board')}
                className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all cursor-pointer ${activeTab === 'board' ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900"}`}
              >
                Whiteboard
              </button>
              <button 
                onClick={() => setActiveTab('notes')}
                className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all cursor-pointer ${activeTab === 'notes' ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900"}`}
              >
                Minutes
              </button>
            </div>

            <div className="bg-white p-7 sm:p-8 rounded-2xl border border-neutral-200/70 shadow-xs space-y-5">
              <h3 className="text-lg font-medium text-slate-900">{features[activeTab].title}</h3>
              <p className="text-sm font-normal text-slate-500 leading-relaxed">{features[activeTab].desc}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-4 border-t border-neutral-100">
                {features[activeTab].bullets.map((b, i) => (
                  <div key={i} className="flex items-center gap-2.5 text-xs font-medium text-slate-700">
                    <div className="w-4 h-4 bg-slate-100 text-slate-700 rounded flex items-center justify-center shrink-0">
                      <Check size={11} />
                    </div>
                    <span>{b}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex-1 max-w-lg w-full relative">
            <div className="relative bg-white rounded-2xl p-5 border border-neutral-200/80 shadow-xs overflow-hidden aspect-[4/3] flex items-center justify-center">
              {activeTab === 'video' && (
                <div className="w-full h-full flex flex-col justify-between">
                  <div className="grid grid-cols-2 gap-3 flex-1">
                    <div className="bg-slate-900 rounded-xl relative overflow-hidden flex items-center justify-center border border-neutral-200">
                      <div className="w-12 h-12 rounded-full bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center">S</div>
                      <span className="absolute bottom-2.5 left-2.5 bg-black/65 backdrop-blur-md text-white text-[10px] font-medium px-2 py-0.5 rounded">Sarah (Design)</span>
                    </div>
                    <div className="bg-slate-800 rounded-xl relative overflow-hidden flex items-center justify-center border border-neutral-200">
                      <div className="w-12 h-12 rounded-full bg-slate-600 text-white text-sm font-semibold flex items-center justify-center">M</div>
                      <span className="absolute bottom-2.5 left-2.5 bg-black/65 backdrop-blur-md text-white text-[10px] font-medium px-2 py-0.5 rounded">Marc (Engineering)</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2.5 mt-3 pt-3 border-t border-neutral-100">
                    <div className="w-8 h-8 bg-slate-100 rounded-xl flex items-center justify-center text-slate-600"><Video size={14} /></div>
                    <div className="w-8 h-8 bg-slate-100 rounded-xl flex items-center justify-center text-slate-600"><Monitor size={14} /></div>
                    <div className="w-8 h-8 bg-slate-100 rounded-xl flex items-center justify-center text-slate-600"><Share2 size={14} /></div>
                  </div>
                </div>
              )}
              {activeTab === 'board' && (
                <div className="w-full h-full flex flex-col justify-between">
                  <div className="flex-1 border border-dashed border-neutral-300 rounded-xl p-4 flex flex-col relative justify-center bg-stone-50/50">
                    <div className="absolute top-3 left-3 px-2.5 py-1 bg-white rounded-lg shadow-xs border border-neutral-200 flex items-center gap-1.5 text-[10px] font-medium text-slate-700">
                      <PenTool size={11} className="text-slate-700" />
                      <span>Diagram #1 (Auto-saved)</span>
                    </div>
                    <div className="text-center space-y-1">
                      <p className="text-xs font-medium text-slate-800">Shared Whiteboard Canvas</p>
                      <p className="text-[11px] text-slate-400 font-normal">Drawings and sticky notes render in real time for all participants</p>
                    </div>
                  </div>
                </div>
              )}
              {activeTab === 'notes' && (
                <div className="w-full h-full flex flex-col justify-between">
                  <div className="flex-1 bg-stone-50/70 border border-neutral-200 rounded-xl p-5 text-left space-y-3">
                    <p className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Minutes</p>
                    <h4 className="text-sm font-medium text-slate-900">Sprint Sync Notes</h4>
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center gap-2 text-xs font-normal text-slate-700">
                        <div className="w-4 h-4 rounded bg-slate-200 text-slate-800 flex items-center justify-center shrink-0 font-medium">✓</div>
                        <span>Review roadmap milestones</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-normal text-slate-700">
                        <div className="w-4 h-4 rounded bg-neutral-200 shrink-0" />
                        <span>Coordinate calendar invitations</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Creative Minimalist FAQ Section */}
      <section id="faq" className="bg-[#f8f9fa] py-20 sm:py-28 px-6 lg:px-16 border-t border-gray-200/70">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
            
            {/* Left Header Column */}
            <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-28">
              <div className="inline-flex items-center gap-2 text-accent-blue text-xs font-bold uppercase tracking-widest">
                <span>FAQ</span>
              </div>
              <h2 className="text-2xl sm:text-4xl font-extrabold text-gray-900 tracking-tight leading-tight">
                Simple answers to common questions.
              </h2>
              <p className="text-sm text-gray-500 leading-relaxed font-medium">
                Everything you need to know about joining meetings, sharing content, and privacy in Forum.
              </p>
              
              <div className="pt-4 border-t border-gray-200/80">
                <p className="text-xs text-gray-500 font-medium">
                  Have a question not listed here?
                </p>
                <a 
                  href="mailto:komumech@gmail.com" 
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-accent-blue hover:underline mt-1.5"
                >
                  <span>Contact support</span>
                  <ArrowRight size={12} />
                </a>
              </div>
            </div>

            {/* Right Editorial FAQ List */}
            <div className="lg:col-span-8 divide-y divide-gray-200/80">
              {faqs.map((faq, i) => {
                const isOpen = openFaq === i;
                return (
                  <div key={i} className="py-6 first:pt-0 last:pb-0 transition-colors">
                    <button 
                      onClick={() => toggleFaq(i)}
                      className="w-full text-left flex items-start justify-between gap-4 group cursor-pointer"
                    >
                      <div className="flex items-start gap-4 sm:gap-6">
                        <span className="text-xs font-mono font-bold text-gray-400 group-hover:text-accent-blue transition-colors pt-0.5">
                          {faq.num}
                        </span>
                        <span className={cn(
                          "text-base sm:text-lg font-bold transition-colors",
                          isOpen ? "text-accent-blue" : "text-gray-900 group-hover:text-gray-700"
                        )}>
                          {faq.q}
                        </span>
                      </div>
                      <div className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center shrink-0 border transition-all",
                        isOpen 
                          ? "bg-accent-blue text-white border-accent-blue" 
                          : "bg-white text-gray-400 border-gray-200 group-hover:border-gray-300 group-hover:text-gray-600"
                      )}>
                        {isOpen ? <Minus size={14} /> : <Plus size={14} />}
                      </div>
                    </button>

                    <AnimatePresence>
                      {isOpen && (
                        <motion.div 
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="pl-8 sm:pl-12 pr-4 pt-3 text-sm font-normal text-gray-600 leading-relaxed">
                            {faq.a}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>

          </div>
        </div>
      </section>

      {/* Minimalist Footer with Structured Workflow Directory */}
      <footer className="bg-[#f2f4f6] text-gray-500 py-14 px-6 lg:px-16 border-t border-gray-200/80">
        <div className="max-w-7xl mx-auto space-y-10">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 pb-10 border-b border-gray-200/70">
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Use Cases</p>
              <ul className="space-y-2 text-xs font-medium text-slate-600">
                {getSeoPagesByCategory('use-cases').map((p) => (
                  <li key={p.slug}>
                    <Link to={`/use-cases/${p.slug}`} className="hover:text-slate-900 transition-colors">
                      {p.headline.split(':')[0].replace(' Without Meeting Fatigue', '').replace('Full-Bandwidth Audio for ', '')}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Compare</p>
              <ul className="space-y-2 text-xs font-medium text-slate-600">
                {getSeoPagesByCategory('compare').map((p) => (
                  <li key={p.slug}>
                    <Link to={`/compare/${p.slug}`} className="hover:text-slate-900 transition-colors">
                      {p.headline.split(':')[0]}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Integrations</p>
              <ul className="space-y-2 text-xs font-medium text-slate-600">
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
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Platform</p>
              <ul className="space-y-2 text-xs font-medium text-slate-600">
                <li><Link to="/solutions" className="hover:text-slate-900 transition-colors">All Solutions</Link></li>
                <li><Link to="/dashboard" className="hover:text-slate-900 transition-colors">Dashboard</Link></li>
                <li><a href="#features" className="hover:text-slate-900 transition-colors">Features</a></li>
                <li><a href="#faq" className="hover:text-slate-900 transition-colors">FAQ</a></li>
              </ul>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row justify-between items-center gap-6">
            <div className="flex items-center gap-3">
              <img src="/forum-logo.png" className="w-6 h-6 object-contain" alt="Forum" referrerPolicy="no-referrer" />
              <span className="text-sm font-semibold text-slate-900">Komu Forum Workspace</span>
            </div>

            <div className="flex items-center gap-6 text-xs font-semibold text-gray-600">
              <a href="#features" className="hover:text-gray-900 transition-colors">Features</a>
              <a href="#workspace" className="hover:text-gray-900 transition-colors">Workspace</a>
              <Link to="/solutions" className="hover:text-gray-900 transition-colors">Solutions</Link>
              <a href="#faq" className="hover:text-gray-900 transition-colors">FAQ</a>
              <button type="button" onClick={() => navigate('/count')} className="hover:text-gray-900 transition-colors cursor-pointer whitespace-nowrap">Meetings Count</button>
              <a href="mailto:komumech@gmail.com" className="hover:text-gray-900 transition-colors">Contact</a>
            </div>

            <p className="text-xs text-gray-400 font-medium">
              © 2026 Komu Forum. WebRTC encrypted.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
