import React, { useMemo, useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { getSeoPagesByCategory, SEO_PAGES, SeoPageEntry } from '../data/seoPages';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

export default function SolutionsHubPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');

  useEffect(() => {
    const paramQ = searchParams.get('q') || '';
    if (paramQ !== query) {
      setQuery(paramQ);
    }
  }, [searchParams]);

  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (val.trim()) {
      setSearchParams({ q: val }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const qLower = query.trim().toLowerCase();
  const filterItems = (list: SeoPageEntry[]) =>
    !qLower
      ? list
      : list.filter(
          (item) =>
            item.headline.toLowerCase().includes(qLower) ||
            item.summary.toLowerCase().includes(qLower) ||
            item.audience.toLowerCase().includes(qLower) ||
            item.keywords.some((k) => k.toLowerCase().includes(qLower))
        );

  const useCases = useMemo(() => filterItems(getSeoPagesByCategory('use-cases')), [qLower]);
  const comparisons = useMemo(() => filterItems(getSeoPagesByCategory('compare')), [qLower]);
  const integrations = useMemo(() => filterItems(getSeoPagesByCategory('integrations')), [qLower]);

  useDocumentSeo({
    title: 'Komu Forum Solutions — Use Cases, Comparisons & Integrations',
    description:
      'Browse dedicated guides for team standups, music lessons, tutoring, client consultations, OBS clean feeds, and side-by-side comparisons.',
    canonicalPath: '/solutions',
    keywords: [
      'komu forum use cases',
      'video conferencing comparisons',
      'obs browser source video meeting',
      'meeting transcript export software',
    ],
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'Komu Forum Solutions & Workflows',
        url: 'https://komu-forum.vercel.app/solutions',
        description:
          'Explore browser-first video meeting use cases, product comparisons, and studio integrations in Komu Forum.',
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: SEO_PAGES.map((p, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: p.headline,
          url: `https://komu-forum.vercel.app/${p.category}/${p.slug}`,
        })),
      },
    ],
  });

  const renderSection = (title: string, subtitle: string, items: SeoPageEntry[]) => {
    if (items.length === 0) return null;
    return (
      <section className="space-y-8">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-emerald-800 tracking-wide">{title}</p>
          <h2 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">{subtitle}</h2>
        </div>

        {/* Open Architectural Ledger Rows — Zero Generic Boxes, Alternating Left/Right on Smaller Screens */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-y-10 lg:gap-x-10">
          {items.map((item, idx) => {
            const isRightOnCompact = idx % 2 === 1;
            return (
              <Link
                key={`${item.category}/${item.slug}`}
                to={`/${item.category}/${item.slug}`}
                className={cn(
                  'group block pt-5 border-t border-neutral-200/90 hover:border-slate-900 transition-colors w-full max-w-md lg:max-w-none space-y-3',
                  isRightOnCompact
                    ? 'ml-auto text-right pr-4 border-r-2 border-r-emerald-700/70 lg:ml-0 lg:text-left lg:pr-0 lg:border-r-0'
                    : 'mr-auto text-left pl-4 border-l-2 border-l-slate-900/70 lg:pl-0 lg:border-l-0'
                )}
              >
                <p className="text-xs text-slate-400 truncate">{item.audience}</p>
                <h3 className="text-lg font-semibold text-slate-900 group-hover:text-emerald-800 transition-colors leading-snug">
                  {item.headline}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">{item.summary}</p>
                <div
                  className={cn(
                    'pt-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 group-hover:text-emerald-800',
                    isRightOnCompact && 'flex-row-reverse lg:flex-row'
                  )}
                >
                  <span>Read more</span>
                  <ArrowRight size={13} />
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    );
  };

  const totalMatches = useCases.length + comparisons.length + integrations.length;

  return (
    <PublicLayout>
      <main className="flex-1 px-6 sm:px-10 py-12 sm:py-16">
        <div className="max-w-6xl mx-auto space-y-16">
          <section className="space-y-5 max-w-3xl">
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Link to="/" className="hover:text-slate-900 inline-flex items-center gap-1 transition-colors">
                <ArrowLeft size={13} />
                <span>Home</span>
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-slate-800">Solutions</span>
            </nav>

            <h1 className="text-3xl sm:text-5xl font-semibold text-slate-900 tracking-tight leading-[1.08] text-balance">
              Pick the setup that fits how you meet.
            </h1>

            <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed">
              Whether you're running quick team check-ins, teaching a music student, comparing Komu with tools you already know, or wiring clean feeds into OBS—start here.
            </p>

            <div className="relative max-w-md pt-1">
              <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder="Filter guides (e.g. music, OBS, Zoom)..."
                aria-label="Filter Komu Forum solutions"
                className="w-full pl-11 pr-10 py-3.5 bg-white border border-neutral-200 rounded-xl text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-700/60 focus:ring-1 focus:ring-emerald-700/40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  aria-label="Clear filter"
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </section>

          {totalMatches === 0 ? (
            <div className="py-12 border-t border-neutral-200 space-y-3">
              <p className="text-base font-medium text-slate-900">Nothing matched "{query}"</p>
              <button
                type="button"
                onClick={() => handleQueryChange('')}
                className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                Show all {SEO_PAGES.length} guides
              </button>
            </div>
          ) : (
            <div className="space-y-16">
              {renderSection('Use cases', 'Built around real sessions', useCases)}
              {renderSection('Comparisons', 'How Komu feels next to other apps', comparisons)}
              {renderSection('Connect & export', 'Calendars, OBS, live streams & notes', integrations)}
            </div>
          )}
        </div>
      </main>
    </PublicLayout>
  );
}
