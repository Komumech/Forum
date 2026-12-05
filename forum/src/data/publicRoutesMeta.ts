import { FAQ_GUIDES } from './faqPages';
import { SEO_PAGES } from './seoPages';

export const SITE_ORIGIN = 'https://komu-forum.vercel.app';
export const SITE_NAME = 'Komu Forum';
export const SUPPORT_EMAIL = 'komumech@gmail.com';
export const X_URL = 'https://x.com/komuforum';
export const X_HANDLE = '@komuforum';
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/images/forum-collaboration-hero.jpg`;
export const LAST_MOD_DATE = '2026-12-05';

export interface ShowcaseImageMeta {
  path: string;
  name: string;
  caption: string;
}

export const SHOWCASE_IMAGES: ShowcaseImageMeta[] = [
  {
    path: '/images/forum-collaboration-hero.jpg',
    name: 'Komu Forum Browser Video Collaboration Studio',
    caption: 'Teams collaborating over encrypted HD video meetings, real-time whiteboards, and live transcripts inside Komu Forum.',
  },
  {
    path: '/images/forum-team-session.jpg',
    name: 'Distributed Team Session in Komu Forum',
    caption: 'Remote product and engineering teams reviewing notes, slides, and shared whiteboards in one browser window.',
  },
  {
    path: '/images/forum-studio-desk.jpg',
    name: 'Komu Forum Studio Desk Cover Theme',
    caption: 'Clean studio workspace background and invite link cover preview theme for client consultations.',
  },
  {
    path: '/images/forum-minimal-architecture.jpg',
    name: 'Komu Forum Minimal Architecture Cover',
    caption: 'Architectural minimalist cover art and virtual meeting backdrop available in Komu Forum.',
  },
  {
    path: '/images/forum-botanical-room.jpg',
    name: 'Komu Forum Botanical Sanctuary Cover',
    caption: 'Calm botanical workspace cover preview and virtual video background for focused calls.',
  },
  {
    path: '/images/forum-sculptural-backdrop.jpg',
    name: 'Komu Forum Sculptural Gallery Backdrop',
    caption: 'Sculptural gallery meeting cover preview and virtual backdrop for creative reviews.',
  },
  {
    path: '/forum-logo.png',
    name: 'Komu Forum Brand Mark',
    caption: 'Official Komu Forum logo and fallback social invite preview graphic.',
  },
];

export const SITELINK_SECTIONS = [
  {
    name: 'Solutions & Workflows',
    description: 'Explore use cases, competitor comparisons, and OBS/Calendar integrations.',
    url: `${SITE_ORIGIN}/solutions`,
  },
  {
    name: 'Help Center & FAQ',
    description: 'Direct answers and detailed guides covering every Komu Forum capability.',
    url: `${SITE_ORIGIN}/faq`,
  },
  {
    name: 'Platform Features',
    description: '48kHz Live Performance audio, 1080p60 screen sharing, whiteboards, and transcripts.',
    url: `${SITE_ORIGIN}/features`,
  },
  {
    name: 'Security & Privacy',
    description: 'WebRTC DTLS-SRTP encryption, toggleable waiting rooms, and 6-digit Host Keys.',
    url: `${SITE_ORIGIN}/security`,
  },
  {
    name: 'Background Transcripts Guide',
    description: 'Silent single-file speaker transcripts and styled HTML exports without mobile chimes.',
    url: `${SITE_ORIGIN}/faq/background-transcripts-and-html-exports`,
  },
  {
    name: 'OBS Studio Clean Feeds',
    description: 'Token-scoped per-participant browser sources for OBS Studio and broadcast switchers.',
    url: `${SITE_ORIGIN}/integrations/obs-studio-clean-feeds`,
  },
];

export interface PrerenderRouteEntry {
  route: string;
  filePath: string;
  title: string;
  description: string;
  keywords: string[];
  h1: string;
  directAnswer: string;
  bullets: string[];
  breadcrumbs: { name: string; path: string }[];
  relatedLinks: { label: string; path: string }[];
  priority: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  jsonLd: Record<string, any>[];
}

export function buildPrerenderRoutes(): PrerenderRouteEntry[] {
  const routes: PrerenderRouteEntry[] = [];

  const homeNavigationSchema = {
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
  };

  const organizationSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_NAME,
    url: `${SITE_ORIGIN}/`,
    logo: `${SITE_ORIGIN}/forum-logo.png`,
    email: SUPPORT_EMAIL,
    sameAs: [X_URL],
    description:
      'Browser-first encrypted video meetings with a cinema pre-join green room, Ultra Clean & 48kHz music audio, saved whiteboards, live stage polls, silent single-file transcripts, and studio OBS feeds.',
  };

  const websiteSearchSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${SITE_ORIGIN}/`,
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_ORIGIN}/faq?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };

  const imageGallerySchema = {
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
  };

  const homeFaqs = [
    {
      q: 'What is Komu Forum, and what makes it different?',
      a: 'Komu Forum is a unified browser meeting and collaboration workspace combining encrypted 1080p video, real-time vector whiteboards, silent single-file speaker transcripts, 48kHz music audio mode, OBS clean feeds, and Google Calendar sync.',
    },
    {
      q: 'Do guests need an account or app installation?',
      a: 'No. Anyone can join with a link or meeting code directly from any modern desktop or mobile browser with zero sign-ups, downloads, or plugins.',
    },
    {
      q: 'How are calls and collaborative data secured?',
      a: 'All audio, video, and screen sharing streams use WebRTC DTLS-SRTP transit encryption, alongside toggleable waiting rooms, room locks, and 6-digit Host Keys.',
    },
    {
      q: 'Can I use Komu Forum on mobile devices?',
      a: 'Yes. Mobile portrait layouts frame tall participant cards cleanly, switch automatically to square-thumbnail sidebar mode in larger calls, and record speech silently without dictation beeps.',
    },
    {
      q: 'How do automatic transcripts and MP4/MP3 recordings work?',
      a: 'Komu captures spoken remarks into one non-duplicated note per room and exports print-ready styled HTML transcripts, while composite recordings export directly to universal .mp4 video and .mp3 audio files.',
    },
  ];

  // 1. Home (/)
  routes.push({
    route: '/',
    filePath: 'index.html',
    title: 'Komu Forum — Browser Video Meetings, Whiteboards & Transcripts',
    description:
      'Encrypted browser video meetings with a cinema green room, Ultra Clean & 48kHz music audio, saved whiteboards, live stage polls, silent transcripts, OBS feeds, and Google Calendar sync.',
    keywords: [
      'browser video conferencing',
      'komu forum meetings',
      'ultra clean audio video call',
      'collaborative meeting whiteboard',
      'styled meeting transcript download',
      'obs clean video feed',
      '48khz music lesson video call',
    ],
    h1: 'Meet and take notes in one place.',
    directAnswer:
      'Komu Forum is a browser-native video meeting and workspace platform featuring a cinema pre-join studio, Ultra Clean & 48kHz music audio, adaptive voice-reactive bright and dark themes, account-saved whiteboards, live stage polls, silent transcripts, OBS clean feeds, and Google Calendar sync.',
    bullets: [
      'Cinema pre-join green room with live camera framing, acoustic mic check, and Bright Studio or Dark Cinema themes',
      'Ultra Clean voice audio filtering alongside unclipped 48kHz Live Performance audio and app/tab mixing into MP4 recordings',
      'Account-saved vector whiteboards, paginated PDF stage decks, pinned live poll cards, Q&A, and breakout rooms',
      'Silent single-file HTML transcripts, single-tab duplicate-join protection, reusable PMI rooms, and OBS clean feeds',
    ],
    breadcrumbs: [{ name: 'Home', path: '/' }],
    relatedLinks: [
      { label: 'Browse All Workflows & Solutions', path: '/solutions' },
      { label: 'Help Center & 11 FAQ Guides', path: '/faq' },
      { label: 'Platform Features & Specs', path: '/features' },
      { label: 'Security & Privacy Architecture', path: '/security' },
      { label: 'Live Community Meeting Counter', path: '/count' },
      { label: 'Follow @komuforum on X', path: X_URL },
    ],
    priority: '1.0',
    changefreq: 'weekly',
    jsonLd: [
      organizationSchema,
      websiteSearchSchema,
      homeNavigationSchema,
      imageGallerySchema,
      {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: SITE_NAME,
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
        mainEntity: homeFaqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    ],
  });

  // 2. Solutions Hub (/solutions)
  routes.push({
    route: '/solutions',
    filePath: 'solutions.html',
    title: 'Komu Forum Solutions — Use Cases, Comparisons & Integrations',
    description:
      'Browse dedicated Komu Forum workflows for remote standups, music lessons, tutoring, client consultations, OBS clean feeds, and Zoom/Meet/Teams comparisons.',
    keywords: [
      'komu forum use cases',
      'video conferencing comparisons',
      'obs browser source video meeting',
      'meeting transcript export software',
    ],
    h1: 'Every way teams run sessions on Komu Forum',
    directAnswer:
      'Explore structured meeting workflows, platform comparisons (Zoom, Google Meet, Microsoft Teams, Discord), and studio integrations including OBS Studio clean feeds, RTMP streaming, Personal Meeting IDs, and styled HTML transcript exports.',
    bullets: [
      '6 Use Case guides for remote standups, music lessons, tutoring, design critiques, clients, and podcasts',
      '4 detailed platform comparisons contrasting Komu Forum against Zoom, Meet, Teams, and Discord',
      '5 deep-dive integration guides for OBS Studio, Google Calendar, RTMP, PMI rooms, and Transcripts',
    ],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Solutions', path: '/solutions' },
    ],
    relatedLinks: SEO_PAGES.map((p) => ({
      label: p.headline,
      path: `/${p.category}/${p.slug}`,
    })),
    priority: '0.9',
    changefreq: 'weekly',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'Komu Forum Solutions & Workflows',
        url: `${SITE_ORIGIN}/solutions`,
        description:
          'Browse browser-first video meeting use cases, product comparisons, and studio integrations in Komu Forum.',
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: SEO_PAGES.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: p.headline,
          url: `${SITE_ORIGIN}/${p.category}/${p.slug}`,
        })),
      },
    ],
  });

  // 3. FAQ Hub (/faq)
  routes.push({
    route: '/faq',
    filePath: 'faq.html',
    title: 'Help Center & FAQ Hub — Komu Forum Guides & Answers',
    description:
      'Direct answers to 11 essential Komu Forum questions covering guest access, WebRTC encryption, Personal Meeting IDs, 48kHz music audio, transcripts, and OBS feeds.',
    keywords: [
      'komu forum faq',
      'komu forum help center',
      'browser meeting transcripts help',
      'obs clean feed setup guide',
    ],
    h1: 'Help Center & Frequently Asked Questions',
    directAnswer:
      'Find direct, verified answers for joining Komu Forum rooms without downloads, configuring waiting rooms and 6-digit Host Keys, enabling 48kHz Live Performance music audio, exporting styled HTML transcripts, and routing OBS clean feeds.',
    bullets: FAQ_GUIDES.map((g) => `${g.num}. ${g.title}`),
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Help & FAQ', path: '/faq' },
    ],
    relatedLinks: FAQ_GUIDES.map((g) => ({
      label: g.title,
      path: `/faq/${g.slug}`,
    })),
    priority: '0.9',
    changefreq: 'weekly',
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
        url: `${SITE_ORIGIN}/faq`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: 'Help & FAQ', item: `${SITE_ORIGIN}/faq` },
        ],
      },
    ],
  });

  // 4. Platform Features (/features)
  routes.push({
    route: '/features',
    filePath: 'features.html',
    title: 'Komu Forum Features — Audio, Video, Whiteboards & Broadcast Specs',
    description:
      'Explore Komu Forum specs: cinema pre-join lobby, Ultra Clean & 48kHz music audio, voice-reactive room themes, saved whiteboards, live stage polls, MP4/MP3 recording, and OBS clean feeds.',
    keywords: [
      'komu forum features',
      '1080p60 browser screen share',
      'ultra clean audio video conferencing',
      '48khz music video call mode',
      'mp4 mp3 browser call recorder',
    ],
    h1: 'Platform Capabilities & Technical Architecture',
    directAnswer:
      'Komu Forum delivers 1080p adaptive WebRTC video, a cinema green room lobby, Ultra Clean speech processing alongside 48kHz stereo Live Performance audio, app/tab audio recording, account-saved vector whiteboards, live stage polls, silent HTML transcripts, and token-scoped OBS clean feeds.',
    bullets: [
      'Pre-Join & Themes: Cinema green room camera/mic test, Bright Studio & Dark Cinema themes, and voice-reactive ambient horizon',
      'Audio Engine: Ultra Clean Speech filter, Smooth Studio, and 48kHz Live Performance music mode with EQ and App Audio MP4 mixing',
      'Collaboration: Account-saved vector whiteboards, pinned live poll cards on stage, PDF decks, Q&A, quizzes, and breakout rooms',
      'Continuity & Broadcast: Single-tab echo lock, recurring PMI rooms, styled HTML transcripts, MP4/MP3 exports, and OBS/RTMP feeds',
    ],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Features', path: '/features' },
    ],
    relatedLinks: [
      { label: 'Explore Security & Host Controls', path: '/security' },
      { label: 'Browse Solutions & Comparisons', path: '/solutions' },
      { label: 'Read Help Center Guides', path: '/faq' },
    ],
    priority: '0.9',
    changefreq: 'weekly',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Features & Technical Specifications',
        url: `${SITE_ORIGIN}/features`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: 'Features', item: `${SITE_ORIGIN}/features` },
        ],
      },
    ],
  });

  // 5. Security & Privacy (/security)
  routes.push({
    route: '/security',
    filePath: 'security.html',
    title: 'Security, Waiting Rooms & Host Keys | Komu Forum',
    description:
      'How Komu Forum protects meetings with DTLS-SRTP WebRTC encryption, toggleable waiting room admission, room locking, server-enforced muting, and Host Keys.',
    keywords: [
      'komu forum security',
      'webrtc encryption dtls srtp',
      'meeting waiting room controls',
      '6 digit host key room security',
    ],
    h1: 'Encryption, Access Control & Room Privacy',
    directAnswer:
      'Every Komu Forum room encrypts live audio, video, and screen shares in transit via WebRTC DTLS-SRTP while giving hosts granular access governance: toggleable Waiting Room queues, instant Room Lock, 6-digit Host Keys, server-enforced removal, and revocable OBS feed tokens.',
    bullets: [
      'End-to-end transit encryption via standard DTLS-SRTP and TLS signaling',
      'Toggleable Waiting Room showing every pending guest together with one-click Admit All or open entry',
      'Server-enforced mute-lock and participant removal APIs backed by LiveKit room permissions',
      'Isolated private workspace routes (/dashboard, /meeting, /isolated-feed) excluded from search indexing',
    ],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Security', path: '/security' },
    ],
    relatedLinks: [
      { label: 'WebRTC Encryption FAQ', path: '/faq/webrtc-encryption-and-privacy' },
      { label: 'PMI & 6-Digit Host Key Guide', path: '/faq/personal-meeting-id-pmi-and-host-key' },
      { label: 'Explore Platform Features', path: '/features' },
    ],
    priority: '0.8',
    changefreq: 'monthly',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Security & Privacy Architecture',
        url: `${SITE_ORIGIN}/security`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: 'Security', item: `${SITE_ORIGIN}/security` },
        ],
      },
    ],
  });

  // 6. Live Counter (/count)
  routes.push({
    route: '/count',
    filePath: 'count.html',
    title: 'Live Meeting Counter & Session Activity | Komu Forum',
    description:
      'Track total completed sessions, recurring Personal Meeting Room (PMI) calls, and real-time room activity across Komu Forum.',
    keywords: [
      'komu forum meeting count',
      'live conference session counter',
      'pmi session tracking',
    ],
    h1: 'Live Meeting Count & Session Activity',
    directAnswer:
      'Komu Forum tracks total hosted meetings across both scheduled rooms and repeated Personal Meeting ID (PMI) sessions, counting each independent room session accurately in real time.',
    bullets: [
      'Counts every individual session hosted inside reusable Personal Meeting ID rooms',
      'Separates historical room records cleanly from live active sessions',
      'Displays real-time community session telemetry without page reloads',
    ],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Counter', path: '/count' },
    ],
    relatedLinks: [
      { label: 'Personal Meeting Rooms Guide', path: '/integrations/personal-meeting-rooms' },
      { label: 'Community Feedback & Ratings', path: '/feedback' },
    ],
    priority: '0.7',
    changefreq: 'daily',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Live Meeting Counter',
        url: `${SITE_ORIGIN}/count`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
    ],
  });

  // 7. Community Feedback (/feedback)
  routes.push({
    route: '/feedback',
    filePath: 'feedback.html',
    title: 'Community Feedback & Session Ratings | Komu Forum',
    description:
      'View verified post-meeting satisfaction ratings, participant notes, and quality telemetry shared by Komu Forum users.',
    keywords: [
      'komu forum reviews',
      'video meeting quality feedback',
      'komu forum ratings',
    ],
    h1: 'Community Feedback & Session Ratings',
    directAnswer:
      'Participants can rate audio/video clarity and share post-call feedback after any Komu Forum session. Ratings aggregate transparently on the community feedback hub to guide ongoing audio, layout, and reliability improvements.',
    bullets: [
      'Verified 5-star call quality ratings submitted at the conclusion of live meetings',
      'Filterable breakdown by rating tier and reported technical notices',
      'Direct community transparency loop connected to ongoing platform refinements',
    ],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Feedback', path: '/feedback' },
    ],
    relatedLinks: [
      { label: 'Live Meeting Counter', path: '/count' },
      { label: 'Help Center & FAQ', path: '/faq' },
    ],
    priority: '0.7',
    changefreq: 'weekly',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'Komu Forum Community Feedback',
        url: `${SITE_ORIGIN}/feedback`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['h1', '.aeo-direct-answer'],
        },
      },
    ],
  });

  // 8–18. Dedicated FAQ Pages (/faq/:slug)
  for (const guide of FAQ_GUIDES) {
    const route = `/faq/${guide.slug}`;
    routes.push({
      route,
      filePath: `faq/${guide.slug}.html`,
      title: guide.seoTitle,
      description: guide.metaDescription,
      keywords: guide.keywords,
      h1: guide.question,
      directAnswer: guide.directAnswer,
      bullets: guide.highlights,
      breadcrumbs: [
        { name: 'Home', path: '/' },
        { name: 'Help & FAQ', path: '/faq' },
        { name: guide.title, path: route },
      ],
      relatedLinks: [
        ...guide.relatedSlugs.map((slug) => {
          const rel = FAQ_GUIDES.find((g) => g.slug === slug);
          return {
            label: rel?.title || slug,
            path: `/faq/${slug}`,
          };
        }),
        ...guide.relatedWorkflows,
      ],
      priority: '0.8',
      changefreq: 'monthly',
      jsonLd: [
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
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
            { '@type': 'ListItem', position: 2, name: 'Help & FAQ', item: `${SITE_ORIGIN}/faq` },
            { '@type': 'ListItem', position: 3, name: guide.title, item: `${SITE_ORIGIN}${route}` },
          ],
        },
        {
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: guide.question,
          description: guide.metaDescription,
          url: `${SITE_ORIGIN}${route}`,
          author: { '@type': 'Organization', name: SITE_NAME },
          publisher: {
            '@type': 'Organization',
            name: SITE_NAME,
            logo: { '@type': 'ImageObject', url: `${SITE_ORIGIN}/forum-logo.png` },
          },
          speakable: {
            '@type': 'SpeakableSpecification',
            cssSelector: ['h1', '.aeo-direct-answer'],
          },
        },
      ],
    });
  }

  // 19–33. Programmatic SEO Pages (/use-cases/:slug, /compare/:slug, /integrations/:slug)
  for (const page of SEO_PAGES) {
    const route = `/${page.category}/${page.slug}`;
    routes.push({
      route,
      filePath: `${page.category}/${page.slug}.html`,
      title: page.seoTitle,
      description: page.metaDescription,
      keywords: page.keywords,
      h1: page.headline,
      directAnswer: page.summary,
      bullets: page.keyHighlights.map((h) => `${h.title}: ${h.detail}`),
      breadcrumbs: [
        { name: 'Home', path: '/' },
        { name: 'Solutions', path: '/solutions' },
        { name: page.headline, path: route },
      ],
      relatedLinks: [
        ...page.relatedSlugs.map((rel) => ({
          label: rel.label,
          path: `/${rel.category}/${rel.slug}`,
        })),
        { label: 'Help Center & FAQ', path: '/faq' },
      ],
      priority: '0.8',
      changefreq: 'monthly',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'SoftwareApplication',
          name: SITE_NAME,
          applicationCategory: 'CommunicationApplication',
          operatingSystem: 'Web Browser',
          url: `${SITE_ORIGIN}${route}`,
          description: page.metaDescription,
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
            { '@type': 'ListItem', position: 2, name: 'Solutions', item: `${SITE_ORIGIN}/solutions` },
            { '@type': 'ListItem', position: 3, name: page.headline, item: `${SITE_ORIGIN}${route}` },
          ],
        },
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: page.faqs.map((faq) => ({
            '@type': 'Question',
            name: faq.q,
            acceptedAnswer: { '@type': 'Answer', text: faq.a },
          })),
        },
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.headline,
          url: `${SITE_ORIGIN}${route}`,
          speakable: {
            '@type': 'SpeakableSpecification',
            cssSelector: ['h1', '.aeo-direct-answer'],
          },
        },
      ],
    });
  }

  return routes;
}
