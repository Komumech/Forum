import React, { useState, useEffect } from 'react';
import { Users, Play, Square, Check, Clock } from 'lucide-react';
import { cn } from '../lib/utils';
import CustomDropdown from './CustomDropdown';

export interface BreakoutRoomConfig {
  id: string;
  name: string;
  participants: string[];
}

interface BreakoutRoomControlsProps {
  isHost: boolean;
  isCoHost: boolean;
  isOpen: boolean;
  rooms: BreakoutRoomConfig[];
  currentRoomId: string | null;
  endsAt?: number | null;
  participants: Array<{ identity: string; name: string }>;
  onStartBreakoutRooms: (rooms: BreakoutRoomConfig[], durationMinutes: number) => Promise<void>;
  onUpdateAssignments?: (rooms: BreakoutRoomConfig[]) => Promise<void>;
  onCloseBreakoutRooms: () => void;
  onJoinRoom: (roomId: string | null) => void;
  onBroadcastMessage: (msg: string) => void;
  isBright?: boolean;
}

export default function BreakoutRoomControls({
  isHost,
  isCoHost,
  isOpen,
  rooms = [],
  currentRoomId,
  endsAt,
  participants = [],
  onStartBreakoutRooms,
  onUpdateAssignments,
  onCloseBreakoutRooms,
  onJoinRoom,
  onBroadcastMessage,
  isBright = true,
}: BreakoutRoomControlsProps) {
  const [numRooms, setNumRooms] = useState(2);
  const [duration, setDuration] = useState(15);
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastSent, setBroadcastSent] = useState(false);
  const [customRoomList, setCustomRoomList] = useState<BreakoutRoomConfig[]>([]);
  const [isInitializing, setIsInitializing] = useState(false);
  const [remainingText, setRemainingText] = useState<string | null>(null);

  const canManage = isHost || isCoHost;

  useEffect(() => {
    if (!isOpen || !endsAt) {
      setRemainingText(null);
      return;
    }
    const updateTimer = () => {
      const diff = Math.max(0, endsAt - Date.now());
      const mins = Math.floor(diff / 60000);
      const secs = Math.floor((diff % 60000) / 1000);
      setRemainingText(`${mins}:${secs < 10 ? '0' : ''}${secs}`);
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [isOpen, endsAt]);

  const buildDefaultRooms = (count: number) => {
    const generated: BreakoutRoomConfig[] = [];
    for (let i = 1; i <= count; i++) {
      generated.push({ id: `breakout-${i}`, name: `Room ${i}`, participants: [] });
    }
    participants.forEach((p, index) => {
      generated[index % count].participants.push(p.identity);
    });
    return generated;
  };

  const handleGenerateRooms = () => {
    setCustomRoomList(buildDefaultRooms(numRooms));
  };

  const handleAssignParticipantDraft = (participantId: string, targetRoomId: string) => {
    const base = customRoomList.length > 0 ? customRoomList : buildDefaultRooms(numRooms);
    const updated = base.map(r => ({
      ...r,
      participants: r.participants.filter(id => id !== participantId)
    }));
    if (targetRoomId !== 'main') {
      const target = updated.find(r => r.id === targetRoomId);
      if (target) target.participants.push(participantId);
    }
    setCustomRoomList(updated);
  };

  const handleReassignLiveParticipant = async (participantId: string, targetRoomId: string) => {
    if (!isHost || !onUpdateAssignments) return;
    const updated = rooms.map(r => ({
      ...r,
      participants: r.participants.filter(id => id !== participantId)
    }));
    if (targetRoomId !== 'main') {
      const target = updated.find(r => r.id === targetRoomId);
      if (target) target.participants.push(participantId);
    }
    await onUpdateAssignments(updated);
  };

  const handleLaunch = async () => {
    const listToLaunch = customRoomList.length > 0 ? customRoomList : buildDefaultRooms(numRooms);
    setIsInitializing(true);
    try {
      await onStartBreakoutRooms(listToLaunch, duration);
    } finally {
      setIsInitializing(false);
    }
  };

  const handleSendBroadcast = () => {
    if (!broadcastText.trim()) return;
    onBroadcastMessage(broadcastText.trim());
    setBroadcastText('');
    setBroadcastSent(true);
    setTimeout(() => setBroadcastSent(false), 2500);
  };

  if (!isHost && !isOpen) {
    return (
      <div className="py-10 px-4 text-center space-y-3">
        <Users size={24} className={isBright ? "mx-auto text-[#5B2E91]" : "mx-auto text-[#B59CF7]"} />
        <h4 className={cn("text-sm font-medium", isBright ? "text-slate-900" : "text-white")}>Breakout Rooms Not Started</h4>
        <p className={cn("text-xs leading-relaxed max-w-xs mx-auto", isBright ? "text-slate-500" : "text-white/55")}>
          {isCoHost
            ? 'Only the Host can create and launch breakout rooms. Once active, you can switch rooms and broadcast messages.'
            : 'Breakout rooms are not open right now. When the host opens rooms, your room assignment will appear here.'}
        </p>
      </div>
    );
  }

  const activeDraftRooms = customRoomList.length > 0 ? customRoomList : buildDefaultRooms(numRooms);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="pb-2 flex items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className={cn("text-sm font-semibold flex items-center gap-2", isBright ? "text-slate-900" : "text-white")}>
            <Users size={16} className={isBright ? "text-[#5B2E91] shrink-0" : "text-[#B59CF7] shrink-0"} />
            <span>Breakout Rooms</span>
          </h3>
          <p className={cn("text-xs", isBright ? "text-slate-500" : "text-white/55")}>
            {isOpen ? 'Group sessions are currently open' : 'Assign participants into smaller group rooms'}
          </p>
        </div>

        {isOpen && (
          <div className="flex items-center gap-2 shrink-0 text-xs">
            {remainingText && (
              <span className={cn("font-mono tabular-nums flex items-center gap-1", isBright ? "text-slate-700" : "text-white/80")}>
                <Clock size={12} className={isBright ? "text-slate-500" : "text-white/55"} />
                {remainingText}
              </span>
            )}
            <span className={cn("font-medium", isBright ? "text-[#5B2E91]" : "text-[#7ED2B8]")}>Active</span>
          </div>
        )}
      </div>

      {/* Host Setup View (Before Launch) */}
      {!isOpen && isHost && (
        <div className="py-2 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={cn("block text-xs font-medium mb-1", isBright ? "text-slate-700" : "text-white/75")}>
                Rooms
              </label>
              <CustomDropdown
                compact
                isBright={isBright}
                value={String(numRooms)}
                onChange={(val) => {
                  setNumRooms(Number(val));
                  setCustomRoomList([]);
                }}
                options={[2, 3, 4, 5, 6].map(n => ({
                  value: String(n),
                  label: `${n} Rooms`
                }))}
              />
            </div>

            <div>
              <label className={cn("block text-xs font-medium mb-1", isBright ? "text-slate-700" : "text-white/75")}>
                Duration (min)
              </label>
              <input
                type="number"
                min={1}
                max={120}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className={cn(
                  "w-full min-h-[34px] py-1.5 px-3 rounded-lg text-xs focus:outline-none border transition-colors",
                  isBright
                    ? "bg-[#FAF8FD] border-[#EAE5F3] focus:bg-white text-slate-800 focus:border-[#5B2E91]/50"
                    : "bg-[#25242E] border-white/10 text-white focus:border-[#A78BFA]/60"
                )}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className={cn("text-xs font-medium", isBright ? "text-slate-700" : "text-white/80")}>
              Assign Participants ({participants.length})
            </span>
            <button
              type="button"
              onClick={handleGenerateRooms}
              className={cn(
                "text-xs font-medium py-1.5 px-3 rounded-full transition-colors cursor-pointer whitespace-nowrap truncate",
                isBright ? "text-slate-700 hover:text-slate-900 bg-[#F5F1FC] hover:bg-[#EFEAF9]" : "text-white/80 hover:text-white bg-[#25242E] hover:bg-[#2E2D38]"
              )}
            >
              Auto-Distribute
            </button>
          </div>

          {participants.length > 0 && (
            <div className={cn("space-y-1.5 rounded-2xl p-2 border", isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10")}>
              {participants.map(p => {
                const assigned = activeDraftRooms.find(r => r.participants.includes(p.identity));
                return (
                  <div key={p.identity} className={cn("flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-xl", isBright ? "bg-white" : "bg-[#1C1B24]")}>
                    <span className={cn("font-medium truncate", isBright ? "text-slate-800" : "text-white")}>{p.name}</span>
                    <div className="w-32 shrink-0">
                      <CustomDropdown
                        compact
                        isBright={isBright}
                        value={assigned?.id || 'main'}
                        onChange={(val) => handleAssignParticipantDraft(p.identity, val)}
                        options={[
                          { value: 'main', label: 'Main Lobby' },
                          ...activeDraftRooms.map(r => ({ value: r.id, label: r.name }))
                        ]}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleLaunch}
            disabled={isInitializing}
            className="w-full py-3 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap truncate"
          >
            <Play size={14} className="shrink-0" />
            <span>{isInitializing ? 'Opening Rooms...' : 'Open Breakout Rooms'}</span>
          </button>
        </div>
      )}

      {/* Active Breakout Rooms View */}
      {isOpen && (
        <div className="py-2 space-y-5">
          <div className={cn("space-y-1.5 rounded-2xl p-2 border overflow-hidden", isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10")}>
            {/* Main Meeting Lobby */}
            <div className={cn("flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs rounded-xl", isBright ? "bg-white" : "bg-[#1C1B24]")}>
              <div>
                <span className={cn("font-medium block", isBright ? "text-slate-900" : "text-white")}>Main Meeting Lobby</span>
                <span className={cn("text-[11px]", isBright ? "text-slate-500" : "text-white/55")}>General stage</span>
              </div>
              <button
                type="button"
                onClick={() => onJoinRoom(null)}
                className={cn(
                  "px-3 py-1.5 text-xs font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap truncate shrink-0",
                  currentRoomId === null
                    ? isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#5B2E91]/35 text-[#D4C5EE]"
                    : isBright ? "bg-stone-50 hover:bg-stone-100 text-slate-700" : "bg-white/10 hover:bg-white/15 text-white/85"
                )}
              >
                {currentRoomId === null ? 'You are here' : 'Join Lobby'}
              </button>
            </div>

            {rooms.map(room => {
              const isCurrent = currentRoomId === room.id;
              return (
                <div key={room.id} className={cn("flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs rounded-xl", isBright ? "bg-white" : "bg-[#1C1B24]")}>
                  <div>
                    <span className={cn("font-medium block", isBright ? "text-slate-900" : "text-white")}>{room.name}</span>
                    <span className={cn("text-[11px]", isBright ? "text-slate-500" : "text-white/55")}>
                      {room.participants?.length || 0} assigned
                    </span>
                  </div>

                  {canManage ? (
                    <button
                      type="button"
                      onClick={() => onJoinRoom(room.id)}
                      className={cn(
                        "px-3 py-1.5 text-xs font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap truncate shrink-0",
                        isCurrent
                          ? isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#5B2E91]/35 text-[#D4C5EE]"
                          : "bg-[#5B2E91] hover:bg-[#4B247A] text-white"
                      )}
                    >
                      {isCurrent ? 'You are here' : 'Join Room'}
                    </button>
                  ) : (
                    <span className={cn("text-[11px]", isBright ? "text-slate-400" : "text-white/50")}>
                      {isCurrent ? 'Your Room' : 'Active'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Host Live Reassignment */}
          {isHost && participants.length > 0 && onUpdateAssignments && (
            <div className="space-y-2">
              <span className={cn("text-xs font-medium block", isBright ? "text-slate-700" : "text-white/80")}>Move Participants</span>
              <div className={cn("space-y-1.5 rounded-2xl p-2 border", isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10")}>
                {participants.map(p => {
                  const assigned = rooms.find(r => r.participants?.includes(p.identity));
                  return (
                    <div key={p.identity} className={cn("flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-xl", isBright ? "bg-white" : "bg-[#1C1B24]")}>
                      <span className={cn("truncate", isBright ? "text-slate-800" : "text-white")}>{p.name}</span>
                      <div className="w-32 shrink-0">
                        <CustomDropdown
                          compact
                          isBright={isBright}
                          value={assigned?.id || 'main'}
                          onChange={(val) => handleReassignLiveParticipant(p.identity, val)}
                          options={[
                            { value: 'main', label: 'Main Lobby' },
                            ...rooms.map(r => ({ value: r.id, label: r.name }))
                          ]}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Broadcast Message (Host & Co-host) */}
          {canManage && (
            <div className="pt-2 space-y-2">
              <label className={cn("block text-xs font-medium", isBright ? "text-slate-700" : "text-white/80")}>
                Broadcast to All Rooms
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="Send an announcement to all rooms..."
                  className={cn(
                    "flex-1 py-2.5 px-3 rounded-xl text-xs focus:outline-none border transition-colors",
                    isBright
                      ? "bg-[#FAF8FD] border-[#EAE5F3] focus:bg-white text-slate-800 focus:border-[#5B2E91]/50"
                      : "bg-[#25242E] border-white/10 text-white placeholder:text-white/40 focus:border-[#A78BFA]/60"
                  )}
                />
                <button
                  type="button"
                  onClick={handleSendBroadcast}
                  disabled={!broadcastText.trim()}
                  className="px-4 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full cursor-pointer disabled:opacity-40 whitespace-nowrap truncate shrink-0"
                >
                  {broadcastSent ? <Check size={14} /> : 'Broadcast'}
                </button>
              </div>
            </div>
          )}

          {/* Close Breakout Rooms (Host Only) */}
          {isHost && (
            <button
              type="button"
              onClick={onCloseBreakoutRooms}
              className={cn(
                "w-full py-3 px-4 rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap truncate",
                isBright ? "bg-rose-50 hover:bg-rose-100 text-rose-700" : "bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
              )}
            >
              <Square size={14} className="shrink-0" />
              <span>Close All Breakout Rooms</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
