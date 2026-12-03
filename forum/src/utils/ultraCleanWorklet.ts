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

    // Stuck-sample / USB dropout PLC state
    this.prevRaw = [0, 0];
    this.stuckLen = [0, 0];
    this.preStuckRms = [0, 0];
    this.heldSample = [0, 0];
    this.plcFadeRem = [0, 0];

    // De-clip headroom envelope
    this.headroomGain = 1.0;

    // De-click cubic Hermite repair queue per channel
    this.repairRem = [0, 0];
    this.repairPos = [0, 0];
    this.repairBuf = [new Float32Array(16), new Float32Array(16)];

    // Windowed discrete frequency bins for 50Hz / 60Hz ground loop + 1kHz/2kHz USB whine
    // Target indices:
    //  0..3: 50, 100, 150, 200
    //  4..7: 41, 82, 134, 176 (off-harmonic controls for 50Hz)
    //  8..11: 60, 120, 180, 240
    // 12..15: 44, 88, 146, 212 (off-harmonic controls for 60Hz)
    // 16..17: 1000, 2000 (USB whine)
    // 18..19: 915, 1870 (controls for USB whine)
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
    for (let f = 0; f < nf; f++) {
      const omega = (2 * Math.PI * this.humFreqs[f]) / this.sr;
      this.cosStep[f] = Math.cos(omega);
      this.sinStep[f] = Math.sin(omega);
      this.curCos[f] = 1.0;
      this.curSin[f] = 0.0;
    }
    this.dftSamples = 0;
    this.dftWindowN = 4096;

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
      this.curCos[f] = c * cs - s * ss;
      this.curSin[f] = s * cs + c * ss;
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
        if (pT > pC * 2.7) score50 += (h === 0 || h === 1) ? 1.2 : 0.9;
      }

      let score60 = 0;
      let power60 = 0;
      for (let h = 0; h < 4; h++) {
        const pT = mag(8 + h);
        const pC = mag(12 + h) + 1e-4;
        power60 += pT;
        if (pT > pC * 2.7) score60 += (h === 0 || h === 1) ? 1.2 : 0.9;
      }

      let scoreUsb = 0;
      let powerUsb = 0;
      for (let h = 0; h < 2; h++) {
        const pT = mag(16 + h);
        const pC = mag(18 + h) + 1e-4;
        powerUsb += pT;
        if (pT > pC * 3.1) scoreUsb += 1.0;
      }

      const norm50 = power50 / this.dftWindowN;
      const norm60 = power60 / this.dftWindowN;
      const normUsb = powerUsb / this.dftWindowN;

      // Require clear tonal excess above off-harmonic floor
      const hit50 = score50 >= 1.8 && norm50 > 0.00018 && power50 >= power60 * 1.15;
      const hit60 = score60 >= 1.8 && norm60 > 0.00018 && power60 >= power50 * 1.15;
      const hitUsb = scoreUsb >= 1.0 && normUsb > 0.00009;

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

    // 1. Ingest incoming samples into lookahead ring (DC block + dropout PLC + clip detect)
    let blockClipped = false;
    for (let i = 0; i < frames; i++) {
      const wIdx = (this.writeIdx + i) & PRE_MASK;
      for (let ch = 0; ch < numInCh; ch++) {
        let s = input[ch][i];
        if (!Number.isFinite(s)) s = 0;

        // Track hardware/USB buffer freeze or zero dropout glitches
        const diffRaw = Math.abs(s - this.prevRaw[ch]);
        this.prevRaw[ch] = s;
        this.preStuckRms[ch] = this.preStuckRms[ch] * 0.985 + Math.abs(s) * 0.015;

        if (diffRaw < 1.5e-6 && this.preStuckRms[ch] > 0.0025) {
          this.stuckLen[ch]++;
          if (this.stuckLen[ch] <= 192) {
            s = this.heldSample[ch] * 0.986;
            this.heldSample[ch] = s;
            this.plcFadeRem[ch] = 16;
          }
        } else {
          if (this.stuckLen[ch] > 4 && this.stuckLen[ch] <= 192 && this.plcFadeRem[ch] > 0) {
            const blend = (16 - this.plcFadeRem[ch]) / 16;
            s = this.heldSample[ch] * (1 - blend) + s * blend;
            this.plcFadeRem[ch]--;
          }
          this.stuckLen[ch] = 0;
          this.heldSample[ch] = s;
        }

        // Precision 1-pole DC blocker
        const y = s - this.dcPrevX[ch] + dcR * this.dcPrevY[ch];
        this.dcPrevX[ch] = s;
        this.dcPrevY[ch] = y;

        if (Math.abs(s) >= 0.968) {
          blockClipped = true;
        }

        this.ring[ch][wIdx] = y;
        if (ch === 0) {
          this._updateHumDetector(y);
        }
      }
    }

    if (blockClipped) {
      this.headroomGain = this.headroomGain * 0.55 + 0.69 * 0.45; // -3.2dB fast safety cushion
    } else {
      this.headroomGain = Math.min(1.0, this.headroomGain + 0.0012);
    }

    // Smoothly ramp adaptive hum notch mixes toward latched confidence
    const target50 = this.humConf50 >= 0.45 ? 1.0 : 0.0;
    const target60 = this.humConf60 >= 0.45 ? 1.0 : 0.0;
    const targetUsb = this.humConfUsb >= 0.42 ? 1.0 : 0.0;
    this.notchMix50 += (target50 - this.notchMix50) * 0.12;
    this.notchMix60 += (target60 - this.notchMix60) * 0.12;
    this.notchMixUsb += (targetUsb - this.notchMixUsb) * 0.12;

    const prevWritten = this.totalWritten;
    this.writeIdx = (this.writeIdx + frames) & PRE_MASK;
    this.totalWritten += frames;

    // 2. Read from lookahead cursor, run two-sided de-clicker, soft de-clipper & adaptive hum notches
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
          // Two-sided causal+future impulse de-clicker
          const xm1 = ringCh[(r - 1) & PRE_MASK];
          const xp1 = ringCh[(r + 1) & PRE_MASK];
          const d2 = Math.abs(val - 0.5 * (xm1 + xp1));

          if (d2 > 0.032) {
            let sumOuter = 0;
            for (let k = -14; k <= -5; k++) {
              sumOuter += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
            }
            for (let k = 6; k <= 15; k++) {
              sumOuter += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
            }
            const avgOuter = sumOuter / 20;

            if (d2 > Math.max(0.034, 7.2 * avgOuter)) {
              // Find short crackle burst length <= 10 samples cleanly
              let burstLen = 1;
              while (burstLen < 10) {
                const probe = ringCh[(r + burstLen) & PRE_MASK];
                const probeNext = ringCh[(r + burstLen + 1) & PRE_MASK];
                if (Math.abs(probeNext - probe) <= Math.max(0.02, 2.8 * avgOuter) && Math.abs(probe - xm1) < d2 * 0.45) {
                  break;
                }
                burstLen++;
              }

              // Confirm future tail stays clean so real drum/plosive bursts are never blunted
              let postEnergy = 0;
              for (let k = burstLen + 4; k <= burstLen + 13; k++) {
                postEnergy += Math.abs(ringCh[(r + k) & PRE_MASK] - ringCh[(r + k - 1) & PRE_MASK]);
              }
              const postAvg = postEnergy / 10;

              if (burstLen <= 10 && postAvg < d2 * 0.35) {
                const y0 = ringCh[(r - 2) & PRE_MASK];
                const y1 = xm1;
                const y2 = ringCh[(r + burstLen) & PRE_MASK];
                const y3 = ringCh[(r + burstLen + 1) & PRE_MASK];
                const steps = burstLen + 1;
                const chord = y2 - y1;
                const slopeScale = Math.min(3.5, steps * 0.65);
                const maxSlope = Math.max(0.08, Math.abs(chord) * 2.2);
                const m1 = Math.max(-maxSlope, Math.min(maxSlope, (y1 - y0) * slopeScale));
                const m2 = Math.max(-maxSlope, Math.min(maxSlope, (y3 - y2) * slopeScale));

                for (let b = 0; b < burstLen; b++) {
                  const t = (b + 1) / steps;
                  const t2 = t * t;
                  const t3 = t2 * t;
                  const h00 = 2 * t3 - 3 * t2 + 1;
                  const h10 = t3 - 2 * t2 + t;
                  const h01 = -2 * t3 + 3 * t2;
                  const h11 = t3 - t2;
                  this.repairBuf[ch][b] = Math.max(-0.98, Math.min(0.98, h00 * y1 + h10 * m1 + h01 * y2 + h11 * m2));
                }
                val = this.repairBuf[ch][0];
                this.repairPos[ch] = 1;
                this.repairRem[ch] = burstLen - 1;
              }
            }
          }

          // Soft parabolic de-clipper for saturated mixer plateaus
          if (Math.abs(val) >= 0.965 && Math.abs(xp1 - val) < 0.014) {
            const sign = val < 0 ? -1 : 1;
            const edgeDiff = Math.min(0.18, Math.abs(xp1 - xm1) * 1.4 + 0.05);
            val = sign * (0.965 + edgeDiff);
          }
        }

        val *= this.headroomGain;

        // Adaptive cascade high-Q ground-loop & USB whine notches
        const z1Arr = this.biquadZ1[ch];
        const z2Arr = this.biquadZ2[ch];
        for (let f = 0; f < 10; f++) {
          const def = this.notchDefs[f];
          const mix = def.group === 50 ? this.notchMix50 : def.group === 60 ? this.notchMix60 : this.notchMixUsb;
          if (mix > 0.005) {
            const c = def.coeffs;
            const outF = c.b0 * val + z1Arr[f];
            z1Arr[f] = c.b1 * val - c.a1 * outF + z2Arr[f];
            z2Arr[f] = c.b2 * val - c.a2 * outF;
            val = val * (1 - mix) + outF * mix;
          } else {
            // Keep states gently drained when notch inactive
            z1Arr[f] *= 0.9;
            z2Arr[f] *= 0.9;
          }
        }

        output[ch][i] = val;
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
    this.noiseFloorRms = 0.0022;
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

    // Write incoming cleaned block into lookahead ring + measure incoming lookahead RMS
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

    // Scan entire 35ms future lookahead window peak RMS around incoming audio
    let maxLookaheadWindowRms = futureRms;
    for (let sub = 0; sub < POST_LOOKAHEAD; sub += 256) {
      const pIdx = (this.writeIdx - sub) & POST_MASK;
      const absProbe = Math.abs(this.ring[0][pIdx]);
      if (absProbe * 0.5 > maxLookaheadWindowRms) {
        maxLookaheadWindowRms = absProbe * 0.5;
      }
    }

    if (this.warmupBlocks <= 20) {
      this.noiseFloorRms = this.noiseFloorRms * 0.85 + Math.min(0.012, Math.max(0.0005, futureRms)) * 0.15;
    } else if (futureRms < this.noiseFloorRms * 1.45) {
      this.noiseFloorRms = this.noiseFloorRms * 0.985 + Math.min(0.015, futureRms) * 0.015;
    }
    if (this.noiseFloorRms < 0.0004) this.noiseFloorRms = 0.0004;

    const shouldGate = this.enableGate && !this.isMusicMode;
    const openThresh = Math.max(0.0022, this.noiseFloorRms * 2.1);
    const floorGain = 0.04; // -28 dB natural breath room floor
    let targetGate = 1.0;

    if (shouldGate) {
      if (maxLookaheadWindowRms >= openThresh) {
        targetGate = 1.0;
        this.holdSamples = 11000; // ~230ms warm phrase hold
      } else if (this.holdSamples > 0) {
        this.holdSamples = Math.max(0, this.holdSamples - frames);
        targetGate = 1.0;
      } else if (maxLookaheadWindowRms > this.noiseFloorRms * 1.1) {
        const ratio =
          (maxLookaheadWindowRms - this.noiseFloorRms * 1.1) /
          Math.max(1e-5, openThresh - this.noiseFloorRms * 1.1);
        const t = Math.max(0, Math.min(1, ratio));
        targetGate = floorGain + (1.0 - floorGain) * (t * t);
      } else {
        targetGate = floorGain;
      }
    }

    // Speech/signal-gated RMS auto-leveler (only boosts active voices/music above noise floor)
    let targetLevelGain = this.levelGain;
    const activeThreshold = this.isMusicMode ? 0.004 : Math.max(0.012, openThresh * 1.35);
    if (futureRms > activeThreshold) {
      const targetRms = this.isMusicMode ? 0.13 : 0.145; // ~ -17 dBFS comfortable clarity
      const desired = targetRms / Math.max(0.008, futureRms);
      const maxBoost = this.isMusicMode ? 1.45 : 2.35;
      const minAtten = 0.52;
      const clampedDesired = Math.max(minAtten, Math.min(maxBoost, desired));
      const lvlRate = clampedDesired < this.levelGain ? 0.045 : 0.018;
      targetLevelGain = this.levelGain * (1 - lvlRate) + clampedDesired * lvlRate;
    } else if (!shouldGate) {
      targetLevelGain = this.levelGain * 0.996 + 1.0 * 0.004;
    }

    const startGate = this.gateGain;
    const gateRate = targetGate > this.gateGain ? 0.42 : 0.055; // pre-opens silky fast over 25-35ms
    this.gateGain = this.gateGain * (1 - gateRate) + targetGate * gateRate;
    const endGate = this.gateGain;
    const gateStep = (endGate - startGate) / Math.max(1, frames);

    const startLevel = this.levelGain;
    this.levelGain = targetLevelGain;
    const levelStep = (targetLevelGain - startLevel) / Math.max(1, frames);

    const prevWritten = this.totalWritten;
    this.writeIdx = (this.writeIdx + frames) & POST_MASK;
    this.totalWritten += frames;

    const ceiling = 0.89; // -1.0 dBFS true headroom ceiling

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

      // 6ms lookahead peak probe for zero-overshoot brickwall limiter
      let lookMaxPeak = 0;
      for (let ch = 0; ch < numInCh; ch++) {
        const sHere = Math.abs(this.ring[ch][r]);
        const sAhead = Math.abs(this.ring[ch][(r + LIM_LOOKAHEAD) & POST_MASK]);
        const sMid = Math.abs(this.ring[ch][(r + (LIM_LOOKAHEAD >> 1)) & POST_MASK]);
        const p = Math.max(sHere, sAhead, sMid);
        if (p > lookMaxPeak) lookMaxPeak = p;
      }

      const preLimPeak = lookMaxPeak * curGate * curLevel;
      const reqLimGain = preLimPeak > ceiling ? ceiling / Math.max(1e-6, preLimPeak) : 1.0;
      if (reqLimGain < this.limGain) {
        this.limGain = this.limGain * 0.72 + reqLimGain * 0.28;
      } else {
        this.limGain = Math.min(1.0, this.limGain + 0.0006);
      }

      const totalGain = curGate * curLevel * this.limGain;
      for (let ch = 0; ch < numInCh; ch++) {
        let outSample = this.ring[ch][r] * totalGain;
        if (outSample > 0.96) outSample = 0.96;
        else if (outSample < -0.96) outSample = -0.96;
        output[ch][i] = outSample;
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
 * - Prefers GTCRN (2024 lightweight neural denoiser, supports 48kHz & 16kHz cleanly)
 * - Automatically falls back to RNNoise SIMD/WASM at 48kHz if GTCRN is unavailable
 */
export async function createNeuralDenoiserNode(
  ctx: AudioContext,
  maxChannels = 1
): Promise<NeuralDenoiserInstance | null> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return null;
  }

  const sr = ctx.sampleRate;
  // 1) Try GTCRN first (supports 48kHz and 16kHz)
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
      console.warn('[UltraCleanAudio] GTCRN neural node fallback triggered:', err);
    }
  }

  // 2) Fallback to RNNoise SIMD/WASM (48kHz only)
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
      console.warn('[UltraCleanAudio] RNNoise neural node unavailable:', err);
    }
  }

  return null;
}
