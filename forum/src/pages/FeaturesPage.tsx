import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';
import { issueRoomCreatorToken } from '../utils/tabSessionLock';

const CAPABILITY_SECTIONS = [
  {
    num: '01',
    title: 'Cinema pre-join lobby & sharp framing',
    summary:
      'Test your framing and live microphone pickup inside the green room before entering, while adaptive streams keep screen shares razor-sharp at 60fps.',
    specs: [
      'Live camera blur, preview framing, and acoustic microphone ring',
      'Up to 1080p video and 60fps screen sharing',
      'Tall portrait cards on phones, automatic sidebar in larger rooms',
    ],
    guidePath: '/faq/mobile-portrait-layout-and-auto-sidebar',
    guideLabel: 'Read the layout guide',
  },
  {
    num: '02',
    title: 'Ultra Clean speech & 48kHz live music',
    summary:
      'Turn on Ultra Clean Audio to scrub harsh desk noise and mixer crackle, or switch to 48kHz Live Performance for natural piano, guitar, and singing.',
    specs: [
      'Toggleable Ultra Clean Audio pipeline for noisy rooms & rough mixers',
      'Switch between Standard, Smooth Studio, and 48kHz Live Music',
      'Share App or Tab Audio directly into calls and composite recordings',
    ],
    guidePath: '/faq/live-performance-music-audio-mode',
    guideLabel: 'Explore audio modes',
  },
  {
    num: '03',
    title: 'Voice-reactive Bright & Dark themes',
    summary:
      'Move effortlessly between Bright Studio daylight and Dark Cinema room themes with subtle ambient voice-horizon gradients across six color palettes.',
    specs: [
      'Pick Bright Studio or Dark Cinema right in the lobby or toolbar',
      'Subtle speaker-reactive horizon accent synced to room conversation',
      'Theme & palette preferences stay linked to your account',
    ],
    guidePath: '/faq/what-is-komu-forum',
    guideLabel: 'Explore room themes',
  },
  {
    num: '04',
    title: 'Saved whiteboards, polls & stage decks',
    summary:
      'Sketch diagrams that save to host or participant accounts, step through multi-page PDF decks, and pin live poll cards onto the stage.',
    specs: [
      'Account-saved vector whiteboards controlled by host permissions',
      'Pin live poll result cards onto the main stage in real time',
      'PDF stage decks, Q&A upvote queues, file sharing, and breakouts',
    ],
    guidePath: '/faq/collaborative-whiteboard-and-stage-cards',
    guideLabel: 'See the whiteboard guide',
  },
  {
    num: '05',
    title: 'Quiet notes & universal MP4/MP3 recordings',
    summary:
      'Capture spoken conversation into one steady transcript without phone dictation chimes, and export universal MP4 video & MP3 audio with shared app sound.',
    specs: [
      'One steady transcript per room exported as print-ready styled HTML',
      'MP4 video & MP3 audio captures mic plus live App/Tab sound',
      'Safe closing checks so active recordings finish writing before exit',
    ],
    guidePath: '/faq/background-transcripts-and-html-exports',
    guideLabel: 'See how transcripts work',
  },
  {
    num: '06',
    title: 'Clean OBS feeds & single-tab protection',
    summary:
      'Bring button-free guest cameras into OBS Studio, stream out over RTMP, and prevent accidental duplicate-tab echo across recurring and PMI rooms.',
    specs: [
      'Revocable token-scoped isolated feeds for OBS & broadcast switchers',
      'Single-tab session lock prevents duplicate joins from the same browser',
      'Reusable Personal Meeting IDs with waiting rooms and 6-digit Host Keys',
    ],
    guidePath: '/faq/obs-isolated-participant-feeds',
    guideLabel: 'OBS clean feed guide',
  },
];

