import React, { useState, useEffect, useRef } from 'react';

export type AIVideoPreset = 'auto' | 'studio' | 'lowlight' | 'smooth' | 'sharp' | 'warm' | 'off';

export interface AIVideoEnhanceOptions {
  preset: AIVideoPreset;
  brightness: number; // 80 - 140 (default 100)
  contrast: number;   // 80 - 140 (default 100)
  saturation: number; // 80 - 140 (default 100)
  warmth: number;     // -20 to +20 (default 0)
  sharpness: boolean;
  autoFraming: boolean;
}

export interface AIAutoAnalysisState {
  isAnalyzing: boolean;
  condition: 'optimal' | 'lowlight' | 'backlit' | 'warm_cast' | 'cool_cast' | 'overexposed';
  diagnosis: string;
  dynamicBrightness: number;
  dynamicContrast: number;
  dynamicSaturation: number;
  dynamicWarmth: number;
  dynamicShadowLift: number;
  lastAnalyzedAt: number;
}

export const DEFAULT_AI_VIDEO_ENHANCE: AIVideoEnhanceOptions = {
  preset: 'auto',
  brightness: 102,
  contrast: 103,
  saturation: 104,
  warmth: 0,
  sharpness: false,
  autoFraming: false,
};

export const AI_PRESET_CONFIGS: Record<AIVideoPreset, { label: string; desc: string; config: Partial<AIVideoEnhanceOptions> }> = {
  auto: {
    label: 'Auto (AI Dynamic)',
    desc: 'Pre-encode GPU noise reduction & automatic backlit lighting balance',
    config: { preset: 'auto', brightness: 102, contrast: 103, saturation: 104, warmth: 0, sharpness: false, autoFraming: false }
  },
  studio: {
    label: 'Studio lighting',
    desc: 'Denoised shadows, lifted midtones and crisp portrait clarity',
    config: { preset: 'studio', brightness: 106, contrast: 105, saturation: 105, warmth: 1, sharpness: false, autoFraming: false }
  },
  lowlight: {
    label: 'Low-light boost',
    desc: 'Clean shadow brightening with strong chroma noise suppression',
    config: { preset: 'lowlight', brightness: 112, contrast: 104, saturation: 104, warmth: 1, sharpness: false, autoFraming: false }
  },
  smooth: {
    label: 'Skin smoothing',
    desc: 'Silky portrait denoising while keeping eyes and hair sharp',
    config: { preset: 'smooth', brightness: 104, contrast: 102, saturation: 105, warmth: 2, sharpness: false, autoFraming: false }
  },
  sharp: {
    label: 'Edge sharpness',
    desc: 'Noise-gated edge definition and clean contrast',
    config: { preset: 'sharp', brightness: 103, contrast: 107, saturation: 104, warmth: 0, sharpness: true, autoFraming: false }
  },
  warm: {
    label: 'Warm daylight',
    desc: 'Golden-hour complexion with subtle noise cleanup',
    config: { preset: 'warm', brightness: 105, contrast: 103, saturation: 108, warmth: 5, sharpness: false, autoFraming: false }
  },
  off: {
    label: 'Off',
    desc: 'Minimal sensor-dot cleanup with neutral exposure',
    config: { preset: 'off', brightness: 100, contrast: 100, saturation: 100, warmth: 0, sharpness: false, autoFraming: false }
  }
};

/**
 * Computes high-performance CSS filter string for live video processing.
 * Returns 'none' when pre-encode WebGL2 processing is already handling enhancement cleanly.
 */
