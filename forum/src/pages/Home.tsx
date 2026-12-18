import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Video,
  Mic,
  Check,
  X,
  ArrowRight,
  Minus,
  Plus,
  PenTool,
  AlertCircle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import PublicLayout from '../components/PublicLayout';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/utils';
import { db } from '../firebase';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { SendErrorFeedbackButton } from '../components/ErrorFeedbackModal';
import { getSeoPagesByCategory } from '../data/seoPages';
import { FAQ_GUIDES } from '../data/faqPages';
import {
  DEFAULT_OG_IMAGE,
  SHOWCASE_IMAGES,
  SITE_ORIGIN,
  SITELINK_SECTIONS,
  SUPPORT_EMAIL,
  X_URL,
  X_HANDLE,
} from '../data/publicRoutesMeta';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { issueRoomCreatorToken } from '../utils/tabSessionLock';

export default function Home() {
  const [roomCode, setRoomCode] = useState('');
  const [activeTab, setActiveTab] = useState<'video' | 'audio' | 'board' | 'notes'>('video');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const navigate = useNavigate();
  const { user, login, authError, clearAuthError } = useAuth();

  // Guest Join / Create Modal State
  const [isGuestModalOpen, setIsGuestModalOpen] = useState(false);
  const [guestModalMode, setGuestModalMode] = useState<'create' | 'join'>('create');
  const [guestUsername, setGuestUsername] = useState(() => {
    return typeof window !== 'undefined' ? localStorage.getItem('forum_guest_username') || '' : '';
  });
  const [guestRoomCode, setGuestRoomCode] = useState('');
  const [usernameError, setUsernameError] = useState('');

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
    const hostEmail = user?.email || '';
    const hostName = user?.displayName || user?.email?.split('@')[0] || 'Host';
    const creatorToken = issueRoomCreatorToken(randomCode);
    const nowMs = Date.now();

    setDoc(
      doc(db, 'meetings', randomCode),
      {
        roomId: randomCode,
        title: `Meeting ${randomCode}`,
        hostId,
        hostEmail,
        hostName,
        creatorToken,
        createdBy: hostEmail || hostName,
        participants: user ? [user.uid] : [],
        createdAt: serverTimestamp(),
        startTime: serverTimestamp(),
        lastJoinedAt: serverTimestamp(),
        lastActiveAtMs: nowMs,
        isMeeting: true,
        isInstant: true,
        status: 'active',
      },
      { merge: true }
    ).catch((err) => console.warn('Firestore meeting registration:', err));

    setDoc(
      doc(db, 'rooms', randomCode),
      {
        title: `Meeting ${randomCode}`,
        hostId,
        originalHostId: hostId,
        hostEmail,
        hostName,
        creatorToken,
        status: 'active',
        hostEnded: false,
        endedAtMs: null,
        createdAt: nowMs,
        lastActiveAtMs: nowMs,
        lobby: false,
        admittedList: [hostId, hostEmail, hostName].filter(Boolean),
      },
      { merge: true }
    ).catch((err) => console.warn('Firestore room registration:', err));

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
      setUsernameError('Please enter a name so others know who joined');
      return;
    }

    localStorage.setItem('forum_guest_username', trimmedUser);

    if (guestModalMode === 'create') {
      const randomCode = guestRoomCode || Math.random().toString(36).substring(2, 10);
      const creatorToken = issueRoomCreatorToken(randomCode);
      const nowMs = Date.now();

      setDoc(
        doc(db, 'meetings', randomCode),
        {
          roomId: randomCode,
          title: `Meeting ${randomCode}`,
          hostId: `guest_${randomCode}`,
          hostEmail: '',
          hostName: trimmedUser,
          creatorToken,
          createdBy: trimmedUser,
          participants: [],
          createdAt: serverTimestamp(),
          startTime: serverTimestamp(),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
          isMeeting: true,
          isInstant: true,
          status: 'active',
        },
        { merge: true }
      ).catch((err) => console.warn('Firestore guest meeting registration:', err));

      setDoc(
        doc(db, 'rooms', randomCode),
        {
          title: `Meeting ${randomCode}`,
          hostId: `guest_${randomCode}`,
          originalHostId: `guest_${randomCode}`,
          hostEmail: '',
          hostName: trimmedUser,
          creatorToken,
          status: 'active',
          hostEnded: false,
          endedAtMs: null,
          createdAt: nowMs,
          lastActiveAtMs: nowMs,
          lobby: false,
          admittedList: [`guest_${randomCode}`, trimmedUser],
        },
        { merge: true }
      ).catch((err) => console.warn('Firestore room registration:', err));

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

  const capabilities = [
    {
      num: '01',
      title: 'Cinema pre-join green room',
      desc: 'Check camera framing, verify mic pickup on a live level ring, and choose Bright Studio or Dark Cinema before stepping inside.',
      to: '/features',
      cta: 'Explore room setup',
    },
    {
      num: '02',
      title: 'Ultra Clean & 48kHz studio audio',
      desc: 'Turn on Ultra Clean Audio to scrub harsh desk noise and mixer crackle, or switch to 48kHz stereo with App Audio mixed right into recordings.',
      to: '/faq/live-performance-music-audio-mode',
      cta: 'Hear about audio modes',
    },
    {
      num: '03',
      title: 'Saved whiteboards & live polls',
      desc: 'Sketch diagrams that save back to host or attendee accounts, flip through PDF decks, and pin live poll result cards right onto the stage.',
      to: '/faq/collaborative-whiteboard-and-stage-cards',
      cta: 'Explore stage tools',
    },
    {
      num: '04',
      title: 'Quiet notes that stay tidy',
      desc: 'Spoken conversation settles gently into one clean transcript without phone chimes, ready to save as a neat formatted webpage.',
      to: '/faq/background-transcripts-and-html-exports',
      cta: 'How transcripts save',
    },
    {
      num: '05',
      title: 'Voice-reactive room themes',
      desc: 'Switch anytime between Bright Studio and Dark Cinema with a subtle sound-reactive horizon accent across six curated color palettes.',
      to: '/features',
      cta: 'See room themes',
    },
    {
      num: '06',
      title: 'Clean camera feeds for OBS',
      desc: 'Pull individual guest cameras into OBS Studio without interface clutter, export universal MP4s & MP3s, or broadcast live over RTMP.',
      to: '/integrations/obs-studio-clean-feeds',
      cta: 'OBS & live setup',
    },
    {
      num: '07',
      title: 'Step right in from any browser',
      desc: 'Guests join in seconds from any link with zero downloads—and single-tab session protection keeps duplicate browser tabs from causing echo.',
      to: '/faq/guest-joining-without-downloads',
      cta: 'See how guests join',
    },
    {
      num: '08',
      title: 'Reusable rooms you stay in charge of',
      desc: 'Keep permanent Personal Meeting IDs and recurring sessions with a 6-digit Host Key, waiting rooms, and resilient host continuity.',
      to: '/security',
      cta: 'Privacy & room controls',
    },
  ];

  const workspaceTabs = {
    video: {
      title: 'Cinema green room & calm framing',
      desc: 'Preview video and live microphone levels before joining, switch between bright and dark themes, and let participant cards adapt from widescreen to mobile.',
      bullets: [
        'Pre-join green room with Bright Studio & Dark Cinema modes',
        'Subtle voice-reactive ambient horizon in six palettes',
        'Tall portrait cards tailored for mobile screens',
        'Record straight to universal MP4 video or MP3 audio',
      ],
    },
    audio: {
      title: 'Ultra Clean speech & 48kHz live music',
      desc: 'Scrub noisy environments and harsh mixer inputs cleanly with Ultra Clean Audio, or open up full 48kHz stereo with App & Tab audio captured in recordings.',
      bullets: [
        'Ultra Clean mode filters hiss, hum, and input crackle',
        '48kHz Live Music mode keeps chords and vocals unclipped',
        'Share App or Browser Tab audio directly into calls & MP4s',
        'Clean Trim, Warmth, and Air sliders for gentle tone control',
      ],
    },
    board: {
      title: 'Saved boards, stage decks & live polls',
      desc: 'Draw together on a persistent whiteboard, present multi-page PDF decks on stage, and pin live audience polls without leaving the call.',
      bullets: [
        'Whiteboards auto-save to host or participant accounts',
        'Pin live poll result cards directly onto the meeting stage',
        'Present multi-page PDF decks beside participant video',
        'Built-in Q&A upvote queues, file sharing, and breakouts',
      ],
    },
    notes: {
      title: 'Leave with the conversation written down',
      desc: 'Keep one living transcript per meeting instead of scattered copies, and turn it into clear action items whenever you want a recap.',
      bullets: [
        'Runs quietly in the background without phone beeps',
        'Always appends cleanly to one note per room',
        'Download formatted, print-ready HTML pages',
        'Set transcripts to auto-save when a call wraps up',
      ],
    },
  };

  const homeFaqs = [
    {
      num: '01',
      q: 'What makes Komu Forum feel different from regular call apps?',
      a: 'Instead of juggling a calling app, a whiteboard tab, and scattered notes, everything lives inside one browser studio—with a pre-join green room, Ultra Clean & 48kHz audio, account-saved whiteboards, live stage polls, and single-file transcripts.',
      slug: 'what-is-komu-forum',
    },
    {
      num: '02',
      q: 'Do people I invite have to install anything or sign up?',
      a: 'Not at all. Anyone with your room code or invite link just types their name in Chrome, Safari, Edge, or a mobile browser and joins right away, while single-tab protection keeps duplicate tabs from echoing.',
      slug: 'guest-joining-without-downloads',
    },
    {
      num: '03',
      q: 'How do Ultra Clean Audio and 48kHz music mode differ?',
      a: 'Ultra Clean Audio applies multi-stage filtering to clean noisy rooms, desk fans, and rough mixer outputs before transmission. Live Performance switches to unclipped 48kHz stereo for music and singing, and App Audio streams browser/tab sound straight into calls and MP4 recordings.',
      slug: 'live-performance-music-audio-mode',
    },
    {
      num: '04',
      q: 'Are conversations private and protected?',
      a: 'Yes. Audio, video, and shared screens stay encrypted in transit, and hosts keep resilient control with waiting room queues, room locks, and a 6-digit Host Key—even across recurring and Personal Meeting ID rooms.',
      slug: 'webrtc-encryption-and-privacy',
    },
    {
      num: '05',
      q: 'How do whiteboards, transcripts, and recordings save?',
      a: 'Whiteboards save directly to accounts based on host settings, spoken notes merge into one organized HTML transcript per room, and composite recordings export as universal MP4 video and MP3 audio files.',
      slug: 'background-transcripts-and-html-exports',
    },
    {
      num: '06',
      q: 'Does it work well on phones or with OBS Studio?',
      a: 'Yes. On phones, participant cards frame vertically so faces fit naturally alongside Bright Studio or Dark Cinema themes. On desktop, creators can pull clean per-guest links directly into OBS Studio.',
      slug: 'mobile-portrait-layout-and-auto-sidebar',
    },
  ];

  const directoryColumns = [
    {
      heading: 'How teams & teachers use it',
      accentClass: 'border-slate-900',
      links: getSeoPagesByCategory('use-cases').map((p) => ({
        to: `/use-cases/${p.slug}`,
        label: p.seoTitle.split('|')[0].trim(),
      })),
    },
    {
      heading: 'Side-by-side comparisons',
      accentClass: 'border-emerald-700',
      links: getSeoPagesByCategory('compare').map((p) => ({
        to: `/compare/${p.slug}`,
        label: p.headline.split(':')[0],
      })),
    },
    {
      heading: 'Connect & export',
      accentClass: 'border-slate-900',
      links: getSeoPagesByCategory('integrations').map((p) => ({
        to: `/integrations/${p.slug}`,
        label: p.seoTitle.split('|')[0].trim(),
      })),
    },
  ];

  useDocumentSeo({
    title: 'Komu Forum — Browser Video Meetings, Whiteboards & Transcripts',
    description:
      'Encrypted browser video meetings with a cinema green room, Ultra Clean & 48kHz music audio, saved whiteboards, live stage polls, silent transcripts, OBS feeds, and Google Calendar sync.',
    canonicalPath: '/',
    image: DEFAULT_OG_IMAGE,
    keywords: [
      'browser video conferencing',
      'komu forum meetings',
      'ultra clean audio video call',
      'collaborative meeting whiteboard',
      'styled meeting transcript download',
      'obs clean video feed',
      '48khz music lesson video call',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Komu Forum',
        url: `${SITE_ORIGIN}/`,
        logo: `${SITE_ORIGIN}/forum-logo.png`,
        email: SUPPORT_EMAIL,
        sameAs: [X_URL],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Komu Forum',
        url: `${SITE_ORIGIN}/`,
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${SITE_ORIGIN}/faq?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: 'Komu Forum Primary Sections',
        itemListElement: SITELINK_SECTIONS.map((sec, idx) => ({
          '@type': 'SiteNavigationElement',
          position: idx + 1,
          name: sec.name,
          description: sec.description,
          url: sec.url,
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'ImageGallery',
        name: 'Komu Forum Workspace & Cover Showcase',
        url: `${SITE_ORIGIN}/`,
        image: SHOWCASE_IMAGES.map((img) => ({
          '@type': 'ImageObject',
          contentUrl: `${SITE_ORIGIN}${img.path}`,
          url: `${SITE_ORIGIN}${img.path}`,
          name: img.name,
          caption: img.caption,
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: 'Komu Forum',
        applicationCategory: 'CommunicationApplication',
        operatingSystem: 'Web Browser',
        url: `${SITE_ORIGIN}/`,
        image: DEFAULT_OG_IMAGE,
        description:
          'Encrypted browser video meetings with a cinema green room, Ultra Clean & 48kHz music audio, saved whiteboards, live stage polls, silent transcripts, OBS feeds, and Google Calendar sync.',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Home',
        url: `${SITE_ORIGIN}/`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: homeFaqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    ],
  });

  return (
    <PublicLayout onStartMeeting={() => (user ? handleNewMeeting() : openGuestModal('create'))}>
      {/* Auth Error Notification Banner */}
      <AnimatePresence>
        {authError && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="max-w-4xl mx-auto px-6 pt-4 w-full"
          >
            <div className="bg-rose-50 text-rose-800 px-4 py-3 rounded-2xl flex items-center justify-between gap-3 flex-wrap text-xs sm:text-sm">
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

      {/* Plain, Focused Hero Section */}
      <section className="max-w-6xl mx-auto w-full px-6 sm:px-10 pt-10 pb-16 sm:pt-16 sm:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
          <div className="lg:col-span-6 space-y-6 sm:space-y-8 text-left">
            <h1 className="text-[2.5rem] sm:text-5xl lg:text-[3.5rem] font-semibold text-slate-900 leading-[1.08] tracking-tight text-balance">
              Meet and take notes in one place.
            </h1>

            <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed max-w-md font-normal">
              Step into a calm browser studio with Ultra Clean audio, account-saved whiteboards, live stage polls, and tidy notes—no downloads needed.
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
                  className="flex items-center gap-2 bg-white shadow-sm rounded-xl p-1.5 focus-within:ring-1 focus-within:ring-emerald-700/40 transition-colors"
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

          {/* Right: Clean Single-Surface Product Preview */}
          <div className="lg:col-span-6 w-full">
            <div className="bg-white rounded-2xl shadow-lg overflow-hidden">
              <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">Weekly Product Sync</p>
                  <p className="text-[11px] text-slate-400 tabular-nums">4 people · Bright Studio · 24:18</p>
                </div>
                <span className="text-[11px] font-medium text-emerald-800 whitespace-nowrap shrink-0">
                  Ultra Clean · MP4
                </span>
              </div>

              <div className="p-4 sm:p-5 grid grid-cols-2 gap-3 bg-[#FBFBFA]">
                <div className="relative aspect-[4/3] bg-slate-900 rounded-xl p-3 flex flex-col justify-between overflow-hidden">
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-emerald-500/25 via-teal-400/10 to-transparent" />
                  <div className="relative flex-1 flex items-center justify-center">
                    <div className="w-11 h-11 rounded-full bg-emerald-700 text-white text-sm font-medium flex items-center justify-center">
                      A
                    </div>
                  </div>
                  <div className="relative flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-white/90 truncate">Amara</span>
                    <span className="text-[10px] text-emerald-300/90 font-medium">Speaking</span>
                  </div>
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

              <div className="px-5 py-4 space-y-2.5 bg-white">
                <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500">
                  <span className="font-medium text-emerald-800">Stage Poll · Ship Friday release?</span>
                  <span className="tabular-nums text-slate-700 font-medium">75% Yes</span>
                </div>
                <div className="h-1 w-full bg-stone-100 rounded-full overflow-hidden">
                  <div className="h-full w-3/4 bg-emerald-700 rounded-full" />
                </div>
                <p className="text-xs text-slate-700 leading-relaxed pt-0.5">
                  <span className="font-medium text-slate-900">Amara:</span> Saved our whiteboard to the team dashboard and exported the tidy notes link.
                </p>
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
                className="bg-white sm:rounded-3xl rounded-none shadow-2xl max-w-md w-full h-full sm:h-auto p-6 sm:p-8 relative overflow-y-auto flex flex-col justify-between sm:justify-start"
              >
                <div>
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="text-xl font-bold text-slate-900">
                        {guestModalMode === 'create' ? 'Start Instant Meeting' : 'Join with Code'}
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-0.5">No account or password needed</p>
                    </div>
                    <button
                      onClick={() => setIsGuestModalOpen(false)}
                      className="w-9 h-9 rounded-full bg-stone-100 hover:bg-stone-200/70 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
                      title="Close"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  <div className="flex bg-stone-100 p-1 rounded-xl mb-6 text-xs font-semibold text-slate-600">
                    <button
                      type="button"
                      onClick={() => {
                        setGuestModalMode('create');
                        setUsernameError('');
                      }}
                      className={cn(
                        'flex-1 py-2.5 rounded-lg text-center transition-all cursor-pointer',
                        guestModalMode === 'create' ? 'bg-white text-slate-900 shadow-sm font-bold' : 'hover:text-slate-900'
                      )}
                    >
                      Create New Room
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGuestModalMode('join');
                        setUsernameError('');
                      }}
                      className={cn(
                        'flex-1 py-2.5 rounded-lg text-center transition-all cursor-pointer',
                        guestModalMode === 'join' ? 'bg-white text-slate-900 shadow-sm font-bold' : 'hover:text-slate-900'
                      )}
                    >
                      Join with Code
                    </button>
                  </div>

                  <form onSubmit={handleGuestSubmit} className="space-y-4">
                    {guestModalMode === 'join' && (
                      <div>
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                          Meeting Code or Link
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. abc-def-ghi"
                          value={guestRoomCode}
                          onChange={(e) => setGuestRoomCode(e.target.value)}
                          className="w-full px-4 py-3.5 bg-stone-50 focus:bg-white rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-1 focus:ring-emerald-700/40 transition-all placeholder:text-slate-400"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Your Display Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        autoFocus
                        required
                        placeholder="e.g. Alex Johnson"
                        value={guestUsername}
                        onChange={(e) => {
                          setGuestUsername(e.target.value);
                          setUsernameError('');
                        }}
                        className="w-full px-4 py-3.5 bg-stone-50 focus:bg-white rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-1 focus:ring-emerald-700/40 transition-all placeholder:text-slate-400"
                      />
                      {usernameError && <p className="text-xs text-red-500 mt-1.5 font-semibold">{usernameError}</p>}
                    </div>

                    <div className="pt-3 space-y-3">
                      <button
                        type="submit"
                        disabled={!guestUsername.trim() || (guestModalMode === 'join' && !guestRoomCode.trim())}
                        className="w-full py-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-sm rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>{guestModalMode === 'create' ? 'Start Meeting' : 'Join Room'}</span>
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </form>
                </div>

                <div className="pt-6 pb-2 space-y-3">
                  <div className="relative flex items-center justify-center">
                    <span className="px-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">or</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setIsGuestModalOpen(false);
                      login();
                    }}
                    className="w-full py-3 bg-stone-100 hover:bg-stone-200/70 text-slate-700 font-medium text-xs rounded-xl transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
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

      {/* Open Architectural Specs Strip */}
      <section className="bg-white px-6 sm:px-10">
        <div className="max-w-6xl mx-auto grid grid-cols-2 lg:grid-cols-4">
          <div className="py-7 sm:px-6 first:pl-0 space-y-1">
            <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">1080p60</p>
            <p className="text-xs sm:text-sm text-slate-500">Crisp video & screen sharing</p>
          </div>
          <div className="py-7 px-6 space-y-1">
            <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">48 kHz</p>
            <p className="text-xs sm:text-sm text-slate-500">Ultra Clean speech & studio music</p>
          </div>
          <div className="py-7 sm:px-6 first:pl-0 space-y-1">
            <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">MP4 & MP3</p>
            <p className="text-xs sm:text-sm text-slate-500">With mic + shared app audio</p>
          </div>
          <div className="py-7 px-6 space-y-1">
            <p className="text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">Zero installs</p>
            <p className="text-xs sm:text-sm text-slate-500">Works straight from any link</p>
          </div>
        </div>
      </section>

      {/* Open Editorial Capabilities — Zero Generic Boxes, Alternating Rhythm on Smaller Screens */}
      <section id="features" className="py-20 sm:py-24 px-6 sm:px-10 max-w-6xl mx-auto w-full space-y-14">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-xs font-medium text-emerald-800 tracking-wide">Inside every room</p>
            <h2 className="text-3xl sm:text-4xl font-semibold text-slate-900 tracking-tight text-balance">
              Everything feels calmer when it lives in one tab.
            </h2>
          </div>
          <Link
            to="/features"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 hover:text-emerald-800 whitespace-nowrap shrink-0"
          >
            <span>See all features</span>
            <ArrowRight size={14} />
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-y-12 lg:gap-x-16 lg:gap-y-14">
          {capabilities.map((cap, idx) => {
            const isRightOnCompact = idx % 2 === 1;
            return (
              <Link
                key={cap.num}
                to={cap.to}
                className={cn(
                  'group block pt-4 transition-colors duration-200 w-full max-w-md lg:max-w-none',
                  isRightOnCompact
                    ? 'ml-auto text-right pr-4 lg:ml-0 lg:text-left lg:pr-0'
                    : 'mr-auto text-left pl-4 lg:pl-0'
                )}
              >
                <div className={cn('space-y-3', isRightOnCompact ? 'items-end lg:items-start' : 'items-start')}>
                  <div
                    className={cn(
                      'flex items-baseline gap-3',
                      isRightOnCompact ? 'justify-end lg:justify-start' : 'justify-start'
                    )}
                  >
                    <span className="text-2xl font-light font-mono text-slate-300 group-hover:text-emerald-700 transition-colors tabular-nums">
                      {cap.num}
                    </span>
                    <h3 className="text-lg sm:text-xl font-semibold text-slate-900 group-hover:text-emerald-800 transition-colors">
                      {cap.title}
                    </h3>
                  </div>

                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    {cap.desc}
                  </p>

                  <div
                    className={cn(
                      'pt-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 group-hover:text-emerald-800',
                      isRightOnCompact && 'flex-row-reverse lg:flex-row'
                    )}
                  >
                    <span>{cap.cta}</span>
                    <ArrowRight size={13} className="text-slate-400 group-hover:text-emerald-800 transition-colors" />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Open Split Workspace Preview */}
      <section id="workspace" className="bg-white py-20 sm:py-24 px-6 sm:px-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
          <div className="lg:col-span-6 space-y-7">
            <div className="space-y-3">
              <p className="text-xs font-medium text-emerald-800 tracking-wide">Your workspace</p>
              <h2 className="text-3xl sm:text-4xl font-semibold text-slate-900 tracking-tight text-balance">
                Move smoothly from face-to-face to sketching and notes.
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Keep visual decisions, spoken thoughts, and everyone's camera together without scattering across browser tabs.
              </p>
            </div>

            <div className="inline-flex bg-stone-100 p-1 rounded-xl w-full max-w-lg">
              <button
                type="button"
                onClick={() => setActiveTab('video')}
                className={cn(
                  'flex-1 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap',
                  activeTab === 'video' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Video
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('audio')}
                className={cn(
                  'flex-1 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap',
                  activeTab === 'audio' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Audio
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('board')}
                className={cn(
                  'flex-1 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap',
                  activeTab === 'board' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Whiteboard
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('notes')}
                className={cn(
                  'flex-1 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap',
                  activeTab === 'notes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Notes
              </button>
            </div>

            <div className="pt-3 space-y-4">
              <h3 className="text-lg font-semibold text-slate-900">{workspaceTabs[activeTab].title}</h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{workspaceTabs[activeTab].desc}</p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {workspaceTabs[activeTab].bullets.map((b, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700">
                    <Check size={14} className="text-emerald-700 shrink-0 mt-1" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="rounded-2xl overflow-hidden bg-stone-100 aspect-[16/10]">
              <img
                src={
                  activeTab === 'board'
                    ? '/images/forum-studio-desk.jpg'
                    : activeTab === 'audio'
                      ? '/images/forum-collaboration-hero.jpg'
                      : '/images/forum-team-session.jpg'
                }
                alt={
                  activeTab === 'board'
                    ? 'Minimalist studio workspace configured for live whiteboarding and design reviews'
                    : activeTab === 'audio'
                      ? 'Studio setup configured for Ultra Clean Audio and 48kHz Live Performance calls'
                      : 'Distributed team collaborating live inside a Komu Forum video session'
                }
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>

            <div className="pt-2 flex items-center justify-between gap-4">
              {activeTab === 'video' && (
                <>
                  <div className="flex items-center gap-3 min-w-0 pt-2">
                    <Video size={17} className="text-emerald-800 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">Pre-join lobby & Bright/Dark rooms</p>
                      <p className="text-xs text-slate-500 truncate">Preview video & mic levels with voice-reactive glow themes</p>
                    </div>
                  </div>
                  <Link
                    to="/faq/mobile-portrait-layout-and-auto-sidebar"
                    className="text-xs font-medium text-slate-900 hover:text-emerald-800 hover:underline whitespace-nowrap shrink-0 pt-2"
                  >
                    Read guide
                  </Link>
                </>
              )}
              {activeTab === 'audio' && (
                <>
                  <div className="flex items-center gap-3 min-w-0 pt-2">
                    <Mic size={17} className="text-emerald-800 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">Ultra Clean Audio & App sound</p>
                      <p className="text-xs text-slate-500 truncate">Clean speech filtering, 48kHz music & MP4 app-audio capture</p>
                    </div>
                  </div>
                  <Link
                    to="/faq/live-performance-music-audio-mode"
                    className="text-xs font-medium text-slate-900 hover:text-emerald-800 hover:underline whitespace-nowrap shrink-0 pt-2"
                  >
                    Read guide
                  </Link>
                </>
              )}
              {activeTab === 'board' && (
                <>
                  <div className="flex items-center gap-3 min-w-0 pt-2">
                    <PenTool size={17} className="text-emerald-800 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">Saved boards & pinned stage polls</p>
                      <p className="text-xs text-slate-500 truncate">Save boards to accounts or pin live polls on stage</p>
                    </div>
                  </div>
                  <Link
                    to="/faq/collaborative-whiteboard-and-stage-cards"
                    className="text-xs font-medium text-slate-900 hover:text-emerald-800 hover:underline whitespace-nowrap shrink-0 pt-2"
                  >
                    Read guide
                  </Link>
                </>
              )}
              {activeTab === 'notes' && (
                <>
                  <div className="flex items-center gap-3 min-w-0 pt-2">
                    <Check size={17} className="text-emerald-800 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">One clean transcript per room</p>
                      <p className="text-xs text-slate-500 truncate">Download print-ready HTML pages with optional recaps</p>
                    </div>
                  </div>
                  <Link
                    to="/faq/background-transcripts-and-html-exports"
                    className="text-xs font-medium text-slate-900 hover:text-emerald-800 hover:underline whitespace-nowrap shrink-0 pt-2"
                  >
                    Read guide
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Workflows & Guides — Open Architectural Columns, Left/Right Alternating Rows on Smaller Screens */}
      <section className="py-20 sm:py-24 px-6 sm:px-10 max-w-6xl mx-auto w-full space-y-14">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-medium text-emerald-800 tracking-wide">Ways people meet</p>
            <h2 className="text-3xl sm:text-4xl font-semibold text-slate-900 tracking-tight">
              Made for daily standups, lessons, and client calls.
            </h2>
          </div>
          <Link
            to="/solutions"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 hover:text-emerald-800 whitespace-nowrap"
          >
            <span>Browse all guides</span>
            <ArrowRight size={14} />
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-y-12 lg:gap-x-12">
          {directoryColumns.map((col, colIdx) => {
            const alignRightMobile = colIdx % 2 === 1;
            return (
              <div
                key={col.heading}
                className={cn(
                  'pt-3 w-full max-w-md lg:max-w-none space-y-5',
                  alignRightMobile
                    ? 'ml-auto text-right pr-4 lg:ml-0 lg:text-left lg:pr-0'
                    : 'mr-auto text-left pl-4 lg:pl-0'
                )}
              >
                <p className="text-sm font-semibold text-slate-900">{col.heading}</p>
                <ul className="space-y-3 text-sm sm:text-base text-slate-600">
                  {col.links.map((item) => (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        className="hover:text-emerald-800 hover:underline underline-offset-4 transition-colors"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* Editorial FAQ Section */}
      <section id="faq" className="bg-white py-20 sm:py-24 px-6 sm:px-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-24">
            <p className="text-xs font-medium text-emerald-800 tracking-wide">Questions & answers</p>
            <h2 className="text-2xl sm:text-4xl font-semibold text-slate-900 tracking-tight leading-tight text-balance">
              Good to know before your first call.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Quick answers about joining without accounts, saving clean transcripts, recording MP4s, and managing room doors.
            </p>

            <div className="pt-2 flex flex-col items-start gap-2.5">
              <Link
                to="/faq"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800 hover:underline"
              >
                <span>Browse all {FAQ_GUIDES.length} Help Center guides</span>
                <ArrowRight size={14} />
              </Link>
              <a
                href={X_URL}
                target="_blank"
                rel="noopener noreferrer me"
                className="inline-flex items-center gap-1.5 text-sm text-slate-700 hover:text-slate-900 hover:underline"
              >
                <span>Follow updates on X ({X_HANDLE})</span>
              </a>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900"
              >
                <span>Reach out to support</span>
              </a>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-6">
            {homeFaqs.map((faq, i) => {
              const isOpen = openFaq === i;
              return (
                <div key={faq.num} className="py-2 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => toggleFaq(i)}
                    className="w-full text-left flex items-start justify-between gap-4 group cursor-pointer"
                  >
                    <div className="flex items-start gap-4 sm:gap-6">
                      <span className="text-xs font-mono text-slate-400 tabular-nums pt-1">
                        {faq.num}
                      </span>
                      <span
                        className={cn(
                          'text-base sm:text-lg font-semibold transition-colors',
                          isOpen ? 'text-emerald-800' : 'text-slate-900 group-hover:text-slate-700'
                        )}
                      >
                        {faq.q}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'w-7 h-7 rounded-xl flex items-center justify-center shrink-0 transition-colors',
                        isOpen
                          ? 'bg-emerald-700 text-white'
                          : 'bg-stone-100 text-slate-600 group-hover:bg-stone-200/70'
                      )}
                    >
                      {isOpen ? <Minus size={13} /> : <Plus size={13} />}
                    </span>
                  </button>
                  <AnimatePresence>
                    {isOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.15 }}
                        className="overflow-hidden"
                      >
                        <div className="pl-8 sm:pl-10 pr-8 pt-3 space-y-2">
                          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{faq.a}</p>
                          <Link
                            to={`/faq/${faq.slug}`}
                            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline"
                          >
                            <span>Read the full walkthrough</span>
                            <ArrowRight size={12} />
                          </Link>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
