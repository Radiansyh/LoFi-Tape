import {
  createReverbIR,
  createAmbientBuffer,
  createTapeSaturationCurve,
  createSoftCeilingCurve,
} from './generators.js';

const SOFT_CEILING_CURVE = createSoftCeilingCurve();

export const DEFAULT_PARAMS = {
  speed: 0.8409,        // Exact -3 semitones (2^(-3/12))
  cutoff: 1850,         // Low-pass warmth (Hz)
  reverb: 0.32,         // Wet reverb mix [0..0.85]
  ambient: 0.14,        // Ambient level [0..0.50]
  ambientMode: 'vinyl', // 'vinyl' | 'rain'
  wobble: 0.25,         // Tape Wow & Flutter [0..1]
  drive: 0.2,           // Gentle tape saturation [0..1]
  pump: true,           // Boss SP-303 style bus pump
  lowCut: 55,           // Cleans sub-sonic rumble < 55 Hz (Hz)
  bassBoost: -1.0,      // Bipolar bass contour [-6..+6 dB @ 120 Hz]
  stereoWidth: 0.85,    // Mid/Side dry stereo width [0=mono .. 1=natural .. 1.35=wide]
};

/**
 * Computes input headroom gain with automatic proportional compensation
 * when boosting bass > 0 dB (mastering-grade anti-clipping EQ technique).
 */
export function computeHeadroomTrim(bassBoost, bypassed) {
  if (bypassed) return 0.86;
  const posBass = Math.max(0, bassBoost);
  return 0.76 * Math.pow(10, -(posBass * 0.65) / 20);
}

/**
 * Builds the full gain-staged Lo-Fi Web Audio DSP graph:
 * Source (+ LFO) -> Auto-Headroom Trim -> Sub-Rumble High-Pass
 * -> Gain-Compensated Tape Saturation -> Bipolar Bass Contour (120 Hz)
 * -> Smooth Low-Pass Warmth -> Parallel [Mid/Side Matrix + 280Hz-HPF Reverb]
 * + Procedural Ambient -> SP-303 Groove Bus -> C1 Soft-Ceiling Guard.
 *
 * Works identically on AudioContext (live) and OfflineAudioContext (export).
 *
 * @param {BaseAudioContext} ctx
 * @param {AudioBuffer} sourceBuffer
 * @param {typeof DEFAULT_PARAMS} params
 * @param {{ reverbIR?: AudioBuffer, ambientBuffer?: AudioBuffer, withAnalyser?: boolean, bypassed?: boolean }} [options]
 */
