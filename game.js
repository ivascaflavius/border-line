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

/* ---------- Invalid-drawing detection ---------- */
const MIN_INPUT_POINTS = 8;         // fewer raw points than this → invalid
const MIN_EXTENT = 0.06;            // drawing's larger side as a fraction of the canvas
const MIN_FILL_RATIO = 0.05;        // enclosed area / bounding-box area (catches straight lines)
const ONE_STROKE_MIN_LENGTH = 0.12; // One Stroke: shorter strokes are treated as accidental taps

/* ---------- Country pool rules ---------- */
const MIN_MAINLAND_AREA = 1.5;      // in cos(lat)-scaled square degrees
const MIN_MAINLAND_POINTS = 12;     // vertices at 110m; below this the shape is too crude
const MIN_MAINLAND_SHARE = 0.65;    // mainland must be this share of the country's land
// Not drawable as a "country": a continent, uninhabited/remote territories, partially recognised regions.
const EXCLUDED = new Set([
  'Antarctica', 'Fr. S. Antarctic Lands', 'Falkland Is.', 'New Caledonia', 'N. Cyprus', 'Somaliland', 'W. Sahara',
]);
const EASY_LIST = [
  'Russia', 'China', 'Canada', 'Brazil', 'United States of America', 'Australia', 'India',
  'Argentina', 'Mexico', 'Saudi Arabia', 'Iran', 'Egypt', 'South Africa', 'Chile', 'Peru',
  'Colombia', 'Turkey', 'France', 'Spain', 'Italy', 'Germany', 'United Kingdom', 'Sweden',
  'Norway', 'Ukraine', 'Madagascar', 'Mongolia', 'Kazakhstan', 'Algeria', 'Iceland', 'Greenland',
];
const MEDIUM_EXTRA = [
  'Japan', 'Libya', 'Sudan', 'Ethiopia', 'Kenya', 'Tanzania', 'Morocco', 'Angola', 'Namibia',
  'Mozambique', 'Dem. Rep. Congo', 'Mali', 'Niger', 'Chad', 'Somalia', 'Nigeria', 'Zambia',
  'Zimbabwe', 'Botswana', 'Cameroon', 'Ghana', 'Venezuela', 'Bolivia', 'Ecuador', 'Paraguay',
  'Uruguay', 'Cuba', 'Thailand', 'Vietnam', 'Myanmar', 'Afghanistan', 'Pakistan', 'Iraq', 'Syria',
  'Yemen', 'Oman', 'South Korea', 'North Korea', 'Nepal', 'Bangladesh', 'Poland', 'Romania',
  'Finland', 'Portugal', 'Greece', 'Austria', 'Switzerland', 'Czechia', 'Hungary', 'Ireland', 'Belarus',
];

