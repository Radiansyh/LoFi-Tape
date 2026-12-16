import { LiveAudioEngine } from './audio/liveEngine.js';
import { createDemoTrackBuffer } from './audio/generators.js';
import { exportLofiAudio } from './audio/exporter.js';
import { detectBpm, rateToSemitones, semitonesToRate } from './audio/bpmDetector.js';
import { PRESETS, readParamsFromUrl, buildShareUrl } from './presets.js';
import { SpectrumVisualizer } from './visualizer.js';

const engine = new LiveAudioEngine();
let visualizer = null;
let currentFileName = 'track';
let detectedBpm = null;
let snapToKey = true;
let exportFormat = 'mp3';
let isExporting = false;
let isSeeking = false;
let statusTimer = null;

// DOM Elements
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const demoBtn = document.getElementById('demoBtn');
const playerArea = document.getElementById('playerArea');
const vinylDisc = document.getElementById('vinylDisc');
const trackNameEl = document.getElementById('trackName');
const changeFileBtn = document.getElementById('changeFileBtn');
const visualizerCanvas = document.getElementById('visualizer');

const playBtn = document.getElementById('playBtn');
const iconPlay = document.getElementById('iconPlay');
const iconPause = document.getElementById('iconPause');
const seekBar = document.getElementById('seekBar');
const currentTimeEl = document.getElementById('currentTime');
const totalTimeEl = document.getElementById('totalTime');

const modeLofiBtn = document.getElementById('modeLofi');
const modeOrigBtn = document.getElementById('modeOrig');

const presetList = document.getElementById('presetList');
const shareBtn = document.getElementById('shareBtn');

const speedSlider = document.getElementById('speedSlider');
const snapKeyBtn = document.getElementById('snapKeyBtn');
const cutoffSlider = document.getElementById('cutoffSlider');
const bassSlider = document.getElementById('bassSlider');
const reverbSlider = document.getElementById('reverbSlider');
const driveSlider = document.getElementById('driveSlider');
const pumpBtn = document.getElementById('pumpBtn');
const wobbleSlider = document.getElementById('wobbleSlider');
const ambientSlider = document.getElementById('ambientSlider');

const speedVal = document.getElementById('speedVal');
const cutoffVal = document.getElementById('cutoffVal');
const bassVal = document.getElementById('bassVal');
const reverbVal = document.getElementById('reverbVal');
const driveVal = document.getElementById('driveVal');
const wobbleVal = document.getElementById('wobbleVal');
const ambientVal = document.getElementById('ambientVal');

const ambVinylBtn = document.getElementById('ambVinyl');
const ambRainBtn = document.getElementById('ambRain');

const fmtMp3Btn = document.getElementById('fmtMp3');
const fmtWavBtn = document.getElementById('fmtWav');
const exportBtn = document.getElementById('exportBtn');
const statusNote = document.getElementById('statusNote');
const renderedAudio = document.getElementById('renderedAudio');
const customPresetForm = document.getElementById('customPresetForm');
const presetNameInput = document.getElementById('presetNameInput');
const presetCategory = document.getElementById('presetCategory');

let previewBlobUrl = null;
const allPresets = [...PRESETS];

// --- Initialization ---

function init() {
  const initialParams = readParamsFromUrl();
  engine.setParams(initialParams);

  loadSavedCustomPresets();
  renderPresets();
  syncControlsFromParams(engine.params);
  bindEvents();
  seedPreviewAudioPlayer();

  engine.onEnded = () => {
    updatePlayStateUI();
    seekBar.value = '0';
    currentTimeEl.textContent = '0:00';
  };

  requestAnimationFrame(updateProgressLoop);
}

function loadSavedCustomPresets() {
  try {
    const raw = localStorage.getItem('lofi_custom_presets');
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (Array.isArray(saved)) {
      saved.forEach((item) => {
        if (item && item.id && item.name && item.params) {
          allPresets.push(item);
        }
      });
    }
  } catch {
    // Ignore storage errors
  }
}

async function seedPreviewAudioPlayer() {
  if (!renderedAudio) return;
  try {
    const sampleBuf = await createDemoTrackBuffer();
    const { blob } = await exportLofiAudio(sampleBuf, engine.params, 'wav');
    updateRenderedPreview(blob);
  } catch {
    // Ignore preview seed error
  }
}

function updateRenderedPreview(blob) {
  if (!renderedAudio) return;
  if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
  previewBlobUrl = URL.createObjectURL(blob);
  renderedAudio.src = previewBlobUrl;
}

