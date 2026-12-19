import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { Track, VideoQuality } from 'livekit-client';
import { isMobileBrowser } from '@livekit/components-core';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Maximize2, Monitor, Eye, EyeOff, Clock } from 'lucide-react';
import { keepMobileBackgroundAudioAlive, startMobileBackgroundAudio } from '../utils/mobileBackgroundAudio';
import { getHighResAvatarUrl } from '../utils/avatarUrl';

export interface MeetingPictureInPictureHandle {
  openPiP: () => Promise<boolean>;
  closePiP: () => Promise<void>;
  togglePiP: () => Promise<void>;
}

const SWITCH_COOLDOWN_OPTIONS = [3, 5, 10, 15, 30] as const;

interface MeetingPictureInPictureProps {
  activeTrack: TrackReferenceOrPlaceholder | null;
  allTracks?: TrackReferenceOrPlaceholder[];
  participantCount: number;
  roomTitle: string;
  isMicEnabled: boolean;
  isCamEnabled: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onLeave: () => void;
  autoPipEnabled: boolean;
  showMedia?: boolean;
  onToggleShowMedia?: (next: boolean) => void;
  preferScreenShare?: boolean;
  onTogglePreferScreenShare?: (next: boolean) => void;
  switchCooldownSec?: number;
  onChangeSwitchCooldownSec?: (sec: number) => void;
  videoMirroring: boolean;
  onPiPStateChange?: (active: boolean) => void;
  theme?: 'dark' | 'light';
}

function isTrackLiveForDisplay(trackRef: TrackReferenceOrPlaceholder | null): boolean {
  const pub = trackRef?.publication;
  if (!pub || pub.isMuted || !pub.track?.mediaStreamTrack) return false;
  const isRemoteScreenShare =
    trackRef.source === Track.Source.ScreenShare && !trackRef.participant.isLocal;
  return isRemoteScreenShare ? true : Boolean(pub.isEnabled);
}