export function getAIVideoFilterStyle(
  options?: AIVideoEnhanceOptions | null,
  autoMetrics?: Partial<AIAutoAnalysisState> | null,
  preEncodeActive = false
): string {
  if (preEncodeActive || !options || options.preset === 'off') return 'none';

  if (options.preset === 'auto') {
    const b = (autoMetrics?.dynamicBrightness || options.brightness || 106) / 100;
    const c = (autoMetrics?.dynamicContrast || options.contrast || 103) / 100;
    const s = (autoMetrics?.dynamicSaturation || options.saturation || 104) / 100;
    const warmth = autoMetrics?.dynamicWarmth ?? options.warmth ?? 1;
    const sepia = warmth > 0 ? (warmth * 0.4) / 100 : 0;
    const hueRotate = warmth < 0 ? `${warmth * 0.6}deg` : '0deg';

    const filterParts = [
      `brightness(${b.toFixed(2)})`,
      `contrast(${c.toFixed(2)})`,
      `saturate(${s.toFixed(2)})`,
    ];

    if (sepia > 0) filterParts.push(`sepia(${sepia.toFixed(3)})`);
    if (hueRotate !== '0deg') filterParts.push(`hue-rotate(${hueRotate})`);

    return filterParts.join(' ');
  }

  switch (options.preset) {
    case 'smooth':
      return `brightness(1.06) contrast(1.02) saturate(1.05) sepia(0.03)`;

    case 'studio':
      return `brightness(1.08) contrast(1.05) saturate(1.05)`;

    case 'lowlight':
      return `brightness(1.18) contrast(1.04) saturate(1.04) sepia(0.02)`;

    case 'sharp':
      return `brightness(1.04) contrast(1.08) saturate(1.04)`;

    case 'warm':
      return `brightness(1.06) contrast(1.03) saturate(1.10) sepia(0.08) hue-rotate(-3deg)`;

    default:
      const b = (options.brightness || 100) / 100;
      const c = (options.contrast || 100) / 100;
      const s = (options.saturation || 100) / 100;
      const sepia = options.warmth > 0 ? (options.warmth * 0.4) / 100 : 0;
      return `brightness(${b}) contrast(${c}) saturate(${s}) sepia(${sepia})`;
  }
}

/**
 * Real-time AI Video Auto-Enhancement Hook
 * Constantly samples video frames, computes lighting & color distributions,
 * runs adaptive auto-tuning, and calls Gemini AI vision endpoint for deep scene calibration.
 */
