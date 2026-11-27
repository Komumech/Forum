import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

const CAPABILITY_SECTIONS = [
  {
    num: '01',
    title: 'Sharp video & screen sharing that keeps pace',
    summary:
      'Streams adjust gracefully to your connection while keeping small code, design layouts, and slides razor-sharp at 60 frames per second.',
    specs: [
      'Up to 1080p video and 60fps screen sharing',
      'Tall portrait cards on phones, tidy sidebar when groups grow',
      'Optional background blur and subtle low-light lift',
    ],
    guidePath: '/faq/mobile-portrait-layout-and-auto-sidebar',
    guideLabel: 'Read the layout guide',
  },
  {
    num: '02',
    title: 'True 48kHz audio built for live music',
    summary:
      'Step out of heavy voice noise gates in one click so pianos, acoustic guitars, and singing voices come through warm and unclipped.',
    specs: [
      'Switch between Speech, Smooth Studio, and Live Performance',
      'Tailored presets for vocals, solo instruments, or a full room',
      'Clean Trim, Warmth, and Air sliders for gentle tone control',
    ],
    guidePath: '/faq/live-performance-music-audio-mode',
    guideLabel: 'Explore music audio mode',
  },
  {
    num: '03',
    title: 'Quiet notes that save as one clean page',
    summary:
      'Everything spoken stays inside a single tidy transcript per meeting—with zero annoying mobile dictation chimes—ready to export anytime.',
    specs: [
      'One steady transcript per room, even if someone drops and rejoins',
      'Downloads as a clean, print-ready styled HTML webpage',
      'Generate a recap or action list only when you ask for one',
    ],
    guidePath: '/faq/background-transcripts-and-html-exports',
    guideLabel: 'See how transcripts work',
  },
  {
    num: '04',
    title: 'Whiteboards, slides, Q&A & breakouts together',
    summary:
      'Sketch out rough concepts or walk through a PDF deck right inside the room without sending everyone hunting for another browser tab.',
    specs: [
      'Shared vector canvas for drawing, shapes, and quick notes',
      'Step through multi-page PDF decks directly on the room stage',
      'Built-in Q&A queues, polls, file sharing, and breakout rooms',
    ],
    guidePath: '/faq/collaborative-whiteboard-and-stage-cards',
    guideLabel: 'See the whiteboard guide',
  },
  {
    num: '05',
    title: 'MP4 video & MP3 audio ready to play anywhere',
    summary:
      'Save local recordings straight to standard MP4 and MP3 files so clips open cleanly on iPhones, Macs, Windows, and editors.',
    specs: [
      'Saves straight as MP4 video or MP3 audio instead of clunky web formats',
      'Safe closing checks so active recordings finish writing before exit',
      'Easy access from your recent dashboard history',
    ],
    guidePath: '/faq/rtmp-live-broadcasting-and-recordings',
    guideLabel: 'Recording & streaming guide',
  },
  {
    num: '06',
    title: 'Clean camera feeds for OBS & live shows',
    summary:
      'Grab clean, button-free video feeds for every guest straight into OBS Studio, or broadcast the room out live over RTMP.',
    specs: [
      'Separate isolated feed link for every person in the room',
      'Turn off or replace any shared feed link with one click',
      'Stream live to YouTube, Twitch, or custom RTMP destinations',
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
      'See how Komu Forum brings together sharp browser video, 48kHz music audio, shared whiteboards, quiet transcripts, MP4/MP3 recordings, and OBS clean feeds.',
    canonicalPath: '/features',
    keywords: [
      'komu forum features',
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
    try {
      localStorage.setItem(`forum_room_host_${code}`, 'true');
    } catch {}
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
                From crisp screen shares and unclipped 48kHz music audio to quiet transcripts, whiteboards, and OBS feeds—everything works right in your browser without extra software.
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

          {/* Clean Hairline Metrics Strip */}
          <section className="border-y border-neutral-200/80 grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200/70">
            <div className="py-7 sm:px-6 first:pl-0 space-y-1">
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
                    'pt-6 border-t border-neutral-200/90 space-y-4 w-full max-w-md lg:max-w-none',
                    isRightOnCompact
                      ? 'ml-auto text-right pr-4 border-r-2 border-r-emerald-700/70 lg:ml-0 lg:text-left lg:pr-0 lg:border-r-0'
                      : 'mr-auto text-left pl-4 border-l-2 border-l-slate-900/70 lg:pl-0 lg:border-l-0'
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
