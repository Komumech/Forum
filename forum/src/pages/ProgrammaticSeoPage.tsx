import React, { useState } from 'react';
import { Link, useNavigate, useParams, Navigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Minus, Plus } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { findSeoPage, SeoCategory } from '../data/seoPages';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

interface ProgrammaticSeoPageProps {
  category: SeoCategory;
}

export default function ProgrammaticSeoPage({ category }: ProgrammaticSeoPageProps) {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const entry = findSeoPage(category, slug);

  useDocumentSeo({
    title: entry?.seoTitle || 'Komu Forum — Solutions & Workflows',
    description:
      entry?.metaDescription ||
      'Explore browser-first video meetings, whiteboards, and transcripts built for calm collaboration.',
    canonicalPath: entry ? `/${entry.category}/${entry.slug}` : '/solutions',
    keywords: entry?.keywords,
    jsonLd: entry
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: 'Komu Forum',
            applicationCategory: 'CommunicationApplication',
            operatingSystem: 'Web Browser',
            url: `https://komu-forum.vercel.app/${entry.category}/${entry.slug}`,
            description: entry.metaDescription,
            offers: {
              '@type': 'Offer',
              price: '0',
              priceCurrency: 'USD',
            },
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              {
                '@type': 'ListItem',
                position: 1,
                name: 'Home',
                item: 'https://komu-forum.vercel.app/',
              },
              {
                '@type': 'ListItem',
                position: 2,
                name: 'Solutions',
                item: 'https://komu-forum.vercel.app/solutions',
              },
              {
                '@type': 'ListItem',
                position: 3,
                name: entry.headline,
                item: `https://komu-forum.vercel.app/${entry.category}/${entry.slug}`,
              },
            ],
          },
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: entry.faqs.map((faq) => ({
              '@type': 'Question',
              name: faq.q,
              acceptedAnswer: {
                '@type': 'Answer',
                text: faq.a,
              },
            })),
          },
          {
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: entry.headline,
            url: `https://komu-forum.vercel.app/${entry.category}/${entry.slug}`,
            speakable: {
              '@type': 'SpeakableSpecification',
              cssSelector: ['h1', '.aeo-direct-answer'],
            },
          },
        ]
      : undefined,
  });

  if (!entry) {
    return <Navigate to="/solutions" replace />;
  }

  const handleLaunchInstantRoom = () => {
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
          {/* Hero Section */}
          <section className="space-y-6">
            <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-medium">
              <Link to="/" className="hover:text-slate-900 transition-colors inline-flex items-center gap-1">
                <ArrowLeft size={13} />
                <span>Home</span>
              </Link>
              <span aria-hidden="true">/</span>
              <Link to="/solutions" className="hover:text-slate-900 transition-colors">
                Solutions
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-slate-800 truncate">{entry.audience}</span>
            </nav>

            <div className="space-y-4 max-w-3xl">
              <h1 className="text-3xl sm:text-5xl font-semibold text-slate-900 tracking-tight leading-[1.1] text-balance">
                {entry.headline}
              </h1>
              <p className="aeo-direct-answer text-base sm:text-lg text-slate-600 leading-relaxed font-normal">
                {entry.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleLaunchInstantRoom}
                className="px-6 py-3.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-xl transition-colors inline-flex items-center gap-2 cursor-pointer whitespace-nowrap truncate"
              >
                <span>Start Instant Room</span>
                <ArrowRight size={15} />
              </button>
              <Link
                to="/dashboard"
                className="px-5 py-3.5 bg-white hover:bg-stone-50 text-slate-800 border border-neutral-200 hover:border-slate-400 text-sm font-medium rounded-xl transition-colors whitespace-nowrap truncate"
              >
                Open Dashboard
              </Link>
            </div>
          </section>

          {/* Key Capabilities — Open Hairline Columns + Alternating Compact Rhythm */}
          <section className="space-y-6">
            <div className="space-y-1">
              <p className="text-xs font-medium text-emerald-800">What stands out</p>
              <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                Built for {entry.audience.toLowerCase()}
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-y-10 lg:gap-x-10">
              {entry.keyHighlights.map((item, idx) => {
                const isRightOnCompact = idx % 2 === 1;
                return (
                  <article
                    key={idx}
                    className={cn(
                      'pt-5 border-t border-neutral-200/90 space-y-2.5 w-full max-w-md lg:max-w-none',
                      isRightOnCompact
                        ? 'ml-auto text-right pr-4 border-r-2 border-r-emerald-700/70 lg:ml-0 lg:text-left lg:pr-0 lg:border-r-0'
                        : 'mr-auto text-left pl-4 border-l-2 border-l-slate-900/70 lg:pl-0 lg:border-l-0'
                    )}
                  >
                    <span className="text-xl font-light font-mono text-slate-300 tabular-nums block">0{idx + 1}</span>
                    <h3 className="text-base font-semibold text-slate-900">{item.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{item.detail}</p>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Workflow Walkthrough */}
          {entry.workflowSteps && entry.workflowSteps.length > 0 && (
            <section className="pt-8 border-t border-neutral-200/80 space-y-6">
              <div className="space-y-1">
                <p className="text-xs font-medium text-emerald-800">Step by step</p>
                <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  How a session usually flows
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 pt-2">
                {entry.workflowSteps.map((ws) => (
                  <div key={ws.step} className="space-y-2 border-t border-neutral-200/70 pt-4">
                    <span className="text-xs font-mono font-medium text-slate-400 tabular-nums">{ws.step}</span>
                    <h3 className="text-base font-semibold text-slate-900">{ws.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{ws.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Structured Comparison Matrix */}
          <section className="space-y-5 pt-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-emerald-800">Side by side</p>
              <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                What feels different day to day
              </h2>
            </div>

            <div className="border-y border-neutral-200/80 overflow-hidden">
              <div className="hidden sm:grid grid-cols-12 border-b border-neutral-200/80 py-3.5 text-xs font-semibold text-slate-500">
                <div className="col-span-4">What matters</div>
                <div className="col-span-4 text-slate-900">
                  {entry.comparisonHeader?.left || 'Komu Forum'}
                </div>
                <div className="col-span-4">
                  {entry.comparisonHeader?.right || 'Alternative'}
                </div>
              </div>
              <div className="divide-y divide-neutral-200/60">
                {entry.comparisonRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 py-4 text-sm items-center"
                  >
                    <div className="sm:col-span-4 font-medium text-slate-900">{row.criterion}</div>
                    <div className="sm:col-span-4 flex items-start gap-2 text-slate-800">
                      <Check size={15} className="text-emerald-700 shrink-0 mt-0.5" />
                      <span>{row.komuValue}</span>
                    </div>
                    <div className="sm:col-span-4 text-slate-500">{row.alternativeValue}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Frequently Asked Questions */}
          <section className="space-y-5">
            <div className="flex items-end justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-emerald-800">Questions & details</p>
                <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  Common questions
                </h2>
              </div>
              <Link to="/faq" className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap">
                All FAQ guides
              </Link>
            </div>

            <div className="divide-y divide-neutral-200/70 border-y border-neutral-200/70">
              {entry.faqs.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={idx} className="py-5">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full flex items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <span className="text-sm sm:text-base font-medium text-slate-900">
                        {faq.q}
                      </span>
                      <span
                        className={cn(
                          'w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 transition-colors',
                          isOpen
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-500 border-neutral-200'
                        )}
                      >
                        {isOpen ? <Minus size={14} /> : <Plus size={14} />}
                      </span>
                    </button>
                    {isOpen && (
                      <p className="pt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-3xl">
                        {faq.a}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Related Guides */}
          <section className="pt-4 space-y-5">
            <p className="text-xs font-medium text-slate-500">Keep exploring</p>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {entry.relatedSlugs.map((rel, idx) => (
                <Link
                  key={`${rel.category}/${rel.slug}`}
                  to={`/${rel.category}/${rel.slug}`}
                  className={cn(
                    'pt-4 border-t border-neutral-200/80 hover:border-slate-900 transition-colors flex items-center justify-between gap-2 w-full max-w-md lg:max-w-none',
                    idx % 2 === 1 ? 'ml-auto lg:ml-0' : 'mr-auto'
                  )}
                >
                  <span className="text-sm font-medium text-slate-900 truncate">{rel.label}</span>
                  <ArrowRight size={14} className="text-slate-400 shrink-0" />
                </Link>
              ))}
            </div>
          </section>
        </div>
      </main>
    </PublicLayout>
  );
}
