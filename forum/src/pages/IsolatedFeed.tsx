import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import '@livekit/components-styles';
import {
  LiveKitRoom,
  VideoTrack,
  useTracks,
  RoomAudioRenderer,
  TrackReferenceOrPlaceholder,
  useRemoteParticipants,
  useLocalParticipant,
  useRoomContext,
} from '@livekit/components-react';
import { Track, Participant } from 'livekit-client';
import { db, auth } from '../firebase';
import { doc, onSnapshot, collection, query, where } from 'firebase/firestore';
import { StageMediaOverlayRenderer, StageOverlayState } from '../components/StreamMediaOverlay';
import { SendErrorFeedbackButton } from '../components/ErrorFeedbackModal';
import { useDocumentSeo } from '../utils/useDocumentSeo';

const ISOLATED_TRACK_SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];

export default function IsolatedFeed() {
  const { room, identity } = useParams<{ room: string; identity: string }>();
  const [searchParams] = useSearchParams();
  const tokenParam = searchParams.get('token');
  const fitMode = searchParams.get('fit') === 'contain' ? 'object-contain' : 'object-cover';
  const showInfo = searchParams.get('info') === 'true';

  const [livekitToken, setLivekitToken] = useState<string>('');
  const [livekitServerUrl, setLivekitServerUrl] = useState<string>(() => import.meta.env.VITE_LIVEKIT_URL || '');
  const [error, setError] = useState<string | null>(null);
  const [isTokenValid, setIsTokenValid] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [stageOverlay, setStageOverlay] = useState<StageOverlayState | null>(null);

  const decodedIdentity = useMemo(() => {
    return identity ? decodeURIComponent(identity) : '';
  }, [identity]);

  useDocumentSeo({
    title: decodedIdentity ? `${decodedIdentity} Clean Feed · Komu Forum` : 'Isolated Clean Feed · Komu Forum',
    description: 'Token-scoped isolated participant browser feed for OBS Studio and live broadcast workflows.',
    canonicalPath: room && identity ? `/isolated-feed/${encodeURIComponent(room)}/${encodeURIComponent(identity)}` : '/isolated-feed',
    noIndex: true,
  });

  // Listen for live stage media / template updates for this room
  useEffect(() => {
    if (!room) return;
    return onSnapshot(doc(db, 'rooms', room), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setStageOverlay(data?.stageOverlay || null);
      }
    }, () => {});
  }, [room]);

  // Listen to Firestore to verify token revocation status if a token was supplied
  useEffect(() => {
    if (!room || !tokenParam) {
      setIsTokenValid(true);
      return;
    }

    const q = query(
      collection(db, 'rooms', room, 'feedExports'),
      where('token', '==', tokenParam)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (snapshot.empty) {
        // If specific token not found, check if room allows open feeds or if token is revoked
        setIsTokenValid(false);
      } else {
        const docData = snapshot.docs[0].data();
        setIsTokenValid(docData.active !== false);
      }
    }, (err) => {
      console.warn('[IsolatedFeed] Could not verify export token with Firestore:', err);
      // Fall back to allowing feed if Firestore rules or offline
      setIsTokenValid(true);
    });

    return () => unsubscribe();
  }, [room, tokenParam]);

  // Obtain subscriber-only LiveKit token
  useEffect(() => {
    if (!room || !decodedIdentity) return;

    let isMounted = true;
    const fetchToken = async () => {
      try {
        setIsLoading(true);
        const viewerIdentity = `OBS_Viewer_${Math.random().toString(36).substring(2, 9)}`;
        const meta = JSON.stringify({ isObsViewer: true, target: decodedIdentity });
        
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        try {
          const idToken = await auth.currentUser?.getIdToken();
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
        } catch {}

        let tokenData: any = null;
        let lastErrMsg = '';
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const postRes = await fetch('/api/get-participant-token', {
              method: 'POST',
              headers,
              cache: 'no-store',
              body: JSON.stringify({
                room,
                username: viewerIdentity,
                metadata: meta,
                subscriberOnly: true,
                feedToken: tokenParam || '',
              }),
            });
            if (postRes.ok) {
              tokenData = await postRes.json();
              if (tokenData?.token) break;
            } else {
              const errJson = await postRes.json().catch(() => null);
              const rawErr = errJson?.error;
              lastErrMsg =
                typeof rawErr === 'string'
                  ? rawErr
                  : rawErr?.message || errJson?.message || `Server returned ${postRes.status}`;
              if (postRes.status === 400 || postRes.status === 401 || postRes.status === 403 || postRes.status === 429) {
                break;
              }
            }
          } catch (err: any) {
            lastErrMsg = err?.message || 'Network error';
          }
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 500 * attempt));
          }
        }

        if (!tokenData?.token) {
          throw new Error(lastErrMsg || 'Failed to generate viewer token from conference server');
        }

        const resolvedServerUrl = String(tokenData.serverUrl || import.meta.env.VITE_LIVEKIT_URL || '').trim();
        if (!resolvedServerUrl) {
          throw new Error('LiveKit server URL is not configured.');
        }

        if (isMounted) {
          setLivekitServerUrl(resolvedServerUrl);
          setLivekitToken(tokenData.token);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (isMounted) {
          console.error('[IsolatedFeed] Token Error:', err);
          setError(err.message || 'Failed to connect to isolated feed');
          setIsLoading(false);
        }
      }
    };

    fetchToken();

    return () => {
      isMounted = false;
    };
  }, [room, decodedIdentity, tokenParam]);

  if (!isTokenValid) {
    return (
      <div className="w-screen h-screen bg-black text-slate-400 flex flex-col items-center justify-center p-6 text-center font-mono select-none gap-3">
        <div className="w-3 h-3 bg-red-500 rounded-full" />
        <p className="text-sm uppercase tracking-wider text-slate-300 font-semibold">Feed Token Revoked</p>
        <p className="text-xs text-slate-500">This isolated broadcast link has been deactivated by the meeting host.</p>
        <SendErrorFeedbackButton variant="dark" errorMessage="Isolated feed token revoked" source="Isolated Feed" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-screen h-screen bg-black text-slate-400 flex flex-col items-center justify-center p-6 text-center font-mono select-none gap-3">
        <div className="w-3 h-3 bg-yellow-500 rounded-full" />
        <p className="text-sm uppercase tracking-wider text-slate-300 font-semibold">Feed Error</p>
        <p className="text-xs text-slate-500">{error}</p>
        <SendErrorFeedbackButton variant="dark" errorMessage={error} source="Isolated Feed" />
      </div>
    );
  }

  if (isLoading || !livekitToken) {
    return (
      <div className="w-screen h-screen bg-black flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-slate-700 border-t-slate-400 rounded-full animate-spin" />
      </div>
    );
  }

  const serverUrl = livekitServerUrl || import.meta.env.VITE_LIVEKIT_URL || '';

  return (
    <div className="w-screen h-screen overflow-hidden bg-black text-white relative select-none">
      <LiveKitRoom
        token={livekitToken}
        serverUrl={serverUrl}
        connect={Boolean(serverUrl)}
        audio={true}
        video={false}
        onError={(err) => {
          console.warn('[IsolatedFeed] LiveKit error:', err);
          const msg = err?.message || 'Could not establish LiveKit signal connection.';
          setError(
            /401|notallowed|unauthorized|invalid token/i.test(msg)
              ? 'Conference server rejected LiveKit credentials (401 NotAllowed).'
              : msg
          );
        }}
        className="w-full h-full"
      >
        <IsolatedRoomDisconnectGuard />
        <IsolatedParticipantRenderer
          targetIdentity={decodedIdentity}
          fitMode={fitMode}
          showInfo={showInfo}
          stageOverlay={stageOverlay}
        />
        <RoomAudioRenderer />
      </LiveKitRoom>
    </div>
  );
}

