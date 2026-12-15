export function getHighResAvatarUrl(rawUrl?: string | null, size = 400): string {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:')) return url;

  const targetSize = Math.max(128, Math.min(800, Math.round(size)));

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    // Google Account / People / Photos CDN URLs
    if (
      host.endsWith('googleusercontent.com') ||
      host.endsWith('ggpht.com') ||
      (host.endsWith('google.com') && parsed.pathname.includes('/photo'))
    ) {
      if (parsed.searchParams.has('sz')) {
        parsed.searchParams.set('sz', String(targetSize));
        return parsed.toString();
      }

      // Google Photos path modifiers like =s96-c, =s64-c-mo, =w100-h100-k-no
      const path = parsed.pathname;
      if (/=s\d+([^/]*)$/i.test(path)) {
        parsed.pathname = path.replace(/=s\d+([^/]*)$/i, `=s${targetSize}-c`);
        return parsed.toString();
      }
      if (/=[wh]\d+[^/]*$/i.test(path)) {
        parsed.pathname = path.replace(/=[wh]\d+[^/]*$/i, `=s${targetSize}-c`);
        return parsed.toString();
      }

      // Bare URL with no modifier
      if (!parsed.search) {
        parsed.pathname = `${path}=s${targetSize}-c`;
        return parsed.toString();
      }
      parsed.searchParams.set('sz', String(targetSize));
      return parsed.toString();
    }

    // Gravatar
    if (host.endsWith('gravatar.com')) {
      parsed.searchParams.set('s', String(targetSize));
      return parsed.toString();
    }

    return url;
  } catch {
    // Fallback string replacement for malformed/relative URLs
    if (/googleusercontent\.com|ggpht\.com/i.test(url)) {
      if (/=s\d+(-[a-z]+)*/i.test(url)) {
        return url.replace(/=s\d+(-[a-z]+)*/i, `=s${targetSize}-c`);
      }
      if (/([?&])sz=\d+/i.test(url)) {
        return url.replace(/([?&])sz=\d+/i, `$1sz=${targetSize}`);
      }
    }
    return url;
  }
}
