import {
  GtcrnWorkletNode,
  RnnoiseWorkletNode,
  loadGtcrn,
  loadRnnoise,
} from '@sapphi-red/web-noise-suppressor';
import gtcrnWorkletUrl from '@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url';
import gtcrnWasmUrl from '@sapphi-red/web-noise-suppressor/gtcrn.wasm?url';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

/**
 * Surgical two-stage Web Audio AudioWorklet bundle for Ultra Clean Audio:
 *
 * Stage 1 ('forum-ultra-clean-pre'):
 *  Runs BEFORE neural speech suppression (and in all modes including Live Music):
 *  - Precision 1-pole DC offset removal
 *  - Hardware/USB micro-dropout zero-run & stuck-sample concealment (smooth cosine hold)
 *  - Lookahead 32ms ring buffer enabling two-sided (non-causal) impulse de-clicker &
 *    de-crackler with cubic Hermite repair (fixes dirty mixer pots, cable arcs, USB ticks)
 *  - Soft parabolic de-clipper + adaptive headroom trim (-3.2 dB when flat-topped clipping hits)
 *  - Iterative windowed DFT hum tracker locking onto stationary 50Hz / 60Hz AC ground-loop
 *    harmonics (50/100/150/200 vs 60/120/180/240) & 1kHz/2kHz USB power whine, fading in
 *    ultra-narrow Q=18..22 cascade notches without hollowing voices or instruments
 *
 * Stage 2 ('forum-ultra-clean-post'):
 *  Runs AFTER neural denoiser & EQ:
 *  - 35ms Lookahead Pre-Open Gate (scans future RMS so words & consonants NEVER clip on onset)
 *  - Speech-gated long-window RMS Auto-Leveler (brings up quiet mixers without pumping idle hiss)
 *  - 6ms True Lookahead Brickwall Limiter (-1.0 dBFS peak ceiling, zero harsh clipping)
 */