function IsolatedRoomDisconnectGuard() {
  const lkRoom = useRoomContext();
  useEffect(() => {
    if (!lkRoom) return;
    const handleUnload = () => {
      try {
        void lkRoom.disconnect(true);
      } catch {}
    };
    const handlePageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) {
        handleUnload();
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handlePageHide);
      handleUnload();
    };
  }, [lkRoom]);
  return null;
}

function IsolatedParticipantRenderer({
  targetIdentity,
  fitMode,
  showInfo,
  stageOverlay,
}: {
  targetIdentity: string;
  fitMode: string;
  showInfo: boolean;
  stageOverlay: StageOverlayState | null;
}) {
  const tracks = useTracks(ISOLATED_TRACK_SOURCES);

  const remoteParticipants = useRemoteParticipants();
  const { localParticipant } = useLocalParticipant();

  // Find the track for the target participant
  const targetTrack = useMemo(() => {
    // 1. Try exact identity match on track
    const exact = tracks.find(
      (t) => t.participant.identity === targetIdentity
    );
    if (exact) return exact;

    // 2. Try normalized identity match (without hash)
    const baseTarget = targetIdentity.split('#')[0].toLowerCase();
    const fuzzy = tracks.find(
      (t) => t.participant.identity.split('#')[0].toLowerCase() === baseTarget
    );
    if (fuzzy) return fuzzy;

    // 3. If there is only one track in the room, use it
    if (tracks.length === 1) return tracks[0];

    return null;
  }, [tracks, targetIdentity]);

  const targetParticipant = useMemo(() => {
    if (targetTrack?.participant) return targetTrack.participant;
    return remoteParticipants.find(
      (p) =>
        p.identity === targetIdentity ||
        p.identity.split('#')[0].toLowerCase() === targetIdentity.split('#')[0].toLowerCase()
    );
  }, [targetTrack, remoteParticipants, targetIdentity]);

  const isVideoOff =
    !targetTrack?.publication ||
    targetTrack.publication.isMuted ||
    !targetTrack.publication.isEnabled;

  const displayName = targetIdentity.split('#')[0];

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center">
      {targetTrack && !isVideoOff ? (
        <div className="absolute inset-0 w-full h-full">
          <VideoTrack
            trackRef={targetTrack as any}
            className={`w-full h-full ${fitMode} bg-black`}
          />
        </div>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-[#0a0a0c] text-slate-500 font-mono">
          <div className="w-20 h-20 rounded-full bg-slate-800 flex items-center justify-center text-2xl font-bold text-slate-400 mb-3">
            {displayName.charAt(0).toUpperCase() || '?'}
          </div>
          <span className="text-sm font-semibold text-slate-300 tracking-wide">{displayName}</span>
          <span className="text-xs text-slate-600 mt-1">Camera is off or feed paused</span>
        </div>
      )}

      {showInfo && (
        <div className="absolute top-3 left-3 bg-black/80 backdrop-blur-md px-3 py-1.5 rounded-lg text-[11px] font-mono text-slate-300 z-10 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span>OBS Feed: {displayName}</span>
        </div>
      )}

      <StageMediaOverlayRenderer
        overlay={stageOverlay?.broadcastToParticipants === false ? null : stageOverlay}
      />
    </div>
  );
}
