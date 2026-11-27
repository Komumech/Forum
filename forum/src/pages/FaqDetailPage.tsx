import React from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import PublicLayout from '../components/PublicLayout';
import { FAQ_GUIDES, findFaqGuide } from '../data/faqPages';
import { useDocumentSeo } from '../utils/useDocumentSeo';

export default function FaqDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const guide = findFaqGuide(slug);

  useDocumentSeo({
    title: guide?.seoTitle || 'Help Center & FAQ — Komu Forum',
    description:
      guide?.metaDescription ||
      'Guides and documentation for Komu Forum browser video meetings, transcripts, and workspace tools.',
    canonicalPath: guide ? `/faq/${guide.slug}` : '/faq',
    ogType: 'article',
    keywords: guide?.keywords,
    jsonLd: guide
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: [
              {
                '@type': 'Question',
                name: guide.question,
                acceptedAnswer: {
                  '@type': 'Answer',
                  text: guide.directAnswer,
                },
              },
            ],
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://komu-forum.vercel.app/' },
              { '@type': 'ListItem', position: 2, name: 'Help & FAQ', item: 'https://komu-forum.vercel.app/faq' },
              {
                '@type': 'ListItem',
                position: 3,
                name: guide.title,
                item: `https://komu-forum.vercel.app/faq/${guide.slug}`,
              },
            ],
          },
          {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: guide.question,
            description: guide.metaDescription,
            url: `https://komu-forum.vercel.app/faq/${guide.slug}`,
            author: { '@type': 'Organization', name: 'Komu Forum' },
            speakable: {
              '@type': 'SpeakableSpecification',
              cssSelector: ['h1', '.aeo-direct-answer'],
            },
          },
        ]
      : undefined,
  });

  if (!guide) {
    return <Navigate to="/faq" replace />;
  }

  const relatedGuides = guide.relatedSlugs
    .map((relSlug) => FAQ_GUIDES.find((g) => g.slug === relSlug))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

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
        <article className="max-w-4xl mx-auto space-y-12">
          {/* Breadcrumbs */}
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
            <Link to="/" className="hover:text-slate-900 inline-flex items-center gap-1 transition-colors">
              <ArrowLeft size={13} />
              <span>Home</span>
            </Link>
            <span aria-hidden="true">/</span>
            <Link to="/faq" className="hover:text-slate-900 transition-colors">
              Help & FAQ
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-slate-800 truncate">{guide.title}</span>
          </nav>

          {/* Headline & Direct Answer */}
          <header className="space-y-6">
            <p className="text-xs font-medium text-emerald-800 tabular-nums">
              Guide {guide.num} · {guide.category}
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold text-slate-900 tracking-tight leading-[1.12] text-balance">
              {guide.question}
            </h1>
            <div className="border-l-2 border-emerald-700 pl-5 sm:pl-6 py-1 space-y-1.5">
              <p className="text-xs font-medium text-emerald-800">Quick answer</p>
              <p className="aeo-direct-answer text-base sm:text-lg text-slate-800 leading-relaxed">
                {guide.directAnswer}
              </p>
            </div>
          </header>

          {/* Key Highlights */}
          <section className="space-y-4 pt-4 border-t border-neutral-200/80">
            <h2 className="text-lg font-semibold text-slate-900">Highlights</h2>
            <ul className="divide-y divide-neutral-200/60">
              {guide.highlights.map((item, idx) => (
                <li key={idx} className="py-3.5 flex items-start gap-3 text-sm sm:text-base text-slate-700 leading-relaxed">
                  <Check size={15} className="text-emerald-700 shrink-0 mt-1" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Detailed Sections */}
          <section className="space-y-8">
            {guide.sections.map((sec, idx) => (
              <div key={idx} className="space-y-2.5">
                <h2 className="text-xl font-semibold text-slate-900 tracking-tight">{sec.heading}</h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{sec.body}</p>
              </div>
            ))}
          </section>

          {/* Optional Walkthrough Steps */}
          {guide.steps && guide.steps.length > 0 && (
            <section className="pt-8 border-t border-neutral-200/80 space-y-6">
              <h2 className="text-lg font-semibold text-slate-900">Step by step</h2>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {guide.steps.map((s) => (
                  <div key={s.step} className="space-y-2 pt-3 border-t border-neutral-200/60">
                    <span className="text-xs font-mono text-slate-400 tabular-nums">{s.step}</span>
                    <h3 className="text-base font-semibold text-slate-900">{s.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{s.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Action Strip */}
          <section className="pt-8 border-t border-neutral-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-lg font-semibold text-slate-900">Try it in a room</p>
              <p className="text-sm text-slate-600">
                Open a clean browser room in seconds without installing anything.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Link
                to="/dashboard"
                className="px-4 py-2.5 text-slate-700 hover:text-slate-900 text-sm font-medium underline underline-offset-4 whitespace-nowrap"
              >
                Open Dashboard
              </Link>
              <button
                type="button"
                onClick={handleStartInstant}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                Start a Meeting
              </button>
            </div>
          </section>

          {/* Related FAQ Articles & Workflows */}
          <section className="pt-8 border-t border-neutral-200/80 space-y-6">
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Keep reading</h2>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {relatedGuides.map((rel, idx) => (
                  <Link
                    key={rel.slug}
                    to={`/faq/${rel.slug}`}
                    className={`pt-4 border-t border-neutral-200/80 hover:border-slate-900 transition-colors flex flex-col justify-between gap-2 w-full max-w-md lg:max-w-none ${
                      idx % 2 === 1 ? 'ml-auto text-right lg:ml-0 lg:text-left' : 'mr-auto text-left'
                    }`}
                  >
                    <span className="text-sm font-medium text-slate-900 leading-snug">{rel.title}</span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs text-slate-500 ${
                        idx % 2 === 1 ? 'justify-end lg:justify-start' : 'justify-start'
                      }`}
                    >
                      <span>Read guide</span>
                      <ArrowRight size={12} />
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            {guide.relatedWorkflows.length > 0 && (
              <div className="flex flex-wrap items-center gap-4 pt-2 text-xs">
                <span className="text-slate-500">Related:</span>
                {guide.relatedWorkflows.map((wf) => (
                  <Link
                    key={wf.path}
                    to={wf.path}
                    className="font-medium text-slate-900 hover:text-emerald-800 underline underline-offset-4"
                  >
                    {wf.label}
                  </Link>
                ))}
                <Link to="/faq" className="font-medium text-slate-500 hover:text-slate-900 ml-auto">
                  All 11 FAQ guides
                </Link>
              </div>
            )}
          </section>
        </article>
      </main>
    </PublicLayout>
  );
}
