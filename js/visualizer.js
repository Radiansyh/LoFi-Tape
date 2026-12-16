/**
 * Minimalist HiDPI Canvas 2D frequency visualizer.
 * Visually reflects low-pass filter roll-off on the right side of the spectrum.
 */
export class SpectrumVisualizer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./audio/liveEngine.js').LiveAudioEngine} engine
   */
  constructor(canvas, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.engine = engine;
    this.rafId = null;
    this.barCount = 40;
    this.smoothed = new Float32Array(this.barCount);
    this.dataArray = null;

    this._resize();
    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = rect.width;
    this.height = rect.height;
  }

  start() {
    if (this.rafId) return;
    const draw = () => {
      this._renderFrame();
      this.rafId = requestAnimationFrame(draw);
    };
    this.rafId = requestAnimationFrame(draw);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _renderFrame() {
    if (!this.width || !this.height) this._resize();
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.clearRect(0, 0, w, h);

    const analyser = this.engine.getAnalyser();
    if (analyser && this.engine.isPlaying) {
      if (!this.dataArray || this.dataArray.length !== analyser.frequencyBinCount) {
        this.dataArray = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getByteFrequencyData(this.dataArray);
    }

    const gap = 3;
    const barW = Math.max(2, (w - gap * (this.barCount - 1)) / this.barCount);
    const activeColor = this.engine.isBypassed ? '#8a857e' : '#c8643a';
    const idleColor = '#322f2c';

    for (let i = 0; i < this.barCount; i++) {
      let target = 0.04;

      if (this.dataArray && this.engine.isPlaying) {
        // Map bars across usable frequency bins (emphasizing audible 60Hz - 10kHz range)
        const binIndex = Math.min(
          this.dataArray.length - 1,
          Math.floor((i / this.barCount) * (this.dataArray.length * 0.72))
        );
        target = Math.max(0.04, this.dataArray[binIndex] / 255);
      }

      // Smooth falloff
      this.smoothed[i] += (target - this.smoothed[i]) * (target > this.smoothed[i] ? 0.42 : 0.14);

      const barH = Math.max(2, this.smoothed[i] * (h - 6));
      const x = i * (barW + gap);
      const y = h - barH;

      ctx.fillStyle = this.engine.isPlaying ? activeColor : idleColor;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 1.5);
      ctx.fill();
    }
  }
}