function renderPresets() {
  presetList.innerHTML = '';
  allPresets.forEach((preset) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.dataset.presetId = preset.id;
    btn.textContent = preset.name;
    if (preset.note) btn.title = preset.note;
    btn.addEventListener('click', () => {
      engine.setParams(preset.params);
      syncControlsFromParams(engine.params);
      highlightMatchingPreset();
    });
    presetList.appendChild(btn);
  });
  highlightMatchingPreset();
}

function highlightMatchingPreset() {
  const p = engine.params;
  const buttons = presetList.querySelectorAll('.preset-btn');
  buttons.forEach((btn) => {
    const preset = allPresets.find((x) => x.id === btn.dataset.presetId);
    const match = preset &&
      Math.abs(preset.params.speed - p.speed) < 0.005 &&
      Math.abs(preset.params.cutoff - p.cutoff) < 20 &&
      Math.abs(preset.params.bassBoost - p.bassBoost) < 0.15 &&
      Math.abs(preset.params.reverb - p.reverb) < 0.01 &&
      Math.abs(preset.params.ambient - p.ambient) < 0.01 &&
      Math.abs(preset.params.wobble - p.wobble) < 0.01 &&
      Math.abs(preset.params.drive - p.drive) < 0.01 &&
      preset.params.pump === p.pump &&
      preset.params.ambientMode === p.ambientMode;
    btn.classList.toggle('active', Boolean(match));
  });
}

function formatSpeedReadout(speed) {
  const st = rateToSemitones(speed);
  const stStr = Math.abs(st) < 0.05
    ? '0 st'
    : `${st > 0 ? '+' : ''}${snapToKey ? Math.round(st) : st.toFixed(1)} st`;

  if (detectedBpm) {
    const slowedBpm = Math.round(detectedBpm * speed);
    return `${speed.toFixed(2)}× · ${stStr} · ${slowedBpm} BPM`;
  }
  return `${speed.toFixed(2)}× · ${stStr}`;
}

function syncControlsFromParams(p) {
  speedSlider.value = String(p.speed);
  cutoffSlider.value = String(p.cutoff);
  bassSlider.value = String(p.bassBoost);
  reverbSlider.value = String(p.reverb);
  driveSlider.value = String(p.drive);
  wobbleSlider.value = String(p.wobble);
  ambientSlider.value = String(p.ambient);

  speedVal.textContent = formatSpeedReadout(p.speed);
  cutoffVal.textContent = p.cutoff >= 1000
    ? `${(p.cutoff / 1000).toFixed(1)} kHz`
    : `${Math.round(p.cutoff)} Hz`;
  bassVal.textContent = Math.abs(p.bassBoost) < 0.05
    ? '0 dB'
    : `${p.bassBoost > 0 ? '+' : ''}${p.bassBoost.toFixed(1)} dB`;
  reverbVal.textContent = `${Math.round((p.reverb / 0.85) * 100)}%`;
  driveVal.textContent = `${Math.round(p.drive * 100)}%`;
  wobbleVal.textContent = `${Math.round(p.wobble * 100)}%`;
  ambientVal.textContent = `${Math.round((p.ambient / 0.5) * 100)}%`;

  snapKeyBtn.classList.toggle('active', snapToKey);
  pumpBtn.classList.toggle('active', p.pump);
  ambVinylBtn.classList.toggle('active', p.ambientMode === 'vinyl');
  ambRainBtn.classList.toggle('active', p.ambientMode === 'rain');

  updateVinylSpinSpeed();
}

// --- File & Sample Loading ---

async function handleAudioFile(file) {
  if (!file) return;
  setStatus('Loading audio...');
  try {
    const decoded = await engine.loadFile(file);
    detectedBpm = detectBpm(decoded);
    currentFileName = file.name.replace(/\.[^/.]+$/, '') || 'track';
    showLoadedTrack(file.name);
    syncControlsFromParams(engine.params);
    await engine.play();
    updatePlayStateUI();
    setStatus('');
  } catch {
    setStatus('Could not decode this audio file. Try an MP3 or WAV.');
  }
}

async function handleLoadDemo() {
  setStatus('Preparing sample...');
  demoBtn.disabled = true;
  try {
    const buffer = await createDemoTrackBuffer();
    engine.loadBuffer(buffer);
    detectedBpm = detectBpm(buffer);
    currentFileName = 'sample-loop';
    showLoadedTrack('Sample Loop');
    syncControlsFromParams(engine.params);
    await engine.play();
    updatePlayStateUI();
    setStatus('');
  } catch {
    setStatus('Could not prepare sample track.');
  } finally {
    demoBtn.disabled = false;
  }
}

