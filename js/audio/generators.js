/**
 * Pure mathematical audio generators (zero external audio assets).
 * All functions accept any BaseAudioContext (AudioContext or OfflineAudioContext).
 */

/**
 * Generates a smooth, loudness-compensated tanh transfer curve for gentle
 * analog tape warmth via WaveShaperNode (zero DC offset, zero hard clipping).
 *
 * @param {number} drive - Normalized drive [0..1]
 * @param {number} [samples=2048]
 * @returns {Float32Array}
 */
export function createTapeSaturationCurve(drive = 0.2, samples = 2048) {
  const curve = new Float32Array(samples);
  const k = 1 + drive * 2.1;
  const norm = Math.tanh(k);
  // Automatic gain compensation prevents drive from blowing up bass/RMS
  const gainComp = 1 / (1 + drive * 0.42);

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    if (drive <= 0.001) {
      curve[i] = x;
    } else {
      curve[i] = (Math.tanh(k * x) / norm) * gainComp;
    }
  }

  return curve;
}

/**
 * Generates a C1-continuous transparent mastering soft-ceiling curve covering
 * input levels [-2.0 .. +2.0] (when preceded by a 0.5x pre-scale GainNode).
 * Linear unity gain up to |x| = 0.82, smoothly rounding asymptotically to 0.98.
 *
 * @param {number} [samples=4096]
 * @returns {Float32Array}
 */
export function createSoftCeilingCurve(samples = 4096) {
  const curve = new Float32Array(samples);
  const knee = 0.82;
  const headroom = 0.16; // 0.82 + 0.16 = 0.98 max output ceiling

  for (let i = 0; i < samples; i++) {
    const u = (i * 2) / (samples - 1) - 1; // WaveShaper domain [-1..1]
    const x = u * 2.0;                      // True signal level [-2..2]
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      curve[i] = Math.sign(x) * (knee + headroom * Math.tanh((ax - knee) / headroom));
    }
  }

  return curve;
}

/**
 * Generates a stereo Impulse Response (IR) with exponential decay and
 * warm air-absorption damping for ConvolverNode reverb.
 *
 * @param {BaseAudioContext} ctx
 * @param {number} duration - Tail length in seconds
 * @param {number} decay - Exponential decay curve factor
 * @returns {AudioBuffer}
 */
export function createReverbIR(ctx, duration = 2.6, decay = 2.8) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, sampleRate);
  const fadeInSamples = Math.floor(sampleRate * 0.012);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const env = Math.pow(1 - progress, decay);
      const attack = i < fadeInSamples ? i / fadeInSamples : 1;
      const white = Math.random() * 2 - 1;
      // Progressive high-frequency damping (natural warm room absorption)
      const damp = 0.45 - progress * 0.25;
      lp += damp * (white - lp);
      data[i] = lp * env * attack;
    }
  }

  return impulse;
}

/**
 * Generates a seamless looping stereo ambient buffer ('vinyl' or 'rain')
 * using Paul Kellet's Pink Noise filter + procedural dust impulses.
 *
 * @param {BaseAudioContext} ctx
 * @param {'vinyl' | 'rain'} mode
 * @param {number} duration - Loop duration in seconds
 * @returns {AudioBuffer}
 */
export function createAmbientBuffer(ctx, mode = 'vinyl', duration = 6) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    // Paul Kellet pink noise state variables
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let prevRain = 0;
    let crackleEnv = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;

      if (mode === 'rain') {
        // Gentle low-passed pink noise with subtle rain intensity breath
        const breath = 0.85 + 0.15 * Math.sin((2 * Math.PI * i) / length);
        prevRain = prevRain * 0.55 + pink * 0.45;
        // Occasional soft droplet tick
        const drop = Math.random() > 0.9996 ? (Math.random() * 2 - 1) * 0.12 : 0;
        out[i] = (prevRain * 0.65 + drop) * breath;
      } else {
        // Vinyl floor hiss + sparse dust crackles & pops
        if (Math.random() > 0.99935) {
          crackleEnv = (Math.random() * 0.65 + 0.25) * (Math.random() > 0.5 ? 1 : -1);
        } else if (Math.random() > 0.99993) {
          crackleEnv = (Math.random() * 0.9 + 0.5) * (Math.random() > 0.5 ? 1 : -1);
        } else {
          crackleEnv *= 0.82;
        }
        out[i] = pink * 0.22 + crackleEnv * 0.55;
      }
    }

    // Seamless crossfade at loop boundary (last 80ms -> first 80ms)
    const fadeLen = Math.min(Math.floor(sampleRate * 0.08), Math.floor(length / 4));
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      out[i] = out[i] * t + out[length - fadeLen + i] * (1 - t);
    }
  }

  return buffer;
}

