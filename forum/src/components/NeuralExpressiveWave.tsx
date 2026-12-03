import React, { useEffect, useMemo, useRef } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { Participant, ParticipantEvent, RoomEvent, Track } from 'livekit-client';
import { getWavePalette, MeetingWaveColorId } from '../utils/meetingAppearance';

interface NeuralExpressiveWaveProps {
  isBright: boolean;
  colorId?: MeetingWaveColorId;
}

interface VoiceBandMetrics {
  overall: number;
  low: number;   // 120-450Hz vowel fundamental / warmth
  mid: number;   // 450-2200Hz speech formant syllable cadence
  high: number;  // 2200-5000Hz consonant articulation
}

const ZERO_BANDS: VoiceBandMetrics = { overall: 0, low: 0, mid: 0, high: 0 };

/**
 * Gemini Neural Expressive-inspired bottom horizon luminescence (~1/4 of screen).
 * Rests calmly when silent and moves organically with the multi-band syllable & formant
 * cadence of whoever is speaking (local or remote), tuned to be clearly readable without
 * overwhelming or distracting on laptop/desktop viewports.
 */
export const NeuralExpressiveWave: React.FC<NeuralExpressiveWaveProps> = React.memo(({
  isBright,
  colorId = 'blue',
}) => {
  const room = useRoomContext();
  const palette = useMemo(() => getWavePalette(colorId), [colorId]);

  const containerRef = useRef<HTMLDivElement>(null);
  const leftLobeRef = useRef<HTMLDivElement>(null);
  const centerLobeRef = useRef<HTMLDivElement>(null);
  const rightLobeRef = useRef<HTMLDivElement>(null);
  const ribbonRef = useRef<HTMLDivElement>(null);
  const crestRibbonRef = useRef<HTMLDivElement>(null);

  const rafRef = useRef<number | null>(null);
  const speakingRef = useRef(false);
  const targetBandsRef = useRef<VoiceBandMetrics>({ ...ZERO_BANDS });
  const smoothBandsRef = useRef<VoiceBandMetrics>({ ...ZERO_BANDS });
  const phaseRef = useRef(0);
  const lastFrameTsRef = useRef<number>(0);

  // Passive real-time multi-band Web Audio analyser metrics for local + remote voice cadence
  const analyserBandsRef = useRef<VoiceBandMetrics>({ ...ZERO_BANDS });

  useEffect(() => {
    if (!isBright || !room) {
      analyserBandsRef.current = { ...ZERO_BANDS };
      return;
    }

    let cancelled = false;
    let audioCtx: AudioContext | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let sampleTimer: number | null = null;

    const trackedAnalyzers = new Map<
      string,
      { track: MediaStreamTrack; source: MediaStreamAudioSourceNode; analyser: AnalyserNode }
    >();

    const cleanupAudio = () => {
      if (sampleTimer !== null) {
        clearInterval(sampleTimer);
        sampleTimer = null;
      }
      analyserBandsRef.current = { ...ZERO_BANDS };
      trackedAnalyzers.forEach(({ source, analyser }) => {
        try { source.disconnect(); } catch {}
        try { analyser.disconnect(); } catch {}
      });
      trackedAnalyzers.clear();
      freqData = null;
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };

    const ensureAudioContext = (): AudioContext | null => {
      if (audioCtx && audioCtx.state !== 'closed') {
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        return audioCtx;
      }
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        audioCtx = new AudioCtx({ latencyHint: 'playback' });
        freqData = new Uint8Array(new ArrayBuffer(128));
        return audioCtx;
      } catch {
        return null;
      }
    };

    const syncTrackedAudioNodes = () => {
      if (cancelled) return;

      const wantedTracks = new Map<string, MediaStreamTrack>();

      // Local microphone track (only when unmuted)
      const local = room.localParticipant;
      const localMicPub = local?.getTrackPublication(Track.Source.Microphone);
      const localMediaTrack = localMicPub?.track?.mediaStreamTrack;
      if (local?.isMicrophoneEnabled && localMediaTrack && localMediaTrack.readyState === 'live') {
        wantedTracks.set(localMediaTrack.id, localMediaTrack);
      }

      // Remote microphone/audio tracks (read-only analyser tap; zero impact on speaker routing or volume)
      room.remoteParticipants.forEach((p) => {
        p.audioTrackPublications.forEach((pub) => {
          const mt = pub.track?.mediaStreamTrack;
          if (!pub.isMuted && mt && mt.readyState === 'live') {
            wantedTracks.set(mt.id, mt);
          }
        });
      });

      // Remove stale tracks
      Array.from(trackedAnalyzers.keys()).forEach((trackId) => {
        if (!wantedTracks.has(trackId)) {
          const entry = trackedAnalyzers.get(trackId);
          try { entry?.source.disconnect(); } catch {}
          try { entry?.analyser.disconnect(); } catch {}
          trackedAnalyzers.delete(trackId);
        }
      });

      if (wantedTracks.size === 0) {
        analyserBandsRef.current = { ...ZERO_BANDS };
        return;
      }

      const ctx = ensureAudioContext();
      if (!ctx) return;

      wantedTracks.forEach((mediaTrack, trackId) => {
        if (trackedAnalyzers.has(trackId)) return;
        try {
          const stream = new MediaStream([mediaTrack]);
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.42; // Responsive syllable contour
          source.connect(analyser);
          trackedAnalyzers.set(trackId, { track: mediaTrack, source, analyser });
        } catch {
          // Ignore track tap failures cleanly; LiveKit audioLevel fallback still drives motion
        }
      });
    };

    const sampleAnalyzers = () => {
      if (trackedAnalyzers.size === 0 || !audioCtx || !freqData) {
        analyserBandsRef.current = { ...ZERO_BANDS };
        return;
      }

      const sr = audioCtx.sampleRate || 48000;
      const binHz = sr / 256; // ~187.5Hz per bin
      const lowStart = Math.max(1, Math.floor(120 / binHz));
      const lowEnd = Math.max(lowStart + 1, Math.ceil(500 / binHz));
      const midEnd = Math.max(lowEnd + 2, Math.ceil(2200 / binHz));
      const highEnd = Math.min(freqData.length - 1, Math.max(midEnd + 2, Math.ceil(5200 / binHz)));

      let peakOverall = 0;
      let peakLow = 0;
      let peakMid = 0;
      let peakHigh = 0;

      trackedAnalyzers.forEach(({ analyser, track }) => {
        if (track.readyState !== 'live') return;
        analyser.getByteFrequencyData(freqData!);

        let sumL = 0;
        let cntL = 0;
        for (let i = lowStart; i <= lowEnd && i < freqData!.length; i++) {
          sumL += freqData![i];
          cntL++;
        }

        let sumM = 0;
        let cntM = 0;
        for (let i = lowEnd + 1; i <= midEnd && i < freqData!.length; i++) {
          sumM += freqData![i];
          cntM++;
        }

        let sumH = 0;
        let cntH = 0;
        for (let i = midEnd + 1; i <= highEnd && i < freqData!.length; i++) {
          sumH += freqData![i];
          cntH++;
        }

        const avgL = sumL / Math.max(1, cntL);
        const avgM = sumM / Math.max(1, cntM);
        const avgH = sumH / Math.max(1, cntH);

        // Acoustic gate threshold avoids static hiss jitter while preserving dynamic speech syllables
        const nL = avgL > 16 ? Math.min(1, (avgL - 14) / 72) : 0;
        const nM = avgM > 14 ? Math.min(1, (avgM - 12) / 64) : 0;
        const nH = avgH > 12 ? Math.min(1, (avgH - 10) / 52) : 0;
        const nOverall = Math.min(1, nL * 0.34 + nM * 0.46 + nH * 0.2);

        if (nOverall > peakOverall) peakOverall = nOverall;
        if (nL > peakLow) peakLow = nL;
        if (nM > peakMid) peakMid = nM;
        if (nH > peakHigh) peakHigh = nH;
      });

      analyserBandsRef.current = {
        overall: peakOverall,
        low: peakLow,
        mid: peakMid,
        high: peakHigh,
      };
    };

    syncTrackedAudioNodes();
    sampleTimer = window.setInterval(sampleAnalyzers, 33);

    const handleSync = () => syncTrackedAudioNodes();
    const local = room.localParticipant;
    local?.on(ParticipantEvent.TrackMuted, handleSync);
    local?.on(ParticipantEvent.TrackUnmuted, handleSync);
    local?.on(ParticipantEvent.LocalTrackPublished, handleSync);
    local?.on(ParticipantEvent.LocalTrackUnpublished, handleSync);
    room.on(RoomEvent.TrackSubscribed, handleSync);
    room.on(RoomEvent.TrackUnsubscribed, handleSync);
    room.on(RoomEvent.TrackMuted, handleSync);
    room.on(RoomEvent.TrackUnmuted, handleSync);
    room.on(RoomEvent.ParticipantDisconnected, handleSync);

    return () => {
      cancelled = true;
      local?.off(ParticipantEvent.TrackMuted, handleSync);
      local?.off(ParticipantEvent.TrackUnmuted, handleSync);
      local?.off(ParticipantEvent.LocalTrackPublished, handleSync);
      local?.off(ParticipantEvent.LocalTrackUnpublished, handleSync);
      room.off(RoomEvent.TrackSubscribed, handleSync);
      room.off(RoomEvent.TrackUnsubscribed, handleSync);
      room.off(RoomEvent.TrackMuted, handleSync);
      room.off(RoomEvent.TrackUnmuted, handleSync);
      room.off(RoomEvent.ParticipantDisconnected, handleSync);
      cleanupAudio();
    };
  }, [isBright, room]);

  useEffect(() => {
    if (!isBright || !room) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      smoothBandsRef.current = { ...ZERO_BANDS };
      speakingRef.current = false;
      targetBandsRef.current = { ...ZERO_BANDS };
      return;
    }

    const applyRestPose = () => {
      if (containerRef.current) containerRef.current.style.opacity = '0.72';
      if (leftLobeRef.current) leftLobeRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
      if (centerLobeRef.current) centerLobeRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
      if (rightLobeRef.current) rightLobeRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
      if (ribbonRef.current) {
        ribbonRef.current.style.transform = 'translate3d(0px, 0px, 0) scaleY(1)';
        ribbonRef.current.style.opacity = '0.42';
      }
      if (crestRibbonRef.current) {
        crestRibbonRef.current.style.transform = 'translate3d(0px, 6px, 0) scaleY(0.84)';
        crestRibbonRef.current.style.opacity = '0.24';
      }
    };

    const sampleRoomSpeech = () => {
      const ab = analyserBandsRef.current;
      let overall = ab.overall;
      let low = ab.low;
      let mid = ab.mid;
      let high = ab.high;
      let anySpeaking = overall > 0.04;

      // Blend LiveKit room-wide speaking level smoothly when Web Audio analyser has not captured a remote track yet
      let lkMaxLevel = 0;
      const local = room.localParticipant;
      if (local?.isSpeaking) {
        anySpeaking = true;
        lkMaxLevel = Math.max(lkMaxLevel, local.audioLevel || 0.25);
      }

      room.remoteParticipants.forEach((p) => {
        if (p.isSpeaking) {
          anySpeaking = true;
          lkMaxLevel = Math.max(lkMaxLevel, p.audioLevel || 0.25);
        }
      });

      if (lkMaxLevel > 0.01) {
        const shapedLk = Math.min(1, Math.pow(lkMaxLevel, 0.72));
        if (shapedLk > overall) {
          overall = shapedLk;
        }
        // Only fill spectral bands from LiveKit audioLevel if analyser bands are quiet
        if (low < 0.05 && mid < 0.05) {
          low = shapedLk * 0.85;
          mid = shapedLk;
          high = shapedLk * 0.72;
        }
      }

      speakingRef.current = anySpeaking;
      targetBandsRef.current = anySpeaking
        ? {
            overall: Math.min(1, Math.max(0.14, overall)),
            low: Math.min(1, Math.max(0.1, low)),
            mid: Math.min(1, Math.max(0.14, mid)),
            high: Math.min(1, Math.max(0.08, high)),
          }
        : { ...ZERO_BANDS };
    };

    const tick = (ts: number) => {
      sampleRoomSpeech();

      const dt = lastFrameTsRef.current ? Math.min(0.05, (ts - lastFrameTsRef.current) / 1000) : 0.016;
      lastFrameTsRef.current = ts;

      const tgt = targetBandsRef.current;
      const cur = smoothBandsRef.current;

      // Crisp syllable onset + organic cadence dip between words instead of locked flat holding
      const atkRate = 0.34;
      const relRate = 0.14;
      const nextOverall = cur.overall + (tgt.overall - cur.overall) * (tgt.overall > cur.overall ? atkRate : relRate);
      const nextLow = cur.low + (tgt.low - cur.low) * (tgt.low > cur.low ? 0.3 : 0.12);
      const nextMid = cur.mid + (tgt.mid - cur.mid) * (tgt.mid > cur.mid ? 0.38 : 0.15);
      const nextHigh = cur.high + (tgt.high - cur.high) * (tgt.high > cur.high ? 0.42 : 0.18);

      smoothBandsRef.current = {
        overall: nextOverall,
        low: nextLow,
        mid: nextMid,
        high: nextHigh,
      };

      // Phase glides smoothly with voice energy so motion slows down between phrases instead of swimming wildly
      phaseRef.current += dt * (1.85 + nextOverall * 2.45);
      const t = phaseRef.current;

      // Keep desktop/laptop calmer & less distracting while staying expressive and readable on mobile
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
      const motionScale = isDesktop ? 0.62 : 0.85;

      if (nextOverall > 0.005 || speakingRef.current) {
        const mO = nextOverall * motionScale;
        const mL = nextLow * motionScale;
        const mM = nextMid * motionScale;
        const mH = nextHigh * motionScale;

        const w1 = Math.sin(t);
        const w2 = Math.sin(t * 1.18 + 1.35);
        const w3 = Math.sin(t * 0.94 + 2.85);

        if (containerRef.current) {
          containerRef.current.style.opacity = (0.72 + Math.min(0.24, nextOverall * 0.24)).toFixed(3);
        }
        if (leftLobeRef.current) {
          const tx = w1 * 18 * mL;
          const ty = (-8 - (w1 + 1) * 7) * mL;
          const sy = 1 + (0.1 + 0.14 * Math.max(0, w1)) * mL;
          leftLobeRef.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${(1 + 0.045 * mL).toFixed(3)}, ${sy.toFixed(3)})`;
        }
        if (centerLobeRef.current) {
          const tx = Math.cos(t * 0.85) * 14 * mM;
          const ty = (-10 - (w2 + 1) * 9) * mM;
          const sy = 1 + (0.14 + 0.18 * Math.max(0, w2)) * mM;
          centerLobeRef.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${(1 + 0.055 * mM).toFixed(3)}, ${sy.toFixed(3)})`;
        }
        if (rightLobeRef.current) {
          const tx = -w3 * 18 * mH;
          const ty = (-8 - (w3 + 1) * 7) * mH;
          const sy = 1 + (0.1 + 0.14 * Math.max(0, w3)) * mH;
          rightLobeRef.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${(1 + 0.045 * mH).toFixed(3)}, ${sy.toFixed(3)})`;
        }
        if (ribbonRef.current) {
          const rx = Math.sin(t * 0.9) * 22 * mO;
          const ry = (-5 - 12 * mM);
          const rsy = 1 + (0.22 + 0.18 * Math.sin(t * 1.4)) * mM;
          ribbonRef.current.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0) scaleY(${rsy.toFixed(3)})`;
          ribbonRef.current.style.opacity = (0.42 + nextMid * 0.36).toFixed(3);
        }
        if (crestRibbonRef.current) {
          const cx = -Math.sin(t * 1.08 + 0.7) * 26 * mM;
          const cy = 6 - 16 * mH - Math.sin(t * 1.9 + 0.3) * 5 * mH;
          const csy = 0.84 + (0.34 + 0.24 * Math.cos(t * 1.55)) * mO;
          crestRibbonRef.current.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) scaleY(${csy.toFixed(3)})`;
          crestRibbonRef.current.style.opacity = (0.24 + nextOverall * 0.44).toFixed(3);
        }

        rafRef.current = requestAnimationFrame(tick);
      } else {
        smoothBandsRef.current = { ...ZERO_BANDS };
        lastFrameTsRef.current = 0;
        rafRef.current = null;
        applyRestPose();
      }
    };

    const ensureAnimating = () => {
      sampleRoomSpeech();
      if (
        rafRef.current === null &&
        (speakingRef.current || smoothBandsRef.current.overall > 0.005 || analyserBandsRef.current.overall > 0.04)
      ) {
        lastFrameTsRef.current = 0;
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const handleActiveSpeakers = (speakers: Participant[]) => {
      if (speakers.length > 0) ensureAnimating();
      else sampleRoomSpeech();
    };

    const handleParticipantSpeaking = (speaking: boolean) => {
      if (speaking) ensureAnimating();
      else sampleRoomSpeech();
    };

    const remoteBindings = new Map<string, Participant>();
    const bindRemote = (p: Participant) => {
      if (remoteBindings.has(p.sid)) return;
      remoteBindings.set(p.sid, p);
      p.on(ParticipantEvent.IsSpeakingChanged, handleParticipantSpeaking);
    };
    const unbindRemote = (p: Participant) => {
      if (!remoteBindings.has(p.sid)) return;
      remoteBindings.delete(p.sid);
      p.off(ParticipantEvent.IsSpeakingChanged, handleParticipantSpeaking);
    };

    room.remoteParticipants.forEach(bindRemote);
    applyRestPose();
    ensureAnimating();

    // Wake animation immediately on acoustic speech onset even before LiveKit VAD event fires
    const analyserWakeTimer = window.setInterval(() => {
      if (analyserBandsRef.current.overall > 0.04 && rafRef.current === null) {
        ensureAnimating();
      }
    }, 65);

    room.on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
    room.on(RoomEvent.ParticipantConnected, bindRemote);
    room.on(RoomEvent.ParticipantDisconnected, unbindRemote);
    room.localParticipant?.on(ParticipantEvent.IsSpeakingChanged, handleParticipantSpeaking);

    return () => {
      clearInterval(analyserWakeTimer);
      room.off(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
      room.off(RoomEvent.ParticipantConnected, bindRemote);
      room.off(RoomEvent.ParticipantDisconnected, unbindRemote);
      room.localParticipant?.off(ParticipantEvent.IsSpeakingChanged, handleParticipantSpeaking);
      remoteBindings.forEach((p) => p.off(ParticipantEvent.IsSpeakingChanged, handleParticipantSpeaking));
      remoteBindings.clear();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isBright, room, palette]);

  if (!isBright) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="fixed inset-x-0 bottom-0 h-[25vh] min-h-[160px] max-h-[250px] pointer-events-none z-[2] overflow-hidden select-none transition-opacity duration-300"
      style={{
        opacity: 0.72,
        maskImage:
          'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.88) 32%, rgba(0,0,0,0.42) 64%, rgba(0,0,0,0) 100%)',
        WebkitMaskImage:
          'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.88) 32%, rgba(0,0,0,0.42) 64%, rgba(0,0,0,0) 100%)',
      }}
    >
      {/* Continuous Static Horizon Anchor (~1/4 bottom backdrop) */}
      <div
        className="absolute inset-0 transition-colors duration-500"
        style={{
          background: `linear-gradient(to top, ${palette.primary} 0%, ${palette.secondary} 36%, transparent 86%)`,
          opacity: 0.4,
        }}
      />

      {/* Left Harmonic Radial Glow (Vowel Warmth Band) */}
      <div
        ref={leftLobeRef}
        className="absolute -bottom-[42%] -left-[8%] w-[54vw] min-w-[260px] h-[86%] rounded-full will-change-transform transition-colors duration-500"
        style={{
          background: `radial-gradient(ellipse at 50% 60%, ${palette.primary} 0%, ${palette.highlight} 48%, transparent 76%)`,
          filter: 'blur(40px)',
        }}
      />

      {/* Center Luminous Core (Speech Cadence Band) */}
      <div
        ref={centerLobeRef}
        className="absolute -bottom-[46%] left-1/2 -translate-x-1/2 w-[62vw] min-w-[300px] h-[92%] rounded-full will-change-transform transition-colors duration-500"
        style={{
          background: `radial-gradient(ellipse at 50% 58%, ${palette.secondary} 0%, ${palette.primary} 46%, transparent 76%)`,
          filter: 'blur(46px)',
        }}
      />

      {/* Right Harmonic Radial Glow (Articulation Band) */}
      <div
        ref={rightLobeRef}
        className="absolute -bottom-[42%] -right-[8%] w-[54vw] min-w-[260px] h-[86%] rounded-full will-change-transform transition-colors duration-500"
        style={{
          background: `radial-gradient(ellipse at 50% 60%, ${palette.tertiary} 0%, ${palette.secondary} 48%, transparent 76%)`,
          filter: 'blur(42px)',
        }}
      />

      {/* Secondary Harmonic Wave Horizon Ribbon */}
      <div
        ref={ribbonRef}
        className="absolute -bottom-3 -inset-x-[12%] h-[50%] will-change-transform"
        style={{
          opacity: 0.42,
          filter: 'blur(18px)',
          transformOrigin: '50% 100%',
        }}
      >
        <svg
          viewBox="0 0 1200 180"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          <defs>
            <linearGradient id={`forum-wave-grad-${palette.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={palette.primary} />
              <stop offset="38%" stopColor={palette.highlight} />
              <stop offset="68%" stopColor={palette.secondary} />
              <stop offset="100%" stopColor={palette.tertiary} />
            </linearGradient>
          </defs>
          <path
            d="M 0 180 L 0 92 Q 160 32 360 84 T 760 62 T 1200 86 L 1200 180 Z"
            fill={`url(#forum-wave-grad-${palette.id})`}
          />
        </svg>
      </div>

      {/* Primary Defined Crest Wave — Moves cleanly with syllable cadence */}
      <div
        ref={crestRibbonRef}
        className="absolute -bottom-2 -inset-x-[14%] h-[40%] will-change-transform"
        style={{
          opacity: 0.24,
          filter: 'blur(8px)',
          transformOrigin: '50% 100%',
        }}
      >
        <svg
          viewBox="0 0 1200 180"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          <defs>
            <linearGradient id={`forum-wave-crest-${palette.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={palette.highlight} />
              <stop offset="32%" stopColor={palette.secondary} />
              <stop offset="66%" stopColor={palette.primary} />
              <stop offset="100%" stopColor={palette.highlight} />
            </linearGradient>
          </defs>
          <path
            d="M 0 180 L 0 108 Q 150 40 320 96 T 680 56 T 1020 92 T 1200 72 L 1200 180 Z"
            fill={`url(#forum-wave-crest-${palette.id})`}
          />
        </svg>
      </div>
    </div>
  );
});
