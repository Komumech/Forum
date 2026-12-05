import { useEffect } from 'react';

export interface DocumentSeoConfig {
  title: string;
  description: string;
  canonicalPath: string;
  image?: string;
  ogType?: 'website' | 'article' | 'profile';
  twitterCard?: 'summary' | 'summary_large_image';
  keywords?: string[];
  noIndex?: boolean;
  jsonLd?: Record<string, any> | Record<string, any>[];
}

const SITE_ORIGIN = 'https://komu-forum.vercel.app';
const X_HANDLE = '@komuforum';
const DEFAULT_TITLE = 'Komu Forum — Browser Video Meetings, Whiteboards & Transcripts';
const DEFAULT_DESCRIPTION =
  'Encrypted browser video meetings with a cinema green room, Ultra Clean & 48kHz music audio, saved whiteboards, live stage polls, silent transcripts, OBS feeds, and Google Calendar sync.';
const DEFAULT_IMAGE = `${SITE_ORIGIN}/images/forum-og-card.jpg`;
const DEFAULT_ROBOTS = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(url: string) {
  let el = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', url);
}

export function useDocumentSeo({
  title,
  description,
  canonicalPath,
  image,
  ogType = 'website',
  twitterCard,
  keywords,
  noIndex = false,
  jsonLd,
}: DocumentSeoConfig) {
  const keywordsKey = JSON.stringify(keywords || []);
  const jsonLdKey = JSON.stringify(jsonLd || null);

  useEffect(() => {
    const cleanPath = canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`;
    const fullUrl = `${SITE_ORIGIN}${cleanPath}`;
    const effectiveImage = image || DEFAULT_IMAGE;
    const effectiveTwitterCard = twitterCard || 'summary_large_image';
    const robotsValue = noIndex ? 'noindex, nofollow' : DEFAULT_ROBOTS;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('name', 'robots', robotsValue);
    if (keywords && keywords.length > 0) {
      upsertMeta('name', 'keywords', keywords.join(', '));
    }
    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', fullUrl);
    upsertMeta('property', 'og:image', effectiveImage);
    upsertMeta('name', 'twitter:card', effectiveTwitterCard);
    upsertMeta('name', 'twitter:site', X_HANDLE);
    upsertMeta('name', 'twitter:creator', X_HANDLE);
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:url', fullUrl);
    upsertMeta('name', 'twitter:image', effectiveImage);
    upsertCanonical(fullUrl);

    const scriptId = 'komu-dynamic-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (jsonLd) {
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = scriptId;
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = JSON.stringify(jsonLd);
    } else if (scriptEl) {
      scriptEl.remove();
    }

    return () => {
      document.title = DEFAULT_TITLE;
      upsertMeta('name', 'description', DEFAULT_DESCRIPTION);
      upsertMeta('name', 'robots', DEFAULT_ROBOTS);
      upsertMeta('property', 'og:type', 'website');
      upsertMeta('property', 'og:title', DEFAULT_TITLE);
      upsertMeta('property', 'og:description', DEFAULT_DESCRIPTION);
      upsertMeta('property', 'og:url', `${SITE_ORIGIN}/`);
      upsertMeta('property', 'og:image', DEFAULT_IMAGE);
      upsertMeta('name', 'twitter:card', 'summary_large_image');
      upsertMeta('name', 'twitter:site', X_HANDLE);
      upsertMeta('name', 'twitter:creator', X_HANDLE);
      upsertMeta('name', 'twitter:title', DEFAULT_TITLE);
      upsertMeta('name', 'twitter:description', DEFAULT_DESCRIPTION);
      upsertMeta('name', 'twitter:url', `${SITE_ORIGIN}/`);
      upsertMeta('name', 'twitter:image', DEFAULT_IMAGE);
      upsertCanonical(`${SITE_ORIGIN}/`);
      const existing = document.getElementById(scriptId);
      if (existing) existing.remove();
    };
  }, [title, description, canonicalPath, image, ogType, twitterCard, noIndex, keywordsKey, jsonLdKey]);
}