export function buildLofiGraph(ctx, sourceBuffer, params, options = {}) {
  const bypassed = Boolean(options.bypassed);

  // 1. Source + Varispeed (playbackRate) & Analog Wow/Flutter LFO
  const source = ctx.createBufferSource();
  source.buffer = sourceBuffer;
  source.playbackRate.value = bypassed ? 1.0 : params.speed;

  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.65;

  const lfoGain = ctx.createGain();
  lfoGain.gain.value = bypassed ? 0 : params.wobble * 28;
  lfo.connect(lfoGain);
  lfoGain.connect(source.detune);

  // Auto-headroom trim prevents 0 dBFS MP3s + bass boost from overloading filters
  const inputGain = ctx.createGain();
  inputGain.gain.value = computeHeadroomTrim(params.bassBoost, bypassed);

  // 2. Sub-Rumble High-Pass BEFORE Saturator (prevents sub-bass intermodulation crackle)
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = bypassed ? 20 : params.lowCut;
  highpass.Q.value = 0.65;

  // 3. Gain-Compensated Tape Saturation -> Post-Saturation Bass Contour -> Warmth LPF
  const saturator = ctx.createWaveShaper();
  saturator.curve = createTapeSaturationCurve(bypassed ? 0 : params.drive);
  saturator.oversample = '2x';

  const lowshelf = ctx.createBiquadFilter();
  lowshelf.type = 'lowshelf';
  lowshelf.frequency.value = 120; // Musical upper-bass punch / tape head-bump zone
  lowshelf.gain.value = bypassed ? 0 : params.bassBoost;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = bypassed ? 20000 : params.cutoff;
  lowpass.Q.value = 0.62;

  // 4. Mid/Side Stereo Width Matrix on Dry Signal
  const w = bypassed ? 1.0 : params.stereoWidth;
  const sameSide = (1 + w) * 0.5;
  const crossSide = (1 - w) * 0.5;

  const widthSplitter = ctx.createChannelSplitter(2);
  const widthMerger = ctx.createChannelMerger(2);
  const wLL = ctx.createGain();
  const wLR = ctx.createGain();
  const wRL = ctx.createGain();
  const wRR = ctx.createGain();

  wLL.gain.value = sameSide;
  wRR.gain.value = sameSide;
  wLR.gain.value = crossSide;
  wRL.gain.value = crossSide;

  const dryGain = ctx.createGain();
  dryGain.gain.value = bypassed ? 1.0 : 1 - params.reverb * 0.4;

  // 5. Lush Stereo Reverb with Abbey Road 280 Hz High-Pass (keeps bass out of reverb!)
  const reverbHPF = ctx.createBiquadFilter();
  reverbHPF.type = 'highpass';
  reverbHPF.frequency.value = 280;
  reverbHPF.Q.value = 0.707;

  const convolver = ctx.createConvolver();
  convolver.buffer = options.reverbIR || createReverbIR(ctx);

  const wetGain = ctx.createGain();
  wetGain.gain.value = bypassed ? 0 : params.reverb * 0.78;

  // 6. Procedural Ambient Layer (Vinyl Crackle / Rain)
  const ambientSource = ctx.createBufferSource();
  ambientSource.buffer = options.ambientBuffer || createAmbientBuffer(ctx, params.ambientMode);
  ambientSource.loop = true;

  const ambientGain = ctx.createGain();
  ambientGain.gain.value = bypassed ? 0 : params.ambient;

  // 7. Master Groove Bus Compressor + Zero-Latency C1 Soft-Ceiling Guard (0.98 ceiling)
  const compressor = ctx.createDynamicsCompressor();
  const makeupGain = ctx.createGain();
  applyBusCompressor(compressor, makeupGain, !bypassed && params.pump, ctx.currentTime, 0);

  const safetyLimiter = ctx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -1.8;
  safetyLimiter.knee.value = 0;
  safetyLimiter.ratio.value = 20;
  safetyLimiter.attack.value = 0.001;
  safetyLimiter.release.value = 0.08;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.88;

  // 0.5x pre-scale maps [-2..+2] (+6 dBFS spikes) into WaveShaper's [-1..+1] table
  const ceilingPreScale = ctx.createGain();
  ceilingPreScale.gain.value = 0.5;

  const ceilingShaper = ctx.createWaveShaper();
  ceilingShaper.curve = SOFT_CEILING_CURVE;

  // Wire Signal Chain
  source.connect(inputGain);
  inputGain.connect(highpass);
  highpass.connect(saturator);
  saturator.connect(lowshelf);
  lowshelf.connect(lowpass);

  // Dry path through Mid/Side matrix
  lowpass.connect(widthSplitter);
  widthSplitter.connect(wLL, 0);
  widthSplitter.connect(wRL, 0);
  widthSplitter.connect(wLR, 1);
  widthSplitter.connect(wRR, 1);
  wLL.connect(widthMerger, 0, 0);
  wLR.connect(widthMerger, 0, 0);
  wRL.connect(widthMerger, 0, 1);
  wRR.connect(widthMerger, 0, 1);
  widthMerger.connect(dryGain);

  // Wet reverb path (high-passed @ 280 Hz so sub-bass never booms)
  lowpass.connect(reverbHPF);
  reverbHPF.connect(convolver);
  convolver.connect(wetGain);

  // Sum Dry + Wet + Ambient into shared bus compressor
  dryGain.connect(compressor);
  wetGain.connect(compressor);
  ambientGain.connect(compressor);

  ambientSource.connect(ambientGain);

  compressor.connect(makeupGain);
  makeupGain.connect(safetyLimiter);
  safetyLimiter.connect(masterGain);
  masterGain.connect(ceilingPreScale);
  ceilingPreScale.connect(ceilingShaper);

  let analyser = null;
  if (options.withAnalyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    ceilingShaper.connect(analyser);
    analyser.connect(ctx.destination);
  } else {
    ceilingShaper.connect(ctx.destination);
  }

  function disconnect() {
    const nodes = [
      source, lfo, lfoGain, inputGain, highpass, saturator, lowshelf, lowpass,
      widthSplitter, widthMerger, wLL, wLR, wRL, wRR,
      dryGain, reverbHPF, convolver, wetGain, ambientSource, ambientGain,
      compressor, makeupGain, safetyLimiter, masterGain,
      ceilingPreScale, ceilingShaper, analyser,
    ];
    for (const node of nodes) {
      if (!node) continue;
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
  }

  return {
    source,
    lfo,
    lfoGain,
    inputGain,
    saturator,
    highpass,
    lowshelf,
    lowpass,
    wLL,
    wLR,
    wRL,
    wRR,
    dryGain,
    wetGain,
    ambientSource,
    ambientGain,
    compressor,
    makeupGain,
    masterGain,
    analyser,
    disconnect,
  };
}

/**
 * Configures the master bus compressor for either transparent glue
 * or SP-303 style rhythmic groove breathing without over-boosting peaks.
 */
export function applyBusCompressor(compressor, makeupGain, pumpEnabled, now, ramp = 0.04) {
  const threshold = pumpEnabled ? -18 : -6;
  const knee = pumpEnabled ? 12 : 10;
  const ratio = pumpEnabled ? 4.5 : 8;
  const attack = pumpEnabled ? 0.006 : 0.003;
  const release = pumpEnabled ? 0.22 : 0.14;
  const makeup = pumpEnabled ? 1.04 : 0.96;

  if (ramp <= 0) {
    compressor.threshold.value = threshold;
    compressor.knee.value = knee;
    compressor.ratio.value = ratio;
    compressor.attack.value = attack;
    compressor.release.value = release;
    makeupGain.gain.value = makeup;
  } else {
    compressor.threshold.setTargetAtTime(threshold, now, ramp);
    compressor.knee.setTargetAtTime(knee, now, ramp);
    compressor.ratio.setTargetAtTime(ratio, now, ramp);
    compressor.attack.setTargetAtTime(attack, now, ramp);
    compressor.release.setTargetAtTime(release, now, ramp);
    makeupGain.gain.setTargetAtTime(makeup, now, ramp);
  }
}