function showLoadedTrack(displayName) {
  dropzone.classList.add('hidden');
  playerArea.classList.remove('hidden');
  trackNameEl.textContent = displayName;
  exportBtn.disabled = false;
  totalTimeEl.textContent = formatTime(engine.getEffectiveDuration());
  currentTimeEl.textContent = '0:00';
  seekBar.value = '0';

  if (!visualizer) {
    visualizer = new SpectrumVisualizer(visualizerCanvas, engine);
    visualizer.start();
  }
}

// --- Playback & UI Updates ---

function updatePlayStateUI() {
  iconPlay.classList.toggle('hidden', engine.isPlaying);
  iconPause.classList.toggle('hidden', !engine.isPlaying);
  playBtn.setAttribute('aria-label', engine.isPlaying ? 'Pause' : 'Play');
  vinylDisc.classList.toggle('spinning', engine.isPlaying);
  updateVinylSpinSpeed();
}

function updateVinylSpinSpeed() {
  const rate = engine.isBypassed ? 1.0 : engine.params.speed;
  vinylDisc.style.animationDuration = `${(2.0 / rate).toFixed(2)}s`;
}

function setBypassUI(bypassed) {
  engine.setBypass(bypassed);
  modeLofiBtn.classList.toggle('active', !bypassed);
  modeOrigBtn.classList.toggle('active', bypassed);
  updateVinylSpinSpeed();
}

function updateProgressLoop() {
  if (engine.buffer && !isSeeking) {
    const dur = engine.getDuration();
    const cur = engine.getCurrentTime();
    if (dur > 0) {
      seekBar.value = String(Math.round((cur / dur) * 1000));
    }
    currentTimeEl.textContent = formatTime(engine.getEffectiveCurrentTime());
    totalTimeEl.textContent = formatTime(engine.getEffectiveDuration());
  }
  requestAnimationFrame(updateProgressLoop);
}

// --- Export ---

async function handleExport() {
  if (!engine.buffer || isExporting) return;
  isExporting = true;
  exportBtn.disabled = true;
  const origLabel = exportBtn.textContent;

  try {
    const { blob, renderMs } = await exportLofiAudio(
      engine.buffer,
      engine.params,
      exportFormat,
      (_progress, label) => {
        exportBtn.textContent = label;
      }
    );

    updateRenderedPreview(blob);

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentFileName}-lofi.${exportFormat}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    const secs = (renderMs / 1000).toFixed(2);
    setStatus(`Exported ${exportFormat.toUpperCase()} in ${secs}s`, 4000);
  } catch (err) {
    setStatus(err.message || 'Export failed.');
  } finally {
    isExporting = false;
    exportBtn.disabled = !engine.buffer;
    exportBtn.textContent = origLabel;
  }
}

// --- Events ---