export default function FeaturesPage() {
  const navigate = useNavigate();

  useDocumentSeo({
    title: 'Komu Forum Features — Audio, Video, Whiteboards & Broadcast Specs',
    description:
      'Explore Komu Forum specs: cinema pre-join lobby, Ultra Clean & 48kHz music audio, voice-reactive room themes, saved whiteboards, live stage polls, MP4/MP3 recording, and OBS feeds.',
    canonicalPath: '/features',
    keywords: [
      'komu forum features',
      'ultra clean audio video conferencing',
      '1080p60 browser screen share',
      '48khz music video call mode',
      'mp4 mp3 browser call recorder',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Features & Technical Specifications',
        url: 'https://komu-forum.vercel.app/features',
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://komu-forum.vercel.app/' },
          { '@type': 'ListItem', position: 2, name: 'Features', item: 'https://komu-forum.vercel.app/features' },
        ],
      },
    ],
  });

  const handleStartInstant = () => {
    const code = Math.random().toString(36).substring(2, 10);
    issueRoomCreatorToken(code);
    navigate(`/meeting/${code}`);
  };

  return (
    <PublicLayout>
      <main className="flex-1 px-6 sm:px-10 py-12 sm:py-16">
        <div className="max-w-6xl mx-auto space-y-16 sm:space-y-20">
          {/* Editorial Hero Split */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            <div className="lg:col-span-6 space-y-6">
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Link to="/" className="hover:text-slate-900 inline-flex items-center gap-1 transition-colors">
                  <ArrowLeft size={13} />
                  <span>Home</span>
                </Link>
                <span aria-hidden="true">/</span>
                <span className="text-slate-800">Features</span>
              </nav>

              <h1 className="text-3xl sm:text-5xl font-semibold text-slate-900 tracking-tight leading-[1.08] text-balance">
                Thoughtful tools inside one calm room.
              </h1>

              <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed">
                From the cinema pre-join lobby and Ultra Clean or 48kHz music audio to saved whiteboards, live stage polls, voice-reactive room themes, and OBS feeds—everything runs inside one browser tab.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleStartInstant}
                  className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Start a Meeting
                </button>
                <Link
                  to="/security"
                  className="px-5 py-3 text-slate-700 hover:text-slate-900 text-sm font-medium underline underline-offset-4 transition-colors whitespace-nowrap"
                >
                  How privacy works
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl overflow-hidden bg-stone-100 aspect-[16/10]">
                <img
                  src="/images/forum-collaboration-hero.jpg"
                  alt="Komu Forum browser video meeting and collaborative workspace"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
          </section>

          {/* Clean Borderless Metrics Strip */}
          <section className="bg-stone-50/70 rounded-2xl px-6 sm:px-8 grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="py-6 sm:px-4 first:pl-0 space-y-1">
              <p className="text-2xl font-semibold text-slate-900 tabular-nums">1080p60</p>
              <p className="text-xs sm:text-sm text-slate-500">Screen share & video clarity</p>
            </div>
            <div className="py-7 px-6 space-y-1">
              <p className="text-2xl font-semibold text-slate-900 tabular-nums">48 kHz</p>
              <p className="text-xs sm:text-sm text-slate-500">Stereo music audio mode</p>
            </div>
            <div className="py-7 sm:px-6 first:pl-0 space-y-1">
              <p className="text-2xl font-semibold text-slate-900 tabular-nums">MP4 & MP3</p>
              <p className="text-xs sm:text-sm text-slate-500">Universal recordings</p>
            </div>
            <div className="py-7 px-6 space-y-1">
              <p className="text-2xl font-semibold text-slate-900 tabular-nums">0 installs</p>
              <p className="text-xs sm:text-sm text-slate-500">Open straight from a link</p>
            </div>
          </section>

          {/* Open Architectural Capability Breakdown — No Generic Boxes, Alternating Compact Rhythm */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-y-14 lg:gap-x-16">
            {CAPABILITY_SECTIONS.map((cap, idx) => {
              const isRightOnCompact = idx % 2 === 1;
              return (
                <article
                  key={cap.num}
                  className={cn(
                    'pt-4 space-y-4 w-full max-w-md lg:max-w-none',
                    isRightOnCompact
                      ? 'ml-auto text-right lg:ml-0 lg:text-left'
                      : 'mr-auto text-left'
                  )}
                >
                  <div
                    className={cn(
                      'flex items-baseline gap-3',
                      isRightOnCompact ? 'justify-end lg:justify-start' : 'justify-start'
                    )}
                  >
                    <span className="text-2xl font-light font-mono text-slate-300 tabular-nums">
                      {cap.num}
                    </span>
                    <h2 className="text-xl font-semibold text-slate-900 tracking-tight">{cap.title}</h2>
                  </div>

                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{cap.summary}</p>

                  <ul className="space-y-2 pt-1">
                    {cap.specs.map((spec, sIdx) => (
                      <li
                        key={sIdx}
                        className={cn(
                          'flex items-start gap-2.5 text-sm text-slate-700',
                          isRightOnCompact && 'flex-row-reverse lg:flex-row'
                        )}
                      >
                        <Check size={14} className="text-emerald-700 shrink-0 mt-1" />
                        <span>{spec}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="pt-2">
                    <Link
                      to={cap.guidePath}
                      className={cn(
                        'inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 hover:text-emerald-800 transition-colors',
                        isRightOnCompact && 'flex-row-reverse lg:flex-row'
                      )}
                    >
                      <span>{cap.guideLabel}</span>
                      <ArrowRight size={13} />
                    </Link>
                  </div>
                </article>
              );
            })}
          </section>
        </div>
      </main>
    </PublicLayout>
  );
}
