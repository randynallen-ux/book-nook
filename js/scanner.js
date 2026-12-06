// Camera barcode scanning with Chrome's built-in BarcodeDetector (Android).
import { validIsbn13 } from './books.js';

export const scannerSupported = () =>
  'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

/**
 * Starts the camera in `video` and calls onIsbn(isbn13) for each book barcode
 * seen (the same code is ignored for `repeatMs`). Returns a stop() function.
 */
export async function startScanner(video, onIsbn, { repeatMs = 4000 } = {}) {
  const formats = await BarcodeDetector.getSupportedFormats?.() || ['ean_13'];
  const detector = new BarcodeDetector({ formats: formats.includes('ean_13') ? ['ean_13'] : formats });
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();

  const seen = new Map();
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      if (video.readyState >= 2) {
        for (const c of await detector.detect(video)) {
          const code = String(c.rawValue || '').replace(/\D/g, '');
          if (!validIsbn13(code)) continue;
          const last = seen.get(code) || 0;
          if (Date.now() - last < repeatMs) continue;
          seen.set(code, Date.now());
          onIsbn(code);
        }
      }
    } catch { /* frame not ready */ }
    setTimeout(tick, 200);
  };
  tick();

  return () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}
