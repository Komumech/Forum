export interface FaqGuide {
  slug: string;
  num: string;
  category: 'Getting Started' | 'Audio & Video' | 'Workspace & Transcripts' | 'Security & Host Controls' | 'Broadcast & Mobile';
  title: string;
  question: string;
  seoTitle: string;
  metaDescription: string;
  directAnswer: string;
  highlights: string[];
  sections: {
    heading: string;
    body: string;
  }[];
  steps?: {
    step: string;
    title: string;
    detail: string;
  }[];
  keywords: string[];
  relatedSlugs: string[];
  relatedWorkflows: { path: string; label: string }[];
}

export const FAQ_GUIDES: FaqGuide[] = [
  {
    slug: 'what-is-komu-forum',
    num: '01',
    category: 'Getting Started',
    title: 'What Komu Forum Is & How Browser Meetings Work',
    question: 'What is Komu Forum, and what makes it different from traditional meeting apps?',
    seoTitle: 'What Is Komu Forum? Browser Video Meetings & Workspace | FAQ',
    metaDescription:
      'Komu Forum combines encrypted WebRTC video meetings, collaborative whiteboards, silent speaker transcripts, and calendar scheduling in one browser tab.',
    directAnswer:
      'Komu Forum is a browser-native video meeting and collaboration workspace. Instead of forcing participants to install desktop clients or juggle separate note apps, Komu combines 1080p encrypted video, a real-time vector whiteboard, silent single-file transcripts, and Google Calendar sync in a single lightweight tab.',
    highlights: [
      'Instant rooms in any desktop or mobile browser with zero client downloads',
      'Unified workspace combining HD video, interactive whiteboards, chat, files, and minutes',
      'Built-in studio audio profiles (Standard, Smooth Studio, and 48kHz Live Performance)',
      'Automatic single-file speaker transcripts and clean HTML exports on exit',
    ],
    sections: [
      {
        heading: 'One Tab Instead of Five Disconnected Tools',
        body: 'Most video meetings split your team across a calling client, an external whiteboard tab, a separate note doc, and manual screen-capture tools. Komu Forum keeps your video grid, collaborative whiteboard canvas, file transfers, live Q&A, polls, and meeting minutes inside one calm interface.',
      },
      {
        heading: 'Built for Everyday Calls and Studio Workflows',
        body: 'Whether you are running a 10-minute engineering standup, teaching a live piano lesson, hosting a client discovery session, or routing clean camera feeds into OBS Studio, Komu adapts audio processing, grid framing, and host controls without enterprise bloat.',
      },
    ],
    steps: [
      {
        step: '01',
        title: 'Launch or Paste a Room Code',
        detail: 'Click Start a Meeting on the homepage or open a scheduled room directly from your Dashboard.',
      },
      {
        step: '02',
        title: 'Collaborate in Real Time',
        detail: 'Share your 1080p60 screen, sketch on the shared whiteboard, or present stage slide decks.',
      },
      {
        step: '03',
        title: 'Leave With Clean Records',
        detail: 'Download styled HTML meeting transcripts, MP4/MP3 local recordings, or one-click AI recaps.',
      },
    ],
    keywords: [
      'what is komu forum',
      'browser video conferencing workspace',
      'video call with built in whiteboard and transcript',
    ],
    relatedSlugs: ['guest-joining-without-downloads', 'personal-meeting-id-pmi-and-host-key', 'background-transcripts-and-html-exports'],
    relatedWorkflows: [
      { path: '/features', label: 'Explore Platform Features' },
      { path: '/solutions', label: 'Browse All Workflows' },
    ],
  },
  {
    slug: 'guest-joining-without-downloads',
    num: '02',
    category: 'Getting Started',
    title: 'Joining Meetings Without Downloads or Accounts',
    question: 'Do guests need to create an account or install an app to join a Komu Forum meeting?',
    seoTitle: 'Join Video Meetings Without Downloads or Accounts | Komu Forum',
    metaDescription:
      'Guests join Komu Forum calls in under five seconds using a room code or invite link in Chrome, Safari, Edge, or mobile browsers with zero sign-up required.',
    directAnswer:
      'No account, password, or software download is required for guests. Anyone with a Komu Forum meeting code or invite URL can type their display name in any modern desktop or mobile browser and join the encrypted room immediately.',
    highlights: [
      'Zero desktop installers, browser extensions, or forced app-store redirects',
      'Pre-join Green Room preview lets guests check camera, mic, and blur before entering',
      'Works on Chrome, Safari, Firefox, Edge, Android, and iOS browsers',
      'Invite links (/invite/:id) preview meeting topic, host, date, and one-tap Join button',
    ],
    sections: [
      {
        heading: 'Under 5 Seconds From Invite Link to Active Call',
        body: 'External clients and first-time collaborators often lose meeting momentum to desktop client updates or tenant login walls. Komu Forum loads directly over standard WebRTC so a participant clicks your link, verifies their camera and microphone in the pre-join preview, and enters in seconds.',
      },
      {
        heading: 'Optional Sign-In for Hosts and Repeat Users',
        body: 'Signing in with Google is completely optional for attendees. Signed-in hosts gain persistent Personal Meeting IDs, Google Calendar syncing, recent meeting history with one-click rejoin, and cloud-saved meeting transcripts.',
      },
    ],
    keywords: [
      'join video call without download',
      'no account browser video meeting',
      'guest friendly video conferencing',
    ],
    relatedSlugs: ['what-is-komu-forum', 'google-calendar-sync-and-invite-previews', 'webrtc-encryption-and-privacy'],
    relatedWorkflows: [
      { path: '/use-cases/client-consultations', label: 'Client Consultations Guide' },
      { path: '/compare/komu-vs-zoom', label: 'Komu vs Zoom Comparison' },
    ],
  },
  {
    slug: 'webrtc-encryption-and-privacy',
    num: '03',
    category: 'Security & Host Controls',
    title: 'WebRTC Encryption, Waiting Rooms & Privacy Architecture',
    question: 'How does Komu Forum encrypt calls and keep private rooms secure?',
    seoTitle: 'WebRTC Encryption, Waiting Rooms & Call Security | Komu Forum',
    metaDescription:
      'Learn how Komu Forum protects meetings with DTLS-SRTP WebRTC encryption, toggleable waiting room admission, room locking, and token-scoped exports.',
    directAnswer:
      'Every Komu Forum audio, video, and screen-share stream is encrypted in transit using standard WebRTC DTLS-SRTP protocols. Hosts can also enforce toggleable waiting room admission, lock active rooms to new entrants, mute or remove disruptive guests server-side, and revoke isolated OBS feed tokens anytime.',
    highlights: [
      'Encrypted DTLS-SRTP media transport and TLS-secured signaling',
      'Toggleable Waiting Room that queues all pending guests for batch or individual admission',
      'One-click Room Lock preventing additional participants from entering',
      'Token-scoped `/isolated-feed` links that can be revoked immediately by the host',
    ],
    sections: [
      {
        heading: 'Room-Level Access Governance',
        body: 'Hosts control entry policy per meeting or globally in Dashboard Settings. When Waiting Room is enabled, every pending guest appears together in the host admission queue so multiple arrivals can be admitted cleanly or the toggle can be disabled anytime for open entry.',
      },
      {
        heading: 'Host-Only Server Enforcement',
        body: 'When a host mutes a participant with unmute-lock or removes an uninvited user, enforcement runs through authenticated room APIs in addition to live data channels so unauthorized users cannot bypass moderation locally.',
      },
    ],
    keywords: [
      'webrtc meeting encryption',
      'video call waiting room security',
      'private browser video conferencing',
    ],
    relatedSlugs: ['personal-meeting-id-pmi-and-host-key', 'obs-isolated-participant-feeds', 'guest-joining-without-downloads'],
    relatedWorkflows: [
      { path: '/security', label: 'Full Security Architecture' },
      { path: '/compare/komu-vs-microsoft-teams', label: 'Komu vs Microsoft Teams' },
    ],
  },
  {
    slug: 'personal-meeting-id-pmi-and-host-key',
    num: '04',
    category: 'Security & Host Controls',
    title: 'Personal Meeting ID (PMI) & 6-Digit Host Key',
    question: 'How do Personal Meeting IDs (PMI) and the 6-digit Host Key work?',
    seoTitle: 'Personal Meeting ID (PMI) & 6-Digit Host Key | Komu Forum',
    metaDescription:
      'Use one permanent conference URL for recurring standups and office hours, backed by a 6-digit Host Key and accurate per-session tracking.',
    directAnswer:
      'Every signed-in user receives a permanent Personal Meeting ID (pmi-<uid>) pinned on their Dashboard alongside a dedicated 6-digit Host Key. Each time you host a call inside your PMI room, Komu tracks it as an independent session instance without losing historical counts or overwriting prior logs.',
    highlights: [
      'Permanent room link you can bookmark once for recurring 1-on-1s and standups',
      '6-digit Host Key allows claiming host controls from any device or backup login',
      'Distinct session tracking counts every PMI call accurately over time',
      'Recent Meeting History lets you jump back into your PMI or past rooms in one click',
    ],
    sections: [
      {
        heading: 'Built for Recurring Office Hours & Daily Syncs',
        body: 'Instead of generating a fresh disposable URL for every quick catch-up, share your Personal Meeting Room link once. Waiting room preferences from your Dashboard Settings automatically carry over to your PMI room.',
      },
      {
        heading: 'Claiming Host Across Devices',
        body: 'If you join your own room from a secondary browser or guest tab, enter your 6-digit Host Key inside the meeting Info or Host Controls drawer to restore full moderation, recording, and admission authority immediately.',
      },
    ],
    keywords: [
      'personal meeting id pmi',
      'host key video conference',
      'permanent meeting room link',
    ],
    relatedSlugs: ['webrtc-encryption-and-privacy', 'what-is-komu-forum', 'google-calendar-sync-and-invite-previews'],
    relatedWorkflows: [
      { path: '/integrations/personal-meeting-rooms', label: 'Personal Meeting Rooms Guide' },
      { path: '/use-cases/remote-team-standups', label: 'Remote Team Standups' },
    ],
  },
  {
    slug: 'background-transcripts-and-html-exports',
    num: '05',
    category: 'Workspace & Transcripts',
    title: 'Silent Background Transcripts & Styled HTML Exports',
    question: 'How do Komu Forum transcripts work without duplicate files or mobile chimes?',
    seoTitle: 'Automatic Single-File Transcripts & HTML Export | Komu Forum',
    metaDescription:
      'Komu Forum records spoken dialogue silently in the background into one non-duplicated note and exports print-ready styled HTML transcripts automatically.',
    directAnswer:
      'Komu Forum captures spoken dialogue silently in the background without triggering mobile OS dictation beeps, groups consecutive lines by speaker into one deterministic cloud document per room (never creating duplicate notes), and exports a clean, print-ready styled HTML document instead of raw plain text.',
    highlights: [
      'Silent audio-chunk fallback transcription on mobile phones prevents Android/iOS speech-to-text beeps',
      'Deterministic document ID guarantees exactly one non-duplicated transcript note per session',
      'Styled HTML transcript downloads include speaker hierarchy, timestamps, and Print / Save PDF layout',
      'Dashboard & in-call toggle lets you enable or disable automatic download on exit anytime',
    ],
    sections: [
      {
        heading: 'Factual Transcripts Separate From Optional AI Recaps',
        body: 'Raw spoken transcripts stay strictly faithful to what participants said. When you want highlights or action items, trigger the separate end-of-meeting Summary or Action Items tools on demand without polluting the verbatim transcript log.',
      },
      {
        heading: 'Safe Flush on Tab Close or Call End',
        body: 'Whether you click Leave, End Meeting for All, or close the browser tab mid-conversation, Komu flushes any buffered utterances to your Notes archive and triggers your styled HTML download if auto-download is enabled.',
      },
    ],
    keywords: [
      'automatic meeting transcript html export',
      'silent mobile speech transcription no beep',
      'single file meeting notes',
    ],
    relatedSlugs: ['mobile-portrait-layout-and-auto-sidebar', 'what-is-komu-forum', 'collaborative-whiteboard-and-stage-cards'],
    relatedWorkflows: [
      { path: '/integrations/styled-transcript-exports', label: 'Styled Transcript Exports' },
      { path: '/use-cases/client-consultations', label: 'Client Consultations' },
    ],
  },
  {
    slug: 'live-performance-music-audio-mode',
    num: '06',
    category: 'Audio & Video',
    title: '48kHz Live Performance Mode & Studio Audio EQ',
    question: 'How does Live Performance mode improve online music and vocal lessons?',
    seoTitle: '48kHz Live Performance Audio for Music Lessons | Komu Forum',
    metaDescription:
      'Bypass speech noise gates and enable 48kHz stereo capture with Trim, Warmth EQ, and Air EQ sliders inside Komu Forum for music and vocal coaching.',
    directAnswer:
      'Komu Forum includes a dedicated Live Performance audio mode that disables aggressive browser noise suppression and auto-gain pumping, delivering 48kHz stereo capture with customizable Trim, Squeeze, Warmth EQ, and Air EQ controls for singing, piano, guitar, and studio voice.',
    highlights: [
      'Three audio profiles: Standard Speech, Smooth Studio, and Live Performance (Music)',
      'Performance presets for Vocal & Acoustic, Full Band / Piano, and Pure Direct (unprocessed)',
      'Real-time WebAudio smoothing controls accessible right inside the call microphone menu',
      'High-bitrate Opus audio publishing preserves sustain, vibrato, and dynamic range',
    ],
    sections: [
      {
        heading: 'Why Normal Conference Calls Ruin Instruments',
        body: 'Standard speech DSP treats sustained chords, acoustic decay, and loud vocal phrasing as stationary background noise, aggressively muting or pumping the volume. Switching to Live Performance turns off speech gating cleanly so teachers hear every nuance.',
      },
      {
        heading: 'Built-In WebAudio Studio Polish',
        body: 'For podcasts or lessons without an external mixer, Smooth Studio and Vocal & Acoustic presets apply subtle gentle compression and warm shelving EQ directly in the browser audio graph.',
      },
    ],
    keywords: [
      'live performance audio mode video call',
      '48khz stereo browser video conferencing',
      'music lesson audio without noise suppression',
    ],
    relatedSlugs: ['rtmp-live-broadcasting-and-recordings', 'obs-isolated-participant-feeds', 'mobile-portrait-layout-and-auto-sidebar'],
    relatedWorkflows: [
      { path: '/use-cases/music-and-vocal-lessons', label: 'Music & Vocal Lessons' },
      { path: '/use-cases/live-streaming-and-podcasts', label: 'Live Streaming & Podcasts' },
    ],
  },
  {
    slug: 'obs-isolated-participant-feeds',
    num: '07',
    category: 'Broadcast & Mobile',
    title: 'OBS Studio Clean Participant Feeds (/isolated-feed)',
    question: 'How do I capture clean per-participant video sources in OBS Studio?',
    seoTitle: 'OBS Studio Clean Participant Feeds Guide | Komu Forum',
    metaDescription:
      'Generate token-scoped /isolated-feed browser source links for any Komu Forum speaker to build clean multi-camera scenes in OBS Studio or vMix.',
    directAnswer:
      'Komu Forum assigns each connected participant a token-secured `/isolated-feed/:room/:identity` URL that renders strictly their full-bleed video feed with zero buttons, name bars, or toolbars—ready to paste straight into OBS Studio Browser Source, Streamlabs, or vMix.',
    highlights: [
      'Zero UI overlays, tooltips, or layout shifts when other guests join or leave',
      'Independent URLs per speaker for custom 2-box, 4-box, or picture-in-picture scenes',
      'Token-protected links can be audited and revoked individually from Stream Settings',
      'Supports full 1080p high-frame-rate participant video tracks',
    ],
    sections: [
      {
        heading: 'No More Cropping Zoom or Meet Windows',
        body: 'Traditional OBS workflows break the instant someone raises a hand, drops off, or triggers a grid resize. Isolated browser sources lock strictly onto one participant track so your broadcast scenes stay pixel-stable for the entire show.',
      },
      {
        heading: 'Quick Token Management',
        body: 'Right-click any participant tile or open Settings -> Stream & Export to copy a feed link. Once your broadcast wraps, revoke active export tokens in one click.',
      },
    ],
    keywords: [
      'obs browser source isolated video feed',
      'clean participant feed without ui',
      'komu isolated feed obs',
    ],
    relatedSlugs: ['rtmp-live-broadcasting-and-recordings', 'live-performance-music-audio-mode', 'webrtc-encryption-and-privacy'],
    relatedWorkflows: [
      { path: '/integrations/obs-studio-clean-feeds', label: 'OBS Studio Integration' },
      { path: '/use-cases/live-streaming-and-podcasts', label: 'Live Streaming & Podcasts' },
    ],
  },
  {
    slug: 'collaborative-whiteboard-and-stage-cards',
    num: '08',
    category: 'Workspace & Transcripts',
    title: 'Collaborative Vector Whiteboard, Stage Cards & File Sharing',
    question: 'What collaboration tools are built directly inside a Komu Forum call?',
    seoTitle: 'In-Call Whiteboard, Stage Slides & File Transfer | Komu Forum',
    metaDescription:
      'Draw together on an embedded vector whiteboard, present multi-page stage slide decks, transfer files directly, and run live polls or Q&A inside Komu Forum.',
    directAnswer:
      'Every Komu Forum call includes a live collaborative vector whiteboard, multi-page Stage Presentation cards for PDFs and media, peer-friendly file transfers, live Q&A with upvotes, scored polls/quizzes, breakout rooms, and a Kanban Canvas workspace—all inside the same tab.',
    highlights: [
      'Real-time multi-user whiteboard with pens, shapes, sticky notes, and image export',
      'Stage Studio cards let hosts broadcast paginated PDF slides directly onto the video stage',
      'In-call Chat & Files drawer supports direct file sending with zero external upload links',
      'Interactive Q&A queues, polls, and breakout rooms built cleanly into Host Controls',
    ],
    sections: [
      {
        heading: 'Stage Presentations Without Hijacking Your Whole Monitor',
        body: 'Instead of sharing your entire desktop just to flip through three PDF pages, upload a document into Stage Presentation. Attendees view crisp paginated frames on the main stage while cameras stay comfortably visible.',
      },
      {
        heading: 'Seamless Mobile & Desktop Whiteboard Sync',
        body: 'Touch, stylus, and mouse strokes render immediately for everyone in the room and persist cleanly with your session.',
      },
    ],
    keywords: [
      'collaborative whiteboard inside video call',
      'present pdf slides on meeting stage',
      'in call file sharing and polls',
    ],
    relatedSlugs: ['what-is-komu-forum', 'background-transcripts-and-html-exports', 'guest-joining-without-downloads'],
    relatedWorkflows: [
      { path: '/use-cases/design-reviews-and-critiques', label: 'Design Reviews & Critiques' },
      { path: '/use-cases/online-tutoring-and-workshops', label: 'Online Tutoring & Workshops' },
    ],
  },
  {
    slug: 'google-calendar-sync-and-invite-previews',
    num: '09',
    category: 'Getting Started',
    title: 'Google Calendar Sync, .ICS Exports & Cover Previews',
    question: 'How do Google Calendar sync and custom meeting invite previews work?',
    seoTitle: 'Google Calendar Sync & Rich Invite Previews | Komu Forum',
    metaDescription:
      'Schedule Komu Forum meetings with Google Calendar sync, standardized .ics downloads, and rich OpenGraph invite cards featuring your custom cover image.',
    directAnswer:
      'When you schedule a meeting in Komu Forum, you can export a standardized `.ics` file, add it to Google Calendar in one click, and share an `/invite/:id` URL that automatically renders your meeting cover image (or the Komu Forum logo fallback) as a rich link preview in WhatsApp, Slack, Discord, and iMessage.',
    highlights: [
      'Two-way Dashboard view of upcoming scheduled meetings and Google Calendar events',
      'Dynamic OpenGraph and Twitter cards display custom meeting cover photography in chat previews',
      'One-click Accept Invite adds the room directly to invitees’ Forum Dashboard & notifies the host',
      'Standardized `.ics` and Google Calendar links work across Apple, Outlook, and Google calendars',
    ],
    sections: [
      {
        heading: 'Visual Invite Links That Stand Out in Chat',
        body: 'Attach any cover preset or custom image when scheduling a room. When you paste `/invite/<roomId>` into Slack, WhatsApp, Discord, or Teams, crawlers receive dynamic server-rendered OpenGraph metadata and your cover image.',
      },
      {
        heading: 'Automatic Participant Confirmation',
        body: 'Invitees who click Accept on an invite link are immediately added to the meeting roster and receive reminder notifications 10 minutes before the call begins.',
      },
    ],
    keywords: [
      'google calendar video meeting sync',
      'custom meeting invite link preview',
      'ics calendar export video call',
    ],
    relatedSlugs: ['guest-joining-without-downloads', 'personal-meeting-id-pmi-and-host-key', 'what-is-komu-forum'],
    relatedWorkflows: [
      { path: '/integrations/google-calendar-scheduling', label: 'Google Calendar Integration' },
      { path: '/use-cases/client-consultations', label: 'Client Consultations' },
    ],
  },
  {
    slug: 'mobile-portrait-layout-and-auto-sidebar',
    num: '10',
    category: 'Broadcast & Mobile',
    title: 'Mobile Portrait Participant Cards & Auto-Sidebar Mode',
    question: 'How does Komu Forum adapt participant grids and controls on mobile phones?',
    seoTitle: 'Mobile Portrait Video Grids & Auto-Sidebar | Komu Forum',
    metaDescription:
      'Komu Forum checks device orientation to render portrait participant tiles on mobile, switches automatically to square-thumbnail sidebar mode in larger calls, and keeps controls thumb-friendly.',
    directAnswer:
      'On mobile portrait viewports, Komu Forum renders tall portrait participant cards instead of cramped horizontal strips, fills available vertical space cleanly, and automatically transitions to a focused stage + compact square-thumbnail sidebar once more participants join than can fit legibly on screen.',
    highlights: [
      'Device-aware portrait aspect ratios prevent cropped faces and tiny cards on phones',
      'Automatic switch to Sidebar mode when participant count exceeds portrait grid capacity',
      'Bottom-sheet overflow menu sits comfortably clear of mobile pull-to-refresh gestures',
      'Silent background transcription avoids Android and iOS dictation chimes when unmuting',
    ],
    sections: [
      {
        heading: 'Designed Specifically for Portrait Phone Screens',
        body: 'Desktop 16:9 grids squeeze mobile browsers into tiny horizontal rectangles with wasted space above and below. Komu sizes portrait tiles dynamically to match mobile viewport proportions and cleanly shifts into square sidebar thumbnails for larger group calls.',
      },
      {
        heading: 'Pull-to-Refresh Safe Controls',
        body: 'Mobile menus and drawers anchor as balanced bottom sheets with clear drag handles so expanding or dismissing meeting tools never collides with browser reload gestures.',
      },
    ],
    keywords: [
      'mobile portrait video meeting grid',
      'responsive browser video call phone',
      'mobile video call auto sidebar',
    ],
    relatedSlugs: ['background-transcripts-and-html-exports', 'what-is-komu-forum', 'guest-joining-without-downloads'],
    relatedWorkflows: [
      { path: '/compare/komu-vs-microsoft-teams', label: 'Komu vs Microsoft Teams' },
      { path: '/features', label: 'Explore Platform Features' },
    ],
  },
  {
    slug: 'rtmp-live-broadcasting-and-recordings',
    num: '11',
    category: 'Broadcast & Mobile',
    title: 'RTMP Live Broadcasting & MP4 / MP3 Composite Recordings',
    question: 'What formats do Komu Forum recordings export and how does RTMP streaming work?',
    seoTitle: 'MP4 Video, MP3 Audio Recordings & RTMP Streaming | Komu Forum',
    metaDescription:
      'Record Komu Forum calls directly into universal .mp4 video or .mp3 audio files and broadcast live webinars to YouTube, Twitch, or custom RTMP endpoints.',
    directAnswer:
      'Komu Forum records meetings directly to universal `.mp4` video and `.mp3` audio files (never raw `.webm` dumps) with exit protection so recordings finalize before you leave, and supports server-side RTMP live egress to YouTube Live, Twitch, or custom ingest endpoints.',
    highlights: [
      'Video recordings export cleanly as H.264 `.mp4` (native or WebCodecs MP4 muxer)',
      'Audio-only recordings encode cleanly to universal `.mp3` files',
      'Tab-close & exit guard automatically finalizes and downloads active recordings before disconnect',
      'Integrated RTMP egress broadcasts your stage layout without overloading your laptop CPU',
    ],
    sections: [
      {
        heading: 'Universal MP4 & MP3 Downloads Ready for Every Player',
        body: 'Whether you record full participant video + screen shares or audio-only podcasts, Komu exports standard `.mp4` and `.mp3` files that open seamlessly in QuickTime, Premiere Pro, Final Cut, DaVinci Resolve, and mobile galleries.',
      },
      {
        heading: 'Zero-Bloat RTMP Webinar Streaming',
        body: 'Enter your RTMP ingest URL and stream key in Host Settings to broadcast panels, town halls, and workshops directly from LiveKit cloud egress.',
      },
    ],
    keywords: [
      'mp4 video meeting recording browser',
      'mp3 audio meeting recorder',
      'rtmp live broadcast from meeting',
    ],
    relatedSlugs: ['obs-isolated-participant-feeds', 'live-performance-music-audio-mode', 'background-transcripts-and-html-exports'],
    relatedWorkflows: [
      { path: '/integrations/rtmp-live-broadcasting', label: 'RTMP Live Broadcasting' },
      { path: '/use-cases/live-streaming-and-podcasts', label: 'Live Streaming & Podcasts' },
    ],
  },
];

export function findFaqGuide(slug: string | undefined): FaqGuide | undefined {
  if (!slug) return undefined;
  return FAQ_GUIDES.find((g) => g.slug === slug);
}
