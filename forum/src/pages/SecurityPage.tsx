import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

const SECURITY_PILLARS = [
  {
    num: '01',
    title: 'Encrypted while you talk',
    detail:
      'Video, microphone audio, and shared screens stay encrypted in transit over standard WebRTC channels from the second someone joins.',
  },
  {
    num: '02',
    title: 'Your door, your choice',
    detail:
      'Keep the lobby open so invited guests walk straight in, or turn on Waiting Room approval anytime and admit everyone individually or all at once.',
  },
  {
    num: '03',
    title: 'A 6-digit key for hosts',
    detail:
      'Every Personal Meeting Room comes with a private 6-digit Host Key so you keep your controls even if you hop in from another device.',
  },
  {
    num: '04',
    title: 'Real moderation permissions',
    detail:
      'Locking a room, muting background noise, or removing an uninvited guest is enforced directly by the media server—not merely hidden on screen.',
  },
  {
    num: '05',
    title: 'Private OBS feed tokens',
    detail:
      'Each clean camera link you copy for OBS Studio carries its own token that you can inspect or shut off with one click after your stream.',
  },
  {
    num: '06',
    title: 'Private rooms stay off search',
    detail:
      'Your personal dashboard, live meeting URLs, and clean broadcast links tell search engines never to index or surface private sessions.',
  },
];

export default function SecurityPage() {
  const navigate = useNavigate();

  useDocumentSeo({
    title: 'Security, Waiting Rooms & Host Keys | Komu Forum',
    description:
      'See how Komu Forum keeps calls encrypted in transit while giving hosts simple waiting room toggles, room locks, and 6-digit Host Keys.',
    canonicalPath: '/security',
    keywords: [
      'komu forum security',
      'webrtc encryption dtls srtp',
      'meeting waiting room controls',
      '6 digit host key room security',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Security & Privacy Architecture',
        url: 'https://komu-forum.vercel.app/security',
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
          { '@type': 'ListItem', position: 2, name: 'Security', item: 'https://komu-forum.vercel.app/security' },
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
        <div className="max-w-5xl mx-auto space-y-16">
          <header className="space-y-5 max-w-3xl">
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Link to="/" className="hover:text-slate-900 inline-flex items-center gap-1 transition-colors">
                <ArrowLeft size={13} />
                <span>Home</span>
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-slate-800">Security</span>
            </nav>

            <h1 className="text-3xl sm:text-5xl font-semibold text-slate-900 tracking-tight leading-[1.08] text-balance">
              Calm rooms, clear boundaries.
            </h1>

            <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed">
              Every call travels over encrypted WebRTC streams while letting you decide how relaxed or locked-down the room should be—from open links to lobby queues and 6-digit Host Keys.
            </p>
          </header>

          {/* Open Architectural Pillars — Alternating Left / Right on Compact Screens */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-y-12 lg:gap-x-16">
            {SECURITY_PILLARS.map((pillar, idx) => {
              const isRightOnCompact = idx % 2 === 1;
              return (
                <article
                  key={pillar.num}
                  className={cn(
                    'pt-6 border-t border-neutral-200/90 space-y-2.5 w-full max-w-md lg:max-w-none',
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
                    <span className="text-2xl font-light font-mono text-slate-300 tabular-nums">{pillar.num}</span>
                    <h2 className="text-lg font-semibold text-slate-900">{pillar.title}</h2>
                  </div>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{pillar.detail}</p>
                </article>
              );
            })}
          </section>

          {/* Clean Borderless Checklist Strip */}
          <section className="pt-10 border-t border-neutral-200 space-y-6">
            <h2 className="text-xl font-semibold text-slate-900">Simple habits before a sensitive call</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm sm:text-base text-slate-700">
              <li className="flex items-start gap-2.5">
                <Check size={16} className="text-emerald-700 shrink-0 mt-1" />
                <span>Turn on Waiting Room in Dashboard Settings or when scheduling</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check size={16} className="text-emerald-700 shrink-0 mt-1" />
                <span>Lock the room once everyone expected has stepped inside</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check size={16} className="text-emerald-700 shrink-0 mt-1" />
                <span>Keep your 6-digit Host Key handy for recurring office hours</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check size={16} className="text-emerald-700 shrink-0 mt-1" />
                <span>Revoke OBS camera feed tokens right after a broadcast ends</span>
              </li>
            </ul>

            <div className="pt-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-6 text-sm font-medium">
                <Link
                  to="/faq/webrtc-encryption-and-privacy"
                  className="text-slate-900 hover:text-emerald-800 inline-flex items-center gap-1.5"
                >
                  <span>Encryption FAQ</span>
                  <ArrowRight size={13} />
                </Link>
                <Link
                  to="/faq/personal-meeting-id-pmi-and-host-key"
                  className="text-slate-900 hover:text-emerald-800 inline-flex items-center gap-1.5"
                >
                  <span>PMI & Host Key guide</span>
                  <ArrowRight size={13} />
                </Link>
              </div>
              <button
                type="button"
                onClick={handleStartInstant}
                className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                Start a Secure Room
              </button>
            </div>
          </section>
        </div>
      </main>
    </PublicLayout>
  );
}
