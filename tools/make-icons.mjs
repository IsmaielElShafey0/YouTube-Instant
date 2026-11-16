// Renders the extension icons (extension/icons/icon{16,32,48,128}.png) and the 440x280 Chrome Web Store promo
// tile (docs/promo.png). No dependencies: a small 4x4-supersampled rasterizer plus a PNG encoder (zlib + CRC32).
// Usage: node tools/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SS = 4; // samples per pixel along each axis (4x4 = 16 samples per pixel)

// ---------------------------------------------------------------- color
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

// A paint maps a point to [r, g, b, a]: sRGB components 0..1, straight alpha.
const solid = (color, alpha = 1) => { const c = [...hex(color), alpha]; return () => c; };
const white = (alphaAt) => (x, y) => [1, 1, 1, alphaAt(x, y)];

/** stops: [[t, '#rrggbb', alpha = 1], ...] sorted by t; colors are interpolated in sRGB like CSS gradients. */
function ramp(stops, t) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (t <= t1) {
      const [t0, c0] = stops[i - 1];
      const k = (t - t0) / (t1 - t0 || 1);
      return c0.map((v, j) => v + (c1[j] - v) * k);
    }
  }
  return stops[stops.length - 1][1];
}
const parseStops = (stops) => stops.map(([t, c, a = 1]) => [t, [...hex(c), a]]);

function linear(x0, y0, x1, y1, stops) {
  const s = parseStops(stops), dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy;
  return (x, y) => ramp(s, ((x - x0) * dx + (y - y0) * dy) / len2);
}

function radial(cx, cy, r, stops) {
  const s = parseStops(stops);
  return (x, y) => ramp(s, Math.hypot(x - cx, y - cy) / r);
}

// ---------------------------------------------------------------- shapes (signed distance in px, < 0 inside)
function roundRect(x, y, w, h, r) {
  const cx = x + w / 2, cy = y + h / 2, hw = w / 2 - r, hh = h / 2 - r;
  return (px, py) => {
    const qx = Math.abs(px - cx) - hw, qy = Math.abs(py - cy) - hh;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
}

const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;

function segDist(x, y, [ax, ay], [bx, by]) {
  const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
  const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey));
  return Math.hypot(wx - ex * t, wy - ey * t);
}

function polygon(pts) {
  return (x, y) => {
    let d = Infinity, inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      d = Math.min(d, segDist(x, y, pts[j], pts[i]));
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? -d : d;
  };
}

/** A polyline stroked with round caps and joins. */
const stroke = (pts, width) => (x, y) => {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(x, y, pts[i - 1], pts[i]));
  return d - width / 2;
};

// ---------------------------------------------------------------- coverage (0..1 per sample)
const everywhere = () => 1;
const inside = (sdf, grow = 0) => (x, y) => (sdf(x, y) <= grow ? 1 : 0);
const ring = (sdf, width) => (x, y) => { const d = sdf(x, y); return d <= 0 && d > -width ? 1 : 0; };
const within = (cover, sdf) => (x, y) => (sdf(x, y) <= 0 ? cover(x, y) : 0);

function erfc(x) { // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return x >= 0 ? y : 2 - y;
}
/** Gaussian-blurred shape, optionally offset: soft shadows and glows. */
const blur = (sdf, sigma, dx = 0, dy = 0) => (x, y) => 0.5 * erfc(sdf(x - dx, y - dy) / (sigma * Math.SQRT2));

// ---------------------------------------------------------------- canvas
class Canvas {
  constructor(w, h) {
    this.w = w; this.h = h; this.W = w * SS; this.H = h * SS;
    this.buf = new Float32Array(this.W * this.H * 4); // linear-light, premultiplied RGBA per sample
  }

