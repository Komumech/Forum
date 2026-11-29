import type { Track, TrackProcessor, VideoProcessorOptions } from 'livekit-client';
import type { AIVideoEnhanceOptions } from './mediaEnhancer';

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Real-time GPU bilateral luminance/chroma denoiser + shadow-safe backlight recovery + anti-noise edge clarity.
// Smooths webcam sensor grain ("dots") before WebRTC encoding so video stays crisp for remote viewers & recordings.
const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_denoise;        // 0.0 - 1.0
uniform float u_brightness;     // ~0.9 - 1.25
uniform float u_contrast;       // ~0.95 - 1.15
uniform float u_saturation;     // ~0.9 - 1.2
uniform float u_warmth;         // -0.15 to +0.15
uniform float u_shadowLift;     // 0.0 - 0.35
uniform float u_highlightRoll;  // 0.0 - 0.25
uniform float u_sharpness;      // 0.0 - 0.35

in vec2 v_uv;
out vec4 fragColor;

float getLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 center = texture(u_tex, v_uv).rgb;
  float centerLum = getLuma(center);

  // Edge-preserving 9-tap bilateral filter (3x3 + wider 2px cross for chroma grain)
  vec3 accum = center * 1.35;
  float weightSum = 1.35;

  // Higher sigma in flat/dark areas removes colored sensor dots without smearing hair/eyes
  float lumaSigma = mix(0.065, 0.145, u_denoise) + (1.0 - centerLum) * 0.04;
  float invSigmaSq = 1.0 / max(0.0004, 2.0 * lumaSigma * lumaSigma);

  vec2 offsets[12];
  offsets[0]  = vec2(-1.0,  0.0);
  offsets[1]  = vec2( 1.0,  0.0);
  offsets[2]  = vec2( 0.0, -1.0);
  offsets[3]  = vec2( 0.0,  1.0);
  offsets[4]  = vec2(-1.0, -1.0);
  offsets[5]  = vec2( 1.0, -1.0);
  offsets[6]  = vec2(-1.0,  1.0);
  offsets[7]  = vec2( 1.0,  1.0);
  offsets[8]  = vec2(-2.2,  0.0);
  offsets[9]  = vec2( 2.2,  0.0);
  offsets[10] = vec2( 0.0, -2.2);
  offsets[11] = vec2( 0.0,  2.2);

  vec3 meanLocal = vec3(0.0);
  float spatialWeights[12];
  spatialWeights[0]  = 0.90;
  spatialWeights[1]  = 0.90;
  spatialWeights[2]  = 0.90;
  spatialWeights[3]  = 0.90;
  spatialWeights[4]  = 0.65;
  spatialWeights[5]  = 0.65;
  spatialWeights[6]  = 0.65;
  spatialWeights[7]  = 0.65;
  spatialWeights[8]  = 0.42;
  spatialWeights[9]  = 0.42;
  spatialWeights[10] = 0.42;
  spatialWeights[11] = 0.42;

  for (int i = 0; i < 12; i++) {
    vec3 s = texture(u_tex, clamp(v_uv + offsets[i] * u_texel, vec2(0.0), vec2(1.0))).rgb;
    if (i < 4) meanLocal += s * 0.25;
    float dLum = getLuma(s) - centerLum;
    // Strong chroma similarity preservation weighted primarily by luma edge so colored grain dots dissolve cleanly
    float dCol = length(s - center);
    float rangeW = exp(-(dLum * dLum) * invSigmaSq - (dCol * dCol) * (invSigmaSq * 0.35));
    float w = spatialWeights[i] * rangeW * max(0.05, u_denoise);
    accum += s * w;
    weightSum += w;
  }

  vec3 denoised = accum / weightSum;

  // Noise-gated subtle unsharp detail (only sharpens true edges, never sensor noise!)
  float lumD = getLuma(denoised);
  float lumAvg = getLuma(meanLocal);
  float detail = lumD - lumAvg;
  float edgeGate = smoothstep(0.018, 0.065, abs(detail));
  denoised = clamp(denoised + vec3(detail * u_sharpness * edgeGate), 0.0, 1.0);

  // Backlit shadow recovery & smooth highlight rolloff (runs AFTER denoising so shadows stay clean!)
  float l = getLuma(denoised);
  if (u_shadowLift > 0.001) {
    float shadowMask = pow(clamp(1.0 - l, 0.0, 1.0), 1.85);
    // Gentle logarithmic-like lift in dark facial shadows without blowing out black point
    float blackFloorMask = smoothstep(0.015, 0.09, l);
    float lift = u_shadowLift * shadowMask * blackFloorMask;
    denoised = clamp(denoised * (1.0 + lift * 1.45) + vec3(lift * 0.16), 0.0, 1.0);
  }

  if (u_highlightRoll > 0.001) {
    float hlMask = smoothstep(0.68, 1.0, l);
    denoised = mix(denoised, denoised * (1.0 - u_highlightRoll * 0.22), hlMask);
  }

  // Natural brightness / contrast S-curve
  vec3 graded = (denoised - 0.5) * u_contrast + 0.5;
  graded *= u_brightness;

  // Color temperature shift (warm/cool white balance)
  graded.r += u_warmth * 0.12;
  graded.b -= u_warmth * 0.12;

  // Perceptual saturation preservation
  float gradedLum = getLuma(clamp(graded, 0.0, 1.0));
  graded = mix(vec3(gradedLum), graded, u_saturation);

  fragColor = vec4(clamp(graded, 0.0, 1.0), 1.0);
}
`;

export interface StudioVideoPipelineConfig {
  enhanceOptions: AIVideoEnhanceOptions;
  denoiseEnabled: boolean;
}

export class ForumStudioVideoProcessor
  implements TrackProcessor<Track.Kind.Video, VideoProcessorOptions>
{
  name = 'forum-studio-video';
  processedTrack?: MediaStreamTrack;

  private options: AIVideoEnhanceOptions;
  private denoiseEnabled: boolean;

  private sourceVideo: HTMLVideoElement | null = null;
  private ownsSourceVideo = false;
  private outputCanvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private uniformLocs: Record<string, WebGLUniformLocation | null> = {};

  private probeCanvas: HTMLCanvasElement | null = null;
  private probeCtx: CanvasRenderingContext2D | null = null;
  private lastProbeAt = 0;
  private adaptiveShadowLift = 0.08;
  private adaptiveHighlightRoll = 0.04;
  private adaptiveBrightness = 1.02;
  private adaptiveWarmth = 0.0;

  private frameWorker: Worker | null = null;
  private frameWorkerUrl: string | null = null;
  private fallbackInterval: ReturnType<typeof setInterval> | null = null;
  private rvfcHandle: number | null = null;
  private isDestroyed = false;
  private lastRenderedVideoTime = -1;
  private lastRenderPerfMs = 0;

  constructor(initialOptions: AIVideoEnhanceOptions, denoiseEnabled = true) {
    this.options = initialOptions;
    this.denoiseEnabled = denoiseEnabled;
  }

  setEnhanceOptions(next: AIVideoEnhanceOptions, denoiseEnabled = this.denoiseEnabled) {
    this.options = next;
    this.denoiseEnabled = denoiseEnabled;
  }

  private initWebGL2(canvas: HTMLCanvasElement): boolean {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      desynchronized: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) return false;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('[ForumStudioVideo] Shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    if (!prog) return false;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[ForumStudioVideo] Program link error:', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return false;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) return false;

    // Interleaved quad (x, y, u, v) with Y-flipped texture UV for upright canvas orientation
    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    const uvLoc = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

    const tex = gl.createTexture();
    if (!tex) return false;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.gl = gl;
    this.program = prog;
    this.vao = vao;
    this.vbo = vbo;
    this.texture = tex;
    this.uniformLocs = {
      u_tex: gl.getUniformLocation(prog, 'u_tex'),
      u_texel: gl.getUniformLocation(prog, 'u_texel'),
      u_denoise: gl.getUniformLocation(prog, 'u_denoise'),
      u_brightness: gl.getUniformLocation(prog, 'u_brightness'),
      u_contrast: gl.getUniformLocation(prog, 'u_contrast'),
      u_saturation: gl.getUniformLocation(prog, 'u_saturation'),
      u_warmth: gl.getUniformLocation(prog, 'u_warmth'),
      u_shadowLift: gl.getUniformLocation(prog, 'u_shadowLift'),
      u_highlightRoll: gl.getUniformLocation(prog, 'u_highlightRoll'),
      u_sharpness: gl.getUniformLocation(prog, 'u_sharpness'),
    };
    return true;
  }

  private sampleLightingMetrics(video: HTMLVideoElement) {
    const now = performance.now();
    if (now - this.lastProbeAt < 450) return;
    this.lastProbeAt = now;

    if (!this.probeCanvas) {
      this.probeCanvas = document.createElement('canvas');
      this.probeCanvas.width = 24;
      this.probeCanvas.height = 18;
      this.probeCtx = this.probeCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.probeCtx || !this.probeCanvas) return;

    try {
      this.probeCtx.drawImage(video, 0, 0, 24, 18);
      const data = this.probeCtx.getImageData(0, 0, 24, 18).data;
      let totalLuma = 0;
      let centerLuma = 0;
      let centerCount = 0;
      let totalR = 0;
      let totalB = 0;
      const count = 24 * 18;

      for (let y = 0; y < 18; y++) {
        for (let x = 0; x < 24; x++) {
          const i = (y * 24 + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          totalLuma += lum;
          totalR += r;
          totalB += b;
          if (x >= 6 && x <= 17 && y >= 3 && y <= 14) {
            centerLuma += lum;
            centerCount++;
          }
        }
      }

      const avgLum = totalLuma / count;
      const avgCenter = centerCount > 0 ? centerLuma / centerCount : avgLum;
      const avgR = totalR / count;
      const avgB = totalB / count;

      let targetShadow = 0.05;
      let targetHighlight = 0.03;
      let targetBright = 1.01;
      let targetWarmth = 0.0;

      // Backlit (bright wall behind darker subject, just like typical indoor webcams)
      if (avgLum > avgCenter + 16 && avgCenter < 128) {
        targetShadow = Math.min(0.32, 0.14 + (128 - avgCenter) / 260);
        targetHighlight = 0.16;
        targetBright = 1.04;
      } else if (avgCenter < 105) {
        // Low-light environment
        targetShadow = Math.min(0.28, 0.10 + (105 - avgCenter) / 260);
        targetBright = Math.min(1.12, 1.03 + (105 - avgCenter) / 480);
      } else if (avgLum > 205) {
        targetHighlight = 0.18;
        targetBright = 0.97;
      }

      if (avgB > avgR * 1.18) {
        targetWarmth = 0.04;
      } else if (avgR > avgB * 1.28) {
        targetWarmth = -0.03;
      }

      // Exponential smoothing so exposure never pumps or flickers
      this.adaptiveShadowLift = this.adaptiveShadowLift * 0.72 + targetShadow * 0.28;
      this.adaptiveHighlightRoll = this.adaptiveHighlightRoll * 0.72 + targetHighlight * 0.28;
      this.adaptiveBrightness = this.adaptiveBrightness * 0.72 + targetBright * 0.28;
      this.adaptiveWarmth = this.adaptiveWarmth * 0.72 + targetWarmth * 0.28;
    } catch {}
  }

  private resolveShaderUniforms() {
    const preset = this.options?.preset || 'auto';
    const baseDenoise = this.denoiseEnabled ? 0.68 : 0.0;

    if (preset === 'off') {
      return {
        denoise: this.denoiseEnabled ? 0.42 : 0.0,
        brightness: 1.0,
        contrast: 1.0,
        saturation: 1.0,
        warmth: 0.0,
        shadowLift: 0.0,
        highlightRoll: 0.0,
        sharpness: this.denoiseEnabled ? 0.12 : 0.0,
      };
    }

    if (preset === 'auto') {
      return {
        denoise: Math.max(baseDenoise, 0.72),
        brightness: this.adaptiveBrightness,
        contrast: 1.04,
        saturation: 1.04,
        warmth: this.adaptiveWarmth,
        shadowLift: this.adaptiveShadowLift,
        highlightRoll: this.adaptiveHighlightRoll,
        sharpness: 0.18,
      };
    }

    if (preset === 'studio') {
      return {
        denoise: Math.max(baseDenoise, 0.70),
        brightness: 1.06,
        contrast: 1.05,
        saturation: 1.05,
        warmth: 0.02,
        shadowLift: Math.max(0.14, this.adaptiveShadowLift),
        highlightRoll: 0.10,
        sharpness: 0.20,
      };
    }

    if (preset === 'lowlight') {
      return {
        denoise: Math.max(baseDenoise, 0.85),
        brightness: 1.12,
        contrast: 1.04,
        saturation: 1.04,
        warmth: 0.02,
        shadowLift: 0.28,
        highlightRoll: 0.08,
        sharpness: 0.16,
      };
    }

    if (preset === 'smooth') {
      return {
        denoise: 0.92,
        brightness: 1.04,
        contrast: 1.02,
        saturation: 1.05,
        warmth: 0.03,
        shadowLift: 0.12,
        highlightRoll: 0.06,
        sharpness: 0.08,
      };
    }

    if (preset === 'sharp') {
      return {
        denoise: Math.max(baseDenoise, 0.62),
        brightness: 1.03,
        contrast: 1.07,
        saturation: 1.04,
        warmth: 0.0,
        shadowLift: 0.08,
        highlightRoll: 0.05,
        sharpness: 0.30,
      };
    }

    // warm
    return {
      denoise: Math.max(baseDenoise, 0.68),
      brightness: 1.05,
      contrast: 1.03,
      saturation: 1.08,
      warmth: 0.08,
      shadowLift: 0.10,
      highlightRoll: 0.06,
      sharpness: 0.16,
    };
  }

  private renderFrame = () => {
    if (this.isDestroyed || !this.sourceVideo || !this.outputCanvas) return;
    const video = this.sourceVideo;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return;

    const isMobileDevice =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

    // Avoid redundant GPU uploads if the camera frame hasn't advanced, and cap mobile frame pacing at ~24fps
    const nowPerf = performance.now();
    if (isMobileDevice && nowPerf - this.lastRenderPerfMs < 40) {
      return;
    }
    if (video.currentTime === this.lastRenderedVideoTime && nowPerf - this.lastRenderPerfMs < 95) {
      return;
    }
    this.lastRenderedVideoTime = video.currentTime;
    this.lastRenderPerfMs = nowPerf;

    // Even dimensions for hardware H.264 encoders; cap mobile shader resolution to 640px max side
    let rawW = video.videoWidth;
    let rawH = video.videoHeight;
    if (isMobileDevice && Math.max(rawW, rawH) > 640) {
      const scale = 640 / Math.max(rawW, rawH);
      rawW = Math.round(rawW * scale);
      rawH = Math.round(rawH * scale);
    }
    const targetW = Math.max(2, rawW & ~1);
    const targetH = Math.max(2, rawH & ~1);

    if (this.outputCanvas.width !== targetW || this.outputCanvas.height !== targetH) {
      this.outputCanvas.width = targetW;
      this.outputCanvas.height = targetH;
    }

    if (!this.gl || !this.program || !this.texture || !this.vao) return;
    const gl = this.gl;

    if (this.options?.preset === 'auto' || this.options?.preset === 'studio') {
      this.sampleLightingMetrics(video);
    }

    const u = this.resolveShaderUniforms();

    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch {
      return;
    }

    gl.uniform1i(this.uniformLocs.u_tex, 0);
    gl.uniform2f(this.uniformLocs.u_texel, 1 / targetW, 1 / targetH);
    gl.uniform1f(this.uniformLocs.u_denoise, u.denoise);
    gl.uniform1f(this.uniformLocs.u_brightness, u.brightness);
    gl.uniform1f(this.uniformLocs.u_contrast, u.contrast);
    gl.uniform1f(this.uniformLocs.u_saturation, u.saturation);
    gl.uniform1f(this.uniformLocs.u_warmth, u.warmth);
    gl.uniform1f(this.uniformLocs.u_shadowLift, u.shadowLift);
    gl.uniform1f(this.uniformLocs.u_highlightRoll, u.highlightRoll);
    gl.uniform1f(this.uniformLocs.u_sharpness, u.sharpness);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  async init(opts: VideoProcessorOptions): Promise<void> {
    await this.destroy();
    this.isDestroyed = false;

    const isMobileDevice =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const settings = opts.track.getSettings?.() || {};
    let rawW = settings.width || (isMobileDevice ? 640 : 1280);
    let rawH = settings.height || (isMobileDevice ? 480 : 720);
    if (isMobileDevice && Math.max(rawW, rawH) > 640) {
      const scale = 640 / Math.max(rawW, rawH);
      rawW = Math.round(rawW * scale);
      rawH = Math.round(rawH * scale);
    }
    const initW = Math.max(2, rawW & ~1);
    const initH = Math.max(2, rawH & ~1);

    const canvas = document.createElement('canvas');
    canvas.width = initW;
    canvas.height = initH;
    this.outputCanvas = canvas;

    if (!this.initWebGL2(canvas)) {
      throw new Error('WebGL2 video processing is unavailable in this browser');
    }

    // Create dedicated source video bound directly to opts.track so frames are available immediately
    // regardless of LiveKit's internal element attachment order
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = new MediaStream([opts.track]);
    this.sourceVideo = video;
    this.ownsSourceVideo = true;

    void video.play().catch(() => {});

    const onVideoReady = () => {
      this.renderFrame();
    };
    video.addEventListener('loadeddata', onVideoReady);
    video.addEventListener('playing', onVideoReady);

    const fps = isMobileDevice
      ? Math.max(15, Math.min(24, Math.round(settings.frameRate || 24)))
      : Math.max(24, Math.min(60, Math.round(settings.frameRate || 30)));
    const outStream = canvas.captureStream(fps);
    const outTrack = outStream.getVideoTracks()[0];
    if (!outTrack) {
      throw new Error('Could not capture processed video stream');
    }
    this.processedTrack = outTrack;

    // Prefer requestVideoFrameCallback for exact camera-synced zero-jitter pacing
    const anyVideo = video as any;
    const hasRvfc = typeof anyVideo.requestVideoFrameCallback === 'function';
    if (hasRvfc) {
      const tickRvfc = () => {
        if (this.isDestroyed) return;
        this.renderFrame();
        this.rvfcHandle = anyVideo.requestVideoFrameCallback(tickRvfc);
      };
      this.rvfcHandle = anyVideo.requestVideoFrameCallback(tickRvfc);
    }

    // Only spawn background timer worker if rVFC is unavailable (avoids redundant double scheduling)
    if (!hasRvfc) {
      const intervalMs = Math.max(20, Math.round(1000 / fps));
      try {
        const workerBlob = new Blob([`setInterval(() => postMessage(1), ${intervalMs});`], {
          type: 'application/javascript',
        });
        const workerUrl = URL.createObjectURL(workerBlob);
        const worker = new Worker(workerUrl);
        worker.onmessage = this.renderFrame;
        this.frameWorker = worker;
        this.frameWorkerUrl = workerUrl;
      } catch {
        this.fallbackInterval = setInterval(this.renderFrame, intervalMs);
      }
    }
  }

  async restart(opts: VideoProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    this.isDestroyed = true;

    if (this.rvfcHandle !== null && this.sourceVideo) {
      try {
        (this.sourceVideo as any).cancelVideoFrameCallback?.(this.rvfcHandle);
      } catch {}
      this.rvfcHandle = null;
    }

    if (this.frameWorker) {
      this.frameWorker.terminate();
      this.frameWorker = null;
    }
    if (this.frameWorkerUrl) {
      URL.revokeObjectURL(this.frameWorkerUrl);
      this.frameWorkerUrl = null;
    }
    if (this.fallbackInterval) {
      clearInterval(this.fallbackInterval);
      this.fallbackInterval = null;
    }

    if (this.sourceVideo && this.ownsSourceVideo) {
      try {
        this.sourceVideo.srcObject = null;
        this.sourceVideo.remove();
      } catch {}
    }
    this.sourceVideo = null;
    this.ownsSourceVideo = false;

    if (this.gl) {
      try {
        if (this.texture) this.gl.deleteTexture(this.texture);
        if (this.vbo) this.gl.deleteBuffer(this.vbo);
        if (this.vao) this.gl.deleteVertexArray(this.vao);
        if (this.program) this.gl.deleteProgram(this.program);
      } catch {}
    }
    this.gl = null;
    this.program = null;
    this.texture = null;
    this.vao = null;
    this.vbo = null;
    this.uniformLocs = {};
    this.outputCanvas = null;
    this.probeCanvas = null;
    this.probeCtx = null;

    if (this.processedTrack) {
      try {
        this.processedTrack.stop();
      } catch {}
      this.processedTrack = undefined;
    }
  }
}