const MeetingPictureInPicture = React.forwardRef<MeetingPictureInPictureHandle, MeetingPictureInPictureProps>(
  (
    {
      activeTrack,
      allTracks = [],
      participantCount,
      roomTitle,
      isMicEnabled,
      isCamEnabled,
      onToggleMic,
      onToggleCam,
      onLeave,
      autoPipEnabled,
      showMedia = true,
      onToggleShowMedia,
      preferScreenShare = true,
      onTogglePreferScreenShare,
      switchCooldownSec = 5,
      onChangeSwitchCooldownSec,
      videoMirroring,
      onPiPStateChange,
      theme = 'dark',
    },
    ref
  ) => {
    const isBright = theme === 'light';
    const isBrightRef = useRef(isBright);
    isBrightRef.current = isBright;

    const pipVideoRef = useRef<HTMLVideoElement | null>(null);
    const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const docPipWinRef = useRef<Window | null>(null);
    const docPipVideoElRef = useRef<HTMLVideoElement | null>(null);
    const attachedSourceTrackRef = useRef<any>(null);
    const attachedDocPipTrackRef = useRef<any>(null);
    const avatarImgRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);
    const openedAutomaticallyRef = useRef(false);

    const [docPipContainer, setDocPipContainer] = useState<HTMLElement | null>(null);
    const [isPiPActive, setIsPiPActive] = useState(false);
    const [isVideoPipFallbackActive, setIsVideoPipFallbackActive] = useState(false);
    const [docPipVideoEl, setDocPipVideoEl] = useState<HTMLVideoElement | null>(null);

    const isDocPipOpen = Boolean(docPipContainer);

    // Local speaker-switch cooldown state dedicated to the floating mini window
    const [pipSpeakerIdentity, setPipSpeakerIdentity] = useState<string | null>(
      activeTrack?.participant?.identity || null
    );
    const [cooldownRemainingSec, setCooldownRemainingSec] = useState(0);
    const lastSwitchAtRef = useRef<number>(0);
    const pendingCandidateRef = useRef<string | null>(null);
    const switchTimerRef = useRef<number | null>(null);
    const countdownIntervalRef = useRef<number | null>(null);

    const candidateTracks = useMemo(() => {
      if (allTracks.length > 0) return allTracks;
      return activeTrack ? [activeTrack] : [];
    }, [allTracks, activeTrack]);

    const screenShareTrack = useMemo(() => {
      const shares = candidateTracks.filter(
        (t) => t.source === Track.Source.ScreenShare && t.publication && !t.publication.isMuted
      );
      return shares.find((t) => !t.participant.isLocal) || shares[0] || null;
    }, [candidateTracks]);

    // Extract primitive identifiers so effects never thrash on new array/object references
    const liveSpeakingIdentity = useMemo(() => {
      const remoteSpeaking = candidateTracks.find(
        (t) => !t.participant.isLocal && t.participant.isSpeaking && t.source !== Track.Source.ScreenShare
      );
      if (remoteSpeaking) return remoteSpeaking.participant.identity;
      const anySpeaking = candidateTracks.find(
        (t) => t.participant.isSpeaking && t.source !== Track.Source.ScreenShare
      );
      return anySpeaking?.participant?.identity || null;
    }, [candidateTracks]);

    const hasCurrentSpeaker = useMemo(() => {
      if (!pipSpeakerIdentity) return false;
      return candidateTracks.some(
        (t) => t.participant.identity === pipSpeakerIdentity && t.source !== Track.Source.ScreenShare
      );
    }, [candidateTracks, pipSpeakerIdentity]);

    const fallbackSpeakerIdentity = useMemo(() => {
      const fallback =
        candidateTracks.find((t) => !t.participant.isLocal && t.source !== Track.Source.ScreenShare) ||
        candidateTracks.find((t) => t.source !== Track.Source.ScreenShare) ||
        activeTrack ||
        null;
      return fallback?.participant?.identity || null;
    }, [candidateTracks, activeTrack]);

    // Keep pipSpeakerIdentity valid and enforce switchCooldownSec (uses primitive deps to prevent churn)
    useEffect(() => {
      const clearTimers = () => {
        if (switchTimerRef.current !== null) {
          window.clearTimeout(switchTimerRef.current);
          switchTimerRef.current = null;
        }
        if (countdownIntervalRef.current !== null) {
          window.clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
      };

      if (!hasCurrentSpeaker) {
        clearTimers();
        pendingCandidateRef.current = null;
        setCooldownRemainingSec((prev) => (prev === 0 ? prev : 0));
        if (fallbackSpeakerIdentity && fallbackSpeakerIdentity !== pipSpeakerIdentity) {
          lastSwitchAtRef.current = Date.now();
          setPipSpeakerIdentity(fallbackSpeakerIdentity);
        }
        return;
      }

      if (!liveSpeakingIdentity || liveSpeakingIdentity === pipSpeakerIdentity) {
        clearTimers();
        pendingCandidateRef.current = null;
        setCooldownRemainingSec((prev) => (prev === 0 ? prev : 0));
        return;
      }

      const cooldownMs = Math.max(1000, switchCooldownSec * 1000);
      const elapsed = Date.now() - lastSwitchAtRef.current;
      const remaining = cooldownMs - elapsed;

      if (remaining <= 0) {
        clearTimers();
        pendingCandidateRef.current = null;
        setCooldownRemainingSec((prev) => (prev === 0 ? prev : 0));
        lastSwitchAtRef.current = Date.now();
        setPipSpeakerIdentity(liveSpeakingIdentity);
        return;
      }

      if (pendingCandidateRef.current === liveSpeakingIdentity && switchTimerRef.current !== null) {
        return;
      }

      clearTimers();
      pendingCandidateRef.current = liveSpeakingIdentity;
      const targetAt = lastSwitchAtRef.current + cooldownMs;

      // Only tick visible countdown while PiP window is actually open (saves background re-renders)
      if (isPiPActive) {
        setCooldownRemainingSec(Math.ceil((targetAt - Date.now()) / 1000));
        countdownIntervalRef.current = window.setInterval(() => {
          const left = Math.max(0, Math.ceil((targetAt - Date.now()) / 1000));
          setCooldownRemainingSec((prev) => (prev === left ? prev : left));
        }, 1000);
      }

      switchTimerRef.current = window.setTimeout(() => {
        clearTimers();
        pendingCandidateRef.current = null;
        setCooldownRemainingSec(0);
        lastSwitchAtRef.current = Date.now();
        setPipSpeakerIdentity(liveSpeakingIdentity);
      }, remaining);

      return clearTimers;
    }, [hasCurrentSpeaker, fallbackSpeakerIdentity, pipSpeakerIdentity, liveSpeakingIdentity, switchCooldownSec, isPiPActive]);

    const resolvedTrack = useMemo<TrackReferenceOrPlaceholder | null>(() => {
      if (showMedia && preferScreenShare && screenShareTrack) {
        return screenShareTrack;
      }
      if (pipSpeakerIdentity) {
        const speakerMatch =
          candidateTracks.find(
            (t) => t.participant.identity === pipSpeakerIdentity && t.source !== Track.Source.ScreenShare
          ) || candidateTracks.find((t) => t.participant.identity === pipSpeakerIdentity);
        if (speakerMatch) return speakerMatch;
      }
      return (
        activeTrack ||
        candidateTracks.find((t) => !t.participant.isLocal && t.source !== Track.Source.ScreenShare) ||
        candidateTracks[0] ||
        null
      );
    }, [showMedia, preferScreenShare, screenShareTrack, pipSpeakerIdentity, candidateTracks, activeTrack]);

    const resolvedLkTrack = (resolvedTrack?.publication as any)?.track || null;
    const resolvedTrackSid = resolvedTrack?.publication?.trackSid || '';
    const resolvedIsLive = Boolean(showMedia && isTrackLiveForDisplay(resolvedTrack) && resolvedLkTrack);

    const displayTrackRef = useRef(resolvedTrack);
    displayTrackRef.current = resolvedTrack;
    const showMediaRef = useRef(showMedia);
    showMediaRef.current = showMedia;
    const participantCountRef = useRef(participantCount);
    participantCountRef.current = participantCount;
    const videoMirroringRef = useRef(videoMirroring);
    videoMirroringRef.current = videoMirroring;
    const isPiPActiveRef = useRef(isPiPActive);
    isPiPActiveRef.current = isPiPActive;
    const isVideoPipFallbackActiveRef = useRef(isVideoPipFallbackActive);
    isVideoPipFallbackActiveRef.current = isVideoPipFallbackActive;
    const onToggleMicRef = useRef(onToggleMic);
    onToggleMicRef.current = onToggleMic;
    const onToggleCamRef = useRef(onToggleCam);
    onToggleCamRef.current = onToggleCam;
    const onLeaveRef = useRef(onLeave);
    onLeaveRef.current = onLeave;
    const onPiPStateChangeRef = useRef(onPiPStateChange);
    onPiPStateChangeRef.current = onPiPStateChange;
    const roomTitleRef = useRef(roomTitle);
    roomTitleRef.current = roomTitle;

    const updatePiPActive = useCallback((next: boolean) => {
      if (isPiPActiveRef.current === next) return;
      isPiPActiveRef.current = next;
      setIsPiPActive(next);
      onPiPStateChangeRef.current?.(next);
    }, []);

    const getSpeakerInfo = useCallback((trackRef: TrackReferenceOrPlaceholder | null, allowVideo: boolean) => {
      if (!trackRef?.participant) {
        return { name: roomTitleRef.current || 'Meeting', avatar: '', isVideoOn: false, isScreen: false, isLocal: false, isMuted: false };
      }
      const rawId = trackRef.participant.identity || 'Participant';
      const name = rawId.split('#')[0] || 'Participant';
      let avatar = '';
      try {
        avatar = getHighResAvatarUrl(JSON.parse(trackRef.participant.metadata || '{}')?.avatar || '');
      } catch {}
      const isScreen = trackRef.source === Track.Source.ScreenShare;
      const isVideoOn = allowVideo && isTrackLiveForDisplay(trackRef);
      const isMuted = !trackRef.participant.isMicrophoneEnabled;
      return {
        name: trackRef.participant.isLocal ? `${name} (You)` : name,
        avatar,
        isVideoOn,
        isScreen,
        isLocal: trackRef.participant.isLocal,
        isMuted,
      };
    }, []);

    // Stable callback ref for the Document PiP <video> so React NEVER detaches/reattaches on re-renders
    const handleDocPipVideoRef = useCallback((el: HTMLVideoElement | null) => {
      if (docPipVideoElRef.current === el) return;
      if (docPipVideoElRef.current && attachedDocPipTrackRef.current) {
        try {
          attachedDocPipTrackRef.current.detach(docPipVideoElRef.current);
        } catch {}
        attachedDocPipTrackRef.current = null;
      }
      docPipVideoElRef.current = el;
      setDocPipVideoEl(el);
    }, []);

    // Attach ONE single LiveKit video element ONLY while PiP is actually open!
    // Zero duplicate decoding, zero attach/detach churn, zero overheating when PiP is closed.
    useEffect(() => {
      const detachFrom = (
        el: HTMLVideoElement | null,
        prevTrackRef: React.MutableRefObject<any>
      ) => {
        if (prevTrackRef.current) {
          try {
            prevTrackRef.current.detach(el || undefined);
          } catch {}
          prevTrackRef.current = null;
        }
        if (el && el.srcObject) {
          el.srcObject = null;
        }
      };

      const attachOnce = (
        el: HTMLVideoElement | null,
        prevTrackRef: React.MutableRefObject<any>
      ) => {
        if (!el || !resolvedLkTrack || !resolvedIsLive) {
          detachFrom(el, prevTrackRef);
          return;
        }
        if (prevTrackRef.current === resolvedLkTrack && el.srcObject) {
          return; // Already attached to the exact same track & element — do NOT touch it (prevents flashing!)
        }
        if (prevTrackRef.current && prevTrackRef.current !== resolvedLkTrack) {
          try {
            prevTrackRef.current.detach(el);
          } catch {}
          prevTrackRef.current = null;
        }
        try {
          resolvedLkTrack.attach(el);
          prevTrackRef.current = resolvedLkTrack;
          el.play().catch(() => {});
        } catch {}
      };

      // If PiP is completely closed, detach everything immediately!
      if (!isPiPActive || !showMedia || !resolvedIsLive) {
        detachFrom(sourceVideoRef.current, attachedSourceTrackRef);
        detachFrom(docPipVideoElRef.current, attachedDocPipTrackRef);
        return;
      }

      // Gently keep remote track subscribed/enabled for the mini view (use MEDIUM quality max so devices stay cool)
      const pub = resolvedTrack?.publication as any;
      if (resolvedTrack && !resolvedTrack.participant.isLocal) {
        try {
          if (pub && !pub.isSubscribed && typeof pub.setSubscribed === 'function') pub.setSubscribed(true);
          if (pub && typeof pub.setEnabled === 'function') pub.setEnabled(true);
          if (typeof pub?.setVideoQuality === 'function') {
            pub.setVideoQuality(
              resolvedTrack.source === Track.Source.ScreenShare ? VideoQuality.MEDIUM : VideoQuality.LOW
            );
          }
        } catch {}
      }

      if (isDocPipOpen) {
        // Document PiP renders the live <video> directly via GPU — keep hidden sourceVideo detached!
        detachFrom(sourceVideoRef.current, attachedSourceTrackRef);
        attachOnce(docPipVideoEl, attachedDocPipTrackRef);
      } else if (isVideoPipFallbackActive) {
        // Standard Video PiP fallback (Safari / Firefox) needs hidden sourceVideo for canvas composite
        detachFrom(docPipVideoElRef.current, attachedDocPipTrackRef);
        attachOnce(sourceVideoRef.current, attachedSourceTrackRef);
      } else {
        detachFrom(sourceVideoRef.current, attachedSourceTrackRef);
        detachFrom(docPipVideoElRef.current, attachedDocPipTrackRef);
      }
    }, [
      isPiPActive,
      isDocPipOpen,
      isVideoPipFallbackActive,
      docPipVideoEl,
      showMedia,
      resolvedIsLive,
      resolvedLkTrack,
      resolvedTrackSid,
      resolvedTrack?.source,
      resolvedTrack?.participant?.isLocal,
    ]);

    // Ensure clean detach on unmount
    useEffect(() => {
      return () => {
        try {
          attachedSourceTrackRef.current?.detach(sourceVideoRef.current || undefined);
        } catch {}
        try {
          attachedDocPipTrackRef.current?.detach(docPipVideoElRef.current || undefined);
        } catch {}
        attachedSourceTrackRef.current = null;
        attachedDocPipTrackRef.current = null;
      };
    }, []);

    // Helper to paint ONE canvas frame (only called when Video PiP fallback is active)
    const drawFallbackFrame = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const info = getSpeakerInfo(displayTrackRef.current, showMediaRef.current);
      const bright = isBrightRef.current;

      ctx.fillStyle = bright ? '#FBFBFA' : '#141517';
      ctx.fillRect(0, 0, w, h);

      const srcVid = sourceVideoRef.current;
      if (info.isVideoOn && srcVid && srcVid.readyState >= 2 && srcVid.videoWidth > 0) {
        const vw = srcVid.videoWidth;
        const vh = srcVid.videoHeight;
        const scale = Math.min(w / vw, h / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        const dx = (w - dw) / 2;
        const dy = (h - dh) / 2;

        ctx.save();
        if (info.isLocal && !info.isScreen && videoMirroringRef.current) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(srcVid, w - dx - dw, dy, dw, dh);
        } else {
          ctx.drawImage(srcVid, dx, dy, dw, dh);
        }
        ctx.restore();
      } else {
        if (info.avatar && (!avatarImgRef.current || avatarImgRef.current.url !== info.avatar)) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = info.avatar;
          avatarImgRef.current = { url: info.avatar, img };
        }
        const loadedImg =
          avatarImgRef.current?.url === info.avatar &&
          avatarImgRef.current.img.complete &&
          avatarImgRef.current.img.naturalWidth > 0
            ? avatarImgRef.current.img
            : null;

        const r = 42;
        const cx = w / 2;
        const cy = h / 2 - 10;

        if (loadedImg) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(loadedImg, cx - r, cy - r, r * 2, r * 2);
          ctx.restore();
        } else {
          ctx.fillStyle = bright ? '#EFEFEA' : '#22252b';
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = bright ? '#0f172a' : '#e2e8f0';
          ctx.font = '500 32px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(info.name.charAt(0).toUpperCase(), cx, cy + 2);
        }
      }

      ctx.fillStyle = bright ? 'rgba(255,255,255,0.9)' : 'rgba(18,19,22,0.84)';
      ctx.fillRect(0, h - 44, w, 44);

      ctx.fillStyle = bright ? '#0f172a' : '#f8fafc';
      ctx.font = '500 16px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const label = info.isScreen ? `${info.name}'s screen` : info.name;
      ctx.fillText(label.slice(0, 32), 16, h - 22);

      ctx.fillStyle = info.isMuted ? (bright ? '#b91c1c' : '#fca5a5') : (bright ? '#047857' : '#86efac');
      ctx.font = '500 13px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${info.isMuted ? 'Muted' : 'Live'} · ${participantCountRef.current}`, w - 16, h - 22);
    }, [getSpeakerInfo]);

    // Lazily create & tear down the canvas captureStream ONLY while standard Video PiP fallback is active!
    // When using Document PiP or when PiP is closed: ZERO canvas work, ZERO captureStream, ZERO heat!
    useEffect(() => {
      if (!isVideoPipFallbackActive || typeof document === 'undefined') {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        if (pipVideoRef.current && pipVideoRef.current.srcObject) {
          pipVideoRef.current.srcObject = null;
        }
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      canvasRef.current = canvas;

      drawFallbackFrame();

      try {
        const capStream = canvas.captureStream(8);
        streamRef.current = capStream;
        if (pipVideoRef.current) {
          pipVideoRef.current.srcObject = capStream;
          pipVideoRef.current.play().catch(() => {});
        }
      } catch {}

      let timerId: number;
      const tick = () => {
        drawFallbackFrame();
        // Low CPU cadence: ~8fps when showing live video, 1fps when avatar-only
        const interval = showMediaRef.current && isTrackLiveForDisplay(displayTrackRef.current) ? 125 : 1000;
        timerId = window.setTimeout(tick, interval);
      };
      timerId = window.setTimeout(tick, 125);

      return () => {
        window.clearTimeout(timerId);
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        canvasRef.current = null;
      };
    }, [isVideoPipFallbackActive, drawFallbackFrame]);

    useEffect(() => {
      if (pipVideoRef.current) {
        try {
          (pipVideoRef.current as any).autoPictureInPicture = autoPipEnabled;
        } catch {}
      }
    }, [autoPipEnabled]);

    const closePiP = useCallback(async () => {
      openedAutomaticallyRef.current = false;
      try {
        if (attachedDocPipTrackRef.current && docPipVideoElRef.current) {
          attachedDocPipTrackRef.current.detach(docPipVideoElRef.current);
          attachedDocPipTrackRef.current = null;
        }
      } catch {}
      try {
        if (attachedSourceTrackRef.current && sourceVideoRef.current) {
          attachedSourceTrackRef.current.detach(sourceVideoRef.current);
          attachedSourceTrackRef.current = null;
        }
      } catch {}
      try {
        if (docPipWinRef.current && !docPipWinRef.current.closed) {
          docPipWinRef.current.close();
        }
      } catch {}
      docPipWinRef.current = null;
      setDocPipContainer(null);
      setDocPipVideoEl(null);
      setIsVideoPipFallbackActive(false);

      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        }
      } catch {}

      try {
        const vid = pipVideoRef.current as any;
        if (vid?.webkitPresentationMode === 'picture-in-picture' && typeof vid.webkitSetPresentationMode === 'function') {
          vid.webkitSetPresentationMode('inline');
        }
      } catch {}

      updatePiPActive(false);
    }, [updatePiPActive]);

    const openPiP = useCallback(async (isAutoTrigger = false): Promise<boolean> => {
      const docPip = (window as any).documentPictureInPicture;
      if (docPip && typeof docPip.requestWindow === 'function') {
        try {
          if (docPipWinRef.current && !docPipWinRef.current.closed) {
            docPipWinRef.current.focus();
            updatePiPActive(true);
            return true;
          }
          const pipWindow: Window = await docPip.requestWindow({
            width: 368,
            height: 256,
          });
          docPipWinRef.current = pipWindow;
          openedAutomaticallyRef.current = isAutoTrigger;

          const styleEl = pipWindow.document.createElement('style');
          styleEl.textContent = `
            * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
            html, body { width: 100%; height: 100%; background: ${isBrightRef.current ? '#FBFBFA' : '#141517'}; color: ${isBrightRef.current ? '#0f172a' : '#f8fafc'}; overflow: hidden; }
            button { cursor: pointer; border: none; outline: none; white-space: nowrap; }
          `;
          pipWindow.document.head.appendChild(styleEl);

          const rootDiv = pipWindow.document.createElement('div');
          rootDiv.style.width = '100%';
          rootDiv.style.height = '100%';
          pipWindow.document.body.appendChild(rootDiv);

          pipWindow.addEventListener('pagehide', () => {
            try {
              if (attachedDocPipTrackRef.current && docPipVideoElRef.current) {
                attachedDocPipTrackRef.current.detach(docPipVideoElRef.current);
              }
            } catch {}
            attachedDocPipTrackRef.current = null;
            docPipVideoElRef.current = null;
            docPipWinRef.current = null;
            setDocPipContainer(null);
            setDocPipVideoEl(null);
            openedAutomaticallyRef.current = false;
            updatePiPActive(false);
          });

          setIsVideoPipFallbackActive(false);
          setDocPipContainer(rootDiv);
          updatePiPActive(true);
          return true;
        } catch {
          // Fall through to standard Video PiP fallback
        }
      }

      // Standard Video PiP fallback (create lightweight 480x270 canvas stream ONLY now)
      const vid = pipVideoRef.current as any;
      if (!vid) return false;

      try {
        if (!canvasRef.current) {
          const canvas = document.createElement('canvas');
          canvas.width = 480;
          canvas.height = 270;
          canvasRef.current = canvas;
        }
        drawFallbackFrame();
        if (!streamRef.current) {
          const capStream = canvasRef.current.captureStream(8);
          streamRef.current = capStream;
          vid.srcObject = capStream;
        }
        await vid.play().catch(() => {});
        if (document.pictureInPictureEnabled && typeof vid.requestPictureInPicture === 'function') {
          if (document.pictureInPictureElement !== vid) {
            await vid.requestPictureInPicture();
          }
          openedAutomaticallyRef.current = isAutoTrigger;
          setIsVideoPipFallbackActive(true);
          updatePiPActive(true);
          return true;
        }
        if (typeof vid.webkitSupportsPresentationMode === 'function' && vid.webkitSupportsPresentationMode('picture-in-picture')) {
          vid.webkitSetPresentationMode('picture-in-picture');
          openedAutomaticallyRef.current = isAutoTrigger;
          setIsVideoPipFallbackActive(true);
          updatePiPActive(true);
          return true;
        }
      } catch {
        setIsVideoPipFallbackActive(false);
        return false;
      }

      return false;
    }, [drawFallbackFrame, updatePiPActive]);

    const togglePiP = useCallback(async () => {
      if (isPiPActiveRef.current) {
        await closePiP();
      } else {
        await openPiP(false);
      }
    }, [closePiP, openPiP]);

    useImperativeHandle(
      ref,
      () => ({
        openPiP: () => openPiP(false),
        closePiP,
        togglePiP,
      }),
      [closePiP, openPiP, togglePiP]
    );

    useEffect(() => {
      const vid = pipVideoRef.current;
      if (!vid) return;

      const handleEnter = () => {
        setIsVideoPipFallbackActive(true);
        updatePiPActive(true);
      };
      const handleLeave = () => {
        openedAutomaticallyRef.current = false;
        setIsVideoPipFallbackActive(false);
        updatePiPActive(false);
      };

      vid.addEventListener('enterpictureinpicture', handleEnter);
      vid.addEventListener('leavepictureinpicture', handleLeave);
      return () => {
        vid.removeEventListener('enterpictureinpicture', handleEnter);
        vid.removeEventListener('leavepictureinpicture', handleLeave);
      };
    }, [updatePiPActive]);

    useEffect(() => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      const ms = navigator.mediaSession as any;

      try {
        if ('MediaMetadata' in window) {
          ms.metadata = new MediaMetadata({
            title: roomTitle || 'Komu Forum Meeting',
            artist: `${participantCount} ${participantCount === 1 ? 'participant' : 'participants'} live`,
            album: 'Komu Forum Live',
            artwork: typeof window !== 'undefined'
              ? [{ src: `${window.location.origin}/forum-logo.png?v=2`, sizes: '512x512', type: 'image/png' }]
              : undefined,
          });
        }
      } catch {}

      const safeSetHandler = (action: string, handler: (() => void) | null) => {
        try {
          ms.setActionHandler(action, handler);
        } catch {}
      };

      safeSetHandler('enterpictureinpicture', autoPipEnabled && !isMobileBrowser() ? () => { void openPiP(true); } : null);
      safeSetHandler('play', () => {
        try { ms.playbackState = 'playing'; } catch {}
        startMobileBackgroundAudio();
        keepMobileBackgroundAudioAlive();
      });
      safeSetHandler('pause', () => {
        try { ms.playbackState = 'playing'; } catch {}
        keepMobileBackgroundAudioAlive();
      });
      safeSetHandler('togglemicrophone', () => { void onToggleMicRef.current?.(); });
      safeSetHandler('togglecamera', () => { void onToggleCamRef.current?.(); });
      safeSetHandler('hangup', () => { void onLeaveRef.current?.(); });

      try {
        ms.playbackState = 'playing';
        if (typeof ms.setMicrophoneActive === 'function') ms.setMicrophoneActive(isMicEnabled);
        if (typeof ms.setCameraActive === 'function') ms.setCameraActive(isCamEnabled);
      } catch {}

      return () => {
        safeSetHandler('enterpictureinpicture', null);
        safeSetHandler('play', null);
        safeSetHandler('pause', null);
        safeSetHandler('togglemicrophone', null);
        safeSetHandler('togglecamera', null);
        safeSetHandler('hangup', null);
        try { ms.playbackState = 'none'; } catch {}
      };
    }, [autoPipEnabled, isCamEnabled, isMicEnabled, openPiP, participantCount, roomTitle]);

    useEffect(() => {
      const handleVisibilityChange = () => {
        if (isMobileBrowser()) return;
        if (document.visibilityState === 'hidden') {
          if (autoPipEnabled && !isPiPActiveRef.current) {
            void openPiP(true);
          }
        } else if (document.visibilityState === 'visible') {
          if (openedAutomaticallyRef.current && isPiPActiveRef.current) {
            void closePiP();
          }
        }
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);
      return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [autoPipEnabled, closePiP, openPiP]);

    const cycleSwitchTimer = useCallback(() => {
      if (!onChangeSwitchCooldownSec) return;
      const idx = SWITCH_COOLDOWN_OPTIONS.indexOf(switchCooldownSec as any);
      const next = SWITCH_COOLDOWN_OPTIONS[(idx + 1) % SWITCH_COOLDOWN_OPTIONS.length];
      onChangeSwitchCooldownSec(next);
    }, [onChangeSwitchCooldownSec, switchCooldownSec]);

    const speakerInfo = getSpeakerInfo(resolvedTrack, showMedia);
    const hasScreenShare = Boolean(screenShareTrack);

    return (
      <>
        <video
          ref={sourceVideoRef}
          data-recorder-ignore="true"
          muted
          playsInline
          autoPlay
          className="fixed w-[2px] h-[2px] opacity-0 pointer-events-none -z-10"
        />
        <video
          ref={pipVideoRef}
          data-recorder-ignore="true"
          muted
          playsInline
          autoPlay
          className="fixed w-[2px] h-[2px] opacity-0 pointer-events-none -z-10"
        />

        {docPipContainer &&
          createPortal(
            <div
              style={{
                width: '100%',
                height: '100%',
                background: isBright ? '#FBFBFA' : '#141517',
                color: isBright ? '#0f172a' : '#f8fafc',
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  flex: 1,
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isBright ? '#EFEFEA' : '#121316',
                  overflow: 'hidden',
                }}
              >
                {/* Keep the video element mounted while showMedia is on so switching speakers never flashes */}
                <video
                  data-recorder-ignore="true"
                  ref={handleDocPipVideoRef}
                  muted
                  playsInline
                  autoPlay
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: speakerInfo.isVideoOn ? 'block' : 'none',
                    transform:
                      speakerInfo.isLocal && !speakerInfo.isScreen && videoMirroring
                        ? 'scaleX(-1)'
                        : 'none',
                  }}
                />

                {!speakerInfo.isVideoOn &&
                  (speakerInfo.avatar ? (
                    <img
                      src={speakerInfo.avatar}
                      alt={speakerInfo.name}
                      style={{
                        width: 68,
                        height: 68,
                        borderRadius: '9999px',
                        objectFit: 'cover',
                        border: isBright ? '2px solid rgba(15,23,42,0.12)' : '2px solid rgba(255,255,255,0.16)',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 68,
                        height: 68,
                        borderRadius: '9999px',
                        background: isBright ? '#ffffff' : '#22252b',
                        border: isBright ? '1px solid rgba(15,23,42,0.12)' : '1px solid rgba(255,255,255,0.16)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 24,
                        fontWeight: 500,
                        color: isBright ? '#0f172a' : '#f1f5f9',
                      }}
                    >
                      {speakerInfo.name.charAt(0).toUpperCase()}
                    </div>
                  ))}

                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    left: 8,
                    right: 8,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 500,
                      color: isBright ? '#0f172a' : '#f8fafc',
                      background: isBright ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.64)',
                      padding: '4px 8px',
                      borderRadius: 8,
                      maxWidth: cooldownRemainingSec > 0 ? '58%' : '76%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {speakerInfo.isScreen ? `${speakerInfo.name}'s screen` : speakerInfo.name} · {participantCount}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {cooldownRemainingSec > 0 && !speakerInfo.isScreen && (
                      <span
                        title="Waiting to switch active speaker"
                        style={{
                          fontSize: 10,
                          fontWeight: 500,
                          fontVariantNumeric: 'tabular-nums',
                          color: isBright ? '#047857' : '#86efac',
                          background: isBright ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.64)',
                          padding: '4px 6px',
                          borderRadius: 8,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {cooldownRemainingSec}s
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        window.focus();
                        void closePiP();
                      }}
                      title="Return to meeting tab"
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: isBright ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.64)',
                        color: isBright ? '#0f172a' : '#f8fafc',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Maximize2 size={13} />
                    </button>
                  </div>
                </div>
              </div>

              <div
                style={{
                  height: 50,
                  background: isBright ? '#ffffff' : '#18191c',
                  borderTop: isBright ? '1px solid rgba(15,23,42,0.08)' : '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '0 10px',
                }}
              >
                <button
                  type="button"
                  onClick={onToggleMic}
                  title={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: isMicEnabled ? (isBright ? '#f5f5f4' : '#2a2d32') : '#fce8e6',
                    color: isMicEnabled ? (isBright ? '#0f172a' : '#ffffff') : '#b3261e',
                  }}
                >
                  {isMicEnabled ? <Mic size={15} /> : <MicOff size={15} />}
                </button>

                <button
                  type="button"
                  onClick={onToggleCam}
                  title={isCamEnabled ? 'Turn off camera' : 'Turn on camera'}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: isCamEnabled ? (isBright ? '#f5f5f4' : '#2a2d32') : '#fce8e6',
                    color: isCamEnabled ? (isBright ? '#0f172a' : '#ffffff') : '#b3261e',
                  }}
                >
                  {isCamEnabled ? <Video size={15} /> : <VideoOff size={15} />}
                </button>

                {onToggleShowMedia && (
                  <button
                    type="button"
                    onClick={() => onToggleShowMedia(!showMedia)}
                    title={showMedia ? 'Hide video & screen share' : 'Show video & screen share'}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: showMedia
                        ? (isBright ? '#ecfdf5' : 'rgba(16,185,129,0.18)')
                        : (isBright ? '#f5f5f4' : '#2a2d32'),
                      color: showMedia
                        ? (isBright ? '#065f46' : '#6ee7b7')
                        : (isBright ? '#64748b' : '#94a3b8'),
                    }}
                  >
                    {showMedia ? <Eye size={15} /> : <EyeOff size={15} />}
                  </button>
                )}

                {hasScreenShare && showMedia && onTogglePreferScreenShare && (
                  <button
                    type="button"
                    onClick={() => onTogglePreferScreenShare(!preferScreenShare)}
                    title={preferScreenShare ? 'Showing screen share (click for active speaker)' : 'Showing active speaker (click for screen share)'}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: preferScreenShare
                        ? (isBright ? '#ecfdf5' : 'rgba(16,185,129,0.18)')
                        : (isBright ? '#f5f5f4' : '#2a2d32'),
                      color: preferScreenShare
                        ? (isBright ? '#065f46' : '#6ee7b7')
                        : (isBright ? '#64748b' : '#94a3b8'),
                    }}
                  >
                    <Monitor size={15} />
                  </button>
                )}

                {onChangeSwitchCooldownSec && (
                  <button
                    type="button"
                    onClick={cycleSwitchTimer}
                    title="Speaker switch delay (click to cycle)"
                    style={{
                      height: 34,
                      padding: '0 8px',
                      borderRadius: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      background: isBright ? '#f5f5f4' : '#2a2d32',
                      color: isBright ? '#334155' : '#e2e8f0',
                      fontSize: 11,
                      fontWeight: 500,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <Clock size={12} />
                    <span>{switchCooldownSec}s</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    void closePiP();
                    onLeave();
                  }}
                  title="Leave call"
                  style={{
                    width: 40,
                    height: 34,
                    borderRadius: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#ea4335',
                    color: '#ffffff',
                  }}
                >
                  <PhoneOff size={15} />
                </button>
              </div>
            </div>,
            docPipContainer
          )}
      </>
    );
  }
);

MeetingPictureInPicture.displayName = 'MeetingPictureInPicture';
export default MeetingPictureInPicture;