  /** Composite `paint` (source-over) wherever `cover` > 0. Coordinates are in output pixels. */
  fill(cover, paint, box = [0, 0, this.w, this.h]) {
    const { W, H, buf } = this;
    const sx0 = Math.max(0, Math.floor(box[0] * SS)), sy0 = Math.max(0, Math.floor(box[1] * SS));
    const sx1 = Math.min(W, Math.ceil(box[2] * SS)), sy1 = Math.min(H, Math.ceil(box[3] * SS));
    for (let sy = sy0; sy < sy1; sy++) {
      const y = (sy + 0.5) / SS;
      for (let sx = sx0; sx < sx1; sx++) {
        const x = (sx + 0.5) / SS;
        const cov = cover(x, y);
        if (cov <= 0) continue;
        const c = paint(x, y);
        const a = clamp(c[3] * cov);
        if (a <= 0) continue;
        const i = (sy * W + sx) * 4, k = 1 - a;
        buf[i] = toLinear(c[0]) * a + buf[i] * k;
        buf[i + 1] = toLinear(c[1]) * a + buf[i + 1] * k;
        buf[i + 2] = toLinear(c[2]) * a + buf[i + 2] * k;
        buf[i + 3] = a + buf[i + 3] * k;
      }
    }
  }

  /** Box-filter the samples down to 8-bit straight-alpha sRGB (averaging in linear light). */
  pixels() {
    const { w, h, W, buf } = this, out = new Uint8Array(w * h * 4), n = SS * SS;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let j = 0; j < SS; j++) {
          for (let i = 0; i < SS; i++) {
            const k = ((y * SS + j) * W + x * SS + i) * 4;
            r += buf[k]; g += buf[k + 1]; b += buf[k + 2]; a += buf[k + 3];
          }
        }
        const o = (y * w + x) * 4, alpha = a / n;
        if (alpha <= 0.5 / 255) continue; // leave fully transparent pixels as 0,0,0,0
        out[o] = Math.round(clamp(toSrgb(r / a)) * 255);
        out[o + 1] = Math.round(clamp(toSrgb(g / a)) * 255);
        out[o + 2] = Math.round(clamp(toSrgb(b / a)) * 255);
        out[o + 3] = Math.round(clamp(alpha) * 255);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------- PNG encoder
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function filterRow(type, row, up) {
  const out = Buffer.alloc(row.length);
  for (let i = 0; i < row.length; i++) {
    const a = i >= 4 ? row[i - 4] : 0, b = up[i], c = i >= 4 ? up[i - 4] : 0;
    let p = 0;
    if (type === 1) p = a;
    else if (type === 2) p = b;
    else if (type === 3) p = (a + b) >> 1;
    else if (type === 4) {
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    out[i] = (row[i] - p) & 0xff;
  }
  return out;
}

/** 8-bit RGBA PNG; each scanline uses the filter with the smallest sum of absolute residuals. */
function encodePng(w, h, rgba) {
  const stride = w * 4, rows = [];
  let up = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    let best = null, bestScore = Infinity;
    for (let type = 0; type < 5; type++) {
      const f = filterRow(type, row, up);
      let score = 0;
      for (const v of f) score += v < 128 ? v : 256 - v;
      if (score < bestScore) { bestScore = score; best = Buffer.concat([Buffer.from([type]), f]); }
    }
    rows.push(best);
    up = row;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- the icon
// Bolts on a 24-unit grid centered at (12, 12); `step` = the y of the two horizontal edges of the zigzag.
// The logo's bolt (util.js icon 'bolt'): a point is a line to it, [control, end] a quadratic curve; flattened to a
// polygon, and BOLT_ROUND is half its stroke width: the offset that rounds the tips.
const BOLT_PATH = [[13.6, 3.6], [[8.8, 7.4], [6, 12.9]], [9.2, 12.9], [[11.4, 12.9], [10.95, 15]], [[10.55, 17.2], [10.4, 20.4]],
  [[15.2, 16.6], [18, 11.1]], [14.8, 11.1], [[12.6, 11.1], [13.05, 9]], [[13.45, 6.8], [13.6, 3.6]]];
const BOLT_ROUND = 1.3;
const BOLT = BOLT_PATH.reduce((pts, seg) => {
  if (typeof seg[0] === 'number') return [...pts, seg];
  const [[cx, cy], [ex, ey]] = seg, [sx, sy] = pts[pts.length - 1];
  for (let i = 1; i <= 16; i++) {
    const t = i / 16, m = 1 - t;
    pts.push([m * m * sx + 2 * m * t * cx + t * t * ex, m * m * sy + 2 * m * t * cy + t * t * ey]);
  }
  return pts;
}, []).slice(0, -1);   // the path ends where it starts; polygon() closes it itself

/**
 * Rounded square (radius 22%) in dark black, a light rim that keeps its edge on a dark toolbar, and a white bolt.
 * o.bolt: bolt height as a fraction of s · o.rim: px width of the rim · o.lift: shadow strength
 */
function drawIcon(cv, x, y, s, o) {
  const sq = roundRect(x, y, s, s, s * 0.22);
  const box = [x - s * 0.3, y - s * 0.3, x + s * 1.3, y + s * 1.3];
  if (o.lift) cv.fill(blur(sq, s * 0.035, 0, s * 0.03), solid('#000000', o.lift), box);
  cv.fill(inside(sq), solid('#0d0d0f'), box);
  if (o.rim) cv.fill(ring(sq, o.rim), white((px, py) => 0.2 + 0.2 * (1 - smoothstep(y, y + s * 0.5, py))), box);

  const u = (s * o.bolt) / 20, cx = x + s / 2, cy = y + s / 2;
  const bolt = polygon(BOLT.map(([bx, by]) => [cx + (bx - 12) * u, cy + (by - 12) * u]));
  cv.fill(inside(bolt, BOLT_ROUND * u), solid('#ffffff'), box);
}

// Per-size tuning: small sizes get a bigger, fatter bolt and fewer effects so they stay crisp.
// 128 follows the Chrome Web Store guideline: a 96x96 icon with 16px of transparent padding.
const SIZES = {
  16: { pad: 0, bolt: 0.72, rim: 1 },
  32: { pad: 1, bolt: 0.68, rim: 1 },
  48: { pad: 2, bolt: 0.64, rim: 1.2 },
  128: { pad: 16, bolt: 0.62, rim: 1.4, lift: 0.25 },
};

// ---------------------------------------------------------------- promo tile
const THUMBS = {
  sunset: {
    sky: ['#4b57d6', '#ff8f6b'], sun: [0.7, 0.45, 0.16, '#ffd98a'],
    hills: [['#3b2a73', [[0, 0.72], [0.18, 0.5], [0.36, 0.66], [0.58, 0.42], [0.82, 0.62], [1, 0.52], [1, 1], [0, 1]]],
      ['#1b1538', [[0, 0.86], [0.26, 0.7], [0.5, 0.82], [0.74, 0.66], [1, 0.8], [1, 1], [0, 1]]]],
  },
  lagoon: {
    sky: ['#0f6b74', '#8fe0cf'], sun: [0.24, 0.35, 0.13, '#f4fff9'],
    hills: [['#0d4b55', [[0, 0.62], [0.3, 0.46], [0.55, 0.6], [0.8, 0.44], [1, 0.56], [1, 1], [0, 1]]],
      ['#06262e', [[0, 0.8], [0.4, 0.68], [0.7, 0.78], [1, 0.7], [1, 1], [0, 1]]]],
  },
  dusk: {
    sky: ['#1f2a5a', '#7b6fd6'], sun: [0.78, 0.3, 0.1, '#e9e6ff'],
    hills: [['#2b2d6e', [[0, 0.6], [0.22, 0.4], [0.44, 0.6], [0.66, 0.5], [1, 0.66], [1, 1], [0, 1]]],
      ['#121433', [[0, 0.84], [0.3, 0.72], [0.62, 0.84], [1, 0.74], [1, 1], [0, 1]]]],
  },
};

function drawCard(cv, x, y, w, h, art, { dim = 0, progress = null } = {}) {
  const card = roundRect(x, y, w, h, 10), box = [x - 30, y - 30, x + w + 30, y + h + 40];
  cv.fill(blur(card, 10, 0, 8), solid('#000000', 0.5 * (1 - dim * 0.6)), box);
  const inCard = inside(card);
  cv.fill(inCard, linear(x, y, x, y + h, [[0, art.sky[0]], [1, art.sky[1]]]), box);
  const [sx, sy, sr, sc] = art.sun;
  cv.fill(within(inside(circle(x + sx * w, y + sy * h, sr * h)), card), solid(sc), box);
  for (const [color, pts] of art.hills) {
    cv.fill(within(inside(polygon(pts.map(([px, py]) => [x + px * w, y + py * h]))), card), solid(color), box);
  }
  if (progress !== null) {
    cv.fill(inCard, linear(x, y + h * 0.5, x, y + h, [[0, '#000000', 0], [1, '#000000', 0.55]]), box);
    const bx = x + 12, by = y + h - 13, bw = w - 24;
    cv.fill(inside(roundRect(bx, by, bw, 3, 1.5)), solid('#ffffff', 0.35), box);
    cv.fill(inside(roundRect(bx, by, bw * progress, 3, 1.5)), linear(bx, 0, bx + bw * progress, 0, [[0, '#ff2e4d'], [1, '#ff7a1a']]), box);
    cv.fill(inside(circle(bx + bw * progress, by + 1.5, 5)), solid('#ffffff'), box);
  }
  if (dim) cv.fill(inCard, solid('#0b0b10', dim), box);
  cv.fill(ring(card, 1), solid('#ffffff', 0.12), box);
}

function drawPromo() {
  const W = 440, H = 280, cv = new Canvas(W, H);
  cv.fill(everywhere, linear(0, 0, W, H, [[0, '#300b19'], [0.5, '#150b13'], [1, '#0b0b10']]));
  cv.fill(everywhere, radial(122, 140, 230, [[0, '#ff2e4d', 0.4], [0.45, '#ff2e4d', 0.16], [1, '#ff2e4d', 0]]));
  cv.fill(everywhere, radial(440, 0, 200, [[0, '#ff7a1a', 0.07], [1, '#ff7a1a', 0]]));

  // A vertical feed of 16:9 videos: the current one in focus (with its ambient glow), neighbours peeking in.
  const cw = 168, ch = Math.round((cw * 9) / 16), cx = 238, gap = 12, cy = Math.round(140 - ch / 2);
  cv.fill(blur(roundRect(cx, cy, cw, ch, 10), 24), linear(cx, cy, cx + cw, cy + ch, [[0, '#6a5cff', 0.36], [1, '#ff8f6b', 0.36]]));
  drawCard(cv, cx, cy - ch - gap, cw, ch, THUMBS.lagoon, { dim: 0.55 });
  drawCard(cv, cx, cy + ch + gap, cw, ch, THUMBS.dusk, { dim: 0.55 });
  drawCard(cv, cx, cy, cw, ch, THUMBS.sunset, { progress: 0.42 });

  // Swipe hint: ▲ ▼ to the right of the feed, "next" emphasized.
  const ax = cx + cw + 15;
  cv.fill(inside(stroke([[ax - 5, 121], [ax, 116], [ax + 5, 121]], 2.6)), solid('#ffffff', 0.4));
  cv.fill(inside(stroke([[ax - 5, 159], [ax, 164], [ax + 5, 159]], 2.6)), solid('#ffffff', 0.95));

  // The app icon with a warm glow.
  const s = 124, ix = 122 - s / 2, iy = 140 - s / 2;
  cv.fill(blur(roundRect(ix, iy, s, s, s * 0.22), 22, 0, 12), solid('#ff2e4d', 0.5));
  drawIcon(cv, ix, iy, s, { ...SIZES[128], lift: 0.3 });
  return cv;
}

// ---------------------------------------------------------------- main
function save(file, cv) {
  mkdirSync(dirname(file), { recursive: true });
  const png = encodePng(cv.w, cv.h, cv.pixels());
  writeFileSync(file, png);
  console.log(`${file}  ${cv.w}x${cv.h}  ${png.length} bytes`);
}

for (const [size, o] of Object.entries(SIZES)) {
  const n = Number(size), cv = new Canvas(n, n);
  drawIcon(cv, o.pad, o.pad, n - 2 * o.pad, o);
  save(join(root, 'extension', 'icons', `icon${n}.png`), cv);
}
save(join(root, 'docs', 'promo.png'), drawPromo());