export function useAIVideoAutoEnhancer(
  trackRefOrMediaStream: any,
  options?: AIVideoEnhanceOptions
): {
  filterStyle: string;
  autoState: AIAutoAnalysisState;
} {
  const [autoState, setAutoState] = useState<AIAutoAnalysisState>({
    isAnalyzing: false,
    condition: 'optimal',
    diagnosis: 'AI Auto-Tuning initialized: continuously calibrating exposure and skin tones.',
    dynamicBrightness: 125,
    dynamicContrast: 110,
    dynamicSaturation: 112,
    dynamicWarmth: 2,
    dynamicShadowLift: 8,
    lastAnalyzedAt: Date.now(),
  });

  const lastGeminiCallRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const trackId =
    trackRefOrMediaStream?.publication?.track?.mediaStreamTrack?.id ||
    trackRefOrMediaStream?.mediaStreamTrack?.id ||
    trackRefOrMediaStream?.id ||
    null;

  const trackIdRef = useRef<string | null>(trackId);
  trackIdRef.current = trackId;

  useEffect(() => {
    if (!options || options.preset !== 'auto') return;

    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
      canvasRef.current.width = 64;
      canvasRef.current.height = 48;
    }

    const interval = setInterval(() => {
      try {
        let videoEl: HTMLVideoElement | null = null;
        const videos = document.querySelectorAll('video');
        const currentTrackId = trackIdRef.current;

        if (currentTrackId) {
          for (let i = 0; i < videos.length; i++) {
            const v = videos[i];
            if (v.srcObject && (v.srcObject as MediaStream).getTracks().some(t => t.id === currentTrackId)) {
              videoEl = v;
              break;
            }
          }
        }

        if (!videoEl) {
          for (let i = 0; i < videos.length; i++) {
            const v = videos[i];
            if (v.readyState >= 2 && v.videoWidth > 0 && !v.paused) {
              videoEl = v;
              break;
            }
          }
        }

        if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
          return;
        }

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imgData.data;

        let totalLuma = 0;
        let centerLuma = 0;
        let centerCount = 0;
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        const pixelCount = canvas.width * canvas.height;

        const minX = Math.floor(canvas.width * 0.25);
        const maxX = Math.floor(canvas.width * 0.75);
        const minY = Math.floor(canvas.height * 0.2);
        const maxY = Math.floor(canvas.height * 0.8);

        for (let y = 0; y < canvas.height; y++) {
          for (let x = 0; x < canvas.width; x++) {
            const idx = (y * canvas.width + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;

            totalLuma += luma;
            totalR += r;
            totalG += g;
            totalB += b;

            if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
              centerLuma += luma;
              centerCount++;
            }
          }
        }

        const avgLuma = totalLuma / pixelCount;
        const avgCenterLuma = centerCount > 0 ? centerLuma / centerCount : avgLuma;
        const avgR = totalR / pixelCount;
        const avgG = totalG / pixelCount;
        const avgB = totalB / pixelCount;

        let condition: AIAutoAnalysisState['condition'] = 'optimal';
        let targetBrightness = 104;
        let targetContrast = 102;
        let targetSaturation = 103;
        let targetWarmth = 1;
        let targetShadowLift = 0;
        let diagnosis = 'Balanced lighting & clean color calibration active.';

        if (avgLuma > avgCenterLuma + 20 && avgCenterLuma < 120) {
          condition = 'backlit';
          targetBrightness = Math.min(116, Math.round(108 + (120 - avgCenterLuma) * 0.2));
          targetContrast = 104;
          targetShadowLift = 8;
          targetSaturation = 104;
          diagnosis = 'Backlit subject detected: gently lifting face midtones.';
        } else if (avgLuma < 105) {
          condition = 'lowlight';
          targetBrightness = Math.min(118, Math.round(108 + (105 - avgLuma) * 0.2));
          targetContrast = 104;
          targetShadowLift = 10;
          targetSaturation = 105;
          diagnosis = 'Dim environment detected: gently lifting exposure without amplifying grain.';
        } else if (avgLuma > 220) {
          condition = 'overexposed';
          targetBrightness = 98;
          targetContrast = 102;
          targetShadowLift = 0;
          targetSaturation = 100;
          diagnosis = 'High ambient glare detected: softening highlight exposure.';
        } else if (avgR > avgB * 1.35 && avgR > avgG * 1.15) {
          condition = 'warm_cast';
          targetBrightness = 105;
          targetContrast = 103;
          targetSaturation = 102;
          targetWarmth = -3;
          diagnosis = 'Warm incandescent cast detected: balancing white point.';
        } else if (avgB > avgR * 1.25) {
          condition = 'cool_cast';
          targetBrightness = 106;
          targetContrast = 103;
          targetSaturation = 105;
          targetWarmth = 4;
          diagnosis = 'Cool monitor glow detected: adding subtle daylight warmth.';
        } else {
          condition = 'optimal';
          targetBrightness = 104;
          targetContrast = 102;
          targetSaturation = 104;
          targetWarmth = 1;
          targetShadowLift = 0;
          diagnosis = 'Balanced lighting & clean color calibration active.';
        }

        setAutoState((prev) => {
          const nextBrightness = Math.round(prev.dynamicBrightness * 0.7 + targetBrightness * 0.3);
          const nextContrast = Math.round(prev.dynamicContrast * 0.7 + targetContrast * 0.3);
          const nextSaturation = Math.round(prev.dynamicSaturation * 0.7 + targetSaturation * 0.3);
          const nextWarmth = Math.round(prev.dynamicWarmth * 0.7 + targetWarmth * 0.3);
          const nextShadowLift = Math.round(prev.dynamicShadowLift * 0.7 + targetShadowLift * 0.3);

          if (
            prev.condition === condition &&
            prev.dynamicBrightness === nextBrightness &&
            prev.dynamicContrast === nextContrast &&
            prev.dynamicSaturation === nextSaturation &&
            prev.dynamicWarmth === nextWarmth &&
            prev.dynamicShadowLift === nextShadowLift
          ) {
            return prev;
          }

          return {
            ...prev,
            condition,
            diagnosis,
            dynamicBrightness: nextBrightness,
            dynamicContrast: nextContrast,
            dynamicSaturation: nextSaturation,
            dynamicWarmth: nextWarmth,
            dynamicShadowLift: nextShadowLift,
            lastAnalyzedAt: Date.now(),
          };
        });

        // Periodically run deep Gemini scene calibration (at most once every 90s, pausing when AI service cools down)
        const now = Date.now();
        if (now - lastGeminiCallRef.current >= 90_000) {
          lastGeminiCallRef.current = now;
          try {
            const snapCanvas = document.createElement('canvas');
            snapCanvas.width = 240;
            snapCanvas.height = 180;
            const snapCtx = snapCanvas.getContext('2d');
            if (snapCtx) {
              snapCtx.drawImage(videoEl, 0, 0, snapCanvas.width, snapCanvas.height);
              const imageBase64 = snapCanvas.toDataURL('image/jpeg', 0.65);
              void fetch('/api/ai/analyze-feed', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ imageBase64 }),
              })
                .then((r) => (r.ok ? r.json() : { status: 'paused', retryAfterMs: 300_000 }))
                .then((data) => {
                  if (data?.status === 'paused') {
                    const pauseMs = typeof data?.retryAfterMs === 'number' ? data.retryAfterMs : 300_000;
                    lastGeminiCallRef.current = Date.now() + Math.max(60_000, pauseMs - 90_000);
                    return;
                  }
                  const enh = data?.enhancements;
                  if (!enh || typeof enh !== 'object') return;
                  const condMap: Record<string, AIAutoAnalysisState['condition']> = {
                    normal: 'optimal',
                    lowlight: 'lowlight',
                    backlit: 'backlit',
                    warm_cast: 'warm_cast',
                    cool_cast: 'cool_cast',
                    overexposed: 'overexposed',
                  };
                  setAutoState((prev) => ({
                    ...prev,
                    isAnalyzing: false,
                    condition: condMap[String(enh.sceneCondition)] || prev.condition,
                    diagnosis: typeof enh.diagnosis === 'string' && enh.diagnosis ? enh.diagnosis : prev.diagnosis,
                    dynamicBrightness:
                      typeof enh.brightness === 'number'
                        ? Math.max(90, Math.min(145, Math.round(enh.brightness)))
                        : prev.dynamicBrightness,
                    dynamicContrast:
                      typeof enh.contrast === 'number'
                        ? Math.max(95, Math.min(130, Math.round(enh.contrast)))
                        : prev.dynamicContrast,
                    dynamicSaturation:
                      typeof enh.saturation === 'number'
                        ? Math.max(95, Math.min(130, Math.round(enh.saturation)))
                        : prev.dynamicSaturation,
                    dynamicWarmth:
                      typeof enh.warmth === 'number'
                        ? Math.max(-15, Math.min(15, Math.round(enh.warmth)))
                        : prev.dynamicWarmth,
                    dynamicShadowLift:
                      typeof enh.shadowLift === 'number'
                        ? Math.max(0, Math.min(35, Math.round(enh.shadowLift)))
                        : prev.dynamicShadowLift,
                    lastAnalyzedAt: Date.now(),
                  }));
                })
                .catch(() => {
                  lastGeminiCallRef.current = Date.now() + 210_000;
                });
            }
          } catch {}
        }
      } catch (err) {
        console.debug('[AI Auto-Enhance] Loop debug:', err);
      }
    }, 1800);

    return () => clearInterval(interval);
  }, [trackId, options?.preset]);

  const filterStyle = getAIVideoFilterStyle(options, autoState);

  return { filterStyle, autoState };
}

