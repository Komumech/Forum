import { LocalVideoTrack, Track, TrackProcessor, VideoProcessorOptions } from 'livekit-client';
import { BackgroundBlur, VirtualBackground } from '@livekit/track-processors';
import { VIRTUAL_BG_ASSETS } from '../assets/covers';
import { ForumStudioVideoProcessor } from './videoProcessor';
import { AIVideoEnhanceOptions, DEFAULT_AI_VIDEO_ENHANCE } from './mediaEnhancer';

export type BackgroundMode = 'none' | 'blur' | 'image' | 'greenscreen' | 'color';

export interface BackgroundPreset {
  id: string;
  label: string;
  type: 'image' | 'color' | 'greenscreen';
  value: string; // URL or Hex
  previewColor?: string;
}

export const SOLID_STUDIO_COLORS: BackgroundPreset[] = [
  { id: 'chroma_green', label: 'Studio Green (Chroma Key)', type: 'greenscreen', value: '#00FF00', previewColor: '#00FF00' },
  { id: 'neon_green', label: 'Neon Screen', type: 'greenscreen', value: '#00E676', previewColor: '#00E676' },
  { id: 'studio_blue', label: 'Chroma Blue', type: 'greenscreen', value: '#0047FF', previewColor: '#0047FF' },
  { id: 'dark_studio', label: 'Dark Studio', type: 'color', value: '#121316', previewColor: '#121316' },
  { id: 'warm_studio', label: 'Warm Neutral', type: 'color', value: '#24201D', previewColor: '#24201D' },
  { id: 'cyber_indigo', label: 'Cyber Indigo', type: 'color', value: '#1E1B4B', previewColor: '#1E1B4B' },
  { id: 'clean_white', label: 'Radiant White', type: 'color', value: '#F8FAFC', previewColor: '#F8FAFC' },
];

export const VIRTUAL_BG_PRESETS: BackgroundPreset[] = VIRTUAL_BG_ASSETS.map((asset) => ({
  id: asset.id,
  label: asset.label,
  type: 'image',
  value: asset.url,
}));

/**
 * Chained pre-encode processor: runs WebGL2 denoise + shadow-safe tone correction FIRST,
 * then feeds the clean denoised frames into LiveKit's BackgroundBlur or VirtualBackground.
 */
class ChainedStudioBackgroundProcessor
  implements TrackProcessor<Track.Kind.Video, VideoProcessorOptions>
{
  name = 'forum-chained-studio-bg';
  processedTrack?: MediaStreamTrack;
  private studio: ForumStudioVideoProcessor;
  private bgProcessor: TrackProcessor<Track.Kind.Video, VideoProcessorOptions>;

  constructor(
    enhanceOptions: AIVideoEnhanceOptions,
    denoiseEnabled: boolean,
    bgProcessor: TrackProcessor<Track.Kind.Video, VideoProcessorOptions>
  ) {
    this.studio = new ForumStudioVideoProcessor(enhanceOptions, denoiseEnabled);
    this.bgProcessor = bgProcessor;
  }

  setEnhanceOptions(next: AIVideoEnhanceOptions, denoiseEnabled: boolean) {
    this.studio.setEnhanceOptions(next, denoiseEnabled);
  }

  async init(opts: VideoProcessorOptions): Promise<void> {
    await this.destroy();
    let stageTrack = opts.track;
    try {
      await this.studio.init(opts);
      if (this.studio.processedTrack) {
        stageTrack = this.studio.processedTrack;
      }
    } catch (err) {
      console.warn('[ChainedStudioBg] Studio stage skipped, falling back directly to BG:', err);
    }

    await this.bgProcessor.init({
      ...opts,
      track: stageTrack,
    });
    this.processedTrack = this.bgProcessor.processedTrack;
  }

  async restart(opts: VideoProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    try {
      await this.bgProcessor.destroy();
    } catch {}
    try {
      await this.studio.destroy();
    } catch {}
    this.processedTrack = undefined;
  }
}

