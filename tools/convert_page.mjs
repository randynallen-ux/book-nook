// node tools/convert_page.mjs <in.rgba> <w> <h> <out-prefix>
// Runs js/coloring-convert.js on raw RGBA pixels; writes <out>.ids (Uint16 LE) and <out>.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { convert } from '../js/coloring-convert.js';

const [, , input, w, h, out] = process.argv;
const rgba = new Uint8ClampedArray(readFileSync(input));
const t0 = Date.now();
const r = convert(rgba, +w, +h, () => {}, { k: +(process.env.COLOR_K || 36), minR: +(process.env.COLOR_MIN_R || 3) });
writeFileSync(`${out}.ids`, Buffer.from(r.ids.buffer));
writeFileSync(`${out}.json`, JSON.stringify({ w: r.w, h: r.h, palette: r.palette, regions: r.regions }));
console.log(`${r.regions.length} shapes, ${r.palette.length} colors, ${Date.now() - t0} ms`);
