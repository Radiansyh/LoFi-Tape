import { buildLofiGraph } from './graph.js';
import { encodeWav } from './wavEncoder.js';

/**
 * Renders the full track offline (faster than real time) using OfflineAudioContext,
 * then encodes to MP3 or WAV.
 *
 * @param {AudioBuffer} sourceBuffer
 * @param {import('./graph.js').DEFAULT_PARAMS} params
 * @param {'mp3' | 'wav'} format
 * @param {(progress: number, label: string) => void} [onProgress]
 * @returns {Promise<{ blob: Blob, renderMs: number }>}
 */
export async function exportLofiAudio(sourceBuffer, params, format = 'mp3', onProgress) {
  const startedAt = performance.now();
  if (onProgress) onProgress(0.15, 'Rendering audio...');

  const sampleRate = sourceBuffer.sampleRate;
  const reverbTail = params.reverb > 0.01 ? 2.6 : 0.4;
  const slowedDuration = sourceBuffer.duration / params.speed;
  const totalDuration = slowedDuration + reverbTail;
  const totalFrames = Math.ceil(totalDuration * sampleRate);

  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);
  const graph = buildLofiGraph(offlineCtx, sourceBuffer, params, {
    withAnalyser: false,
    bypassed: false,
  });

  // Gentle fade-out at the tail so ambient vinyl/rain noise never cuts abruptly
  const fadeStart = Math.max(0, totalDuration - Math.min(1.5, reverbTail));
  graph.masterGain.gain.setValueAtTime(0.88, fadeStart);
  graph.masterGain.gain.linearRampToValueAtTime(0.0001, totalDuration);

  graph.lfo.start(0);
  graph.ambientSource.start(0);
  graph.source.start(0);

  const renderedBuffer = await offlineCtx.startRendering();
  const renderMs = Math.round(performance.now() - startedAt);

  if (format === 'wav') {
    if (onProgress) onProgress(0.85, 'Packaging WAV...');
    const blob = encodeWav(renderedBuffer);
    if (onProgress) onProgress(1, 'Done');
    return { blob, renderMs };
  }

  if (onProgress) onProgress(0.4, 'Encoding MP3...');
  const blob = await encodeMp3InWorker(renderedBuffer, (p) => {
    if (onProgress) onProgress(0.4 + p * 0.58, 'Encoding MP3...');
  });
  if (onProgress) onProgress(1, 'Done');
  return { blob, renderMs };
}

function encodeMp3InWorker(audioBuffer, onProgress) {
  return new Promise((resolve, reject) => {
    const workerUrl = new URL('./mp3Worker.js', import.meta.url);
    const worker = new Worker(workerUrl);

    const left = new Float32Array(audioBuffer.getChannelData(0));
    const right = audioBuffer.numberOfChannels > 1
      ? new Float32Array(audioBuffer.getChannelData(1))
      : null;

    const transfers = right ? [left.buffer, right.buffer] : [left.buffer];

    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        if (onProgress) onProgress(msg.value);
      } else if (msg.type === 'done') {
        worker.terminate();
        resolve(msg.blob);
      } else if (msg.type === 'error') {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err.message || 'Worker error'));
    };

    worker.postMessage(
      { left, right, sampleRate: audioBuffer.sampleRate, kbps: 192 },
      transfers
    );
  });
}