const MESSAGES = {
  tooFew: 'Too few points to make a shape. Try drawing the whole outline.',
  tooSmall: 'That drawing is tiny. Use more of the canvas next time.',
  flat: 'That looks like a line, not a shape. Close the outline next time.',
  empty: 'Nothing was drawn.',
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

/** Equirectangular projection around the ring's own centroid, x scaled by cos(centroid latitude). North is up (y grows down, like the screen). */
function projectRing(lonLatRing) {
  const c = polygonCentroid(lonLatRing);
  const k = Math.cos(c[1] * DEG);
  return lonLatRing.map(([lon, lat]) => [(lon - c[0]) * k, -(lat - c[1])]);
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

/* =====================================================================
 * Countries
 * ===================================================================== */
function buildCountries(topology, topojsonLib) {
  const fc = topojsonLib.feature(topology, topology.objects.countries);
  const all = [];
  for (const f of fc.features) {
    const g = f.geometry;
    const name = f.properties && f.properties.name;
    if (!g || !name || EXCLUDED.has(name)) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    let best = null, bestArea = -1, total = 0;
    for (const poly of polys) {
      const ring = cleanRing(unwrapRing(poly[0]));
      if (ring.length < 3) continue;
      const lat = polygonCentroid(ring)[1];
      const a = Math.abs(polygonArea(ring)) * Math.cos(lat * DEG);
      total += a;
      if (a > bestArea) { bestArea = a; best = ring; }
    }
    if (!best) continue;
    const lons = best.map((p) => p[0]);
    const lonSpan = Math.max(...lons) - Math.min(...lons);
    const eligible = best.length >= MIN_MAINLAND_POINTS && bestArea >= MIN_MAINLAND_AREA &&
      bestArea / total >= MIN_MAINLAND_SHARE && lonSpan < 180;
    if (eligible) all.push({ name, shape: projectRing(best), norm: null, normSamples: null });
  }
  all.sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(all.map((c) => [c.name, c]));
  const pick = (list) => list.map((n) => {
    if (!byName.has(n)) console.warn('[Borderline] not in eligible data:', n);
    return byName.get(n);
  }).filter(Boolean);
  return {
    all,
    pools: { easy: pick(EASY_LIST), medium: pick(EASY_LIST.concat(MEDIUM_EXTRA)), hard: all.slice() },
  };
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
  return { score, iou, dist, P, error: null };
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

const MODE_LABELS = { classic: 'Classic', onestroke: 'One Stroke' };
const DIFF_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const ROUND_OPTIONS = [5, 10, 20];
const MAX_PLAYERS = 4;
const NAME_MAX = 16;

function defaultName(i) { return 'Player ' + (i + 1); }

function loadSettings() {
  const s = store.get('settings', null) || {};
  const names = Array.isArray(s.names) ? s.names : [];
  return {
    mode: MODE_LABELS[s.mode] ? s.mode : 'classic',
    difficulty: DIFF_LABELS[s.difficulty] ? s.difficulty : 'easy',
    rounds: ROUND_OPTIONS.includes(s.rounds) ? s.rounds : 5,
    players: Number.isInteger(s.players) && s.players >= 1 && s.players <= MAX_PLAYERS ? s.players : 1,
    names: Array.from({ length: MAX_PLAYERS }, (_, i) =>
      typeof names[i] === 'string' && names[i].trim() ? names[i].trim().slice(0, NAME_MAX) : defaultName(i)),
  };
}

function bestKey(s) { return `best:${s.mode}:${s.difficulty}:${s.rounds}`; }
function comboLabel(s) { return `${MODE_LABELS[s.mode]} · ${DIFF_LABELS[s.difficulty]} · ${s.rounds} rounds`; }

/* =====================================================================
 * App (browser only)
 * ===================================================================== */
function startApp() {
  const $ = (id) => document.getElementById(id);

  const State = Object.freeze({
    MENU: 'menu', SETUP: 'setup', HANDOFF: 'handoff', PLAYING: 'playing', REVEAL: 'reveal', RESULTS: 'results',
  });
  let state = null;
  let settings = loadSettings();
  let data = null;   // { all, pools }
  let game = null;

  /* ---------- State machine ---------- */
  const enter = {}, exit = {};
  function setState(next) {
    if (state && exit[state]) exit[state]();
    state = next;
    document.querySelectorAll('.screen').forEach((el) => el.classList.remove('active'));
    $('screen-' + next).classList.add('active');
    if (enter[next]) enter[next]();
  }

  /* ---------- Load data ---------- */
  fetch('data/countries-110m.json')
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((topology) => {
      if (typeof topojson === 'undefined') throw new Error('topojson-client did not load');
      data = buildCountries(topology, topojson);
      $('btn-play').disabled = false;
      $('btn-play').textContent = 'Play';
      updateSetupHints();
    })
    .catch((err) => {
      console.error(err);
      $('btn-play').textContent = 'Unavailable';
      const e = $('load-error');
      e.hidden = false;
      e.textContent = 'Could not load the map data. If you opened the file directly, serve the folder over HTTP instead.';
    });

  /* ---------- MENU ---------- */
  enter[State.MENU] = () => {
    const best = store.get(bestKey(settings), null);
    $('menu-best').textContent = best && typeof best.score === 'number'
      ? `Best (${comboLabel(settings)}): ${best.score}` + (best.name ? ` by ${best.name}` : '')
      : '';
  };
  $('btn-play').addEventListener('click', () => { if (data) setState(State.SETUP); });

  /* ---------- SETUP ---------- */
  function saveSettings() { store.set('settings', settings); }

  function syncSegs() {
    document.querySelectorAll('.seg').forEach((seg) => {
      const key = seg.dataset.setting;
      seg.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(String(settings[key]) === b.dataset.value));
      });
    });
  }

  function updateSetupHints() {
    $('hint-mode').textContent = settings.mode === 'classic'
      ? 'Lift and continue as often as you like. Strokes are joined in order and the shape closes itself.'
      : 'One continuous line. Lifting your finger, pen or mouse submits the drawing.';
    const n = data ? data.pools[settings.difficulty].length : null;
    const desc = { easy: 'Large, well-known countries', medium: 'Most countries you might know', hard: 'Every eligible country' };
    $('hint-difficulty').textContent = desc[settings.difficulty] + (n ? ` (${n} countries).` : '.');
  }

  function renderNameInputs() {
    const wrap = $('player-names');
    wrap.textContent = '';
    for (let i = 0; i < settings.players; i++) {
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = NAME_MAX;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', `Name of player ${i + 1}`);
      input.placeholder = defaultName(i);
      input.value = settings.names[i];
      input.addEventListener('input', () => {
        settings.names[i] = input.value.slice(0, NAME_MAX);
      });
      input.addEventListener('change', () => {
        settings.names[i] = input.value.trim().slice(0, NAME_MAX) || defaultName(i);
        input.value = settings.names[i];
        saveSettings();
      });
      wrap.appendChild(input);
    }
  }

  document.querySelectorAll('.seg').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const key = seg.dataset.setting;
      const isNum = key === 'rounds' || key === 'players';
      settings[key] = isNum ? parseInt(btn.dataset.value, 10) : btn.dataset.value;
      syncSegs();
      updateSetupHints();
      if (key === 'players') renderNameInputs();
      saveSettings();
    });
  });

  enter[State.SETUP] = () => { syncSegs(); updateSetupHints(); renderNameInputs(); };
  $('btn-setup-back').addEventListener('click', () => setState(State.MENU));
  $('btn-start').addEventListener('click', startGame);

  /* ---------- Game flow ---------- */
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function startGame() {
    if (!data) return;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      settings.names[i] = (settings.names[i] || '').trim().slice(0, NAME_MAX) || defaultName(i);
    }
    saveSettings();
    const s = { mode: settings.mode, difficulty: settings.difficulty, rounds: settings.rounds, players: settings.players };
    const pool = data.pools[s.difficulty];
    game = {
      settings: s,
      countries: shuffle(pool.slice()).slice(0, Math.min(s.rounds, pool.length)),
      players: settings.names.slice(0, s.players).map((name) => ({ name, total: 0, scores: [] })),
      round: 0,
      turn: 0,
      results: [],
    };
    setState(State.HANDOFF);
  }

  function currentCountry() { return game.countries[game.round]; }
  function roundLabel() { return `Round ${game.round + 1} of ${game.countries.length}`; }

  /* ---------- HANDOFF ---------- */
  enter[State.HANDOFF] = () => {
    const multi = game.players.length > 1;
    const player = game.players[game.turn];
    $('handoff-round').textContent = roundLabel();
    $('handoff-title').textContent = multi ? `Pass to ${player.name}` : `Round ${game.round + 1}`;
    $('handoff-country').textContent = currentCountry().name;
    $('handoff-mode').textContent = game.settings.mode === 'classic'
      ? 'Classic: lift and continue anytime, then press Done.'
      : 'One Stroke: one continuous line. Lifting submits.';
    $('btn-ready').focus({ preventScroll: true });
  };
  $('btn-ready').addEventListener('click', () => setState(State.PLAYING));
  $('btn-quit').addEventListener('click', () => {
    if (window.confirm('Quit this game? Scores so far will be lost.')) { game = null; setState(State.MENU); }
  });

  /* ---------- PLAYING: canvas & input ---------- */
  const canvas = $('draw-canvas');
  const ctx = canvas.getContext('2d');
  let side = 0, dpr = 1;
  let strokes = [];          // [[x, y], ...] in 0..1 canvas units
  let activePointer = null;  // { id, type }
  let penLock = false;       // palm rejection: once a pen is seen, ignore touch until the drawing ends
  let submitted = false;
  let renderQueued = false;
  let hintTimer = 0;

  function resizeCanvas() {
    const wrap = $('canvas-wrap');
    const s = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
    if (s <= 0) return;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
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

  function drawGrid(c, size) {
    c.strokeStyle = 'rgba(141, 154, 176, 0.08)';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < 8; i++) {
      const v = Math.round((size * i) / 8) + 0.5;
      c.moveTo(v, 0); c.lineTo(v, size);
      c.moveTo(0, v); c.lineTo(size, v);
    }
    c.stroke();
  }

  function lineWidthFor(size) { return Math.max(3, size * 0.008); }

  function render() {
    if (!side) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, side, side);
    drawGrid(ctx, side);
    if (!strokes.length) return;
    const lw = lineWidthFor(side);
    const S = (p) => [p[0] * side, p[1] * side];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Dashed connectors: between strokes, and the auto-close back to the start (Classic only).
    if (game && game.settings.mode === 'classic') {
      ctx.save();
      ctx.setLineDash([lw * 1.5, lw * 2]);
      ctx.lineWidth = lw * 0.6;
      ctx.strokeStyle = 'rgba(255, 181, 71, 0.45)';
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

    ctx.strokeStyle = '#ffb547';
    ctx.fillStyle = '#ffb547';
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
    // Start marker
    const st = S(strokes[0][0]);
    ctx.beginPath();
    ctx.arc(st[0], st[1], lw * 1.1, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(2, lw * 0.4);
    ctx.strokeStyle = '#e8edf6';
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
    if (strokes.length) return '';
    return game.settings.mode === 'classic'
      ? 'Draw the outline. Lift and continue anytime.'
      : 'One continuous line. Lifting submits.';
  }

  function updateControls() {
    const classic = game.settings.mode === 'classic';
    $('btn-undo').hidden = !classic;
    $('btn-done').hidden = !classic;
    $('btn-clear').textContent = classic ? 'Clear' : 'Clear / Retry';
    $('btn-undo').disabled = !strokes.length || !!activePointer;
    $('btn-clear').disabled = !strokes.length || !!activePointer;
    $('btn-done').disabled = !strokes.length || !!activePointer;
  }

  let rect = null;
  function toCanvas(ev) {
    return [
      Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height)),
    ];
  }

  function onPointerDown(e) {
    if (state !== State.PLAYING || submitted) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'touch' && penLock) return; // palm rejection
    if (activePointer) {
      // A pen arriving while a (probably palm) touch is drawing takes over and discards that stroke.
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

  function onPointerUp(e) {
    if (!activePointer || e.pointerId !== activePointer.id) return;
    e.preventDefault();
    const cancelled = e.type === 'pointercancel';
    activePointer = null;
    if (game.settings.mode === 'onestroke') {
      const s = strokes[strokes.length - 1];
      if (cancelled || !s || s.length < MIN_INPUT_POINTS || strokeLength(s) < ONE_STROKE_MIN_LENGTH) {
        strokes = [];
        setHint(cancelled ? 'The stroke was interrupted. Try again.' : 'Too short. Press and draw the whole outline in one go.', true);
        updateControls();
        scheduleRender();
        return;
      }
      updateControls();
      render();
      submit();
      return;
    }
    updateControls();
    scheduleRender();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // Belt and braces for iOS Safari: no scroll, bounce, pinch or double-tap zoom while drawing.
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
  $('btn-done').addEventListener('click', () => { if (strokes.length && !activePointer) submit(); });

  function submit() {
    if (submitted) return;
    submitted = true;
    const country = currentCountry();
    const player = game.players[game.turn];
    const result = scoreDrawing(strokes, country);
    player.total += result.score;
    player.scores.push(result.score);
    game.results[game.turn] = { name: player.name, score: result.score, P: result.P, error: result.error };
    strokes = []; // never let the next player see this drawing
    render();
    game.turn++;
    // Short pause in One Stroke so lifting doesn't feel like the screen vanished under the finger.
    const delay = game.settings.mode === 'onestroke' ? 120 : 0;
    setTimeout(() => setState(game.turn < game.players.length ? State.HANDOFF : State.REVEAL), delay);
  }

  let resizeObs = null;
  enter[State.PLAYING] = () => {
    strokes = [];
    activePointer = null;
    penLock = false;
    submitted = false;
    const country = currentCountry();
    const multi = game.players.length > 1;
    $('hud-player').textContent = multi ? game.players[game.turn].name : '';
    $('hud-round').textContent = roundLabel();
    $('hud-country').textContent = country.name;
    setHint(defaultHint(), false);
    updateControls();
    resizeCanvas();
    if ('ResizeObserver' in window && !resizeObs) {
      resizeObs = new ResizeObserver(() => { if (state === State.PLAYING) resizeCanvas(); });
      resizeObs.observe($('canvas-wrap'));
    }
  };
  exit[State.PLAYING] = () => {
    if (activePointer) { try { canvas.releasePointerCapture(activePointer.id); } catch (err) { /* ignore */ } }
    activePointer = null;
    strokes = [];
    penLock = false;
    clearTimeout(hintTimer);
    render();
  };

  /* ---------- REVEAL ---------- */
  function drawRevealCard(card, result, country, size, animate) {
    const [base, top] = card.querySelectorAll('canvas');
    const stack = card.querySelector('.stack');
    stack.style.width = size + 'px';
    stack.style.height = size + 'px';
    const r = Math.min(window.devicePixelRatio || 1, 3);
    [base, top].forEach((c) => {
      c.width = Math.round(size * r); c.height = Math.round(size * r);
      c.style.width = size + 'px'; c.style.height = size + 'px';
    });
    const R = country.norm;
    const P = result.P;
    const t = fitTransform(bbox(P ? P.concat(R) : R), size, Math.max(10, size * 0.07));
    const lw = Math.max(2, size * 0.012);
    const path = (c, pts) => {
      c.beginPath();
      pts.forEach((p, i) => { const x = p[0] * t.scale + t.ox, y = p[1] * t.scale + t.oy; if (i) c.lineTo(x, y); else c.moveTo(x, y); });
      c.closePath();
    };
    const b = base.getContext('2d');
    b.setTransform(r, 0, 0, r, 0, 0);
    b.clearRect(0, 0, size, size);
    drawGrid(b, size);
    if (P) {
      path(b, P);
      b.fillStyle = 'rgba(255, 181, 71, 0.18)'; b.fill();
      b.lineJoin = 'round'; b.lineWidth = lw; b.strokeStyle = '#ffb547'; b.stroke();
    }
    const c = top.getContext('2d');
    c.setTransform(r, 0, 0, r, 0, 0);
    c.clearRect(0, 0, size, size);
    path(c, R);
    c.fillStyle = 'rgba(79, 209, 197, 0.14)'; c.fill();
    c.lineJoin = 'round'; c.lineWidth = lw; c.strokeStyle = '#4fd1c5'; c.stroke();

    if (animate) {
      card.classList.remove('show', 'instant');
      void card.offsetWidth; // restart the CSS transition
      requestAnimationFrame(() => card.classList.add('show'));
    } else {
      card.classList.add('show', 'instant');
    }
  }

  function revealLayout() {
    const wrap = $('reveal-wrap');
    const n = game.results.length;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    const gap = 12, chrome = 16 + 32 + 6; // card padding + header + gap
    let best = { size: 0, cols: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const size = Math.floor(Math.min((W - gap * (cols - 1)) / cols - 16, (H - gap * (rows - 1)) / rows - chrome));
      if (size > best.size) best = { size, cols };
    }
    best.size = Math.max(80, Math.min(best.size, 720));
    return best;
  }

  function renderReveal(animate) {
    const grid = $('reveal-grid');
    const country = currentCountry();
    const layout = revealLayout();
    grid.style.gridTemplateColumns = `repeat(${layout.cols}, auto)`;
    if (animate) {
      grid.textContent = '';
      game.results.forEach((res) => {
        const card = document.createElement('div');
        card.className = 'card';
        const head = document.createElement('div');
        head.className = 'card-head';
        const name = document.createElement('span');
        name.className = 'card-name';
        name.textContent = res.name;
        const score = document.createElement('span');
        score.className = 'card-score';
        score.textContent = String(res.score);
        const out = document.createElement('small');
        out.textContent = ' /100';
        score.appendChild(out);
        head.append(name, score);
        const stack = document.createElement('div');
        stack.className = 'stack';
        const base = document.createElement('canvas');
        const top = document.createElement('canvas');
        top.className = 'real-layer';
        stack.append(base, top);
        const msg = document.createElement('p');
        msg.className = 'card-msg';
        msg.textContent = res.error || '';
        card.append(head, stack, msg);
        grid.appendChild(card);
      });
    }
    grid.querySelectorAll('.card').forEach((card, i) => {
      if (game.players.length === 1) card.querySelector('.card-name').textContent = 'Your drawing';
      drawRevealCard(card, game.results[i], country, layout.size, animate);
    });
  }

  enter[State.REVEAL] = () => {
    $('reveal-round').textContent = roundLabel();
    $('reveal-country').textContent = currentCountry().name;
    $('btn-next').textContent = game.round + 1 < game.countries.length ? 'Next round' : 'See results';
    renderReveal(true);
    $('btn-next').focus({ preventScroll: true });
  };
  exit[State.REVEAL] = () => { $('reveal-grid').textContent = ''; };

  $('btn-next').addEventListener('click', () => {
    game.round++;
    game.turn = 0;
    game.results = [];
    setState(game.round < game.countries.length ? State.HANDOFF : State.RESULTS);
  });

  /* ---------- RESULTS ---------- */
  enter[State.RESULTS] = () => {
    const s = game.settings;
    const maxTotal = game.countries.length * 100;
    $('results-meta').textContent = `${comboLabel(s)} · max ${maxTotal}`;
    const list = $('results-list');
    list.textContent = '';
    const ranked = game.players.slice().sort((a, b) => b.total - a.total);
    const top = ranked[0].total;
    ranked.forEach((p) => {
      const li = document.createElement('li');
      if (p.total === top && (game.players.length > 1 || top > 0)) li.classList.add('winner');
      const left = document.createElement('div');
      const nm = document.createElement('span');
      nm.className = 'r-name';
      nm.textContent = (game.players.length > 1 && p.total === top ? '🏆 ' : '') + p.name;
      const sub = document.createElement('span');
      sub.className = 'r-sub';
      sub.textContent = `avg ${Math.round(p.total / game.countries.length)} per round`;
      left.append(nm, sub);
      const total = document.createElement('span');
      total.className = 'r-total';
      total.textContent = String(p.total);
      li.append(left, total);
      list.appendChild(li);
    });

    const key = bestKey(s);
    const prev = store.get(key, null);
    const prevScore = prev && typeof prev.score === 'number' ? prev.score : -1;
    const bestEl = $('results-best');
    const winner = ranked[0];
    if (winner.total > prevScore) {
      store.set(key, { score: winner.total, name: winner.name, date: new Date().toISOString().slice(0, 10) });
      bestEl.textContent = prevScore >= 0 ? `New best for ${comboLabel(s)}! (was ${prevScore})` : `First best score set for ${comboLabel(s)}.`;
      bestEl.classList.add('new');
    } else {
      bestEl.textContent = `Best for ${comboLabel(s)}: ${prev.score}` + (prev.name ? ` by ${prev.name}` : '');
      bestEl.classList.remove('new');
    }
  };
  $('btn-again').addEventListener('click', startGame);
  $('btn-menu').addEventListener('click', () => { game = null; setState(State.MENU); });

  /* ---------- Resize handling ---------- */
  let resizeTimer = 0;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state === State.PLAYING) resizeCanvas();
      else if (state === State.REVEAL) renderReveal(false);
    }, 80);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  // No timers run in v1, so there is nothing to pause when the tab is hidden;
  // an in-progress stroke is ended by the browser's pointercancel.

  setState(State.MENU);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startApp);
  else startApp();
}

/* Headless test hook (ignored in the browser). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildCountries, processDrawing, scoreDrawing, prepareCountry, resampleClosed, smoothClosed,
    setRasterMask: (fn) => { rasterMask = fn; },
  };
}