function bindEvents() {
  dropzone.addEventListener('click', (e) => {
    if (e.target === demoBtn) return;
    fileInput.click();
  });

  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  // Allow dropping a new MP3 anywhere on the page without opening it in the browser tab
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleAudioFile(file);
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handleAudioFile(file);
    fileInput.value = '';
  });

  changeFileBtn.addEventListener('click', () => fileInput.click());
  demoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    handleLoadDemo();
  });

  playBtn.addEventListener('click', async () => {
    if (engine.isPlaying) {
      engine.pause();
    } else {
      await engine.play();
    }
    updatePlayStateUI();
  });

  seekBar.addEventListener('pointerdown', () => { isSeeking = true; });
  seekBar.addEventListener('input', () => {
    if (!engine.buffer) return;
    const ratio = Number(seekBar.value) / 1000;
    currentTimeEl.textContent = formatTime(ratio * engine.getEffectiveDuration());
  });
  seekBar.addEventListener('change', () => {
    engine.seekRatio(Number(seekBar.value) / 1000);
    isSeeking = false;
  });

  modeLofiBtn.addEventListener('click', () => setBypassUI(false));
  modeOrigBtn.addEventListener('click', () => setBypassUI(true));

  // Sliders
  speedSlider.addEventListener('input', () => {
    let speed = Number(speedSlider.value);
    if (snapToKey) {
      const snappedSt = Math.round(rateToSemitones(speed));
      speed = Math.max(0.7, Math.min(1.0, semitonesToRate(snappedSt)));
    }
    engine.setParams({ speed });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  snapKeyBtn.addEventListener('click', () => {
    snapToKey = !snapToKey;
    if (snapToKey) {
      const snappedSt = Math.round(rateToSemitones(engine.params.speed));
      const speed = Math.max(0.7, Math.min(1.0, semitonesToRate(snappedSt)));
      engine.setParams({ speed });
    }
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  cutoffSlider.addEventListener('input', () => {
    const cutoff = Number(cutoffSlider.value);
    engine.setParams({ cutoff });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  bassSlider.addEventListener('input', () => {
    const bassBoost = Number(bassSlider.value);
    engine.setParams({ bassBoost });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  bassSlider.addEventListener('dblclick', () => {
    engine.setParams({ bassBoost: 0 });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  reverbSlider.addEventListener('input', () => {
    const reverb = Number(reverbSlider.value);
    engine.setParams({ reverb });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  driveSlider.addEventListener('input', () => {
    const drive = Number(driveSlider.value);
    engine.setParams({ drive });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  pumpBtn.addEventListener('click', () => {
    engine.setParams({ pump: !engine.params.pump });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  wobbleSlider.addEventListener('input', () => {
    const wobble = Number(wobbleSlider.value);
    engine.setParams({ wobble });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  ambientSlider.addEventListener('input', () => {
    const ambient = Number(ambientSlider.value);
    engine.setParams({ ambient });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  ambVinylBtn.addEventListener('click', () => {
    engine.setParams({ ambientMode: 'vinyl' });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  ambRainBtn.addEventListener('click', () => {
    engine.setParams({ ambientMode: 'rain' });
    syncControlsFromParams(engine.params);
    highlightMatchingPreset();
  });

  // Format selector
  fmtMp3Btn.addEventListener('click', () => {
    exportFormat = 'mp3';
    fmtMp3Btn.classList.add('active');
    fmtWavBtn.classList.remove('active');
  });

  fmtWavBtn.addEventListener('click', () => {
    exportFormat = 'wav';
    fmtWavBtn.classList.add('active');
    fmtMp3Btn.classList.remove('active');
  });

  exportBtn.addEventListener('click', handleExport);

  // Share preset URL
  shareBtn.addEventListener('click', async () => {
    const url = buildShareUrl(engine.params);
    window.history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Settings link copied', 2200);
    } catch {
      setStatus('URL updated in address bar', 2200);
    }
  });

  // Custom preset form (Modul 12)
  if (customPresetForm) {
    customPresetForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = presetNameInput.value.trim();
      if (!name) return;
      const category = presetCategory ? presetCategory.value : 'Custom';
      const notesEl = document.getElementById('presetNotes');
      const note = notesEl && notesEl.value.trim()
        ? `${category} — ${notesEl.value.trim()}`
        : category;

      const customItem = {
        id: `custom_${Date.now()}`,
        name,
        note,
        params: { ...engine.params },
      };
      allPresets.push(customItem);

      try {
        const saved = allPresets.filter((p) => String(p.id).startsWith('custom_'));
        localStorage.setItem('lofi_custom_presets', JSON.stringify(saved));
      } catch {
        // Ignore storage errors
      }

      renderPresets();
      customPresetForm.reset();
      setStatus(`Saved preset "${name}"`, 2600);
    });
  }

  // Keyboard shortcuts: Space = Play/Pause, Hold B = Original Bypass
  window.addEventListener('keydown', async (e) => {
    const tag = e.target.tagName;
    if ((tag === 'INPUT' && e.target.type !== 'range') || tag === 'TEXTAREA' || tag === 'SELECT') {
      return;
    }
    if (!engine.buffer) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (engine.isPlaying) engine.pause();
      else await engine.play();
      updatePlayStateUI();
    } else if (e.key.toLowerCase() === 'b' && !e.repeat) {
      setBypassUI(true);
    }
  });

  window.addEventListener('keyup', (e) => {
    const tag = e.target.tagName;
    if ((tag === 'INPUT' && e.target.type !== 'range') || tag === 'TEXTAREA' || tag === 'SELECT') {
      return;
    }
    if (e.key.toLowerCase() === 'b' && engine.buffer) {
      setBypassUI(false);
    }
  });
}

// --- Helpers ---

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function setStatus(message, autoClearMs = 0) {
  if (statusTimer) clearTimeout(statusTimer);
  statusNote.textContent = message;
  if (autoClearMs > 0) {
    statusTimer = setTimeout(() => {
      statusNote.textContent = '';
    }, autoClearMs);
  }
}

init();
