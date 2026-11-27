import React, { useMemo, useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { FAQ_GUIDES, FaqGuide } from '../data/faqPages';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

type CategoryFilter = 'All' | FaqGuide['category'];

const CATEGORIES: CategoryFilter[] = [
  'All',
  'Getting Started',
  'Audio & Video',
  'Workspace & Transcripts',
  'Security & Host Controls',
  'Broadcast & Mobile',
];

export default function FaqHubPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('All');

  useEffect(() => {
    const paramQ = searchParams.get('q') || '';
    if (paramQ !== query) {
      setQuery(paramQ);
    }
  }, [searchParams]);

  const handleSearchChange = (value: string) => {
    setQuery(value);
    if (value.trim()) {
      setSearchParams({ q: value }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const filteredGuides = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return FAQ_GUIDES.filter((g) => {
      if (activeCategory !== 'All' && g.category !== activeCategory) return false;
      if (!qLower) return true;
      return (
        g.title.toLowerCase().includes(qLower) ||
        g.question.toLowerCase().includes(qLower) ||
        g.directAnswer.toLowerCase().includes(qLower) ||
        g.keywords.some((k) => k.toLowerCase().includes(qLower))
      );
    });
  }, [query, activeCategory]);

  useDocumentSeo({
    title: 'Help Center & FAQ Hub — Komu Forum Guides & Answers',
    description:
      'Straightforward answers for joining rooms without downloads, using waiting rooms and Host Keys, turning on 48kHz music audio, saving transcripts, and setting up OBS.',
    canonicalPath: '/faq',
    keywords: [
      'komu forum faq',
      'komu forum help center',
      'browser meeting transcripts help',
      'obs clean feed setup guide',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQ_GUIDES.map((g) => ({
          '@type': 'Question',
          name: g.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: g.directAnswer,
          },
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Help Center & FAQ',
        url: 'https://komu-forum.vercel.app/faq',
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
          { '@type': 'ListItem', position: 2, name: 'Help & FAQ', item: 'https://komu-forum.vercel.app/faq' },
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
        <div className="max-w-6xl mx-auto space-y-14">
          <section className="space-y-5 max-w-3xl">
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Link to="/" className="hover:text-slate-900 inline-flex items-center gap-1 transition-colors">
                <ArrowLeft size={13} />
                <span>Home</span>
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-slate-800">Help & FAQ</span>
            </nav>

            <h1 className="text-3xl sm:text-5xl font-semibold text-slate-900 tracking-tight leading-[1.08] text-balance">
              Questions & quick walkthroughs.
            </h1>

            <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed font-normal">
              Everything worth knowing about inviting guests with zero downloads, turning on music audio, saving clean HTML transcripts, and locking your room.
            </p>
          </section>

          {/* Search & Topic Tabs */}
          <section className="space-y-4">
            <div className="flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between">
              <div className="relative flex-1 max-w-md">
                <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  placeholder="Search guides (e.g. transcripts, OBS, PMI)..."
                  aria-label="Search Komu Forum FAQ guides"
                  className="w-full pl-11 pr-10 py-3.5 bg-white border border-neutral-200 rounded-xl text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-700/60 focus:ring-1 focus:ring-emerald-700/40"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => handleSearchChange('')}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={cn(
                      'px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                      activeCategory === cat
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-stone-100'
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-slate-500 tabular-nums">
              Showing {filteredGuides.length} of {FAQ_GUIDES.length} guides
            </p>
          </section>

          {/* Guides Index — Open Architectural Rows, Zero Generic Boxes */}
          {filteredGuides.length === 0 ? (
            <div className="py-12 border-t border-neutral-200 space-y-3">
              <p className="text-base font-medium text-slate-900">No guides matched "{query}"</p>
              <button
                type="button"
                onClick={() => {
                  handleSearchChange('');
                  setActiveCategory('All');
                }}
                className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                Show all guides
              </button>
            </div>
          ) : (
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-y-12 lg:gap-x-16">
              {filteredGuides.map((guide, idx) => {
                const isRightOnCompact = idx % 2 === 1;
                return (
                  <Link
                    key={guide.slug}
                    to={`/faq/${guide.slug}`}
                    className={cn(
                      'group block pt-6 border-t border-neutral-200/90 hover:border-slate-900 transition-colors w-full max-w-md lg:max-w-none space-y-3',
                      isRightOnCompact
                        ? 'ml-auto text-right pr-4 border-r-2 border-r-emerald-700/70 lg:ml-0 lg:text-left lg:pr-0 lg:border-r-0'
                        : 'mr-auto text-left pl-4 border-l-2 border-l-slate-900/70 lg:pl-0 lg:border-l-0'
                    )}
                  >
                    <div
                      className={cn(
                        'flex items-center gap-2 text-xs text-slate-400 tabular-nums',
                        isRightOnCompact ? 'justify-end lg:justify-start' : 'justify-start'
                      )}
                    >
                      <span className="font-mono font-medium">{guide.num}</span>
                      <span aria-hidden="true">·</span>
                      <span>{guide.category}</span>
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900 group-hover:text-emerald-800 transition-colors leading-snug">
                      {guide.title}
                    </h2>
                    <p className="text-sm sm:text-base text-slate-600 leading-relaxed line-clamp-3">
                      {guide.directAnswer}
                    </p>
                    <div
                      className={cn(
                        'pt-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 group-hover:text-emerald-800',
                        isRightOnCompact && 'flex-row-reverse lg:flex-row'
                      )}
                    >
                      <span>Read walkthrough</span>
                      <ArrowRight size={13} />
                    </div>
                  </Link>
                );
              })}
            </section>
          )}

          {/* Direct Launch Strip */}
          <section className="pt-10 border-t border-neutral-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div className="space-y-1.5 max-w-xl">
              <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
                Want to see how a room feels live?
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Open a room right in your browser in a couple of seconds, or browse workflows by team type.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/solutions"
                className="px-4 py-2.5 text-slate-700 hover:text-slate-900 text-sm font-medium underline underline-offset-4 transition-colors whitespace-nowrap"
              >
                Explore Solutions
              </Link>
              <button
                type="button"
                onClick={handleStartInstant}
                className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Start a Meeting
              </button>
            </div>
          </section>
        </div>
      </main>
    </PublicLayout>
  );
}