export async function applyBackgroundEffect(
  videoTrack: LocalVideoTrack | null | undefined,
  mode: BackgroundMode,
  options?: {
    imageUrl?: string;
    colorHex?: string;
    blurRadius?: number;
    chromaKeyHex?: string;
    enhanceOptions?: AIVideoEnhanceOptions;
    denoiseEnabled?: boolean;
  }
): Promise<boolean> {
  if (!videoTrack || !videoTrack.mediaStreamTrack) {
    return false;
  }

  const enhanceOpts = options?.enhanceOptions || DEFAULT_AI_VIDEO_ENHANCE;
  const denoiseEnabled = options?.denoiseEnabled ?? true;

  try {
    const existing = videoTrack.getProcessor();

    // Fast path: if mode is 'none' and studio WebGL2 processor is already attached, update uniforms live with zero glitch
    if (mode === 'none') {
      if (existing instanceof ForumStudioVideoProcessor) {
        existing.setEnhanceOptions(enhanceOpts, denoiseEnabled);
        return true;
      }
      if (existing) {
        try {
          await videoTrack.stopProcessor();
        } catch {}
      }
      if (!denoiseEnabled && enhanceOpts.preset === 'off') {
        return true;
      }
      try {
        const studioProc = new ForumStudioVideoProcessor(enhanceOpts, denoiseEnabled);
        await videoTrack.setProcessor(studioProc, true);
        return true;
      } catch (err) {
        console.warn('[applyBackgroundEffect] WebGL2 studio processor unavailable:', err);
        return false;
      }
    }

    // Stop previous processor cleanly before switching BG mode
    if (existing) {
      try {
        await videoTrack.stopProcessor();
      } catch (stopErr) {
        console.warn('[applyBackgroundEffect] Error stopping previous processor:', stopErr);
      }
    }

    if (mode === 'blur') {
      const blurProc = BackgroundBlur(options?.blurRadius || 14) as unknown as TrackProcessor<
        Track.Kind.Video,
        VideoProcessorOptions
      >;
      try {
        const chained = new ChainedStudioBackgroundProcessor(enhanceOpts, denoiseEnabled, blurProc);
        await videoTrack.setProcessor(chained, true);
        return true;
      } catch (err) {
        console.warn('[applyBackgroundEffect] Chained blur fallback:', err);
        await videoTrack.setProcessor(blurProc, true);
        return true;
      }
    }

    if (mode === 'image' || mode === 'color' || mode === 'greenscreen') {
      const bgSource =
        mode === 'image'
          ? options?.imageUrl || VIRTUAL_BG_PRESETS[0].value
          : options?.colorHex || (mode === 'greenscreen' ? '#00FF00' : '#121316');

      let finalImageSource = bgSource;
      if (mode === 'color' || mode === 'greenscreen' || bgSource.startsWith('#')) {
        const colorCanvas = document.createElement('canvas');
        colorCanvas.width = 64;
        colorCanvas.height = 64;
        const ctx = colorCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = bgSource.startsWith('#') ? bgSource : '#00FF00';
          ctx.fillRect(0, 0, 64, 64);
          finalImageSource = colorCanvas.toDataURL('image/png');
        }
      }

      const vbProc = VirtualBackground(finalImageSource) as unknown as TrackProcessor<
        Track.Kind.Video,
        VideoProcessorOptions
      >;
      try {
        const chained = new ChainedStudioBackgroundProcessor(enhanceOpts, denoiseEnabled, vbProc);
        await videoTrack.setProcessor(chained, true);
        return true;
      } catch (err) {
        console.warn('[applyBackgroundEffect] Chained virtual BG fallback:', err);
        await videoTrack.setProcessor(vbProc, true);
        return true;
      }
    }

    return true;
  } catch (err) {
    console.error('[applyBackgroundEffect] Failed to apply video pipeline:', err);
    return false;
  }
}
