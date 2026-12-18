'use strict';
/* =====================================================================
 * Borderline — draw a country's outline from memory, get scored on shape.
 * Vanilla JS, no build step. Data: Natural Earth 110m (world-atlas).
 * ===================================================================== */

/* ---------- Scoring weights & thresholds (tune these) ---------- */
const SCORE_WEIGHT_IOU = 0.55;      // weight of the overlap (IoU) component
const SCORE_WEIGHT_BOUNDARY = 0.45; // weight of the outline-distance component
const IOU_ZERO = 0.50;              // IoU at or below this earns 0 for the overlap part
const IOU_FULL = 0.95;              // IoU at or above this earns full overlap marks
// Outline distance is measured as a fraction of the real shape's bounding-box diagonal,
// so long thin countries (Chile, Norway) aren't punished for small sideways offsets.
const BOUNDARY_FULL = 0.005;        // mean symmetric outline distance for full marks
const BOUNDARY_ZERO = 0.065;        // ... and for zero marks
// Thin shapes make IoU collapse even for decent drawings, so the IoU weight is scaled down
// for countries less compact than this (Polsby–Popper 4πA/P²; a circle is 1, France ≈ 0.5, Chile ≈ 0.09).
const COMPACTNESS_REF = 0.45;
const RASTER_SIZE = 128;            // IoU raster resolution (128×128)
const STATS_RASTER_SIZE = 256;      // raster used to measure area & centroid
const RESAMPLE_POINTS = 256;        // every outline is resampled to this many evenly spaced points
const SMOOTH_PASSES = 2;            // light [1,2,1] smoothing passes on every drawing

/* ---------- Guess the Shape scoring ---------- */
const GUESS_FULL_SECONDS = 5;       // a correct answer within this time scores 100
const GUESS_POINTS_PER_SECOND = 2;  // then loses this many points per extra second...
const GUESS_MIN_CORRECT = 50;       // ...down to this floor. Wrong answers score 0.
const GUESS_CHOICES = 4;

/* ---------- Invalid-drawing detection ---------- */
const MIN_INPUT_POINTS = 8;         // fewer raw points than this → invalid
const MIN_EXTENT = 0.06;            // drawing's larger side as a fraction of the canvas
const MIN_FILL_RATIO = 0.05;        // enclosed area / bounding-box area (catches straight lines)
const ONE_STROKE_MIN_LENGTH = 0.12; // One Stroke: shorter strokes are treated as accidental taps

/* ---------- Assists & timers ---------- */
const MEMORISE_SECONDS = 3;         // "Memorise first": the outline is shown this long
const NEIGHBOUR_FRAME = 1.7;        // "Neighbours": visible area = country's size × this
const TIMER_OPTIONS = [0, 30, 15];  // seconds per turn; 0 = off

/* ---------- Country pool rules ---------- */
const MIN_MAINLAND_AREA = 0.4;      // in cos(lat)-scaled square degrees
const MIN_MAINLAND_POINTS = 9;      // vertices at 110m; below this the shape is too crude
const MIN_MAINLAND_SHARE = 0.65;    // mainland must be this share of the country's land
// Only UN member states are included. These entries in the Natural Earth data are not
// UN members (territories, dependencies, a continent, observer or partially recognised states).
// This is a neutral inclusion rule, not a political position.
const NOT_UN_MEMBERS = new Set([
  'Antarctica', 'Falkland Is.', 'Fr. S. Antarctic Lands', 'Greenland', 'Kosovo', 'N. Cyprus',
  'New Caledonia', 'Palestine', 'Puerto Rico', 'Somaliland', 'Taiwan', 'W. Sahara',
]);

// Easy: big or very recognisable shapes. Medium adds most countries people can place on a map.
// Hard: every eligible country (see the rules above).
const EASY_LIST = [
  'Russia', 'China', 'Canada', 'Brazil', 'United States of America', 'Australia', 'India',
  'Argentina', 'Mexico', 'Saudi Arabia', 'Iran', 'Egypt', 'South Africa', 'Chile', 'Peru',
  'Colombia', 'Turkey', 'France', 'Spain', 'Italy', 'Germany', 'United Kingdom', 'Sweden',
  'Norway', 'Ukraine', 'Madagascar', 'Mongolia', 'Kazakhstan', 'Algeria', 'Iceland',
  'Japan', 'Portugal', 'Greece', 'Ireland', 'Poland', 'Finland', 'Romania', 'Switzerland', 'Austria',
  'Cuba', 'Venezuela', 'Bolivia', 'Thailand', 'Vietnam', 'Pakistan', 'Afghanistan', 'Iraq',
  'South Korea', 'Sri Lanka', 'Nigeria', 'Morocco', 'Libya', 'Somalia', 'Ethiopia', 'Kenya',
];
const MEDIUM_EXTRA = [
  'Sudan', 'S. Sudan', 'Tanzania', 'Angola', 'Namibia', 'Mozambique', 'Dem. Rep. Congo', 'Mali',
  'Niger', 'Chad', 'Zambia', 'Zimbabwe', 'Botswana', 'Cameroon', 'Ghana', 'Senegal', 'Uganda',
  'Tunisia', 'Malawi', "Côte d'Ivoire", 'Mauritania',
  'Ecuador', 'Paraguay', 'Uruguay', 'Panama', 'Costa Rica', 'Guatemala', 'Dominican Rep.', 'Haiti',
  'Jamaica', 'Guyana',
  'Myanmar', 'Syria', 'Yemen', 'Oman', 'North Korea', 'Nepal', 'Bangladesh', 'Laos', 'Cambodia',
  'Israel', 'Jordan', 'United Arab Emirates', 'Uzbekistan', 'Turkmenistan', 'Georgia', 'Armenia',
  'Azerbaijan', 'Papua New Guinea', 'Cyprus',
  'Czechia', 'Hungary', 'Belarus', 'Netherlands', 'Belgium', 'Denmark', 'Bulgaria', 'Serbia',
  'Croatia', 'Slovakia', 'Estonia', 'Latvia', 'Lithuania',
];

/* ---------- Regions (for region packs and the atlas) ---------- */
const REGION_LABELS = { world: 'World', europe: 'Europe', africa: 'Africa', americas: 'Americas', asia: 'Asia & Oceania' };
const REGION_MEMBERS = {
  europe: [
    'Albania', 'Austria', 'Belarus', 'Belgium', 'Bosnia and Herz.', 'Bulgaria', 'Croatia', 'Cyprus',
    'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland',
    'Ireland', 'Italy', 'Latvia', 'Lithuania', 'Luxembourg', 'Macedonia', 'Moldova', 'Montenegro',
    'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Russia', 'Serbia', 'Slovakia',
    'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine', 'United Kingdom',
  ],
  africa: [
    'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi', 'Cameroon',
    'Central African Rep.', 'Chad', 'Congo', "Côte d'Ivoire", 'Dem. Rep. Congo', 'Djibouti', 'Egypt',
    'Eq. Guinea', 'Eritrea', 'eSwatini', 'Ethiopia', 'Gabon', 'Gambia', 'Ghana', 'Guinea',
    'Guinea-Bissau', 'Kenya', 'Lesotho', 'Liberia', 'Libya', 'Madagascar', 'Malawi', 'Mali',
    'Mauritania', 'Morocco', 'Mozambique', 'Namibia', 'Niger', 'Nigeria', 'Rwanda', 'S. Sudan',
    'Senegal', 'Sierra Leone', 'Somalia', 'South Africa', 'Sudan', 'Tanzania', 'Togo', 'Tunisia',
    'Uganda', 'Zambia', 'Zimbabwe',
  ],
  americas: [
    'Argentina', 'Bahamas', 'Belize', 'Bolivia', 'Brazil', 'Canada', 'Chile', 'Colombia',
    'Costa Rica', 'Cuba', 'Dominican Rep.', 'Ecuador', 'El Salvador', 'Guatemala', 'Guyana', 'Haiti',
    'Honduras', 'Jamaica', 'Mexico', 'Nicaragua', 'Panama', 'Paraguay', 'Peru', 'Suriname',
    'Trinidad and Tobago', 'United States of America', 'Uruguay', 'Venezuela',
  ],
  asia: [
    'Afghanistan', 'Armenia', 'Australia', 'Azerbaijan', 'Bangladesh', 'Bhutan', 'Brunei',
    'Cambodia', 'China', 'Fiji', 'Georgia', 'India', 'Indonesia', 'Iran', 'Iraq', 'Israel', 'Japan',
    'Jordan', 'Kazakhstan', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Lebanon', 'Malaysia', 'Mongolia',
    'Myanmar', 'Nepal', 'New Zealand', 'North Korea', 'Oman', 'Pakistan', 'Papua New Guinea',
    'Philippines', 'Qatar', 'Saudi Arabia', 'Solomon Is.', 'South Korea', 'Sri Lanka', 'Syria',
    'Tajikistan', 'Thailand', 'Timor-Leste', 'Turkey', 'Turkmenistan', 'United Arab Emirates',
    'Uzbekistan', 'Vanuatu', 'Vietnam', 'Yemen',
  ],
};
const REGION_OF = new Map();
for (const [r, names] of Object.entries(REGION_MEMBERS)) for (const n of names) REGION_OF.set(n, r);

const MESSAGES = {
  tooFew: 'Too few points to make a shape. Try drawing the whole outline.',
  tooSmall: 'That drawing is tiny. Use more of the canvas next time.',
  flat: 'That looks like a line, not a shape. Close the outline next time.',
  empty: 'Nothing was drawn.',
  timeUp: "Time's up before anything was drawn.",
};

/* =====================================================================
 * Geometry
 * ===================================================================== */
