/**
 * Lightweight client-side BPM estimator using low-frequency onset flux
 * and autocorrelation. Runs in ~10-20ms on a decoded AudioBuffer.
 *
 * @param {AudioBuffer} audioBuffer
 * @returns {number | null} Estimated BPM in [68..165] range, or null if too quiet/short
 */
export function detectBpm(audioBuffer) {
  if (!audioBuffer || audioBuffer.duration < 4) return null;

  const sampleRate = audioBuffer.sampleRate;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  // Analyze up to 24 seconds from the middle of the track (avoids silent intros)
  const maxSamples = Math.min(ch0.length, Math.floor(sampleRate * 24));
  const startSample = Math.floor((ch0.length - maxSamples) / 2);

  // Downsample energy envelope to 100 Hz (10ms frames)
  const envRate = 100;
  const hop = Math.max(1, Math.floor(sampleRate / envRate));
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 300) return null;

  const energy = new Float32Array(frameCount);
  // Simple 1-pole low-pass (~180 Hz) to emphasize kick/bass pulse
  const alpha = (2 * Math.PI * 180) / (2 * Math.PI * 180 + sampleRate);
  let lp = 0;

  for (let f = 0; f < frameCount; f++) {
    const base = startSample + f * hop;
    let sumSq = 0;
    for (let i = 0; i < hop; i++) {
      const idx = base + i;
      const mono = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
      lp += alpha * (mono - lp);
      sumSq += lp * lp;
    }
    energy[f] = Math.sqrt(sumSq / hop);
  }

  // Half-wave rectified onset flux (positive energy increases)
  const flux = new Float32Array(frameCount);
  let totalFlux = 0;
  for (let i = 1; i < frameCount; i++) {
    const diff = energy[i] - energy[i - 1];
    if (diff > 0) {
      flux[i] = diff;
      totalFlux += diff;
    }
  }
  if (totalFlux < 1e-4) return null;

  // Autocorrelation across candidate tempos (68 - 165 BPM)
  const minBpm = 68;
  const maxBpm = 165;
  let bestBpm = null;
  let bestScore = -1;

  for (let bpm = minBpm; bpm <= maxBpm; bpm++) {
    const lag = Math.round((60 / bpm) * envRate);
    let corr = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      corr += flux[i] * flux[i + lag];
    }
    corr /= limit;

    // Gentle perceptual prior centered around 108 BPM to reduce octave errors
    const prior = Math.exp(-0.5 * Math.pow((Math.log2(bpm / 108)) / 0.45, 2));
    const score = corr * (0.75 + 0.25 * prior);

    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  return bestBpm;
}

/** Converts playbackRate to semitone offset (12-TET). */
export function rateToSemitones(rate) {
  return 12 * Math.log2(rate);
}

/** Converts exact semitone offset to playbackRate (12-TET). */
export function semitonesToRate(semitones) {
  return Math.pow(2, semitones / 12);
}