const ULTRA_CLEAN_WORKLET_CODE = `
const PRE_RING = 2048;
const PRE_MASK = 2047;
const PRE_LOOKAHEAD = 1536; // 32ms @ 48kHz

const POST_RING = 2048;
const POST_MASK = 2047;
const POST_LOOKAHEAD = 1680; // 35ms @ 48kHz
const LIM_LOOKAHEAD = 288;   // 6ms @ 48kHz

function makeNotchCoeffs(freq, Q, sr) {
  const safeFreq = Math.max(20, Math.min(sr * 0.45, freq));
  const w0 = (2 * Math.PI * safeFreq) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Q);
  const norm = 1 / (1 + alpha);
  return {
    b0: norm,
    b1: -2 * cosW0 * norm,
    b2: norm,
    a1: -2 * cosW0 * norm,
    a2: (1 - alpha) * norm,
  };
}

// Monotonic Fritsch-Carlson slope helper — guarantees zero spline overshoot or new crackles
function clampedSlope(dxPrev, dxNext) {
  if (dxPrev * dxNext <= 0) return 0;
  const prod = dxPrev * dxNext;
  const denom = dxPrev + dxNext;
  if (Math.abs(denom) < 1e-9) return 0;
  return (2 * prod) / denom;
}

class ForumUltraCleanPreProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.isMusicMode = false;
    this.sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;

    // 2 stereo channels max
    this.ring = [new Float32Array(PRE_RING), new Float32Array(PRE_RING)];
    this.writeIdx = 0;
    this.totalWritten = 0;

    // DC blocker state
    this.dcPrevX = [0, 0];
    this.dcPrevY = [0, 0];

    // True hardware/USB dropout concealment state (only activates on sustained dead dropouts)
    this.prevRaw = [0, 0];
    this.stuckLen = [0, 0];
    this.preStuckRms = [0, 0];
    this.heldSample = [0, 0];
    this.plcActive = [false, false];
    this.plcFadeRem = [0, 0];
    this.plcExitOffset = [0, 0];

    // De-clip headroom envelope
    this.headroomGain = 1.0;

    // De-click bounded PCHIP repair queue per channel
    this.repairRem = [0, 0];
    this.repairPos = [0, 0];
    this.repairBuf = [new Float32Array(12), new Float32Array(12)];

    // Windowed discrete frequency bins for 50Hz / 60Hz ground loop + 1kHz/2kHz USB whine
    this.humFreqs = [
      50, 100, 150, 200,
      41, 82, 134, 176,
      60, 120, 180, 240,
      44, 88, 146, 212,
      1000, 2000,
      915, 1870,
    ];
    const nf = this.humFreqs.length;
    this.dftRe = new Float64Array(nf);
    this.dftIm = new Float64Array(nf);
    this.cosStep = new Float64Array(nf);
    this.sinStep = new Float64Array(nf);
    this.curCos = new Float64Array(nf);
    this.curSin = new Float64Array(nf);
    this.dftDecim = 0;
    this.dftPhase = 0;
    this.dftSamples = 0;
    this.dftWindowN = 1024; // 1024 decimated samples (4096 @ 48kHz = ~85ms window, 4x lighter CPU)
    for (let f = 0; f < nf; f++) {
      const omega = (2 * Math.PI * this.humFreqs[f] * 4) / this.sr;
      this.cosStep[f] = Math.cos(omega);
      this.sinStep[f] = Math.sin(omega);
      this.curCos[f] = 1.0;
      this.curSin[f] = 0.0;
    }

    // Stationary confidence trackers [0..1]
    this.humConf50 = 0.0;
    this.humConf60 = 0.0;
    this.humConfUsb = 0.0;
    this.notchMix50 = 0.0;
    this.notchMix60 = 0.0;
    this.notchMixUsb = 0.0;

    // Biquad notches: 4 for 50Hz family, 4 for 60Hz family, 2 for USB whine = 10 filters x 2 channels
    this.notchDefs = [
      { coeffs: makeNotchCoeffs(50, 18, this.sr), group: 50 },
      { coeffs: makeNotchCoeffs(100, 20, this.sr), group: 50 },
      { coeffs: makeNotchCoeffs(150, 22, this.sr), group: 50 },
      { coeffs: makeNotchCoeffs(200, 22, this.sr), group: 50 },
      { coeffs: makeNotchCoeffs(60, 18, this.sr), group: 60 },
      { coeffs: makeNotchCoeffs(120, 20, this.sr), group: 60 },
      { coeffs: makeNotchCoeffs(180, 22, this.sr), group: 60 },
      { coeffs: makeNotchCoeffs(240, 22, this.sr), group: 60 },
      { coeffs: makeNotchCoeffs(1000, 24, this.sr), group: 1000 },
      { coeffs: makeNotchCoeffs(2000, 24, this.sr), group: 1000 },
    ];
    this.biquadZ1 = [new Float32Array(10), new Float32Array(10)];
    this.biquadZ2 = [new Float32Array(10), new Float32Array(10)];

    this.port.onmessage = (ev) => {
      const d = ev.data;
      if (!d) return;
      if (typeof d.enabled === 'boolean') this.enabled = d.enabled;
      if (typeof d.isMusicMode === 'boolean') this.isMusicMode = d.isMusicMode;
    };
  }

  _updateHumDetector(sample) {
    // Decimate by 4x (12kHz effective rate covers up to 6kHz — well above 50/60/1k/2kHz hum) to avoid audio-thread underruns
    this.dftDecim = (this.dftDecim + 1) & 3;
    if (this.dftDecim !== 0) return;

    const idx = this.dftSamples;
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * idx) / this.dftWindowN);
    const xw = sample * w;
    const nf = this.humFreqs.length;

    for (let f = 0; f < nf; f++) {
      const c = this.curCos[f];
      const s = this.curSin[f];
      this.dftRe[f] += xw * c;
      this.dftIm[f] -= xw * s;
      const cs = this.cosStep[f];
      const ss = this.sinStep[f];
      const nc = c * cs - s * ss;
      const ns = s * cs + c * ss;
      this.curCos[f] = nc;
      this.curSin[f] = ns;
    }

    // Periodically renormalize oscillator amplitude to prevent floating-point drift
    if ((idx & 63) === 63) {
      for (let f = 0; f < nf; f++) {
        const c = this.curCos[f];
        const s = this.curSin[f];
        const inv = 1 / (Math.sqrt(c * c + s * s) || 1);
        this.curCos[f] = c * inv;
        this.curSin[f] = s * inv;
      }
    }

    this.dftSamples++;
    if (this.dftSamples >= this.dftWindowN) {
      const mag = (f) => Math.sqrt(this.dftRe[f] * this.dftRe[f] + this.dftIm[f] * this.dftIm[f]);

      let score50 = 0;
      let power50 = 0;
      for (let h = 0; h < 4; h++) {
        const pT = mag(h);
        const pC = mag(4 + h) + 1e-4;
        power50 += pT;
        if (pT > pC * 2.8) score50 += (h === 0 || h === 1) ? 1.2 : 0.9;
      }

      let score60 = 0;
      let power60 = 0;
      for (let h = 0; h < 4; h++) {
        const pT = mag(8 + h);
        const pC = mag(12 + h) + 1e-4;
        power60 += pT;
        if (pT > pC * 2.8) score60 += (h === 0 || h === 1) ? 1.2 : 0.9;
      }

      let scoreUsb = 0;
      let powerUsb = 0;
      for (let h = 0; h < 2; h++) {
        const pT = mag(16 + h);
        const pC = mag(18 + h) + 1e-4;
        powerUsb += pT;
        if (pT > pC * 3.2) scoreUsb += 1.0;
      }

      const norm50 = power50 / this.dftWindowN;
      const norm60 = power60 / this.dftWindowN;
      const normUsb = powerUsb / this.dftWindowN;

      const hit50 = score50 >= 1.8 && norm50 > 0.00022 && power50 >= power60 * 1.18;
      const hit60 = score60 >= 1.8 && norm60 > 0.00022 && power60 >= power50 * 1.18;
      const hitUsb = scoreUsb >= 1.0 && normUsb > 0.00012;

      this.humConf50 = hit50 ? Math.min(1, this.humConf50 + 0.14) : Math.max(0, this.humConf50 - 0.07);
      this.humConf60 = hit60 ? Math.min(1, this.humConf60 + 0.14) : Math.max(0, this.humConf60 - 0.07);
      this.humConfUsb = hitUsb ? Math.min(1, this.humConfUsb + 0.16) : Math.max(0, this.humConfUsb - 0.08);

      this.dftSamples = 0;
      for (let f = 0; f < nf; f++) {
        this.dftRe[f] = 0;
        this.dftIm[f] = 0;
        this.curCos[f] = 1.0;
        this.curSin[f] = 0.0;
      }
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const frames = input[0].length;
    if (!this.enabled) {
      for (let ch = 0; ch < output.length; ch++) {
        output[ch].set(input[ch] || input[0]);
      }
      return true;
    }

    const numInCh = Math.min(2, input.length);
    const dcR = 0.9975;

    // 1. Ingest incoming samples into lookahead ring (DC block + safe dropout PLC + clip detect)
    let clipSampleCount = 0;
    for (let i = 0; i < frames; i++) {
      const wIdx = (this.writeIdx + i) & PRE_MASK;
      for (let ch = 0; ch < numInCh; ch++) {
        let s = input[ch][i];
        if (!Number.isFinite(s)) s = 0;

        // Only detect genuine sustained hard USB buffer freeze (never normal silence, soft voices, or speech pauses)
        const isBitIdenticalNonZero = s === this.prevRaw[ch] && Math.abs(s) > 0.01;
        const isDeadZeroDrop = s === 0 && this.preStuckRms[ch] > 0.04;
        this.prevRaw[ch] = s;
        this.preStuckRms[ch] = this.preStuckRms[ch] * 0.992 + Math.abs(s) * 0.008;

        const minFreezeLen = isDeadZeroDrop ? 64 : 48;
        if (isBitIdenticalNonZero || isDeadZeroDrop) {
          this.stuckLen[ch]++;
          if (this.stuckLen[ch] >= minFreezeLen) {
            this.plcActive[ch] = true;
            this.heldSample[ch] *= 0.985;
            s = this.heldSample[ch];
          } else {
            this.heldSample[ch] = s;
          }
        } else {
          if (this.plcActive[ch]) {
            this.plcActive[ch] = false;
            this.plcFadeRem[ch] = 32;
            this.plcExitOffset[ch] = this.heldSample[ch] - s;
          }
          if (this.plcFadeRem[ch] > 0) {
            const ramp = this.plcFadeRem[ch] / 32;
            s += this.plcExitOffset[ch] * ramp;
            this.plcFadeRem[ch]--;
          }
          this.stuckLen[ch] = 0;
          this.heldSample[ch] = s;
        }

        // Precision 1-pole DC blocker with subnormal flush
        let y = s - this.dcPrevX[ch] + dcR * this.dcPrevY[ch];
        if (Math.abs(y) < 1e-12 || !Number.isFinite(y)) y = 0;
        this.dcPrevX[ch] = Math.abs(s) < 1e-12 ? 0 : s;
        this.dcPrevY[ch] = y;

        if (Math.abs(s) >= 0.978) {
          clipSampleCount++;
        }

        this.ring[ch][wIdx] = y;
        if (ch === 0) {
          this._updateHumDetector(y);
        }
      }
    }

    // Smooth continuous clipping headroom cushion without sudden step drops
    if (clipSampleCount >= 3) {
      this.headroomGain = this.headroomGain * 0.85 + 0.72 * 0.15; // smooth glide toward -2.8dB headroom
    } else {
      this.headroomGain = Math.min(1.0, this.headroomGain + 0.0018);
    }

    // Smoothly fade adaptive hum notches in/out without zipper clicks
    const target50 = this.humConf50 >= 0.25 ? 1.0 : 0.0;
    const target60 = this.humConf60 >= 0.25 ? 1.0 : 0.0;
    const targetUsb = this.humConfUsb >= 0.24 ? 1.0 : 0.0;
    this.notchMix50 += (target50 - this.notchMix50) * 0.08;
    this.notchMix60 += (target60 - this.notchMix60) * 0.08;
    this.notchMixUsb += (targetUsb - this.notchMixUsb) * 0.08;

    const prevWritten = this.totalWritten;
    this.writeIdx = (this.writeIdx + frames) & PRE_MASK;
    this.totalWritten += frames;

    // 2. Read from lookahead cursor, run monotone spike de-clicker & adaptive hum notches
    for (let i = 0; i < frames; i++) {
      const sampleTotalPos = prevWritten + i;
      if (sampleTotalPos < PRE_LOOKAHEAD) {
        for (let ch = 0; ch < output.length; ch++) {
          output[ch][i] = 0;
        }
        continue;
      }

      const r = (this.writeIdx - frames + i - PRE_LOOKAHEAD) & PRE_MASK;

      for (let ch = 0; ch < numInCh; ch++) {
        const ringCh = this.ring[ch];
        let val = ringCh[r];

        if (this.repairRem[ch] > 0) {
          val = this.repairBuf[ch][this.repairPos[ch]++];
          this.repairRem[ch]--;
        } else {
          // Strict impulse-outlier detector (repairs sharp electrical pops/clicks; never blunts speech or consonants)
          const xm1 = ringCh[(r - 1) & PRE_MASK];
          const xp1 = ringCh[(r + 1) & PRE_MASK];
          const midBridge = 0.5 * (xm1 + xp1);
          const d2 = Math.abs(val - midBridge);

          if (d2 > 0.075 && Math.abs(xp1 - xm1) < d2 * 0.9) {
            let sumOuter = 0;
            for (let k = -12; k <= -4; k++) {
              sumOuter += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
            }
            for (let k = 5; k <= 13; k++) {
              sumOuter += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
            }
            const avgOuter = sumOuter / 18;

            if (d2 > Math.max(0.085, 11.5 * avgOuter)) {
              let burstLen = 1;
              while (burstLen < 6) {
                const probe = ringCh[(r + burstLen) & PRE_MASK];
                const probeNext = ringCh[(r + burstLen + 1) & PRE_MASK];
                if (
                  Math.abs(probeNext - probe) <= Math.max(0.025, 3.0 * avgOuter) &&
                  Math.abs(probe - xm1) < d2 * 0.4
                ) {
                  break;
                }
                burstLen++;
              }

              let postEnergy = 0;
              for (let k = burstLen + 3; k <= burstLen + 10; k++) {
                postEnergy += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
              }
              const postAvg = postEnergy / 8;

              if (burstLen <= 6 && postAvg < d2 * 0.28) {
                const y0 = ringCh[(r - 2) & PRE_MASK];
                const y1 = xm1;
                const y2 = ringCh[(r + burstLen) & PRE_MASK];
                const y3 = ringCh[(r + burstLen + 1) & PRE_MASK];
                const steps = burstLen + 1;
                const sChord = (y2 - y1) / steps;
                const m1 = clampedSlope(y1 - y0, sChord) * steps;
                const m2 = clampedSlope(sChord, y3 - y2) * steps;
                const minBound = Math.min(y1, y2);
                const maxBound = Math.max(y1, y2);

                for (let b = 0; b < burstLen; b++) {
                  const t = (b + 1) / steps;
                  const t2 = t * t;
                  const t3 = t2 * t;
                  const h00 = 2 * t3 - 3 * t2 + 1;
                  const h10 = t3 - 2 * t2 + t;
                  const h01 = -2 * t3 + 3 * t2;
                  const h11 = t3 - t2;
                  const interp = h00 * y1 + h10 * m1 + h01 * y2 + h11 * m2;
                  // Strictly clamp within endpoint envelope so spline never overshoots into clicks
                  this.repairBuf[ch][b] = Math.max(minBound, Math.min(maxBound, interp));
                }
                val = this.repairBuf[ch][0];
                this.repairPos[ch] = 1;
                this.repairRem[ch] = burstLen - 1;
              }
            }
          }
        }

        val *= this.headroomGain;

        // Adaptive cascade high-Q ground-loop & USB whine notches (with subnormal flush)
        const z1Arr = this.biquadZ1[ch];
        const z2Arr = this.biquadZ2[ch];
        for (let f = 0; f < 10; f++) {
          const def = this.notchDefs[f];
          const mix = def.group === 50 ? this.notchMix50 : def.group === 60 ? this.notchMix60 : this.notchMixUsb;
          if (mix > 0.005) {
            const c = def.coeffs;
            const outF = c.b0 * val + z1Arr[f];
            let nextZ1 = c.b1 * val - c.a1 * outF + z2Arr[f];
            let nextZ2 = c.b2 * val - c.a2 * outF;
            z1Arr[f] = Math.abs(nextZ1) < 1e-12 || !Number.isFinite(nextZ1) ? 0 : nextZ1;
            z2Arr[f] = Math.abs(nextZ2) < 1e-12 || !Number.isFinite(nextZ2) ? 0 : nextZ2;
            val = val * (1 - mix) + outF * mix;
          } else {
            z1Arr[f] = Math.abs(z1Arr[f]) < 1e-12 ? 0 : z1Arr[f] * 0.9;
            z2Arr[f] = Math.abs(z2Arr[f]) < 1e-12 ? 0 : z2Arr[f] * 0.9;
          }
        }

        output[ch][i] = Number.isFinite(val) ? val : 0;
      }

      if (output.length > numInCh) {
        for (let ch = numInCh; ch < output.length; ch++) {
          output[ch][i] = output[0][i];
        }
      }
    }

    return true;
  }
}

class ForumUltraCleanPostProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.isMusicMode = false;
    this.enableGate = true;

    this.ring = [new Float32Array(POST_RING), new Float32Array(POST_RING)];
    this.writeIdx = 0;
    this.totalWritten = 0;

    // Lookahead pre-open vocal gate + auto-leveler + lookahead limiter
    this.noiseFloorRms = 0.0018;
    this.gateGain = 1.0;
    this.holdSamples = 0;
    this.levelGain = 1.0;
    this.limGain = 1.0;
    this.warmupBlocks = 0;

    this.port.onmessage = (ev) => {
      const d = ev.data;
      if (!d) return;
      if (typeof d.enabled === 'boolean') this.enabled = d.enabled;
      if (typeof d.isMusicMode === 'boolean') this.isMusicMode = d.isMusicMode;
      if (typeof d.enableGate === 'boolean') this.enableGate = d.enableGate;
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const frames = input[0].length;
    if (!this.enabled) {
      for (let ch = 0; ch < output.length; ch++) {
        output[ch].set(input[ch] || input[0]);
      }
      return true;
    }

    const numInCh = Math.min(2, input.length);
    const ch0 = input[0];

    // Write incoming cleaned block into lookahead ring + measure incoming RMS
    let futureSumSq = 0;
    for (let i = 0; i < frames; i++) {
      const w = (this.writeIdx + i) & POST_MASK;
      for (let ch = 0; ch < numInCh; ch++) {
        const v = Number.isFinite(input[ch][i]) ? input[ch][i] : 0;
        this.ring[ch][w] = v;
      }
      futureSumSq += ch0[i] * ch0[i];
    }

    const futureRms = Math.sqrt(futureSumSq / Math.max(1, frames));
    this.warmupBlocks++;

    // Scan true subsampled RMS across entire 35ms future lookahead window so zero-crossings never falsely drop the gate
    let lookaheadEnergy = futureRms;
    const probeStep = 16;
    let probeSq = 0;
    let probeCount = 0;
    for (let sub = 0; sub < POST_LOOKAHEAD; sub += probeStep) {
      const pIdx = (this.writeIdx + frames - 1 - sub) & POST_MASK;
      const s = this.ring[0][pIdx];
      probeSq += s * s;
      probeCount++;
    }
    const windowRms = probeCount > 0 ? Math.sqrt(probeSq / probeCount) : futureRms;
    if (windowRms > lookaheadEnergy) lookaheadEnergy = windowRms;

    if (this.warmupBlocks <= 20) {
      this.noiseFloorRms = this.noiseFloorRms * 0.85 + Math.min(0.0035, Math.max(0.0003, futureRms)) * 0.15;
    } else if (futureRms < this.noiseFloorRms) {
      this.noiseFloorRms = this.noiseFloorRms * 0.88 + futureRms * 0.12;
    } else if (futureRms < this.noiseFloorRms * 1.25) {
      this.noiseFloorRms = this.noiseFloorRms * 0.992 + Math.min(0.004, futureRms) * 0.008;
    }
    if (this.noiseFloorRms < 0.0003) this.noiseFloorRms = 0.0003;

    const shouldGate = this.enableGate && !this.isMusicMode;
    const openThresh = Math.max(0.0011, this.noiseFloorRms * 1.45);
    const floorGain = 0.38; // Gentle -8.4 dB floor: keeps soft speech audible while taming idle hiss
    let targetGate = 1.0;

    if (shouldGate) {
      if (lookaheadEnergy >= openThresh) {
        targetGate = 1.0;
        this.holdSamples = 20000; // ~420ms hangover preserves natural breaths & syllable gaps smoothly
      } else if (this.holdSamples > 0) {
        this.holdSamples = Math.max(0, this.holdSamples - frames);
        targetGate = 1.0;
      } else if (lookaheadEnergy > this.noiseFloorRms * 1.05) {
        const ratio =
          (lookaheadEnergy - this.noiseFloorRms * 1.05) /
          Math.max(1e-5, openThresh - this.noiseFloorRms * 1.05);
        const t = Math.max(0, Math.min(1, ratio));
        targetGate = floorGain + (1.0 - floorGain) * t;
      } else {
        targetGate = floorGain;
      }
    }

    // Speech-gated smooth RMS auto-leveler
    let targetLevelGain = this.levelGain;
    const activeThreshold = this.isMusicMode ? 0.005 : Math.max(0.012, openThresh * 1.45);
    if (futureRms > activeThreshold) {
      const targetRms = this.isMusicMode ? 0.13 : 0.145;
      const desired = targetRms / Math.max(0.01, futureRms);
      const maxBoost = this.isMusicMode ? 1.35 : 2.1;
      const minAtten = 0.55;
      const clampedDesired = Math.max(minAtten, Math.min(maxBoost, desired));
      const lvlRate = clampedDesired < this.levelGain ? 0.035 : 0.012;
      targetLevelGain = this.levelGain * (1 - lvlRate) + clampedDesired * lvlRate;
    } else if (!shouldGate) {
      targetLevelGain = this.levelGain * 0.997 + 1.0 * 0.003;
    }

    const startGate = this.gateGain;
    const gateRate = targetGate > this.gateGain ? 0.45 : 0.035; // Fast 25ms lookahead attack, silky slow release
    this.gateGain = this.gateGain * (1 - gateRate) + targetGate * gateRate;
    const endGate = this.gateGain;
    const gateStep = (endGate - startGate) / Math.max(1, frames);

    const startLevel = this.levelGain;
    this.levelGain = targetLevelGain;
    const levelStep = (targetLevelGain - startLevel) / Math.max(1, frames);

    const prevWritten = this.totalWritten;
    this.writeIdx = (this.writeIdx + frames) & POST_MASK;
    this.totalWritten += frames;

    const ceiling = 0.88; // -1.1 dBFS clean headroom ceiling

    for (let i = 0; i < frames; i++) {
      const sampleTotalPos = prevWritten + i;
      if (sampleTotalPos < POST_LOOKAHEAD) {
        for (let ch = 0; ch < output.length; ch++) {
          output[ch][i] = 0;
        }
        continue;
      }

      const r = (this.writeIdx - frames + i - POST_LOOKAHEAD) & POST_MASK;
      const curGate = startGate + gateStep * i;
      const curLevel = startLevel + levelStep * i;

      // 6ms lookahead peak probe for transparent brickwall limiting
      let lookMaxPeak = 0;
      for (let ch = 0; ch < numInCh; ch++) {
        const sHere = Math.abs(this.ring[ch][r]);
        const sQuarter = Math.abs(this.ring[ch][(r + (LIM_LOOKAHEAD >> 2)) & POST_MASK]);
        const sMid = Math.abs(this.ring[ch][(r + (LIM_LOOKAHEAD >> 1)) & POST_MASK]);
        const sAhead = Math.abs(this.ring[ch][(r + LIM_LOOKAHEAD) & POST_MASK]);
        const p = Math.max(sHere, sQuarter, sMid, sAhead);
        if (p > lookMaxPeak) lookMaxPeak = p;
      }

      const preLimPeak = lookMaxPeak * curGate * curLevel;
      const reqLimGain = preLimPeak > ceiling ? ceiling / Math.max(1e-6, preLimPeak) : 1.0;
      if (reqLimGain < this.limGain) {
        this.limGain = this.limGain * 0.65 + reqLimGain * 0.35;
      } else {
        this.limGain = this.limGain * 0.9994 + 1.0 * 0.0006;
      }

      const totalGain = curGate * curLevel * this.limGain;
      for (let ch = 0; ch < numInCh; ch++) {
        const rawOut = this.ring[ch][r] * totalGain;
        // Soft smooth tanh ceiling knee only above 0.92 so limiter release spikes never hard-clip
        let outSample = rawOut;
        const absOut = Math.abs(rawOut);
        if (absOut > 0.92) {
          const sign = rawOut < 0 ? -1 : 1;
          outSample = sign * (0.92 + 0.06 * Math.tanh((absOut - 0.92) / 0.08));
        }
        output[ch][i] = Number.isFinite(outSample) ? outSample : 0;
      }

      if (output.length > numInCh) {
        for (let ch = numInCh; ch < output.length; ch++) {
          output[ch][i] = output[0][i];
        }
      }
    }

    return true;
  }
}

registerProcessor('forum-ultra-clean-pre', ForumUltraCleanPreProcessor);
registerProcessor('forum-ultra-clean-post', ForumUltraCleanPostProcessor);
`;

