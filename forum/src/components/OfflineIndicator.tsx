import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-[180] flex items-center gap-2 rounded-xl border border-neutral-200/70 bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-sm"
    >
      <WifiOff size={14} className="shrink-0 text-amber-300" />
      <span className="whitespace-nowrap">Offline mode — cached data active</span>
    </div>
  );
};
