// Web Worker: runs the color-by-number converter off the main thread.
import { convert } from './coloring-convert.js';

self.onmessage = (e) => {
  const { rgba, w, h } = e.data;
  try {
    const r = convert(new Uint8ClampedArray(rgba), w, h, (f) => self.postMessage({ progress: f }));
    self.postMessage({ done: r }, [r.ids.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