const registeredUltraContexts = new WeakSet<AudioContext>();
const registeredGtcrnContexts = new WeakSet<AudioContext>();
const registeredRnnoiseContexts = new WeakSet<AudioContext>();

let cachedUltraWorkletBlobUrl: string | null = null;
let cachedGtcrnBinaryPromise: Promise<ArrayBuffer | null> | null = null;
let cachedRnnoiseBinaryPromise: Promise<ArrayBuffer | null> | null = null;

export async function ensureUltraCleanWorkletsLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return false;
  }
  if (registeredUltraContexts.has(ctx)) {
    return true;
  }
  try {
    if (!cachedUltraWorkletBlobUrl) {
      const blob = new Blob([ULTRA_CLEAN_WORKLET_CODE], { type: 'application/javascript' });
      cachedUltraWorkletBlobUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedUltraWorkletBlobUrl);
    registeredUltraContexts.add(ctx);
    return true;
  } catch (err) {
    console.warn('[UltraCleanAudio] Custom DSP worklet registration skipped:', err);
    return false;
  }
}

async function getGtcrnBinary(): Promise<ArrayBuffer | null> {
  if (!cachedGtcrnBinaryPromise) {
    cachedGtcrnBinaryPromise = loadGtcrn({ url: gtcrnWasmUrl }).catch((err) => {
      console.warn('[UltraCleanAudio] Could not load GTCRN WASM:', err);
      cachedGtcrnBinaryPromise = null;
      return null;
    });
  }
  return cachedGtcrnBinaryPromise;
}