/**
 * Global SVG filter definition component that powers hardware-accelerated
 * skin smoothing, beauty softening, and edge sharpening filters.
 */
export const AIEnhancementFilterDefs: React.FC = () => {
  return (
    <svg 
      className="sr-only fixed pointer-events-none" 
      aria-hidden="true" 
      width="0" 
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
      <defs>
        {/* Genuine Skin Smoothing & Soft Glow Filter */}
        <filter id="ai-skin-smoothing-filter" x="-10%" y="-10%" width="120%" height="120%">
          {/* Extract high-frequency luminance to isolate skin texture */}
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="softBlur" />
          
          {/* Smooth color matrix for skin tone leveling */}
          <feColorMatrix
            in="softBlur"
            type="matrix"
            values="1.02 0 0 0 0.02
                    0 1.02 0 0 0.01
                    0 0 0.98 0 0.00
                    0 0 0 1 0"
            result="colorToned"
          />

          {/* Soft-light blend of the smooth blur over the original sharp details */}
          <feBlend in="SourceGraphic" in2="colorToned" mode="soft-light" result="blended" />
          
          {/* Final composite preserving crisp eye/mouth details while smoothing skin */}
          <feComposite in="blended" in2="SourceGraphic" operator="arithmetic" k1="0" k2="0.68" k3="0.42" k4="0" />
        </filter>

        {/* High-Definition Edge Clarity & Sharpness Filter */}
        <filter id="ai-sharpness-filter" x="-10%" y="-10%" width="120%" height="120%">
          <feConvolveMatrix
            order="3"
            preserveAlpha="true"
            kernelMatrix=" 0  -0.45  0
                          -0.45  2.8 -0.45
                            0  -0.45  0"
            result="sharpened"
          />
        </filter>
      </defs>
    </svg>
  );
};
