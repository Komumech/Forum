import React, { useState, useRef, useEffect } from 'react';
import {
  Video, Monitor, Square, Play, Pause, Download,
  Check, RefreshCw, X, AlertCircle, Save, Trash2
} from 'lucide-react';
import { db } from '../firebase';
import {
  collection, addDoc, serverTimestamp, query, where,
  onSnapshot, deleteDoc, doc
} from 'firebase/firestore';
import { cn } from '../lib/utils';
import { Mp4VideoRecorder } from '../utils/mp4VideoRecorder';
import { SendErrorFeedbackButton } from './ErrorFeedbackModal';

interface SavedClip {
  id: string;
  title: string;
  durationSeconds: number;
  type: 'screen' | 'camera';
  userName?: string;
  createdAt?: any;
}

interface ClipsBasicProps {
  userId?: string;
  userName?: string;
  onClose?: () => void;
}

export default function ClipsBasic({
  userId = 'guest',
  userName = 'User',
  onClose
}: ClipsBasicProps) {
  const isScreenCaptureAllowed = React.useMemo(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false;
    try {
      const policy = (document as any).permissionsPolicy || (document as any).featurePolicy;
      if (policy && typeof policy.allowsFeature === 'function') {
        return Boolean(policy.allowsFeature('display-capture'));
      }
    } catch {}
    return true;
  }, []);

  const [screenBlockedByPolicy, setScreenBlockedByPolicy] = useState(!isScreenCaptureAllowed);
  const [sourceMode, setSourceMode] = useState<'screen' | 'camera'>(() => (isScreenCaptureAllowed ? 'screen' : 'camera'));
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [clipTitle, setClipTitle] = useState(`Clip ${new Date().toLocaleDateString()}`);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedClips, setSavedClips] = useState<SavedClip[]>([]);

  const mp4RecorderRef = useRef<Mp4VideoRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<any>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);
  const recordedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    recordedUrlRef.current = recordedUrl;
  }, [recordedUrl]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      mp4RecorderRef.current?.cleanup();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
      }
    };
  }, []);

  // Real-time saved clips library
  useEffect(() => {
    if (!userId) return;
    const q = query(collection(db, 'clips'), where('userId', '==', userId));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as SavedClip[];
      list.sort((a, b) => {
        const ta = a.createdAt?.toMillis?.() || 0;
        const tb = b.createdAt?.toMillis?.() || 0;
        return tb - ta;
      });
      setSavedClips(list);
    }, (err) => {
      console.warn('[ClipsBasic] Library snapshot notice:', err);
    });
    return () => unsubscribe();
  }, [userId]);

  const startRecording = async () => {
    setError(null);
    setSavedNotice(false);
    setRecordedBlob(null);
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(null);
    setRecordingSeconds(0);

    try {
      let stream: MediaStream;
      if (sourceMode === 'screen') {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true
        });
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const audioTrack = micStream.getAudioTracks()[0];
          if (audioTrack) stream.addTrack(audioTrack);
        } catch {
          // Optional mic track
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true
        });
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          void stopRecording();
        };
      }

      const recorder = new Mp4VideoRecorder();
      await recorder.start({
        stream,
        fps: 24,
        videoBitsPerSecond: 1_800_000,
        audioBitsPerSecond: 128_000,
      });
      mp4RecorderRef.current = recorder;

      setIsRecording(true);
      setIsPaused(false);

      timerRef.current = setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
      }, 1000);
    } catch (err: any) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      const rawMessage = String(err?.message || '');
      const isPolicyBlocked =
        rawMessage.toLowerCase().includes('display-capture') ||
        rawMessage.toLowerCase().includes('permissions policy') ||
        (sourceMode === 'screen' && err?.name === 'NotAllowedError' && rawMessage.toLowerCase().includes('disallowed'));

      if (isPolicyBlocked) {
        setScreenBlockedByPolicy(true);
        setSourceMode('camera');
        setError('Screen capture is restricted in this embedded preview. Switched to Camera Message.');
      } else {
        setError(rawMessage || 'Permission denied or media source unavailable');
      }
      setIsRecording(false);
    }
  };

  const pauseRecording = () => {
    if (mp4RecorderRef.current && mp4RecorderRef.current.state === 'recording') {
      mp4RecorderRef.current.pause();
      setIsPaused(true);
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const resumeRecording = () => {
    if (mp4RecorderRef.current && mp4RecorderRef.current.state === 'paused') {
      mp4RecorderRef.current.resume();
      setIsPaused(false);
      timerRef.current = setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
      }, 1000);
    }
  };

  const stopRecording = async () => {
    const recorder = mp4RecorderRef.current;
    mp4RecorderRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    setIsRecording(false);
    setIsPaused(false);

    if (recorder && recorder.state !== 'inactive') {
      try {
        const mp4Blob = await recorder.stop();
        const url = URL.createObjectURL(mp4Blob);
        setRecordedBlob(mp4Blob);
        setRecordedUrl(url);
      } catch (err: any) {
        setError(err?.message || 'Failed to finalize MP4 recording');
      }
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
  };

  const handleDownload = () => {
    if (!recordedUrl) return;
    const a = document.createElement('a');
    a.href = recordedUrl;
    a.download = `${clipTitle.replace(/[^a-zA-Z0-9_-]/g, '_')}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSaveToClips = async () => {
    if (!recordedBlob || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await addDoc(collection(db, 'clips'), {
        title: clipTitle.trim() || 'Untitled Clip',
        userId,
        userName,
        durationSeconds: recordingSeconds,
        createdAt: serverTimestamp(),
        type: sourceMode
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err: any) {
      setError(err?.message || 'Failed to save clip record');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSavedClip = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'clips', id));
    } catch (err) {
      console.warn('[ClipsBasic] Delete error:', err);
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#ECE8F4] rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-full bg-[#EFEAF9] text-[#5B2E91] flex items-center justify-center shrink-0">
                <Video size={14} />
              </div>
              <h3 className="font-serif text-lg font-medium text-[#1E1A2B] tracking-tight">
                Video Recorder
              </h3>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F5F1FC] rounded-full cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200/70 rounded-2xl text-rose-700 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
            <SendErrorFeedbackButton errorMessage={error} source="Video Clips" />
          </div>
        )}

        {savedNotice && (
          <div className="p-3 bg-[#F5F1FC] border border-[#E5DDF4] rounded-2xl text-[#5B2E91] text-xs flex items-center gap-2">
            <Check size={14} className="shrink-0" />
            <span>Clip saved to your library.</span>
          </div>
        )}

        {/* Mode Selection */}
        {!isRecording && !recordedUrl && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={screenBlockedByPolicy}
                onClick={() => !screenBlockedByPolicy && setSourceMode('screen')}
                className={cn(
                  "p-4 rounded-2xl text-left transition-colors space-y-1 border",
                  screenBlockedByPolicy
                    ? "text-[#988FA9] bg-[#FAF8FD] border-[#F0ECF7] cursor-not-allowed"
                    : sourceMode === 'screen'
                      ? "bg-[#F5F1FC] border-[#5B2E91]/40 text-[#1E1A2B] cursor-pointer"
                      : "bg-[#FAF8FD] border-[#F0ECF7] text-[#6B637D] hover:border-[#D7CCE9] cursor-pointer"
                )}
              >
                <div className="flex items-center gap-2">
                  <Monitor size={15} className={cn("shrink-0", sourceMode === 'screen' && !screenBlockedByPolicy ? "text-[#5B2E91]" : "")} />
                  <span className="text-xs font-semibold">Screen Recording</span>
                </div>
                <p className="text-[11px] text-[#7E7691]">
                  {screenBlockedByPolicy ? 'Restricted in embedded preview' : 'Capture screen or window'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSourceMode('camera')}
                className={cn(
                  "p-4 rounded-2xl text-left transition-colors cursor-pointer space-y-1 border",
                  sourceMode === 'camera'
                    ? "bg-[#F5F1FC] border-[#5B2E91]/40 text-[#1E1A2B]"
                    : "bg-[#FAF8FD] border-[#F0ECF7] text-[#6B637D] hover:border-[#D7CCE9]"
                )}
              >
                <div className="flex items-center gap-2">
                  <Video size={15} className={cn("shrink-0", sourceMode === 'camera' ? "text-[#5B2E91]" : "")} />
                  <span className="text-xs font-semibold">Camera Message</span>
                </div>
                <p className="text-[11px] text-[#7E7691]">Webcam &amp; microphone</p>
              </button>
            </div>

            <button
              type="button"
              onClick={startRecording}
              className="w-full sm:w-auto sm:min-w-[220px] py-3 px-6 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Video size={14} className="shrink-0" />
              <span>Start Recording Clip</span>
            </button>
          </div>
        )}

        {/* Active Recording */}
        {isRecording && (
          <div className="p-6 bg-[#F5F1FC] border border-[#EAE2F8] rounded-2xl text-center space-y-4">
            <div className="flex items-center justify-center gap-2.5">
              <span className={cn("text-xs font-medium", isPaused ? "text-amber-700" : "text-rose-600")}>
                {isPaused ? 'Paused' : 'Recording'}
              </span>
              <span className="text-[#D4C5EE]">·</span>
              <span className="text-base font-mono font-medium text-[#1E1A2B] tabular-nums">
                {formatTime(recordingSeconds)}
              </span>
            </div>

            <p className="text-xs text-[#6B637D]">
              Capturing {sourceMode === 'screen' ? 'screen' : 'camera'} feed
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isPaused ? (
                <button
                  type="button"
                  onClick={resumeRecording}
                  className="px-4 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play size={13} className="shrink-0" />
                  <span>Resume</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={pauseRecording}
                  className="px-4 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Pause size={13} className="shrink-0" />
                  <span>Pause</span>
                </button>
              )}

              <button
                type="button"
                onClick={stopRecording}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Square size={13} className="shrink-0" />
                <span>Finish Recording</span>
              </button>
            </div>
          </div>
        )}

        {/* Review Recorded Clip */}
        {recordedUrl && !isRecording && (
          <div className="space-y-4">
            <div className="rounded-2xl overflow-hidden bg-[#1B1626] aspect-video max-h-72 flex items-center justify-center">
              <video
                ref={videoPreviewRef}
                src={recordedUrl}
                controls
                className="w-full h-full object-contain"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={clipTitle}
                onChange={(e) => setClipTitle(e.target.value)}
                className="flex-1 py-2.5 px-3.5 bg-[#FAF8FD] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50"
              />
              <span className="text-xs font-mono text-[#7E7691] shrink-0">
                {formatTime(recordingSeconds)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (recordedUrl) URL.revokeObjectURL(recordedUrl);
                  setRecordedUrl(null);
                  setRecordedBlob(null);
                }}
                className="px-3.5 py-2 bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#ECE8F4] text-[#524B63] text-xs font-medium rounded-full flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw size={13} className="shrink-0" />
                <span>Record New</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveToClips}
                  disabled={isSaving}
                  className="px-4 py-2 bg-[#EFEAF9] hover:bg-[#E5DDF5] text-[#5B2E91] text-xs font-medium rounded-full flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Save size={13} className="shrink-0" />
                  <span>{isSaving ? 'Saving...' : 'Save Clip'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Download size={13} className="shrink-0" />
                  <span>Download</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Saved Clips Library */}
      <div className="space-y-3">
        <h4 className="font-serif text-base font-medium text-[#1E1A2B]">
          Saved Clips ({savedClips.length})
        </h4>
        {savedClips.length === 0 ? (
          <div className="bg-[#FAF8FD] border border-[#F0ECF7] rounded-2xl px-4 py-5 text-xs text-[#7E7691]">
            Saved clips will appear in your library here.
          </div>
        ) : (
          <div className="space-y-2">
            {savedClips.map(clip => (
              <div key={clip.id} className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white border border-[#ECE8F4]">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium text-[#1E1A2B] truncate">{clip.title}</p>
                  <p className="text-[11px] text-[#7E7691]">
                    {clip.type === 'screen' ? 'Screen Recording' : 'Camera Message'} · {formatTime(clip.durationSeconds || 0)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteSavedClip(clip.id)}
                  className="p-1.5 text-[#988FA9] hover:text-rose-700 hover:bg-rose-50 rounded-full transition-colors cursor-pointer shrink-0"
                  title="Delete clip record"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