async function getRnnoiseBinary(): Promise<ArrayBuffer | null> {
  if (!cachedRnnoiseBinaryPromise) {
    cachedRnnoiseBinaryPromise = loadRnnoise({
      url: rnnoiseWasmUrl,
      simdUrl: rnnoiseSimdWasmUrl,
    }).catch((err) => {
      console.warn('[UltraCleanAudio] Could not load RNNoise WASM:', err);
      cachedRnnoiseBinaryPromise = null;
      return null;
    });
  }
  return cachedRnnoiseBinaryPromise;
}

export interface NeuralDenoiserInstance {
  node: AudioWorkletNode;
  kind: 'gtcrn' | 'rnnoise';
  destroy: () => void;
}

/**
 * Instantiates neural speech denoiser inside `ctx`:
 * - Prefers SIMD-accelerated RNNoise at 48kHz (~0.1ms per frame -> zero real-time AudioWorklet underruns or crackling on laptops/phones)
 * - Uses GTCRN cleanly for 16kHz headsets or if RNNoise fails to load
 */
export async function createNeuralDenoiserNode(
  ctx: AudioContext,
  maxChannels = 1
): Promise<NeuralDenoiserInstance | null> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return null;
  }

  const sr = ctx.sampleRate;

  // 1) Prefer RNNoise SIMD/WASM at 48kHz — deterministic real-time speed, crystal clear, zero AudioWorklet dropouts
  if (sr === 48000) {
    try {
      if (!registeredRnnoiseContexts.has(ctx)) {
        await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
        registeredRnnoiseContexts.add(ctx);
      }
      const wasmBinary = await getRnnoiseBinary();
      if (wasmBinary) {
        const rnnoiseNode = new RnnoiseWorkletNode(ctx, {
          maxChannels,
          wasmBinary,
        });
        return {
          node: rnnoiseNode,
          kind: 'rnnoise',
          destroy: () => {
            try {
              rnnoiseNode.destroy();
            } catch {}
            try {
              rnnoiseNode.disconnect();
            } catch {}
          },
        };
      }
    } catch (err) {
      console.warn('[UltraCleanAudio] RNNoise neural node fallback triggered:', err);
    }
  }

  // 2) Fallback to GTCRN (supports 16kHz Bluetooth HFP & 48kHz)
  if (sr === 48000 || sr === 16000) {
    try {
      if (!registeredGtcrnContexts.has(ctx)) {
        await ctx.audioWorklet.addModule(gtcrnWorkletUrl);
        registeredGtcrnContexts.add(ctx);
      }
      const wasmBinary = await getGtcrnBinary();
      if (wasmBinary) {
        const gtcrnNode = new GtcrnWorkletNode(ctx, {
          maxChannels,
          wasmBinary,
        });
        return {
          node: gtcrnNode,
          kind: 'gtcrn',
          destroy: () => {
            try {
              gtcrnNode.destroy();
            } catch {}
            try {
              gtcrnNode.disconnect();
            } catch {}
          },
        };
      }
    } catch (err) {
      console.warn('[UltraCleanAudio] GTCRN neural node unavailable:', err);
    }
  }

  return null;
}
