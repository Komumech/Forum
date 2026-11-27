export interface UserSocialLinks {
  website?: string;
  x?: string;
  github?: string;
  linkedin?: string;
  instagram?: string;
  youtube?: string;
}

export interface UserPortfolio {
  headline?: string;
  bio?: string;
  whatIDo?: string[];
  bannerImage?: string;
  socials?: UserSocialLinks;
  updatedAt?: number;
}

export interface MeetingProfileTarget {
  identity: string;
  uid?: string;
  displayName: string;
  avatarUrl?: string;
  isLocal: boolean;
  isHostRole?: boolean;
  isCoHostRole?: boolean;
  inlinePortfolio?: UserPortfolio | null;
}

export const LOCAL_PORTFOLIO_STORAGE_KEY = 'forum_local_portfolio_v1';

export function loadLocalPortfolio(): UserPortfolio | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_PORTFOLIO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as UserPortfolio) : null;
  } catch {
    return null;
  }
}

export function saveLocalPortfolio(portfolio: UserPortfolio): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_PORTFOLIO_STORAGE_KEY, JSON.stringify(portfolio));
  } catch {}
}

export function normalizeSocialUrl(platform: keyof UserSocialLinks, rawValue?: string): string {
  const value = (rawValue || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  const cleanedHandle = value.replace(/^@/, '');
  switch (platform) {
    case 'x':
      return `https://x.com/${cleanedHandle}`;
    case 'github':
      return `https://github.com/${cleanedHandle}`;
    case 'linkedin':
      if (cleanedHandle.startsWith('in/') || cleanedHandle.startsWith('company/')) {
        return `https://linkedin.com/${cleanedHandle}`;
      }
      return `https://linkedin.com/in/${cleanedHandle}`;
    case 'instagram':
      return `https://instagram.com/${cleanedHandle}`;
    case 'youtube':
      return value.startsWith('@') ? `https://youtube.com/${value}` : `https://youtube.com/@${cleanedHandle}`;
    case 'website':
    default:
      return `https://${value}`;
  }
}