const DEG = Math.PI / 180;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Remove the antimeridian jump: shift longitudes so consecutive points never differ by >180°. */
function unwrapRing(ring) {
  const out = [];
  let offset = 0;
  for (let i = 0; i < ring.length; i++) {
    const lon = ring[i][0];
    if (i > 0) {
      const d = lon + offset - out[i - 1][0];
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    out.push([lon + offset, ring[i][1]]);
  }
  return out;
}

/** Drop the repeated closing vertex and consecutive duplicates. */
function cleanRing(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) out.pop();
  }
  return out;
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function polygonCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-12) {
    const n = pts.length;
    return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

function bbox(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

/** Fit a bounding box into a size×size square with a margin, centred. */
function fitTransform(b, size, margin) {
  const inner = size - 2 * margin;
  const scale = inner / Math.max(b.w, b.h, 1e-9);
  return {
    scale,
    ox: margin + (inner - b.w * scale) / 2 - b.minX * scale,
    oy: margin + (inner - b.h * scale) / 2 - b.minY * scale,
  };
}

/** Evenly spaced points along a closed path (the last→first segment is included). */
function resampleClosed(pts, n) {
  const m = pts.length;
  if (m < 2) return pts.slice();
  const cum = [0];
  for (let i = 1; i <= m; i++) {
    const a = pts[i - 1], b = pts[i % m];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[m];
  if (!(total > 0)) return [];
  const out = [];
  let seg = 0;
  for (let k = 0; k < n; k++) {
    const d = (k * total) / n;
    while (seg < m - 1 && cum[seg + 1] < d) seg++;
    const a = pts[seg], b = pts[(seg + 1) % m];
    const len = cum[seg + 1] - cum[seg];
    const t = len > 0 ? (d - cum[seg]) / len : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** Light circular [1,2,1]/4 smoothing. */
function smoothClosed(pts, passes) {
  let cur = pts;
  const n = pts.length;
  for (let p = 0; p < passes; p++) {
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = cur[(i - 1 + n) % n], b = cur[i], c = cur[(i + 1) % n];
      next[i] = [(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4];
    }
    cur = next;
  }
  return cur;
}

function distPointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

/** Mean distance from each sample point to the nearest point on a closed outline. */
function meanDistanceToOutline(samples, outline) {
  const m = outline.length;
  let sum = 0;
  for (const p of samples) {
    let best = Infinity;
    for (let i = 0; i < m; i++) {
      const a = outline[i], b = outline[(i + 1) % m];
      const d = distPointSegment(p[0], p[1], a[0], a[1], b[0], b[1]);
      if (d < best) best = d;
    }
    sum += best;
  }
  return sum / samples.length;
}

/* ---------- Rasterisation (offscreen canvas) ---------- */
const rasterContexts = {};
function rasterMaskCanvas(poly, size, t) {
  let ctx = rasterContexts[size];
  if (!ctx) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    ctx = rasterContexts[size] = c.getContext('2d', { willReadFrequently: true });
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  for (let i = 0; i < poly.length; i++) {
    const x = poly[i][0] * t.scale + t.ox, y = poly[i][1] * t.scale + t.oy;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#000';
  ctx.fill('nonzero');
  const data = ctx.getImageData(0, 0, size, size).data;
  const mask = new Uint8Array(size * size);
  for (let i = 0, j = 3; i < mask.length; i++, j += 4) mask[i] = data[j] >= 128 ? 1 : 0;
  return mask;
}
let rasterMask = rasterMaskCanvas; // swappable for headless tests

/** Area and centroid measured on a raster, so self-overlapping scribbles are handled the same way as the IoU. */
function shapeStats(poly) {
  const b = bbox(poly);
  if (!(Math.max(b.w, b.h) > 0)) return null;
  const S = STATS_RASTER_SIZE;
  const t = fitTransform(b, S, 2);
  const mask = rasterMask(poly, S, t);
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (mask[y * S + x]) { n++; sx += x + 0.5; sy += y + 0.5; }
    }
  }
  if (!n) return { area: 0, cx: 0, cy: 0, bbox: b };
  return { area: n / (t.scale * t.scale), cx: (sx / n - t.ox) / t.scale, cy: (sy / n - t.oy) / t.scale, bbox: b };
}

/** Translate to centroid and scale to unit area. */
function normalizeShape(poly, st) {
  const k = 1 / Math.sqrt(st.area);
  return poly.map((p) => [(p[0] - st.cx) * k, (p[1] - st.cy) * k]);
}

function intersectionOverUnion(A, B) {
  const t = fitTransform(bbox(A.concat(B)), RASTER_SIZE, 2);
  const ma = rasterMask(A, RASTER_SIZE, t), mb = rasterMask(B, RASTER_SIZE, t);
  let inter = 0, union = 0;
  for (let i = 0; i < ma.length; i++) {
    if (ma[i] && mb[i]) inter++;
    if (ma[i] || mb[i]) union++;
  }
  return union ? inter / union : 0;
}


/** Project lon/lat points around a given centre: equirectangular, x scaled by cos(centre latitude), north up. */
function projectAround(lonLatRing, lon0, lat0) {
  const k = Math.cos(lat0 * DEG);
  return lonLatRing.map(([lon, lat]) => [(lon - lon0) * k, -(lat - lat0)]);
}

/* =====================================================================
 * Countries
 * ===================================================================== */
function buildCountries(topology, topojsonLib) {
  const fc = topojsonLib.feature(topology, topology.objects.countries);
  const all = [];
  const land = []; // every landmass of every feature, for the "Neighbours" assist
  for (const f of fc.features) {
    const g = f.geometry;
    const name = f.properties && f.properties.name;
    if (!g || !name) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    let best = null, bestArea = -1, total = 0;
    for (const poly of polys) {
      const ring = cleanRing(unwrapRing(poly[0]));
      if (ring.length < 3) continue;
      land.push({ name, ring, meanLon: ring.reduce((s, p) => s + p[0], 0) / ring.length });
      const lat = polygonCentroid(ring)[1];
      const a = Math.abs(polygonArea(ring)) * Math.cos(lat * DEG);
      total += a;
      if (a > bestArea) { bestArea = a; best = ring; }
    }
    if (!best || NOT_UN_MEMBERS.has(name)) continue;
    const lons = best.map((p) => p[0]);
    const lonSpan = Math.max(...lons) - Math.min(...lons);
    const eligible = best.length >= MIN_MAINLAND_POINTS && bestArea >= MIN_MAINLAND_AREA &&
      bestArea / total >= MIN_MAINLAND_SHARE && lonSpan < 180;
    if (!eligible) continue;
    const center = polygonCentroid(best);
    all.push({
      name,
      region: REGION_OF.get(name) || 'asia',
      center,
      shape: projectAround(best, center[0], center[1]),
      norm: null, normSamples: null, neighbours: null,
    });
  }
  all.sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(all.map((c) => [c.name, c]));
  const pick = (list) => list.map((n) => {
    if (!byName.has(n)) console.warn('[Borderline] not in eligible data:', n);
    return byName.get(n);
  }).filter(Boolean);
  return {
    all,
    byName,
    land,
    pools: { easy: pick(EASY_LIST), medium: pick(EASY_LIST.concat(MEDIUM_EXTRA)), hard: all.slice() },
  };
}

function poolFor(data, difficulty, region) {
  const pool = data.pools[difficulty] || data.pools.easy;
  return region && region !== 'world' ? pool.filter((c) => c.region === region) : pool.slice();
}

function prepareCountry(country) {
  if (!country.norm) {
    const st = shapeStats(country.shape);
    country.norm = normalizeShape(country.shape, st);
    country.normSamples = resampleClosed(country.norm, RESAMPLE_POINTS);
    const b = bbox(country.norm);
    country.diag = Math.hypot(b.w, b.h);
    let perimeter = 0;
    const R = country.norm;
    for (let i = 0; i < R.length; i++) {
      const p = R[i], q = R[(i + 1) % R.length];
      perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    country.compactness = (4 * Math.PI * Math.abs(polygonArea(R))) / (perimeter * perimeter);
  }
  return country;
}

/**
 * Surrounding land for the "Neighbours" assist, in 0..1 canvas units.
 * The country itself is left out, so its shape shows as a gap between its neighbours.
 */
function neighbourContext(country, land) {
  if (country.neighbours) return country.neighbours;
  const b = bbox(country.shape);
  const side = Math.max(b.w, b.h) * NEIGHBOUR_FRAME;
  const x0 = b.minX + b.w / 2 - side / 2, y0 = b.minY + b.h / 2 - side / 2;
  const [lon0, lat0] = country.center;
  const rings = [];
  for (const piece of land) {
    if (piece.name === country.name) continue;
    const shift = Math.round((lon0 - piece.meanLon) / 360) * 360;
    const ring = projectAround(piece.ring.map(([lon, lat]) => [lon + shift, lat]), lon0, lat0)
      .map(([x, y]) => [(x - x0) / side, (y - y0) / side]);
    const rb = bbox(ring);
    if (rb.maxX < 0 || rb.minX > 1 || rb.maxY < 0 || rb.minY > 1) continue;
    rings.push(ring);
  }
  country.neighbours = { rings };
  return country.neighbours;
}

/* =====================================================================
 * Drawing processing & scoring (identical for mouse, finger and stylus)
 * ===================================================================== */
/** Strokes are arrays of [x, y] in canvas-relative units (0..1). They are joined in order and closed. */
function processDrawing(strokes) {
  const raw = cleanRing([].concat(...strokes));
  if (!raw.length) return { error: MESSAGES.empty };
  if (raw.length < MIN_INPUT_POINTS) return { error: MESSAGES.tooFew };
  const b = bbox(raw);
  if (Math.max(b.w, b.h) < MIN_EXTENT) return { error: MESSAGES.tooSmall };
  const pts = smoothClosed(resampleClosed(raw, RESAMPLE_POINTS), SMOOTH_PASSES);
  if (pts.length < 3) return { error: MESSAGES.tooFew };
  return { pts };
}

function scoreDrawing(strokes, country) {
  prepareCountry(country);
  const pr = processDrawing(strokes);
  if (pr.error) return { score: 0, error: pr.error, P: null };
  const st = shapeStats(pr.pts);
  if (!st || st.area <= 0 || st.area / Math.max(st.bbox.w * st.bbox.h, 1e-12) < MIN_FILL_RATIO) {
    return { score: 0, error: MESSAGES.flat, P: null };
  }
  const P = normalizeShape(pr.pts, st);
  const R = country.norm;
  const iou = intersectionOverUnion(P, R);
  // Symmetric: drawing → real catches wild excursions, real → drawing catches missing parts.
  const dist = (meanDistanceToOutline(P, R) + meanDistanceToOutline(country.normSamples, P)) / 2 / country.diag;
  const iouPart = clamp01((iou - IOU_ZERO) / (IOU_FULL - IOU_ZERO));
  const boundaryPart = clamp01((BOUNDARY_ZERO - dist) / (BOUNDARY_ZERO - BOUNDARY_FULL));
  const wIou = SCORE_WEIGHT_IOU * clamp01(country.compactness / COMPACTNESS_REF);
  const score = Math.round(100 * (wIou * iouPart + SCORE_WEIGHT_BOUNDARY * boundaryPart) /
    (wIou + SCORE_WEIGHT_BOUNDARY));
  return { score, iou, dist, iouPart, boundaryPart, P, error: null };
}

function scoreGuess(correct, seconds) {
  if (!correct) return 0;
  const extra = Math.max(0, seconds - GUESS_FULL_SECONDS);
  return Math.max(GUESS_MIN_CORRECT, Math.round(100 - extra * GUESS_POINTS_PER_SECOND));
}

/** Compact copy of a drawing for the atlas: 64 points, 3 decimals. */
function thumbOf(P) {
  return resampleClosed(P, 64).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
}

/* =====================================================================
 * Storage (every key prefixed; all access guarded)
 * ===================================================================== */
const STORAGE_PREFIX = 'borderline:';
const store = {
  get(key, fallback) {
    try {
      const v = window.localStorage.getItem(STORAGE_PREFIX + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
  },
};

const GAME_LABELS = { draw: 'Draw', guess: 'Guess the Shape' };
const INPUT_LABELS = { classic: 'Classic', onestroke: 'One Stroke' };
const ASSIST_LABELS = { none: 'No help', memorise: 'Memorise first', neighbours: 'Neighbours' };
const DIFF_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const ROUND_OPTIONS = [5, 10, 20];
const MAX_PLAYERS = 4;
const NAME_MAX = 16;

function defaultName(i) { return 'Player ' + (i + 1); }

function loadSettings() {
  const s = store.get('settings', null) || {};
  const names = Array.isArray(s.names) ? s.names : [];
  // v1 stored the input style as `mode`.
  const input = INPUT_LABELS[s.input] ? s.input : INPUT_LABELS[s.mode] ? s.mode : 'classic';
  return {
    game: GAME_LABELS[s.game] ? s.game : 'draw',
    input,
    assist: ASSIST_LABELS[s.assist] ? s.assist : 'none',
    timer: TIMER_OPTIONS.includes(s.timer) ? s.timer : 0,
    region: REGION_LABELS[s.region] ? s.region : 'world',
    difficulty: DIFF_LABELS[s.difficulty] ? s.difficulty : 'easy',
    rounds: ROUND_OPTIONS.includes(s.rounds) ? s.rounds : 5,
    players: Number.isInteger(s.players) && s.players >= 1 && s.players <= MAX_PLAYERS ? s.players : 1,
    names: Array.from({ length: MAX_PLAYERS }, (_, i) =>
      typeof names[i] === 'string' && names[i].trim() ? names[i].trim().slice(0, NAME_MAX) : defaultName(i)),
  };
}

/** High-score tables are kept per variant (Classic / One Stroke / Guess), difficulty, rounds and region. */
function variantOf(s) { return s.game === 'guess' ? 'guess' : s.input; }
const VARIANT_LABELS = { classic: 'Classic', onestroke: 'One Stroke', guess: 'Guess' };
function comboLabel(s) {
  const parts = [VARIANT_LABELS[variantOf(s)], DIFF_LABELS[s.difficulty]];
  if (s.region && s.region !== 'world') parts.push(REGION_LABELS[s.region]);
  parts.push(`${s.rounds} rounds`);
  return parts.join(' · ');
}
function settingsSummary(s) {
  const parts = [s.game === 'guess' ? 'Guess the Shape' : INPUT_LABELS[s.input], DIFF_LABELS[s.difficulty], REGION_LABELS[s.region],
    `${s.rounds} rounds`, s.players === 1 ? 'solo' : `${s.players} players`];
  if (s.game === 'draw' && s.assist !== 'none') parts.push(ASSIST_LABELS[s.assist]);
  if (s.timer) parts.push(`${s.timer}s timer`);
  return parts.join(' · ');
}

const HIGHSCORE_LIMIT = 10;
function scoresKey(s) {
  const base = `scores:${variantOf(s)}:${s.difficulty}:${s.rounds}`;
  return s.region && s.region !== 'world' ? `${base}:${s.region}` : base;
}

function loadScores(s) {
  let list = store.get(scoresKey(s), null);
  if (!Array.isArray(list)) {
    list = [];
    // Carry over the single best score saved by the very first version.
    if (s.game !== 'guess' && (!s.region || s.region === 'world')) {
      const legacy = store.get(`best:${s.input}:${s.difficulty}:${s.rounds}`, null);
      if (legacy && typeof legacy.score === 'number') {
        list.push({ name: String(legacy.name || 'Player').slice(0, NAME_MAX), score: legacy.score, date: legacy.date || '', players: 1 });
      }
    }
  }
  return list
    .filter((e) => e && typeof e.score === 'number' && typeof e.name === 'string')
    .sort((a, b) => b.score - a.score)
    .slice(0, HIGHSCORE_LIMIT);
}

/** Adds entries and returns each new entry's rank (1-based, or 0 if it didn't make the list). */
function addScores(s, entries) {
  const list = loadScores(s);
  const tagged = entries.map((e) => ({ ...e, _new: true }));
  const merged = list.concat(tagged).sort((a, b) => b.score - a.score).slice(0, HIGHSCORE_LIMIT);
  const ranks = tagged.map((e) => merged.indexOf(e) + 1);
  store.set(scoresKey(s), merged.map(({ _new, ...rest }) => rest));
  return ranks;
}

/* ---------- Atlas: best drawing per country ---------- */
const MASTERED_SCORE = 80;
function loadAtlas() {
  const a = store.get('atlas', null);
  return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
}
/** Records a drawing; returns true if it's a new personal best for that country. */
function recordAtlas(atlas, name, score, P) {
  const e = atlas[name] || { best: 0, plays: 0 };
  e.plays = (e.plays || 0) + 1;
  const isBest = P && score >= (e.best || 0) && (score > (e.best || 0) || !e.thumb);
  if (isBest) {
    e.best = score;
    e.thumb = thumbOf(P);
    e.date = new Date().toISOString().slice(0, 10);
  }
  atlas[name] = e;
  store.set('atlas', atlas);
  return isBest;
}

/* ---------- Achievements ---------- */
// Each check receives a context: { atlas, data, stats, event } and returns true / a progress fraction.
const ACHIEVEMENTS = [
  { id: 'first', group: 'Getting started', title: 'First Border', desc: 'Finish your first drawing.' },
  { id: 'sharp', group: 'Skill', title: 'Sharpshooter', desc: 'Score 90 or more on a drawing.' },
  { id: 'carto', group: 'Skill', title: 'Cartographer', desc: 'Score 95 or more on a drawing.' },
  { id: 'steady', group: 'Skill', title: 'Steady Hand', desc: 'Score 70+ in every round of a 5-round (or longer) drawing game.' },
  { id: 'onestroke', group: 'Skill', title: 'One-Stroke Wonder', desc: 'Score 80+ in One Stroke mode.' },
  { id: 'thin', group: 'Skill', title: 'Long and Thin', desc: 'Score 70+ on Chile, Norway and Vietnam.', target: 3 },
  { id: 'boot', group: 'Skill', title: 'Boot Camp', desc: 'Score 85+ on Italy.' },
  { id: 'hardliner', group: 'Skill', title: 'Hard Liner', desc: 'Average 60+ over a 10-round Hard drawing game.' },
  { id: 'globe50', group: 'Explorer', title: 'Globetrotter', desc: 'Draw 50 different countries.', target: 50 },
  { id: 'globe100', group: 'Explorer', title: 'Seasoned Traveller', desc: 'Draw 100 different countries.', target: 100 },
  { id: 'globeall', group: 'Explorer', title: 'Whole World', desc: 'Draw every country in the game.', target: 'all' },
  { id: 'continent', group: 'Explorer', title: 'Continental', desc: 'Draw every country in one region.', target: 'region' },
  { id: 'master25', group: 'Explorer', title: 'Master Mapper', desc: 'Score 80+ on 25 different countries.', target: 25 },
  { id: 'quickeye', group: 'Modes', title: 'Quick Eye', desc: 'Get every answer right in a Guess the Shape game.' },
  { id: 'memory', group: 'Modes', title: 'Photographic', desc: 'Score 80+ with Memorise first.' },
  { id: 'clock', group: 'Modes', title: 'Beat the Clock', desc: 'Score 80+ with the 15-second timer.' },
  { id: 'comeback', group: 'Pass and play', title: 'Comeback', desc: 'Win a game after being last at the halfway point.' },
  { id: 'sweep', group: 'Pass and play', title: 'Clean Sweep', desc: 'Win every round of a 5-round (or longer) game with 2+ players.' },
];

function loadUnlocked() {
  const u = store.get('achievements', null);
  return u && typeof u === 'object' && !Array.isArray(u) ? u : {};
}

/** Progress for the collection-type achievements: [current, target]. */
function achievementProgress(a, atlas, data) {
  const drawn = Object.keys(atlas).filter((n) => data.byName.has(n) && atlas[n].best > 0);
  const best = (n) => (atlas[n] ? atlas[n].best || 0 : 0);
  switch (a.id) {
    case 'thin': return [['Chile', 'Norway', 'Vietnam'].filter((n) => best(n) >= 70).length, 3];
    case 'globe50': return [drawn.length, 50];
    case 'globe100': return [drawn.length, 100];
    case 'globeall': return [drawn.length, data.all.length];
    case 'master25': return [drawn.filter((n) => best(n) >= MASTERED_SCORE).length, 25];
    case 'continent': {
      let bestFrac = [0, 1];
      for (const r of Object.keys(REGION_MEMBERS)) {
        const names = data.all.filter((c) => c.region === r).map((c) => c.name);
        const done = names.filter((n) => best(n) > 0).length;
        if (done / names.length >= bestFrac[0] / bestFrac[1]) bestFrac = [done, names.length];
      }
      return bestFrac;
    }
    default: return null;
  }
}

/** Returns the ids that are newly unlocked by this event. */
function checkAchievements(event, atlas, data, unlocked) {
  const got = [];
  const give = (id) => { if (!unlocked[id]) { unlocked[id] = new Date().toISOString().slice(0, 10); got.push(id); } };
  if (event.type === 'drawing') {
    const { score, input, assist, timer } = event;
    give('first');
    if (score >= 90) give('sharp');
    if (score >= 95) give('carto');
    if (input === 'onestroke' && score >= 80) give('onestroke');
    if (assist === 'memorise' && score >= 80) give('memory');
    if (timer === 15 && score >= 80) give('clock');
    if (event.country === 'Italy' && score >= 85) give('boot');
  }
  if (event.type === 'game') {
    const g = event.game;
    const s = g.settings;
    const rounds = g.countries.length;
    if (s.game === 'draw' && rounds >= 5 && g.players.some((p) => p.scores.every((x) => x >= 70))) give('steady');
    if (s.game === 'draw' && s.difficulty === 'hard' && rounds >= 10 &&
      g.players.some((p) => p.total / rounds >= 60)) give('hardliner');
    if (s.game === 'guess' && g.players.some((p) => p.scores.every((x) => x > 0))) give('quickeye');
    if (g.players.length > 1) {
      const top = Math.max(...g.players.map((p) => p.total));
      const winners = g.players.filter((p) => p.total === top);
      if (winners.length === 1) {
        const w = winners[0];
        const half = Math.floor(rounds / 2);
        if (half > 0) {
          const at = (p) => p.scores.slice(0, half).reduce((a, b) => a + b, 0);
          const lowest = Math.min(...g.players.map(at));
          if (at(w) === lowest && g.players.some((p) => at(p) > lowest)) give('comeback');
        }
        if (rounds >= 5 && w.scores.every((x, i) => g.players.every((p) => p === w || p.scores[i] < x))) give('sweep');
      }
    }
  }
  for (const a of ACHIEVEMENTS) {
    const pr = achievementProgress(a, atlas, data);
    if (pr && pr[0] >= pr[1]) give(a.id);
  }
  if (got.length) store.set('achievements', unlocked);
  return got;
}

/* ---------- Sound: tiny WebAudio synth, no audio files ---------- */
const Sound = {
  ctx: null,
  enabled: true,
  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { this.ctx = null; }
  },
  tone(freq, start, dur, type, gain, slideTo) {
    const c = this.ctx;
    const t0 = c.currentTime + start;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.12, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  play(name, value) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    try {
      switch (name) {
        case 'click': this.tone(660, 0, 0.05, 'triangle', 0.05); break;
        case 'pen': this.tone(420, 0, 0.04, 'sine', 0.04); break;
        case 'tick': this.tone(880, 0, 0.05, 'square', 0.03); break;
        case 'submit': this.tone(520, 0, 0.09, 'triangle', 0.09); this.tone(780, 0.08, 0.12, 'triangle', 0.09); break;
        case 'error': this.tone(300, 0, 0.18, 'square', 0.05, 200); break;
        case 'right': this.tone(660, 0, 0.12, 'sine', 0.1); this.tone(990, 0.1, 0.2, 'sine', 0.1); break;
        case 'wrong': this.tone(330, 0, 0.25, 'sawtooth', 0.05, 180); break;
        case 'turn': this.tone(587, 0, 0.1, 'triangle', 0.07); this.tone(880, 0.09, 0.14, 'triangle', 0.07); break;
        case 'reveal': {
          const notes = [523.25, 659.25, 783.99, 1046.5];
          const count = 1 + Math.min(3, Math.floor((value || 0) / 25));
          for (let i = 0; i < count; i++) this.tone(notes[i], i * 0.11, 0.28, 'sine', 0.1);
          break;
        }
        case 'results': [392, 523.25, 659.25, 783.99].forEach((f, i) => this.tone(f, i * 0.12, 0.35, 'triangle', 0.1)); break;
        case 'highscore': [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone(f, 0.5 + i * 0.09, 0.4, 'sine', 0.1)); break;
        case 'achievement': [783.99, 1046.5, 1567.98].forEach((f, i) => this.tone(f, i * 0.08, 0.3, 'sine', 0.08)); break;
        default: break;
      }
    } catch (e) { /* audio is optional */ }
  },
};

function vibrate(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* not supported (iOS) */ }
}

/* ---------- Theme ---------- */
const THEMES = ['auto', 'light', 'dark'];
function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
  else root.removeAttribute('data-theme');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#0d1320');
}
/** Canvas colours come from the CSS variables so both themes stay in one place. */
function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, fallback) => cs.getPropertyValue(n).trim() || fallback;
  return {
    accent: v('--accent', '#ffb547'),
    accentFill: v('--accent-fill', 'rgba(255,181,71,0.18)'),
    accentDim: v('--accent-dim', 'rgba(255,181,71,0.45)'),
    real: v('--real', '#4fd1c5'),
    realFill: v('--real-fill', 'rgba(79,209,197,0.14)'),
    miss: v('--miss', 'rgba(255,107,107,0.45)'),
    extra: v('--extra', 'rgba(150,130,255,0.45)'),
    ink: v('--ink', '#e8edf6'),
    grid: v('--grid', 'rgba(141,154,176,0.08)'),
    paper: v('--canvas-bg', '#0f1828'),
    land: v('--land', 'rgba(141,154,176,0.16)'),
    landEdge: v('--land-edge', 'rgba(141,154,176,0.45)'),
    players: [v('--p1', '#ffb547'), v('--p2', '#5aa9ff'), v('--p3', '#ff6fb5'), v('--p4', '#9bdc4b')],
  };
}
function withAlpha(color, alpha) {
  // Accepts #rrggbb; anything else is returned unchanged.
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/* ---------- Shared canvas helpers ---------- */
function drawGraticule(c, size, pal) {
  c.fillStyle = pal.paper;
  c.fillRect(0, 0, size, size);
  c.strokeStyle = pal.grid;
  c.lineWidth = 1;
  c.beginPath();
  for (let i = 1; i < 8; i++) {
    const v = Math.round((size * i) / 8) + 0.5;
    c.moveTo(v, 0); c.lineTo(v, size);
    c.moveTo(0, v); c.lineTo(size, v);
  }
  c.stroke();
}

function tracePath(c, pts, t) {
  c.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0] * t.scale + t.ox, y = pts[i][1] * t.scale + t.oy;
    if (i) c.lineTo(x, y); else c.moveTo(x, y);
  }
  c.closePath();
}

/** Sets a canvas's backing store for its CSS size and returns a context scaled to CSS pixels. */
function setupCanvas(canvas, size) {
  const r = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(size * r);
  canvas.height = Math.round(size * r);
  canvas.style.width = size + 'px';
  canvas.style.height = size + 'px';
  const c = canvas.getContext('2d');
  c.setTransform(r, 0, 0, r, 0, 0);
  return c;
}

/** Small preview: real outline plus one or more drawings (each [points, colour]). */
function drawThumb(canvas, size, realNorm, drawings, pal, opts) {
  const c = setupCanvas(canvas, size);
  drawGraticule(c, size, pal);
  const all = drawings.reduce((acc, d) => acc.concat(d[0]), realNorm.slice());
  const t = fitTransform(bbox(all), size, Math.max(4, size * 0.08));
  const lw = Math.max(1.2, size * 0.014);
  c.lineJoin = 'round';
  tracePath(c, realNorm, t);
  c.fillStyle = pal.realFill; c.fill();
  c.lineWidth = lw; c.strokeStyle = pal.real; c.stroke();
  for (const [pts, colour] of drawings) {
    tracePath(c, pts, t);
    if (!(opts && opts.noFill)) { c.fillStyle = withAlpha(colour, 0.16); c.fill(); }
    c.lineWidth = lw; c.strokeStyle = colour; c.stroke();
  }
}

/* =====================================================================
 * App (browser only)
 * ===================================================================== */
function startApp() {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const State = Object.freeze({
    MENU: 'menu', INTRO: 'intro', SETUP: 'setup', HANDOFF: 'handoff', PLAYING: 'playing', GUESSING: 'guessing',
    REVEAL: 'reveal', RESULTS: 'results', HIGHSCORES: 'highscores', ATLAS: 'atlas', ACHIEVEMENTS: 'achievements',
    HELP: 'help', ABOUT: 'about',
  });
  let state = null;
  let settings = loadSettings();
  let data = null;
  let game = null;
  let atlas = loadAtlas();
  let unlocked = loadUnlocked();

  /* ---------- State machine ---------- */
  const enter = {}, exit = {};
  function setState(next) {
    if (state && exit[state]) exit[state]();
    state = next;
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $('screen-' + next).classList.add('active');
    if (enter[next]) enter[next]();
    const panel = $('screen-' + next).querySelector('.scroll');
    if (panel) panel.scrollTop = 0;
  }

  /* ---------- Theme & sound ---------- */
  let theme = store.get('theme', 'auto');
  if (!THEMES.includes(theme)) theme = 'auto';
  applyTheme(theme);
  let pal = readPalette();
  Sound.enabled = store.get('sound', true) !== false;

  function syncPrefs() {
    document.querySelectorAll('.seg[data-pref="theme"] button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.value === theme));
    });
    document.querySelectorAll('.sound-toggle').forEach((b) => {
      b.setAttribute('aria-pressed', String(Sound.enabled));
      const label = Sound.enabled ? 'Sound on' : 'Sound off';
      if (b.classList.contains('icon-btn')) b.setAttribute('aria-label', label);
      else b.textContent = label;
    });
  }
  function onThemeChanged() {
    applyTheme(theme);
    pal = readPalette();
    neighbourLayer = null;
    if (state === State.PLAYING) render();
    else if (state === State.GUESSING) drawGuessShape();
    else if (state === State.REVEAL) renderReveal(false);
    else if (state === State.ATLAS) renderAtlas();
    else if (state === State.RESULTS) renderGallery();
  }
  document.querySelectorAll('.seg[data-pref="theme"]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      theme = btn.dataset.value;
      store.set('theme', theme);
      syncPrefs();
      onThemeChanged();
    });
  });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onOsChange = () => { if (theme === 'auto') onThemeChanged(); };
    if (mq.addEventListener) mq.addEventListener('change', onOsChange);
    else if (mq.addListener) mq.addListener(onOsChange);
  }
  document.querySelectorAll('.sound-toggle').forEach((b) => {
    b.addEventListener('click', () => {
      Sound.enabled = !Sound.enabled;
      store.set('sound', Sound.enabled);
      syncPrefs();
      Sound.play('click');
    });
  });
  document.addEventListener('pointerdown', () => Sound.unlock(), { passive: true });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && !b.classList.contains('sound-toggle') && !b.classList.contains('choice') && b.id !== 'btn-done') Sound.play('click');
  });
  syncPrefs();

  /* ---------- Toasts ---------- */
  function toast(title, sub) {
    const t = el('div', 'toast');
    t.append(el('strong', '', title));
    if (sub) t.append(el('span', '', sub));
    $('toasts').appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 400); }, 3600);
  }
  function announceAchievements(ids) {
    ids.forEach((id, i) => {
      const a = ACHIEVEMENTS.find((x) => x.id === id);
      if (!a) return;
      setTimeout(() => { Sound.play('achievement'); toast('Achievement unlocked', a.title); }, 400 + i * 700);
    });
  }

  /* ---------- Load data ---------- */
  fetch('data/countries-110m.json')
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((topology) => {
      if (typeof topojson === 'undefined') throw new Error('topojson-client did not load');
      data = buildCountries(topology, topojson);
      $('btn-quick').disabled = false;
      if (state === State.MENU) enter[State.MENU]();
    })
    .catch((err) => {
      console.error(err);
      $('btn-quick').querySelector('.btn-title').textContent = 'Unavailable';
      const e = $('load-error');
      e.hidden = false;
      e.textContent = 'Could not load the map data. If you opened the file directly, serve the folder over HTTP instead.';
    });

  /* ---------- MENU ---------- */
  enter[State.MENU] = () => {
    syncPrefs();
    if (!data) return;
    $('btn-quick').querySelector('.btn-title').textContent = 'Quick play';
    $('quick-summary').textContent = settingsSummary(settings);
    const drawn = data.all.filter((c) => atlas[c.name] && atlas[c.name].best > 0).length;
    $('tile-atlas').textContent = `${drawn} / ${data.all.length} drawn`;
    $('tile-ach').textContent = `${Object.keys(unlocked).filter((k) => ACHIEVEMENTS.some((a) => a.id === k)).length} / ${ACHIEVEMENTS.length}`;
    const best = loadScores(settings)[0];
    $('tile-hs').textContent = best ? `Best ${best.score}` : 'No scores yet';
  };
  $('btn-quick').addEventListener('click', () => { if (data) withIntro(() => startGame(settings)); });
  $('btn-new').addEventListener('click', () => { if (data) setState(State.SETUP); });
  $('btn-atlas').addEventListener('click', () => { if (data) setState(State.ATLAS); });
  $('btn-achievements').addEventListener('click', () => { if (data) setState(State.ACHIEVEMENTS); });
  $('btn-help').addEventListener('click', () => setState(State.HELP));
  $('btn-about').addEventListener('click', () => setState(State.ABOUT));
  $('btn-help-back').addEventListener('click', () => setState(State.MENU));
  $('btn-about-back').addEventListener('click', () => setState(State.MENU));
  $('btn-help-intro').addEventListener('click', () => { if (data) { introThen = () => setState(State.MENU); setState(State.INTRO); } });
  $('btn-ach-back').addEventListener('click', () => setState(State.MENU));
  $('btn-atlas-back').addEventListener('click', () => setState(State.MENU));

  enter[State.HELP] = () => {
    if (!data) return;
    const p = data.pools;
    $('help-difficulty').textContent =
      `Easy: ${p.easy.length} big or very recognisable countries. ` +
      `Medium: ${p.medium.length}, adding most countries people can place on a map. ` +
      `Hard: all ${p.hard.length} countries in the game. ` +
      'Pick a region to play only Europe, Africa, the Americas, or Asia & Oceania.';
  };

  /* ---------- INTRO (first run) ---------- */
  let introThen = null, introStep = 0, introRaf = 0;
  const INTRO_STEPS = [
    { title: 'You get a country', text: 'Each round names a country. Draw its outline from memory. Only the mainland counts, so skip the islands.' },
    { title: 'Draw it, any size', text: "North is up. Size and position don't matter: your drawing is centred and scaled before it's scored." },
    { title: 'See how close you got', text: 'The real outline appears on top, with the land you missed and the extra you drew. Then you get a score out of 100.' },
  ];
  function withIntro(fn) {
    if (store.get('introSeen', false)) { fn(); return; }
    introThen = fn;
    setState(State.INTRO);
  }
  function wobbly(pts) {
    return pts.map(([x, y], i) => {
      const t = (i / pts.length) * Math.PI * 2;
      return [x + 0.05 * Math.sin(3 * t + 1) + 0.03 * Math.sin(7 * t), y + 0.05 * Math.cos(4 * t) + 0.025 * Math.sin(9 * t + 2)];
    });
  }
  function drawIntro() {
    cancelAnimationFrame(introRaf);
    const canvas = $('intro-canvas');
    const size = Math.min(260, Math.floor(window.innerWidth * 0.62), Math.floor(window.innerHeight * 0.32));
    const c = setupCanvas(canvas, size);
    const france = prepareCountry(data.byName.get('France'));
    const R = france.norm;
    const D = wobbly(resampleClosed(R, 160));
    const t = fitTransform(bbox(R.concat(D)), size, size * 0.12);
    const lw = Math.max(2.5, size * 0.014);
    const frame = (progress) => {
      drawGraticule(c, size, pal);
      c.lineJoin = 'round'; c.lineCap = 'round';
      if (introStep === 0) {
        c.fillStyle = pal.ink;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `700 ${Math.round(size * 0.14)}px Fraunces, Georgia, serif`;
        c.fillText('France', size / 2, size / 2);
        c.font = `500 ${Math.round(size * 0.055)}px system-ui, sans-serif`;
        c.fillStyle = pal.real;
        c.fillText('mainland only', size / 2, size / 2 + size * 0.12);
        return;
      }
      const n = introStep === 1 ? Math.max(2, Math.floor(D.length * progress)) : D.length;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const x = D[i][0] * t.scale + t.ox, y = D[i][1] * t.scale + t.oy;
        if (i) c.lineTo(x, y); else c.moveTo(x, y);
      }
      if (introStep === 2) c.closePath();
      c.strokeStyle = pal.accent; c.lineWidth = lw; c.stroke();
      if (introStep === 2) {
        tracePath(c, R, t);
        c.fillStyle = pal.realFill; c.fill();
        c.strokeStyle = pal.real; c.lineWidth = lw; c.stroke();
        c.fillStyle = pal.accent;
        c.font = `800 ${Math.round(size * 0.12)}px Fraunces, Georgia, serif`;
        c.textAlign = 'right'; c.textBaseline = 'top';
        c.fillText('78', size - size * 0.04, size * 0.03);
      }
    };
    if (introStep === 1 && !reducedMotion) {
      const start = performance.now();
      const loop = (now) => {
        const p = ((now - start) % 2600) / 2000;
        frame(Math.min(1, p));
        introRaf = requestAnimationFrame(loop);
      };
      introRaf = requestAnimationFrame(loop);
    } else {
      frame(1);
    }
  }
  function renderIntro() {
    const s = INTRO_STEPS[introStep];
    $('intro-step').textContent = `Step ${introStep + 1} of ${INTRO_STEPS.length}`;
    $('intro-title').textContent = s.title;
    $('intro-text').textContent = s.text;
    document.querySelectorAll('#screen-intro .dots span').forEach((d, i) => d.classList.toggle('on', i === introStep));
    $('btn-intro-next').textContent = introStep === INTRO_STEPS.length - 1 ? "Let's play" : 'Next';
    if (document.fonts && document.fonts.load) document.fonts.load('700 20px Fraunces').then(drawIntro, drawIntro);
    else drawIntro();
  }
  function finishIntro() {
    store.set('introSeen', true);
    const fn = introThen || (() => setState(State.MENU));
    introThen = null;
    fn();
  }
  enter[State.INTRO] = () => { introStep = 0; renderIntro(); };
  exit[State.INTRO] = () => cancelAnimationFrame(introRaf);
  $('btn-intro-next').addEventListener('click', () => {
    if (introStep < INTRO_STEPS.length - 1) { introStep++; renderIntro(); } else finishIntro();
  });
  $('btn-intro-skip').addEventListener('click', finishIntro);

  /* ---------- SETUP ---------- */
  const NUMERIC = new Set(['rounds', 'players', 'timer']);
  function saveSettings() { store.set('settings', settings); }

  function syncSegs() {
    document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
      const key = seg.dataset.setting;
      seg.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(String(settings[key]) === b.dataset.value));
      });
    });
    document.querySelectorAll('#screen-setup .draw-only').forEach((f) => { f.hidden = settings.game !== 'draw'; });
  }

  function updateSetupHints() {
    $('hint-game').textContent = settings.game === 'draw'
      ? "You're given a name: draw the country's outline."
      : "You're shown an outline: pick the country from four names. Faster answers score more.";
    $('hint-input').textContent = settings.input === 'classic'
      ? 'Lift and continue as often as you like. Strokes are joined in order and the shape closes itself.'
      : 'One continuous line. Lifting your finger, pen or mouse submits the drawing.';
    $('hint-assist').textContent = {
      none: 'Just you and a blank canvas.',
      memorise: `The real outline is shown for ${MEMORISE_SECONDS} seconds, then hidden.`,
      neighbours: 'Surrounding land is shown. Draw into the gap where the country sits.',
    }[settings.assist];
    if (!data) { $('hint-pool').textContent = ''; return; }
    const n = poolFor(data, settings.difficulty, settings.region).length;
    let text = `${n} ${n === 1 ? 'country' : 'countries'} in this pool.`;
    if (n < settings.rounds) text += ` The game will be ${n} rounds.`;
    $('hint-pool').textContent = text;
  }

  function renderNameInputs() {
    const wrap = $('player-names');
    wrap.textContent = '';
    for (let i = 0; i < settings.players; i++) {
      const row = el('label', 'name-row');
      const dot = el('span', `dot p${i + 1}`);
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = NAME_MAX;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', `Name of player ${i + 1}`);
      input.placeholder = defaultName(i);
      input.value = settings.names[i];
      input.addEventListener('input', () => { settings.names[i] = input.value.slice(0, NAME_MAX); });
      input.addEventListener('change', () => {
        settings.names[i] = input.value.trim().slice(0, NAME_MAX) || defaultName(i);
        input.value = settings.names[i];
        saveSettings();
      });
      row.append(dot, input);
      wrap.appendChild(row);
    }
  }

  document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const key = seg.dataset.setting;
      settings[key] = NUMERIC.has(key) ? parseInt(btn.dataset.value, 10) : btn.dataset.value;
      syncSegs();
      updateSetupHints();
      if (key === 'players') renderNameInputs();
      saveSettings();
    });
  });
  enter[State.SETUP] = () => { syncSegs(); updateSetupHints(); renderNameInputs(); };
  $('btn-setup-back').addEventListener('click', () => setState(State.MENU));
  $('btn-start').addEventListener('click', () => withIntro(() => startGame(settings)));

  /* ---------- Game flow ---------- */
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function buildChoices(country) {
    const sameRegion = shuffle(data.all.filter((c) => c !== country && c.region === country.region));
    const others = shuffle(data.all.filter((c) => c !== country && c.region !== country.region));
    const picks = sameRegion.concat(others).slice(0, GUESS_CHOICES - 1).map((c) => c.name);
    return shuffle(picks.concat(country.name));
  }

  /** opts.countries + opts.practice start a one-off practice game from the atlas. */
  function startGame(src, opts) {
    if (!data) return;
    opts = opts || {};
    for (let i = 0; i < MAX_PLAYERS; i++) {
      settings.names[i] = (settings.names[i] || '').trim().slice(0, NAME_MAX) || defaultName(i);
    }
    if (!opts.practice) saveSettings();
    const s = {
      game: src.game, input: src.input, assist: src.assist, timer: src.timer, region: src.region,
      difficulty: src.difficulty, rounds: src.rounds, players: src.players,
    };
    const pool = poolFor(data, s.difficulty, s.region);
    const countries = opts.countries || shuffle(pool.slice()).slice(0, Math.min(s.rounds, pool.length));
    game = {
      settings: s,
      practice: !!opts.practice,
      countries,
      choices: s.game === 'guess' ? countries.map(buildChoices) : null,
      players: settings.names.slice(0, s.players).map((name, i) => ({ name, colour: i, total: 0, scores: [], drawings: [], answers: [] })),
      round: 0,
      turn: 0,
      results: [],
      highscore: null,
    };
    setState(State.HANDOFF);
  }

  function currentCountry() { return game.countries[game.round]; }
  function roundLabel() {
    return game.practice ? 'Practice' : `Round ${game.round + 1} of ${game.countries.length}`;
  }
  function playerColour(p) { return game.players.length > 1 ? pal.players[p.colour] : pal.accent; }
  function quitGame() {
    clockStop();
    $('pause').hidden = true;
    game = null;
    setState(State.MENU);
  }

  /* ---------- HANDOFF ---------- */
  enter[State.HANDOFF] = () => {
    const multi = game.players.length > 1;
    const player = game.players[game.turn];
    const s = game.settings;
    $('handoff-round').textContent = roundLabel();
    $('handoff-title').textContent = multi ? `Pass to ${player.name}` : game.practice ? 'Practice' : `Round ${game.round + 1}`;
    $('handoff-title').className = multi ? `pcolour p${player.colour + 1}` : '';
    const callout = $('handoff-callout');
    callout.textContent = '';
    if (s.game === 'draw') {
      callout.append('Draw ', el('strong', '', currentCountry().name));
    } else {
      callout.append(el('strong', '', 'Guess the Shape'));
    }
    $('handoff-badge').hidden = s.game !== 'draw';
    const bits = [];
    if (s.game === 'draw') {
      bits.push(s.input === 'classic' ? 'Classic: lift and continue anytime, then press Done.' : 'One Stroke: one continuous line. Lifting submits.');
      if (s.assist === 'memorise') bits.push(`The outline shows for ${MEMORISE_SECONDS} seconds first.`);
      if (s.assist === 'neighbours') bits.push('Neighbouring land is shown.');
    } else {
      bits.push('Pick the country from four names. Faster answers score more.');
    }
    if (s.timer) bits.push(`${s.timer}-second timer.`);
    $('handoff-mode').textContent = bits.join(' ');

    const st = $('standings');
    st.textContent = '';
    st.hidden = !(multi && game.round > 0);
    if (!st.hidden) {
      game.players.slice().sort((a, b) => b.total - a.total).forEach((p) => {
        const li = el('li');
        li.append(el('span', `dot p${p.colour + 1}`), el('span', 's-name', p.name), el('span', 's-total', String(p.total)));
        st.appendChild(li);
      });
    }
    if (multi) { vibrate(60); Sound.play('turn'); }
    $('btn-ready').focus({ preventScroll: true });
  };
  $('btn-ready').addEventListener('click', () => setState(game.settings.game === 'draw' ? State.PLAYING : State.GUESSING));
  $('btn-quit').addEventListener('click', () => {
    if (window.confirm('Quit this game? Scores so far will be lost.')) quitGame();
  });

  /* ---------- Turn clock (timer, memorise countdown, guess speed) with pause ---------- */
  const clock = { running: false, paused: false, elapsed: 0, last: 0, limit: 0, raf: 0, onTick: null, onEnd: null };
  function clockStep(now) {
    if (!clock.running) return;
    clock.elapsed += (now - clock.last) / 1000;
    clock.last = now;
    if (clock.onTick) clock.onTick(clock.elapsed);
    if (clock.limit && clock.elapsed >= clock.limit) {
      clock.running = false;
      const fn = clock.onEnd;
      clock.onEnd = null;
      if (fn) fn();
      return;
    }
    clock.raf = requestAnimationFrame(clockStep);
  }
  function clockStart(limit, onTick, onEnd) {
    cancelAnimationFrame(clock.raf);
    Object.assign(clock, { running: true, paused: false, elapsed: 0, limit, onTick, onEnd, last: performance.now() });
    if (onTick) onTick(0);
    clock.raf = requestAnimationFrame(clockStep);
  }
  function clockStop() { clock.running = false; clock.paused = false; cancelAnimationFrame(clock.raf); }
  function pauseGame() {
    if (!clock.running || (state !== State.PLAYING && state !== State.GUESSING)) return;
    clock.running = false;
    clock.paused = true;
    cancelAnimationFrame(clock.raf);
    if (activePointer) endActiveStroke(true);
    $('pause').hidden = false;
    $('btn-resume').focus({ preventScroll: true });
  }
  function resumeGame() {
    $('pause').hidden = true;
    if (!clock.paused) return;
    clock.paused = false;
    clock.running = true;
    clock.last = performance.now();
    clock.raf = requestAnimationFrame(clockStep);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('blur', pauseGame);
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-pause-quit').addEventListener('click', () => {
    if (window.confirm('Quit this game? Scores so far will be lost.')) quitGame();
  });

  let lastTickSecond = -1;
  function showTimer(elId, limit, elapsed) {
    const t = $(elId);
    const left = Math.max(0, Math.ceil(limit - elapsed));
    t.textContent = `0:${String(left).padStart(2, '0')}`;
    t.classList.toggle('warn', left <= 5);
    if (left <= 5 && left > 0 && left !== lastTickSecond) { lastTickSecond = left; Sound.play('tick'); }
  }

  /* ---------- PLAYING: canvas & input ---------- */
  const canvas = $('draw-canvas');
  const ctx = canvas.getContext('2d');
  let side = 0, dpr = 1;
  let strokes = [];
  let activePointer = null;
  let penLock = false;
  let submitted = false;
  let phase = 'draw'; // 'memorise' | 'draw'
  let renderQueued = false;
  let hintTimer = 0;
  let neighbourLayer = null;

  function resizeCanvas() {
    const wrap = $('canvas-wrap');
    const s = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
    if (s <= 0) return;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (s !== side) neighbourLayer = null;
    side = s;
    canvas.style.width = s + 'px';
    canvas.style.height = s + 'px';
    canvas.width = Math.round(s * dpr);
    canvas.height = Math.round(s * dpr);
    render();
  }
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }
  function lineWidthFor(size) { return Math.max(3, size * 0.008); }

  function getNeighbourLayer() {
    if (neighbourLayer) return neighbourLayer;
    const nb = neighbourContext(currentCountry(), data.land);
    const off = document.createElement('canvas');
    off.width = Math.round(side * dpr);
    off.height = Math.round(side * dpr);
    const c = off.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.lineJoin = 'round';
    for (const ring of nb.rings) {
      c.beginPath();
      ring.forEach(([x, y], i) => { if (i) c.lineTo(x * side, y * side); else c.moveTo(x * side, y * side); });
      c.closePath();
      c.fillStyle = pal.land; c.fill();
      c.lineWidth = 1.2; c.strokeStyle = pal.landEdge; c.stroke();
    }
    neighbourLayer = off;
    return off;
  }

  function render() {
    if (!side || !game) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawGraticule(ctx, side, pal);
    const country = currentCountry();
    if (phase === 'memorise') {
      prepareCountry(country);
      const t = fitTransform(bbox(country.norm), side, side * 0.14);
      ctx.lineJoin = 'round';
      tracePath(ctx, country.norm, t);
      ctx.fillStyle = pal.realFill; ctx.fill();
      ctx.lineWidth = lineWidthFor(side); ctx.strokeStyle = pal.real; ctx.stroke();
      return;
    }
    if (game.settings.assist === 'neighbours') {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(getNeighbourLayer(), 0, 0);
      ctx.restore();
    }
    if (!strokes.length) return;
    const colour = playerColour(game.players[game.turn]);
    const lw = lineWidthFor(side);
    const S = (p) => [p[0] * side, p[1] * side];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (game.settings.input === 'classic') {
      ctx.save();
      ctx.setLineDash([lw * 1.5, lw * 2]);
      ctx.lineWidth = lw * 0.6;
      ctx.strokeStyle = withAlpha(colour, 0.5);
      ctx.beginPath();
      for (let i = 1; i < strokes.length; i++) {
        const a = S(strokes[i - 1][strokes[i - 1].length - 1]), b = S(strokes[i][0]);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
      if (!activePointer) {
        const last = strokes[strokes.length - 1];
        const a = S(last[last.length - 1]), b = S(strokes[0][0]);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = lw;
    for (const s of strokes) {
      if (s.length === 1) {
        const p = S(s[0]);
        ctx.beginPath(); ctx.arc(p[0], p[1], lw / 2, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      ctx.beginPath();
      s.forEach((pt, i) => { const p = S(pt); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.stroke();
    }
    const st = S(strokes[0][0]);
    ctx.beginPath();
    ctx.arc(st[0], st[1], lw * 1.1, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(2, lw * 0.4);
    ctx.strokeStyle = pal.ink;
    ctx.stroke();
  }

  function setHint(text, warn) {
    const h = $('draw-hint');
    h.textContent = text;
    h.classList.toggle('warn', !!warn);
    clearTimeout(hintTimer);
    if (warn) hintTimer = setTimeout(() => setHint(defaultHint(), false), 3000);
  }
  function defaultHint() {
    if (strokes.length || phase !== 'draw') return '';
    if (game.settings.assist === 'neighbours') return 'Draw into the gap between the neighbours.';
    return game.settings.input === 'classic' ? 'Draw the outline. Lift and continue anytime.' : 'One continuous line. Lifting submits.';
  }
  function updateControls() {
    const classic = game.settings.input === 'classic';
    const busy = !!activePointer || phase !== 'draw';
    $('btn-undo').hidden = !classic;
    $('btn-done').hidden = !classic;
    $('btn-clear').textContent = classic ? 'Clear' : 'Clear / Retry';
    $('btn-undo').disabled = !strokes.length || busy;
    $('btn-clear').disabled = !strokes.length || busy;
    $('btn-done').disabled = !strokes.length || busy;
  }

  let rect = null;
  function toCanvas(ev) {
    return [
      Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height)),
    ];
  }
  function onPointerDown(e) {
    if (state !== State.PLAYING || submitted || phase !== 'draw' || !$('pause').hidden) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'touch' && penLock) return;
    if (activePointer) {
      if (e.pointerType === 'pen' && activePointer.type === 'touch') {
        strokes.pop();
        try { canvas.releasePointerCapture(activePointer.id); } catch (err) { /* ignore */ }
        activePointer = null;
      } else {
        return;
      }
    }
    if (e.pointerType === 'pen') penLock = true;
    e.preventDefault();
    rect = canvas.getBoundingClientRect();
    activePointer = { id: e.pointerId, type: e.pointerType };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    strokes.push([toCanvas(e)]);
    Sound.play('pen');
    setHint('', false);
    updateControls();
    scheduleRender();
  }
  function onPointerMove(e) {
    if (!activePointer || e.pointerId !== activePointer.id) return;
    e.preventDefault();
    let events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (!events || !events.length) events = [e];
    const s = strokes[strokes.length - 1];
    for (const ev of events) {
      const p = toCanvas(ev);
      const q = s[s.length - 1];
      if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 0.0008) s.push(p);
    }
    scheduleRender();
  }
  function strokeLength(s) {
    let L = 0;
    for (let i = 1; i < s.length; i++) L += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
    return L;
  }
  /** Ends the stroke in progress. In One Stroke a finished stroke submits; `cancelled` discards it. */
  function endActiveStroke(cancelled) {
    if (!activePointer) return;
    try { canvas.releasePointerCapture(activePointer.id); } catch (err) { /* ignore */ }
    activePointer = null;
    if (game.settings.input === 'onestroke') {
      const s = strokes[strokes.length - 1];
      if (cancelled || !s || s.length < MIN_INPUT_POINTS || strokeLength(s) < ONE_STROKE_MIN_LENGTH) {
        strokes = [];
        Sound.play('error');
        setHint(cancelled ? 'The stroke was interrupted. Try again.' : 'Too short. Press and draw the whole outline in one go.', true);
        updateControls();
        scheduleRender();
        return;
      }
      updateControls();
      render();
      submit(false);
      return;
    }
    updateControls();
    scheduleRender();
  }
  function onPointerUp(e) {
    if (!activePointer || e.pointerId !== activePointer.id) return;
    e.preventDefault();
    endActiveStroke(e.type === 'pointercancel');
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => { if (e.target === canvas) e.preventDefault(); });

  $('btn-undo').addEventListener('click', () => {
    if (activePointer) return;
    strokes.pop();
    if (!strokes.length) penLock = false;
    updateControls(); setHint(defaultHint(), false); render();
  });
  $('btn-clear').addEventListener('click', () => {
    if (activePointer) return;
    strokes = []; penLock = false;
    updateControls(); setHint(defaultHint(), false); render();
  });
  $('btn-done').addEventListener('click', () => { if (strokes.length && !activePointer) submit(false); });

  function beginDrawing() {
    phase = 'draw';
    $('memorise').hidden = true;
    setHint(defaultHint(), false);
    updateControls();
    render();
    const limit = game.settings.timer;
    if (limit) {
      lastTickSecond = -1;
      clockStart(limit, (e) => showTimer('hud-timer', limit, e), () => {
        if (activePointer) {
          // Keep what's been drawn so far, then submit.
          try { canvas.releasePointerCapture(activePointer.id); } catch (err) { /* ignore */ }
          activePointer = null;
        }
        submit(true);
      });
    } else {
      clockStop();
    }
  }

  function submit(timeUp) {
    if (submitted) return;
    submitted = true;
    clockStop();
    Sound.play('submit');
    const country = currentCountry();
    const player = game.players[game.turn];
    const s = game.settings;
    let result = scoreDrawing(strokes, country);
    if (timeUp && result.error === MESSAGES.empty) result = { ...result, error: MESSAGES.timeUp };
    player.total += result.score;
    player.scores.push(result.score);
    player.drawings.push(result.P);
    let newBest = false;
    if (result.P) newBest = recordAtlas(atlas, country.name, result.score, result.P);
    game.results[game.turn] = {
      name: player.name, colour: player.colour, score: result.score, P: result.P, error: result.error,
      iouPart: result.iouPart, boundaryPart: result.boundaryPart, newBest,
    };
    const got = checkAchievements({ type: 'drawing', score: result.score, input: s.input, assist: s.assist, timer: s.timer, country: country.name }, atlas, data, unlocked);
    announceAchievements(got);
    strokes = [];
    render();
    game.turn++;
    const delay = s.input === 'onestroke' ? 120 : 0;
    setTimeout(() => setState(game.turn < game.players.length ? State.HANDOFF : State.REVEAL), delay);
  }

  let resizeObs = null;
  enter[State.PLAYING] = () => {
    strokes = [];
    activePointer = null;
    penLock = false;
    submitted = false;
    neighbourLayer = null;
    const country = currentCountry();
    const player = game.players[game.turn];
    const multi = game.players.length > 1;
    const chip = $('hud-player');
    chip.textContent = multi ? player.name : '';
    chip.className = multi ? `player-chip p${player.colour + 1}` : 'player-chip';
    $('hud-round').textContent = roundLabel();
    $('hud-country').textContent = country.name;
    $('hud-timer').hidden = !game.settings.timer;
    if (game.settings.timer) showTimer('hud-timer', game.settings.timer, 0);
    resizeCanvas();
    if ('ResizeObserver' in window && !resizeObs) {
      resizeObs = new ResizeObserver(() => { if (state === State.PLAYING) resizeCanvas(); });
      resizeObs.observe($('canvas-wrap'));
    }
    if (game.settings.assist === 'memorise') {
      phase = 'memorise';
      setHint('', false);
      updateControls();
      $('memorise').hidden = false;
      render();
      clockStart(MEMORISE_SECONDS, (e) => {
        $('memorise-count').textContent = String(Math.max(1, Math.ceil(MEMORISE_SECONDS - e)));
      }, beginDrawing);
    } else {
      beginDrawing();
    }
  };
  exit[State.PLAYING] = () => {
    clockStop();
    if (activePointer) { try { canvas.releasePointerCapture(activePointer.id); } catch (err) { /* ignore */ } }
    activePointer = null;
    strokes = [];
    penLock = false;
    phase = 'draw';
    $('memorise').hidden = true;
    clearTimeout(hintTimer);
    if (side) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, side, side); }
  };

  /* ---------- GUESSING ---------- */
  let answered = false;
  function drawGuessShape() {
    if (!game) return;
    const wrap = $('guess-wrap');
    const size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
    if (size <= 0) return;
    const c = setupCanvas($('guess-canvas'), size);
    drawGraticule(c, size, pal);
    const country = prepareCountry(currentCountry());
    const t = fitTransform(bbox(country.norm), size, size * 0.12);
    c.lineJoin = 'round';
    tracePath(c, country.norm, t);
    c.fillStyle = pal.realFill; c.fill();
    c.lineWidth = Math.max(2.5, size * 0.01); c.strokeStyle = pal.real; c.stroke();
  }
  function answer(name, btn) {
    if (answered) return;
    answered = true;
    const seconds = clock.elapsed;
    clockStop();
    const country = currentCountry();
    const correct = name === country.name;
    const score = scoreGuess(correct, seconds);
    Sound.play(correct ? 'right' : 'wrong');
    if (btn) btn.classList.add(correct ? 'right' : 'wrong');
    document.querySelectorAll('#choices .choice').forEach((b) => { b.disabled = true; });
    const player = game.players[game.turn];
    player.total += score;
    player.scores.push(score);
    player.answers.push({ choice: name, correct, seconds });
    game.results[game.turn] = { name: player.name, colour: player.colour, score, choice: name, correct, seconds };
    game.turn++;
    setTimeout(() => setState(game.turn < game.players.length ? State.HANDOFF : State.REVEAL), 700);
  }
  enter[State.GUESSING] = () => {
    answered = false;
    const player = game.players[game.turn];
    const multi = game.players.length > 1;
    const chip = $('guess-player');
    chip.textContent = multi ? player.name : '';
    chip.className = multi ? `player-chip p${player.colour + 1}` : 'player-chip';
    $('guess-round').textContent = roundLabel();
    const wrap = $('choices');
    wrap.textContent = '';
    game.choices[game.round].forEach((name) => {
      const b = el('button', 'btn choice', name);
      b.type = 'button';
      b.addEventListener('click', () => answer(name, b));
      wrap.appendChild(b);
    });
    requestAnimationFrame(drawGuessShape);
    const limit = game.settings.timer;
    $('guess-timer').hidden = !limit;
    lastTickSecond = -1;
    clockStart(limit, limit ? (e) => showTimer('guess-timer', limit, e) : null, () => answer(null, null));
  };
  exit[State.GUESSING] = () => clockStop();

  /* ---------- REVEAL ---------- */
  let revealSoundTimer = 0;
  const countUps = [];

  function countUp(node, target, delay) {
    if (reducedMotion) { node.firstChild.textContent = String(target); return; }
    node.firstChild.textContent = '0';
    const start = performance.now() + delay;
    const tick = (now) => {
      if (!node.isConnected) return;
      const p = clamp01((now - start) / 700);
      node.firstChild.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) countUps.push(requestAnimationFrame(tick));
    };
    countUps.push(requestAnimationFrame(tick));
  }

  function diffLayer(size, P, R, t) {
    // Missed land (real minus drawing) and extra area (drawing minus real), via canvas compositing.
    const r = Math.min(window.devicePixelRatio || 1, 3);
    const make = (fillPts, cutPts, colour) => {
      const off = document.createElement('canvas');
      off.width = off.height = Math.round(size * r);
      const c = off.getContext('2d');
      c.setTransform(r, 0, 0, r, 0, 0);
      tracePath(c, fillPts, t); c.fillStyle = colour; c.fill();
      c.globalCompositeOperation = 'destination-out';
      tracePath(c, cutPts, t); c.fillStyle = '#000'; c.fill();
      return off;
    };
    return [make(R, P, pal.miss), make(P, R, pal.extra)];
  }

  function drawRevealCard(card, result, country, size, animate) {
    const [base, realC, diffC] = card.querySelectorAll('canvas');
    const stack = card.querySelector('.stack');
    stack.style.width = size + 'px';
    stack.style.height = size + 'px';
    const R = country.norm;
    const P = result.P;
    const t = fitTransform(bbox(P ? P.concat(R) : R), size, Math.max(10, size * 0.07));
    const lw = Math.max(2, size * 0.012);
    const colour = playerColour(result);
    const b = setupCanvas(base, size);
    drawGraticule(b, size, pal);
    if (P) {
      tracePath(b, P, t);
      b.fillStyle = withAlpha(colour, 0.16); b.fill();
      b.lineJoin = 'round'; b.lineWidth = lw; b.strokeStyle = colour; b.stroke();
    }
    const c = setupCanvas(realC, size);
    tracePath(c, R, t);
    c.fillStyle = pal.realFill; c.fill();
    c.lineJoin = 'round'; c.lineWidth = lw; c.strokeStyle = pal.real; c.stroke();
    const d = setupCanvas(diffC, size);
    if (P) {
      const [miss, extra] = diffLayer(size, P, R, t);
      d.setTransform(1, 0, 0, 1, 0, 0);
      d.drawImage(miss, 0, 0);
      d.drawImage(extra, 0, 0);
    }
    const scoreEl = card.querySelector('.card-score');
    if (animate) {
      card.classList.remove('show', 'instant');
      void card.offsetWidth;
      requestAnimationFrame(() => card.classList.add('show'));
      countUp(scoreEl, result.score, 900);
    } else {
      card.classList.add('show', 'instant');
      scoreEl.firstChild.textContent = String(result.score);
    }
  }

  function revealLayout(n, chrome) {
    const wrap = $('reveal-wrap');
    const W = wrap.clientWidth, H = wrap.clientHeight;
    const gap = 12;
    let best = { size: 0, cols: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const size = Math.floor(Math.min((W - gap * (cols - 1)) / cols - 16, (H - gap * (rows - 1)) / rows - chrome));
      if (size > best.size) best = { size, cols };
    }
    best.size = Math.max(80, Math.min(best.size, 720));
    return best;
  }

  function renderRevealDraw(animate) {
    const grid = $('reveal-grid');
    const country = prepareCountry(currentCountry());
    const layout = revealLayout(game.results.length, 16 + 32 + 6 + 22);
    grid.className = '';
    grid.style.gridTemplateColumns = `repeat(${layout.cols}, auto)`;
    if (animate) {
      grid.textContent = '';
      game.results.forEach((res) => {
        const card = el('div', 'card');
        const head = el('div', 'card-head');
        const name = el('span', 'card-name');
        if (game.players.length > 1) name.append(el('span', `dot p${res.colour + 1}`));
        name.append(game.players.length === 1 ? 'Your drawing' : res.name);
        const score = el('span', 'card-score');
        score.append(document.createTextNode('0'), el('small', '', ' /100'));
        head.append(name, score);
        const stack = el('div', 'stack');
        const base = el('canvas');
        const real = el('canvas', 'real-layer');
        const diff = el('canvas', 'diff-layer');
        stack.append(base, real, diff);
        const foot = el('p', 'card-foot');
        if (res.error) {
          foot.classList.add('err');
          foot.textContent = res.error;
        } else {
          foot.textContent = `Overlap ${Math.round(res.iouPart * 100)} · Outline ${Math.round(res.boundaryPart * 100)}`;
          if (res.newBest && atlas[country.name] && atlas[country.name].plays > 1) foot.append(el('span', 'tag', 'New best'));
        }
        card.append(head, stack, foot);
        grid.appendChild(card);
      });
    }
    grid.querySelectorAll('.card').forEach((card, i) => drawRevealCard(card, game.results[i], country, layout.size, animate));
  }

  function renderRevealGuess() {
    const grid = $('reveal-grid');
    grid.className = 'guess-reveal';
    grid.style.gridTemplateColumns = '';
    grid.textContent = '';
    const country = prepareCountry(currentCountry());
    const wrap = $('reveal-wrap');
    const listH = 56 * game.results.length + 20;
    const size = Math.max(120, Math.min(wrap.clientWidth - 20, wrap.clientHeight - listH, 520));
    const cv = el('canvas', 'guess-big');
    grid.appendChild(cv);
    const c = setupCanvas(cv, size);
    drawGraticule(c, size, pal);
    const t = fitTransform(bbox(country.norm), size, size * 0.1);
    tracePath(c, country.norm, t);
    c.fillStyle = pal.realFill; c.fill();
    c.lineJoin = 'round'; c.lineWidth = Math.max(2, size * 0.01); c.strokeStyle = pal.real; c.stroke();
    const ul = el('ul', 'answers');
    game.results.forEach((r) => {
      const li = el('li', r.correct ? 'right' : 'wrong');
      const who = el('span', 'a-who');
      if (game.players.length > 1) who.append(el('span', `dot p${r.colour + 1}`), r.name + ': ');
      who.append(r.choice ? r.choice : 'No answer');
      const meta = el('span', 'a-meta', `${r.correct ? '✓' : '✗'} ${r.seconds.toFixed(1)} s`);
      const sc = el('span', 'a-score', String(r.score));
      li.append(who, meta, sc);
      ul.appendChild(li);
    });
    grid.appendChild(ul);
  }

  function renderReveal(animate) {
    if (game.settings.game === 'draw') renderRevealDraw(animate);
    else renderRevealGuess();
  }

  enter[State.REVEAL] = () => {
    const isDraw = game.settings.game === 'draw';
    $('reveal-round').textContent = roundLabel();
    $('reveal-country').textContent = currentCountry().name;
    $('reveal-badge').hidden = !isDraw;
    $('reveal-legend').hidden = !isDraw;
    const last = game.round + 1 >= game.countries.length;
    $('btn-next').textContent = last ? (game.practice ? 'Done' : 'See results') : 'Next round';
    requestAnimationFrame(() => renderReveal(true));
    $('btn-next').focus({ preventScroll: true });
    const top = Math.max(...game.results.map((r) => r.score));
    if (isDraw) revealSoundTimer = setTimeout(() => Sound.play(top > 0 ? 'reveal' : 'error', top), 600);
  };
  exit[State.REVEAL] = () => {
    clearTimeout(revealSoundTimer);
    countUps.forEach(cancelAnimationFrame);
    countUps.length = 0;
    $('reveal-grid').textContent = '';
  };
  $('btn-next').addEventListener('click', () => {
    game.round++;
    game.turn = 0;
    game.results = [];
    if (game.round < game.countries.length) { setState(State.HANDOFF); return; }
    if (game.practice) { game = null; setState(State.ATLAS); return; }
    setState(State.RESULTS);
  });

  /* ---------- RESULTS ---------- */
  function renderGallery() {
    if (!game) return;
    const g = $('gallery');
    g.textContent = '';
    const isDraw = game.settings.game === 'draw';
    game.countries.forEach((country, ri) => {
      prepareCountry(country);
      const tile = el('div', 'g-tile');
      const cv = el('canvas');
      tile.append(cv, el('span', 'g-name', country.name));
      const scores = el('span', 'g-scores');
      game.players.forEach((p) => {
        const s = el('span', game.players.length > 1 ? `pcolour p${p.colour + 1}` : '', String(p.scores[ri] ?? 0));
        scores.append(s);
      });
      tile.append(scores);
      g.appendChild(tile);
      const drawings = isDraw
        ? game.players.filter((p) => p.drawings[ri]).map((p) => [p.drawings[ri], playerColour(p)])
        : [];
      drawThumb(cv, 88, country.norm, drawings, pal, { noFill: game.players.length > 1 });
    });
  }

  enter[State.RESULTS] = () => {
    const s = game.settings;
    const rounds = game.countries.length;
    $('results-meta').textContent = `${comboLabel(s)} · max ${rounds * 100}`;
    const list = $('results-list');
    list.textContent = '';
    const ranked = game.players.slice().sort((a, b) => b.total - a.total);
    const top = ranked[0].total;
    ranked.forEach((p) => {
      const li = el('li');
      if (p.total === top && (game.players.length > 1 || top > 0)) li.classList.add('winner');
      const left = el('div');
      const nm = el('span', 'r-name');
      if (game.players.length > 1) nm.append(el('span', `dot p${p.colour + 1}`));
      nm.append((game.players.length > 1 && p.total === top ? '🏆 ' : '') + p.name);
      left.append(nm, el('span', 'r-sub', `avg ${Math.round(p.total / rounds)} per round`));
      li.append(left, el('span', 'r-total', String(p.total)));
      list.appendChild(li);
    });

    if (!game.highscore) {
      const date = new Date().toISOString().slice(0, 10);
      const tags = [];
      if (s.game === 'draw' && s.assist !== 'none') tags.push(ASSIST_LABELS[s.assist]);
      if (s.timer) tags.push(`${s.timer}s timer`);
      const entries = game.players.filter((p) => p.total > 0)
        .map((p) => ({ name: p.name, score: p.total, date, players: game.players.length, tags: tags.join(' · ') }));
      const ranks = entries.length ? addScores(s, entries) : [];
      const placed = entries.map((e, i) => ({ ...e, rank: ranks[i] })).filter((e) => e.rank > 0);
      game.highscore = { placed, entries, key: scoresKey(s) };
      Sound.play('results');
      if (placed.some((e) => e.rank === 1)) Sound.play('highscore');
      announceAchievements(checkAchievements({ type: 'game', game }, atlas, data, unlocked));
    }
    const bestEl = $('results-best');
    const { placed } = game.highscore;
    if (placed.length) {
      const first = placed.slice().sort((a, b) => a.rank - b.rank)[0];
      bestEl.textContent = first.rank === 1
        ? `New high score! ${first.name} is #1 for ${comboLabel(s)}.`
        : `${placed.map((e) => `${e.name} #${e.rank}`).join(', ')} on the high scores.`;
      bestEl.classList.add('new');
    } else {
      const best = loadScores(s)[0];
      bestEl.textContent = best ? `High score for ${comboLabel(s)}: ${best.score} by ${best.name}` : '';
      bestEl.classList.remove('new');
    }
    renderGallery();
  };
  $('btn-again').addEventListener('click', () => startGame(game ? { ...game.settings } : settings));
  $('btn-menu').addEventListener('click', () => { game = null; setState(State.MENU); });
  $('btn-results-hs').addEventListener('click', () => {
    hsHighlight = { key: game.highscore.key, entries: game.highscore.entries };
    const s = game.settings;
    openHighscores({ variant: variantOf(s), difficulty: s.difficulty, rounds: s.rounds, region: s.region }, State.RESULTS);
  });

  /* ---------- Share image ---------- */
  function buildShareImage() {
    const s = game.settings;
    const W = 1080, cols = 4, gap = 24, pad = 48;
    const tile = Math.floor((W - pad * 2 - gap * (cols - 1)) / cols);
    const rows = Math.ceil(game.countries.length / cols);
    const headH = 230 + game.players.length * 54;
    const H = headH + rows * (tile + 70) + 90;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0d1320';
    c.fillRect(0, 0, W, H);
    c.fillStyle = pal.ink;
    c.textBaseline = 'top';
    c.font = '700 76px Fraunces, Georgia, serif';
    c.fillText('Border', pad, pad);
    const bw = c.measureText('Border').width;
    c.fillStyle = pal.accent;
    c.fillText('line', pad + bw, pad);
    c.fillStyle = pal.ink;
    c.font = '500 30px system-ui, sans-serif';
    c.globalAlpha = 0.7;
    c.fillText(comboLabel(s), pad, pad + 100);
    c.globalAlpha = 1;
    const ranked = game.players.slice().sort((a, b) => b.total - a.total);
    ranked.forEach((p, i) => {
      const y = 200 + i * 54;
      c.fillStyle = playerColour(p);
      c.font = '700 40px system-ui, sans-serif';
      c.fillText(`${i === 0 && game.players.length > 1 ? '🏆 ' : ''}${p.name}`, pad, y);
      c.textAlign = 'right';
      c.fillText(`${p.total} / ${game.countries.length * 100}`, W - pad, y);
      c.textAlign = 'left';
    });
    game.countries.forEach((country, i) => {
      const x = pad + (i % cols) * (tile + gap);
      const y = headH + Math.floor(i / cols) * (tile + 70);
      const tmp = document.createElement('canvas');
      const drawings = s.game === 'draw'
        ? game.players.filter((p) => p.drawings[i]).map((p) => [p.drawings[i], playerColour(p)]) : [];
      drawThumb(tmp, tile, country.norm, drawings, pal, { noFill: game.players.length > 1 });
      c.drawImage(tmp, x, y, tile, tile);
      c.fillStyle = pal.ink;
      c.font = '600 24px system-ui, sans-serif';
      let label = country.name;
      while (c.measureText(label).width > tile && label.length > 4) label = label.slice(0, -2) + '…';
      c.fillText(label, x, y + tile + 10);
      c.font = '700 24px system-ui, sans-serif';
      let sx = x;
      game.players.forEach((p) => {
        const txt = String(p.scores[i] ?? 0) + '  ';
        c.fillStyle = playerColour(p);
        c.fillText(txt, sx, y + tile + 40);
        sx += c.measureText(txt).width;
      });
    });
    c.fillStyle = pal.ink;
    c.globalAlpha = 0.6;
    c.font = '500 26px system-ui, sans-serif';
    c.fillText('ivascaflavius.github.io/border-line', pad, H - 60);
    c.globalAlpha = 1;
    return cv;
  }
  $('btn-share').addEventListener('click', () => {
    if (!game) return;
    const cv = buildShareImage();
    cv.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], 'borderline.png', { type: 'image/png' });
      const total = game.players.length === 1 ? ` I scored ${game.players[0].total}/${game.countries.length * 100}.` : '';
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: 'Borderline', text: `Borderline: ${comboLabel(game.settings)}.${total}` });
          return;
        }
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'borderline.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Image saved', 'borderline.png is in your downloads.');
    }, 'image/png');
  });

  /* ---------- HIGH SCORES ---------- */
  let hsFilter = { variant: variantOf(settings), difficulty: settings.difficulty, rounds: settings.rounds, region: settings.region };
  let hsReturn = State.MENU;
  let hsHighlight = null;
  const filterToSettings = (f) => ({
    game: f.variant === 'guess' ? 'guess' : 'draw', input: f.variant === 'guess' ? 'classic' : f.variant,
    difficulty: f.difficulty, rounds: f.rounds, region: f.region,
  });

  function renderHighscores() {
    document.querySelectorAll('.seg[data-hs]').forEach((seg) => {
      seg.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(String(hsFilter[seg.dataset.hs]) === b.dataset.value));
      });
    });
    const s = filterToSettings(hsFilter);
    const list = loadScores(s);
    const ol = $('hs-list');
    ol.textContent = '';
    list.forEach((e, i) => {
      const li = el('li');
      if (hsHighlight && hsHighlight.key === scoresKey(s) &&
        hsHighlight.entries.some((h) => h.name === e.name && h.score === e.score && h.date === e.date)) {
        li.classList.add('mine');
      }
      const left = el('div', 'hs-left');
      const who = el('div');
      who.append(el('span', 'r-name', e.name),
        el('span', 'r-sub', [e.date, e.players > 1 ? `${e.players}-player game` : 'solo', e.tags].filter(Boolean).join(' · ')));
      left.append(el('span', 'rank', String(i + 1)), who);
      li.append(left, el('span', 'r-total', String(e.score)));
      ol.appendChild(li);
    });
    $('hs-empty').hidden = list.length > 0;
    $('btn-hs-clear').hidden = list.length === 0;
  }
  function openHighscores(filter, from) {
    hsFilter = { ...filter };
    hsReturn = from;
    setState(State.HIGHSCORES);
  }
  document.querySelectorAll('.seg[data-hs]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const key = seg.dataset.hs;
      hsFilter[key] = key === 'rounds' ? parseInt(btn.dataset.value, 10) : btn.dataset.value;
      renderHighscores();
    });
  });
  enter[State.HIGHSCORES] = renderHighscores;
  $('btn-highscores').addEventListener('click', () => {
    hsHighlight = null;
    openHighscores({ variant: variantOf(settings), difficulty: settings.difficulty, rounds: settings.rounds, region: settings.region }, State.MENU);
  });
  $('btn-hs-back').addEventListener('click', () => setState(hsReturn));
  $('btn-hs-clear').addEventListener('click', () => {
    const s = filterToSettings(hsFilter);
    if (window.confirm(`Clear the high scores for ${comboLabel(s)}?`)) {
      store.set(scoresKey(s), []);
      renderHighscores();
    }
  });

  /* ---------- ATLAS ---------- */
  let atlasRegion = 'world';
  let detailCountry = null;
  function renderAtlas() {
    document.querySelectorAll('.seg[data-atlas] button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.value === atlasRegion));
    });
    const countries = data.all.filter((c) => atlasRegion === 'world' || c.region === atlasRegion);
    const drawn = countries.filter((c) => atlas[c.name] && atlas[c.name].best > 0);
    const mastered = drawn.filter((c) => atlas[c.name].best >= MASTERED_SCORE);
    const avg = drawn.length ? Math.round(drawn.reduce((s, c) => s + atlas[c.name].best, 0) / drawn.length) : 0;
    const stats = $('atlas-stats');
    stats.textContent = '';
    const stat = (value, label) => { const d = el('div', 'stat'); d.append(el('strong', '', value), el('span', '', label)); stats.appendChild(d); };
    stat(`${drawn.length}/${countries.length}`, 'drawn');
    stat(String(mastered.length), `mastered (${MASTERED_SCORE}+)`);
    stat(drawn.length ? String(avg) : '–', 'average best');
    const bar = el('div', 'progress');
    const fill = el('span');
    fill.style.width = `${countries.length ? (drawn.length / countries.length) * 100 : 0}%`;
    bar.appendChild(fill);
    stats.appendChild(bar);

    const grid = $('atlas-grid');
    grid.textContent = '';
    countries.forEach((country) => {
      const e = atlas[country.name];
      const has = e && e.best > 0 && e.thumb;
      const b = el('button', 'a-tile' + (has ? '' : ' empty') + (has && e.best >= MASTERED_SCORE ? ' mastered' : ''));
      b.type = 'button';
      if (has) {
        const cv = el('canvas');
        b.appendChild(cv);
        drawThumb(cv, 72, prepareCountry(country).norm, [[e.thumb, pal.accent]], pal);
      } else {
        b.appendChild(el('span', 'a-q', '?'));
      }
      b.append(el('span', 'a-name', country.name), el('span', 'a-best', has ? String(e.best) : '–'));
      b.addEventListener('click', () => openDetail(country));
      grid.appendChild(b);
    });
  }
  function openDetail(country) {
    detailCountry = country;
    const e = atlas[country.name];
    const has = e && e.best > 0 && e.thumb;
    $('ad-name').textContent = country.name;
    $('ad-meta').textContent = has
      ? `Best ${e.best} · drawn ${e.plays} ${e.plays === 1 ? 'time' : 'times'}${e.date ? ' · ' + e.date : ''}`
      : 'Not drawn yet. Practise it to add it to your atlas.';
    const cv = $('ad-canvas');
    cv.hidden = !has;
    if (has) {
      const size = Math.min(280, Math.floor(window.innerWidth * 0.7), Math.floor(window.innerHeight * 0.45));
      drawThumb(cv, size, prepareCountry(country).norm, [[e.thumb, pal.accent]], pal);
    }
    $('atlas-detail').hidden = false;
    $('btn-ad-practice').focus({ preventScroll: true });
  }
  $('btn-ad-close').addEventListener('click', () => { $('atlas-detail').hidden = true; });
  $('btn-ad-practice').addEventListener('click', () => {
    $('atlas-detail').hidden = true;
    if (!detailCountry) return;
    startGame({ ...settings, game: 'draw', players: 1, rounds: 1 }, { practice: true, countries: [detailCountry] });
  });
  document.querySelectorAll('.seg[data-atlas]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      atlasRegion = btn.dataset.value;
      renderAtlas();
    });
  });
  enter[State.ATLAS] = renderAtlas;
  exit[State.ATLAS] = () => { $('atlas-detail').hidden = true; };

  /* ---------- ACHIEVEMENTS ---------- */
  enter[State.ACHIEVEMENTS] = () => {
    const count = ACHIEVEMENTS.filter((a) => unlocked[a.id]).length;
    $('ach-summary').textContent = `${count} of ${ACHIEVEMENTS.length} unlocked`;
    const list = $('ach-list');
    list.textContent = '';
    let group = null;
    ACHIEVEMENTS.forEach((a) => {
      if (a.group !== group) { group = a.group; list.appendChild(el('h3', 'ach-group', group)); }
      const done = !!unlocked[a.id];
      const item = el('div', 'ach' + (done ? ' done' : ''));
      item.appendChild(el('span', 'ach-badge', done ? '★' : '☆'));
      const body = el('div', 'ach-body');
      body.append(el('strong', '', a.title), el('span', 'ach-desc', a.desc));
      const pr = achievementProgress(a, atlas, data);
      if (done) {
        body.append(el('span', 'ach-date', `Unlocked ${unlocked[a.id]}`));
      } else if (pr) {
        const bar = el('div', 'progress small');
        const fill = el('span');
        fill.style.width = `${Math.min(100, (pr[0] / pr[1]) * 100)}%`;
        bar.appendChild(fill);
        body.append(bar, el('span', 'ach-date', `${Math.min(pr[0], pr[1])} / ${pr[1]}`));
      }
      item.appendChild(body);
      list.appendChild(item);
    });
  };

  /* ---------- Resize handling ---------- */
  let resizeTimer = 0;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state === State.PLAYING) resizeCanvas();
      else if (state === State.GUESSING) drawGuessShape();
      else if (state === State.REVEAL) renderReveal(false);
      else if (state === State.INTRO) drawIntro();
    }, 80);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  /* ---------- Offline support ---------- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode is optional */ });
  }

  setState(State.MENU);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startApp);
  else startApp();
}

/* Headless test hook (ignored in the browser). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildCountries, poolFor, processDrawing, scoreDrawing, scoreGuess, prepareCountry, resampleClosed,
    neighbourContext, checkAchievements, ACHIEVEMENTS, REGION_OF,
    setRasterMask: (fn) => { rasterMask = fn; },
  };
}
