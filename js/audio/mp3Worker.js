/* global lamejs */
importScripts('../vendor/lame.min.js');

self.onmessage = (event) => {
  const { left, right, sampleRate, kbps = 192 } = event.data;

  try {
    const channels = right ? 2 : 1;
    const encoder = new lamejs.Mp3Encoder(channels, sampleRate, kbps);
    const blockSize = 1152;
    const mp3Chunks = [];
    const total = left.length;

    const leftInt16 = floatToInt16(left);
    const rightInt16 = right ? floatToInt16(right) : null;

    let lastReported = 0;

    for (let i = 0; i < total; i += blockSize) {
      const lChunk = leftInt16.subarray(i, i + blockSize);
      const mp3buf = rightInt16
        ? encoder.encodeBuffer(lChunk, rightInt16.subarray(i, i + blockSize))
        : encoder.encodeBuffer(lChunk);

      if (mp3buf.length > 0) {
        mp3Chunks.push(mp3buf);
      }

      const progress = Math.min(0.98, i / total);
      if (progress - lastReported >= 0.05) {
        lastReported = progress;
        self.postMessage({ type: 'progress', value: progress });
      }
    }

    const tail = encoder.flush();
    if (tail.length > 0) {
      mp3Chunks.push(tail);
    }

    const blob = new Blob(mp3Chunks, { type: 'audio/mpeg' });
    self.postMessage({ type: 'done', blob });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || 'MP3 encoding failed' });
  }
};

function floatToInt16(floatArr) {
  const out = new Int16Array(floatArr.length);
  for (let i = 0; i < floatArr.length; i++) {
    const s = Math.max(-1, Math.min(1, floatArr[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
