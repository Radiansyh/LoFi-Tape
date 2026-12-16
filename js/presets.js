import { DEFAULT_PARAMS } from './audio/graph.js';

export const PRESETS = [
  {
    id: 'midnight',
    name: 'Midnight Study',
    params: {
      speed: 0.8409, // -3 st (exact 12-TET)
      cutoff: 1850,
      reverb: 0.32,
      ambient: 0.14,
      ambientMode: 'vinyl',
      wobble: 0.25,
      drive: 0.2,
      pump: true,
      lowCut: 55,      // Trims pitch-down sub rumble
      bassBoost: -1.0, // Keeps low-end tight & warm instead of boomy
      stereoWidth: 0.85,
    },
  },
  {
    id: 'rainy',
    name: 'Rainy Cafe',
    params: {
      speed: 0.8409, // -3 st
      cutoff: 2150,
      reverb: 0.45,
      ambient: 0.22,
      ambientMode: 'rain',
      wobble: 0.2,
      drive: 0.15,
      pump: false,
      lowCut: 75,
      bassBoost: -1.5,
      stereoWidth: 1.15,
    },
  },
  {
    id: 'nextdoor',
    name: 'Next Room',
    params: {
      speed: 0.8909, // -2 st
      cutoff: 920,
      reverb: 0.54,
      ambient: 0.07,
      ambientMode: 'vinyl',
      wobble: 0.15,
      drive: 0.15,
      pump: false,
      lowCut: 45,
      bassBoost: 0.5, // Keeps full wall-transmitted bass without overloading
      stereoWidth: 0.35,
    },
  },
  {
    id: 'walkman',
    name: 'Old Cassette',
    params: {
      speed: 0.7937, // -4 st
      cutoff: 1600,
      reverb: 0.24,
      ambient: 0.24,
      ambientMode: 'vinyl',
      wobble: 0.65,
      drive: 0.45,
      pump: true,
      lowCut: 240,    // Small vintage speaker rolls off sub-bass
      bassBoost: -2.0,
      stereoWidth: 0.2,
    },
  },
];

/**
 * Reads parameter overrides from URL query string if present.
 * @returns {typeof DEFAULT_PARAMS}
 */
export function readParamsFromUrl() {
  const qs = new URLSearchParams(window.location.search);
  const p = { ...DEFAULT_PARAMS };

  const num = (key, min, max) => {
    const raw = qs.get(key);
    if (raw === null) return null;
    const val = Number(raw);
    return Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : null;
  };

  const speed = num('s', 0.7, 1.0);
  const cutoff = num('eq', 600, 12000);
  const reverb = num('rev', 0, 0.85);
  const ambient = num('amb', 0, 0.5);
  const wobble = num('wob', 0, 1);
  const drive = num('drv', 0, 1);
  const lowCut = num('lc', 20, 400);
  const bassBoost = num('bb', -6, 6);
  const stereoWidth = num('w', 0, 1.4);
  const mode = qs.get('mode');
  const pump = qs.get('pump');

  if (speed !== null) p.speed = speed;
  if (cutoff !== null) p.cutoff = cutoff;
  if (reverb !== null) p.reverb = reverb;
  if (ambient !== null) p.ambient = ambient;
  if (wobble !== null) p.wobble = wobble;
  if (drive !== null) p.drive = drive;
  if (lowCut !== null) p.lowCut = lowCut;
  if (bassBoost !== null) p.bassBoost = bassBoost;
  if (stereoWidth !== null) p.stereoWidth = stereoWidth;
  if (mode === 'vinyl' || mode === 'rain') p.ambientMode = mode;
  if (pump === '0' || pump === '1') p.pump = pump === '1';

  return p;
}

/**
 * Serializes current Lo-Fi settings into a shareable URL.
 * @param {typeof DEFAULT_PARAMS} params
 * @returns {string}
 */
export function buildShareUrl(params) {
  const url = new URL(window.location.href);
  url.searchParams.set('s', params.speed.toFixed(4));
  url.searchParams.set('eq', String(Math.round(params.cutoff)));
  url.searchParams.set('rev', params.reverb.toFixed(2));
  url.searchParams.set('amb', params.ambient.toFixed(2));
  url.searchParams.set('wob', params.wobble.toFixed(2));
  url.searchParams.set('drv', params.drive.toFixed(2));
  url.searchParams.set('pump', params.pump ? '1' : '0');
  url.searchParams.set('lc', String(Math.round(params.lowCut)));
  url.searchParams.set('bb', params.bassBoost.toFixed(1));
  url.searchParams.set('w', params.stereoWidth.toFixed(2));
  url.searchParams.set('mode', params.ambientMode);
  return url.toString();
}
