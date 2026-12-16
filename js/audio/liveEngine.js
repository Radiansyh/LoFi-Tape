import {
  buildLofiGraph,
  applyBusCompressor,
  computeHeadroomTrim,
  DEFAULT_PARAMS,
} from './graph.js';
import {
  createReverbIR,
  createAmbientBuffer,
  createTapeSaturationCurve,
} from './generators.js';

export class LiveAudioEngine {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {AudioBuffer | null} */
    this.buffer = null;
    this.params = { ...DEFAULT_PARAMS };

    this.isPlaying = false;
    this.isBypassed = false;

    /** Track position in original (1.0x) buffer seconds */
    this.trackOffset = 0;
    this.lastClockTime = 0;
    this.activeRate = this.params.speed;
    this.playGeneration = 0;

    this.graph = null;
    this.cachedIR = null;
    this.cachedAmbient = { vinyl: null, rain: null };

    /** @type {(() => void) | null} */
    this.onEnded = null;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.cachedIR = createReverbIR(this.ctx);
      this.cachedAmbient.vinyl = createAmbientBuffer(this.ctx, 'vinyl');
      this.cachedAmbient.rain = createAmbientBuffer(this.ctx, 'rain');
    }
    return this.ctx;
  }

  /**
   * Decodes an uploaded File/Blob (MP3, WAV, M4A, OGG, FLAC).
   * @param {File} file
   * @returns {Promise<AudioBuffer>}
   */
  async loadFile(file) {
    const ctx = this._ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    this.loadBuffer(decoded);
    return decoded;
  }

  /**
   * Loads an already-decoded AudioBuffer and resets playback state.
   * @param {AudioBuffer} audioBuffer
   */
  loadBuffer(audioBuffer) {
    this.stop();
    this._ensureContext();
    this.buffer = audioBuffer;
    this.trackOffset = 0;
  }

  getDuration() {
    return this.buffer ? this.buffer.duration : 0;
  }

  getCurrentTime() {
    if (!this.buffer) return 0;
    if (!this.isPlaying || !this.ctx) {
      return Math.min(this.trackOffset, this.buffer.duration);
    }
    const elapsed = (this.ctx.currentTime - this.lastClockTime) * this.activeRate;
    return Math.min(this.trackOffset + elapsed, this.buffer.duration);
  }

  /** Effective duration after playbackRate slowdown (for display) */
  getEffectiveDuration() {
    const rate = this.isBypassed ? 1.0 : this.params.speed;
    return this.buffer ? this.buffer.duration / rate : 0;
  }

  getEffectiveCurrentTime() {
    const rate = this.isBypassed ? 1.0 : this.params.speed;
    return this.getCurrentTime() / rate;
  }

  getAnalyser() {
    return this.graph ? this.graph.analyser : null;
  }

  async play() {
    if (!this.buffer || this.isPlaying) return;
    const ctx = this._ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (this.trackOffset >= this.buffer.duration - 0.05) {
      this.trackOffset = 0;
    }

    const gen = ++this.playGeneration;
    const ambientBuf = this.cachedAmbient[this.params.ambientMode] || this.cachedAmbient.vinyl;

    this.graph = buildLofiGraph(ctx, this.buffer, this.params, {
      reverbIR: this.cachedIR,
      ambientBuffer: ambientBuf,
      withAnalyser: true,
      bypassed: this.isBypassed,
    });

    this.activeRate = this.isBypassed ? 1.0 : this.params.speed;
    this.lastClockTime = ctx.currentTime;
    this.isPlaying = true;

    this.graph.source.onended = () => {
      if (gen !== this.playGeneration || !this.isPlaying) return;
      this.isPlaying = false;
      this.trackOffset = 0;
      this._teardownGraph();
      if (this.onEnded) this.onEnded();
    };

    this.graph.lfo.start();
    this.graph.ambientSource.start();
    this.graph.source.start(0, this.trackOffset);
  }

  pause() {
    if (!this.isPlaying || !this.ctx) return;
    this._snapshotOffset();
    this.isPlaying = false;
    this.playGeneration++;
    this._teardownGraph();
  }

  stop() {
    this.isPlaying = false;
    this.playGeneration++;
    this.trackOffset = 0;
    this._teardownGraph();
  }

  /**
   * Seeks to a normalized position [0..1] of the track.
   * @param {number} ratio
   */
  seekRatio(ratio) {
    if (!this.buffer) return;
    const clamped = Math.max(0, Math.min(0.999, ratio));
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.isPlaying = false;
      this.playGeneration++;
      this._teardownGraph();
    }
    this.trackOffset = clamped * this.buffer.duration;
    if (wasPlaying) {
      this.play();
    }
  }

  /**
   * Updates one or more parameters in real time with smooth AudioParam ramps.
   * @param {Partial<typeof DEFAULT_PARAMS>} next
   */
  setParams(next) {
    const prevMode = this.params.ambientMode;
    this.params = { ...this.params, ...next };

    if (!this.isPlaying || !this.graph || !this.ctx) return;

    const now = this.ctx.currentTime;
    const ramp = 0.035;

    // Hot-swap ambient texture (vinyl <-> rain) seamlessly without restarting song
    if (next.ambientMode && next.ambientMode !== prevMode) {
      try { this.graph.ambientSource.stop(); } catch { /* ignore */ }
      try { this.graph.ambientSource.disconnect(); } catch { /* ignore */ }

      const newAmb = this.ctx.createBufferSource();
      newAmb.buffer = this.cachedAmbient[next.ambientMode];
      newAmb.loop = true;
      newAmb.connect(this.graph.ambientGain);
      newAmb.start();
      this.graph.ambientSource = newAmb;
    }

    if (this.isBypassed) return;

    if (next.speed !== undefined) {
      this._snapshotOffset();
      this.activeRate = this.params.speed;
      this.graph.source.playbackRate.setTargetAtTime(this.params.speed, now, ramp);
    }
    if (next.cutoff !== undefined) {
      this.graph.lowpass.frequency.setTargetAtTime(this.params.cutoff, now, ramp);
    }
    if (next.reverb !== undefined) {
      this.graph.dryGain.gain.setTargetAtTime(1 - this.params.reverb * 0.4, now, ramp);
      this.graph.wetGain.gain.setTargetAtTime(this.params.reverb * 0.78, now, ramp);
    }
    if (next.ambient !== undefined) {
      this.graph.ambientGain.gain.setTargetAtTime(this.params.ambient, now, ramp);
    }
    if (next.wobble !== undefined) {
      this.graph.lfoGain.gain.setTargetAtTime(this.params.wobble * 28, now, ramp);
    }
    if (next.drive !== undefined) {
      this.graph.saturator.curve = createTapeSaturationCurve(this.params.drive);
    }
    if (next.lowCut !== undefined) {
      this.graph.highpass.frequency.setTargetAtTime(this.params.lowCut, now, ramp);
    }
    if (next.bassBoost !== undefined) {
      this.graph.lowshelf.gain.setTargetAtTime(this.params.bassBoost, now, ramp);
      this.graph.inputGain.gain.setTargetAtTime(
        computeHeadroomTrim(this.params.bassBoost, false),
        now,
        ramp
      );
    }
    if (next.stereoWidth !== undefined) {
      const same = (1 + this.params.stereoWidth) * 0.5;
      const cross = (1 - this.params.stereoWidth) * 0.5;
      this.graph.wLL.gain.setTargetAtTime(same, now, ramp);
      this.graph.wRR.gain.setTargetAtTime(same, now, ramp);
      this.graph.wLR.gain.setTargetAtTime(cross, now, ramp);
      this.graph.wRL.gain.setTargetAtTime(cross, now, ramp);
    }
    if (next.pump !== undefined) {
      applyBusCompressor(this.graph.compressor, this.graph.makeupGain, this.params.pump, now, ramp);
    }
  }

  /**
   * Smooth A/B Bypass toggle (Original Pop <-> Lo-Fi) with vinyl spin-down/up feel.
   * @param {boolean} bypassed
   */
  setBypass(bypassed) {
    if (this.isBypassed === bypassed) return;
    this.isBypassed = bypassed;

    if (!this.isPlaying || !this.graph || !this.ctx) return;

    this._snapshotOffset();
    const now = this.ctx.currentTime;
    const targetRate = bypassed ? 1.0 : this.params.speed;
    this.activeRate = targetRate;

    // 70ms time constant produces a subtle vinyl brake / spin-up transition
    const t = 0.07;
    this.graph.source.playbackRate.setTargetAtTime(targetRate, now, t);
    this.graph.inputGain.gain.setTargetAtTime(
      computeHeadroomTrim(this.params.bassBoost, bypassed),
      now,
      t
    );
    this.graph.saturator.curve = createTapeSaturationCurve(bypassed ? 0 : this.params.drive);
    this.graph.highpass.frequency.setTargetAtTime(bypassed ? 20 : this.params.lowCut, now, t);
    this.graph.lowshelf.gain.setTargetAtTime(bypassed ? 0 : this.params.bassBoost, now, t);
    this.graph.lowpass.frequency.setTargetAtTime(bypassed ? 20000 : this.params.cutoff, now, t);
    this.graph.dryGain.gain.setTargetAtTime(bypassed ? 1.0 : 1 - this.params.reverb * 0.4, now, t);
    this.graph.wetGain.gain.setTargetAtTime(bypassed ? 0 : this.params.reverb * 0.78, now, t);
    this.graph.ambientGain.gain.setTargetAtTime(bypassed ? 0 : this.params.ambient, now, t);
    this.graph.lfoGain.gain.setTargetAtTime(bypassed ? 0 : this.params.wobble * 28, now, t);

    const w = bypassed ? 1.0 : this.params.stereoWidth;
    const same = (1 + w) * 0.5;
    const cross = (1 - w) * 0.5;
    this.graph.wLL.gain.setTargetAtTime(same, now, t);
    this.graph.wRR.gain.setTargetAtTime(same, now, t);
    this.graph.wLR.gain.setTargetAtTime(cross, now, t);
    this.graph.wRL.gain.setTargetAtTime(cross, now, t);

    applyBusCompressor(this.graph.compressor, this.graph.makeupGain, !bypassed && this.params.pump, now, t);
  }

  _snapshotOffset() {
    if (!this.ctx) return;
    const elapsed = (this.ctx.currentTime - this.lastClockTime) * this.activeRate;
    this.trackOffset = Math.min(this.trackOffset + elapsed, this.buffer ? this.buffer.duration : 0);
    this.lastClockTime = this.ctx.currentTime;
  }

  _teardownGraph() {
    if (!this.graph) return;
    const { source, lfo, ambientSource } = this.graph;
    for (const node of [source, lfo, ambientSource]) {
      try { node.stop(); } catch { /* already stopped */ }
    }
    this.graph.disconnect();
    this.graph = null;
  }
}