/**
 * Synthesizes a clean, bright 16-second pop electric-piano loop so users
 * can test the converter in 1 click without uploading an MP3 first.
 *
 * @param {number} sampleRate
 * @returns {Promise<AudioBuffer>}
 */
export async function createDemoTrackBuffer(sampleRate = 44100) {
  const bpm = 108;
  const beat = 60 / bpm;
  const bars = 8;
  const duration = bars * 4 * beat;
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.72;
  master.connect(offline.destination);

  // Bright pop progression: Cmaj9 -> Am9 -> Fmaj9 -> G6 (repeated twice)
  const chords = [
    [261.63, 329.63, 392.0, 493.88, 587.33],
    [220.0, 261.63, 329.63, 392.0, 493.88],
    [174.61, 220.0, 261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66, 329.63, 440.0],
  ];

  const melody = [
    [0, 659.25, 1.5], [1.5, 587.33, 1.0], [2.5, 523.25, 1.5],
    [4, 493.88, 1.5], [5.5, 523.25, 1.0], [6.5, 587.33, 1.5],
    [8, 659.25, 1.5], [9.5, 783.99, 1.0], [10.5, 659.25, 1.5],
    [12, 587.33, 2.0], [14, 523.25, 2.0],
  ];

  // Electric piano chords
  for (let bar = 0; bar < bars; bar++) {
    const start = bar * 4 * beat;
    const notes = chords[bar % chords.length];
    notes.forEach((freq, idx) => {
      const osc = offline.createOscillator();
      const harmonic = offline.createOscillator();
      const gain = offline.createGain();

      osc.type = 'triangle';
      osc.frequency.value = freq;
      harmonic.type = 'sine';
      harmonic.frequency.value = freq * 2;

      const hGain = offline.createGain();
      hGain.gain.value = 0.14;

      const noteStart = start + idx * 0.025;
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.11, noteStart + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.045, noteStart + beat * 2.5);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 4 * beat);

      osc.connect(gain);
      harmonic.connect(hGain);
      hGain.connect(gain);
      gain.connect(master);

      osc.start(noteStart);
      harmonic.start(noteStart);
      osc.stop(start + 4 * beat + 0.05);
      harmonic.stop(start + 4 * beat + 0.05);
    });
  }

  // Crisp top melody (repeated across 2x 4-bar phrases)
  for (let phrase = 0; phrase < 2; phrase++) {
    const offsetBeats = phrase * 16;
    melody.forEach(([b, freq, len]) => {
      const t = (offsetBeats + b) * beat;
      const osc = offline.createOscillator();
      const gain = offline.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + len * beat);

      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + len * beat + 0.05);
    });
  }

  // Simple crisp pop beat (kick + hi-hat) so low-pass filter contrast is unmistakable
  const hatBuffer = offline.createBuffer(1, Math.floor(sampleRate * 0.06), sampleRate);
  const hatData = hatBuffer.getChannelData(0);
  for (let i = 0; i < hatData.length; i++) {
    hatData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / hatData.length, 4);
  }

  const totalBeats = bars * 4;
  for (let b = 0; b < totalBeats; b++) {
    const t = b * beat;

    // Kick on beats 1 and 3
    if (b % 2 === 0) {
      const kickOsc = offline.createOscillator();
      const kickGain = offline.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(130, t);
      kickOsc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      kickGain.gain.setValueAtTime(0.32, t);
      kickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      kickOsc.connect(kickGain);
      kickGain.connect(master);
      kickOsc.start(t);
      kickOsc.stop(t + 0.28);
    }

    // Crisp 8th-note hi-hats (rich high frequencies > 5kHz)
    for (let sub = 0; sub < 2; sub++) {
      const ht = t + sub * (beat / 2);
      const hatSrc = offline.createBufferSource();
      hatSrc.buffer = hatBuffer;
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6500;
      const hg = offline.createGain();
      hg.gain.value = sub === 0 ? 0.1 : 0.055;
      hatSrc.connect(hp);
      hp.connect(hg);
      hg.connect(master);
      hatSrc.start(ht);
    }
  }

  return offline.startRendering();
}
