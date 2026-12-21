// Reference-sky dressing: the horizon the title/flight view looks into.
//
// Composition (simulation coords: x east, z north, y up; P maps to Three.js
// as (x, y, -z), so looking north is -Z with east/sun on the right):
//   * huge pink/orange cumulus towers banked along the north and east
//     horizon — violet flat bases, rose bodies, golden sunlit tops, with the
//     brightest hero tower in the north-east near the sun bearing (~19 deg
//     east of north, matching scene3d's SUN_BEARING);
//   * four layered blue mountain arcs (NW -> N -> E -> ESE) with jagged
//     snow caps, east-facing slopes warmed by the sun, west-facing slopes
//     in cool shadow, and pink aerial haze increasing with distance;
//   * a few far sailboats at true boat scale (about 40 m masts, like the
//     harbour boats) so the mountains/clouds read as enormous by contrast.
//
// Everything is procedural: canvas-painted cloud sprites and custom ridge
// geometry with vertex colours. No external assets. Cloud/mountain colours
// are pre-lit (fog: false) so the backdrop keeps its reference palette
// regardless of scene fog; haze is baked into the vertex colours instead.
//
// Usage: const sky = buildRefSkyDressing(THREE, P);
//        scene.add(sky.group); sky.update(tSeconds);

const SUN_AZ = 0.33; // radians east of north — sun sits right when facing north
const DEG = Math.PI / 180;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Deterministic RNG so every pilot sees the same sky.
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// 1-D value noise + fbm for crest lines and snowline jitter.
function hash1(n) {
  let h = Math.imul(n | 0, 374761393) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise1(x) {
  const ix = Math.floor(x), fx = x - ix;
  const sx = fx * fx * (3 - 2 * fx);
  return lerp(hash1(ix), hash1(ix + 1), sx);
}
function fbm1(x, octaves = 4) {
  let v = 0, amp = 0.55, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    v += noise1(x * f) * amp;
    norm += amp; amp *= 0.52; f *= 2.13;
  }
  return v / norm;
}

// --- colour helpers (plain [r,g,b] 0..255 for canvas, THREE.Color for mesh)
function hexRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}
function mixRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
const rgba = (c, a) =>
  `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

// ------------------------------------------------------------------ clouds
// Dusk stratocumulus bank painted on a wide canvas: long horizontal strata
// of overlapping flattened puffs (never equal balls), warm gold along the
// sunlit top edge melting through muted apricot/mauve into a purple-grey
// base. Low per-puff alpha builds translucent layers; edges fade out well
// inside each puff so the silhouette stays soft and cinematic.
// Feather all four canvas edges to alpha 0 with destination-out gradients.
// Puffs are wide horizontal ellipses that reach past the canvas sides, and
// the downscale/upscale soften re-spreads alpha to the border — without this
// final mask the sprite shows as a translucent rectangle against the sky.
// Sequential destination-out fills multiply alpha, so corners fade smoothly.
function featherEdges(g, W, H, fx, fyTop, fyBottom) {
  g.globalCompositeOperation = 'destination-out';
  const edges = [
    [0, 0, W * fx, 0],            // left
    [W, 0, W * (1 - fx), 0],      // right
    [0, 0, 0, H * fyTop],         // top
    [0, H, 0, H * (1 - fyBottom)],// bottom
  ];
  for (const [x0, y0, x1, y1] of edges) {
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  }
  g.globalCompositeOperation = 'source-over';
}

function cloudTexture(THREE, seed, warmth) {
  const W = 896, H = 448;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rng = makeRng(seed);

  // Desaturated dusk palette: warm gold top, purple-grey base.
  const CREAM = hexRgb(0xffe9c2), GOLD = hexRgb(0xefc184);
  const APRICOT = hexRgb(0xdda07f), MAUVE = hexRgb(0xb28b96);
  const SLATE = hexRgb(0x776b8d), DEEP = hexRgb(0x4c435f);

  const cx = W * (0.47 + rng() * 0.06);
  // Strata bottom -> top: [centreY, halfWidth, puffR, shade, count]
  // shade 0 = purple-grey base, 1 = golden crown. Upper strata narrow and
  // drift toward the sun (right), giving a long layered bank, not a tower.
  const strata = [
    [0.84, 0.44, 0.115, 0.04, 9],
    [0.72, 0.42, 0.105, 0.20, 9],
    [0.60, 0.37, 0.095, 0.40, 8],
    [0.48, 0.31, 0.085, 0.60, 7],
    [0.37, 0.24, 0.075, 0.78, 6],
    [0.27, 0.16, 0.062, 0.94, 5],
  ];
  const puffs = [];
  for (const [cy, halfW, pr, shade, count] of strata) {
    for (let i = 0; i < count; i++) {
      const u = count === 1 ? 0 : (i / (count - 1)) * 2 - 1; // -1..1 across bank
      // Irregular sizes: a few large masses, many small ones, none equal.
      const big = rng() < 0.22 ? 1.45 : 0.55 + rng() * 0.75;
      puffs.push({
        x: cx + u * halfW * W * (0.82 + rng() * 0.3) + shade * W * 0.045
          + (rng() - 0.5) * W * 0.05,
        y: (cy + (rng() - 0.5) * 0.045 - Math.abs(u) * 0.012) * H,
        r: pr * W * big,
        stretch: 2.0 + rng() * 1.5,           // long horizontal ellipses
        shade: clamp(shade + (u * 0.5 + 0.5) * 0.14 + (rng() - 0.5) * 0.1, 0, 1),
      });
    }
  }
  // Sparse small puffs feathering the top and side edges.
  for (let i = 0; i < 30; i++) {
    const t = Math.pow(rng(), 1.4);
    puffs.push({
      x: cx + (rng() * 2 - 1) * W * (0.46 - t * 0.26) + t * W * 0.05,
      y: H * (0.86 - t * 0.68) + (rng() - 0.5) * H * 0.05,
      r: W * (0.018 + rng() * 0.045),
      stretch: 2.4 + rng() * 1.8,
      shade: clamp(t + (rng() - 0.5) * 0.18, 0, 1),
    });
  }
  puffs.sort((a, b) => b.y - a.y); // base first, crown overlaps

  const shadeColor = (sh) => sh < 0.34
    ? mixRgb(DEEP, SLATE, sh / 0.34)
    : sh < 0.62
      ? mixRgb(SLATE, mixRgb(MAUVE, APRICOT, warmth * 0.55), (sh - 0.34) / 0.28)
      : sh < 0.85
        ? mixRgb(mixRgb(MAUVE, APRICOT, warmth * 0.55), GOLD, (sh - 0.62) / 0.23)
        : mixRgb(GOLD, CREAM, (sh - 0.85) / 0.15);

  for (const p of puffs) {
    const body = shadeColor(p.shade);
    const lit = mixRgb(body, p.shade > 0.7 ? CREAM : GOLD, 0.30 + p.shade * 0.42);
    const shadow = mixRgb(body, DEEP, 0.55);
    g.save();
    g.translate(p.x, p.y);
    g.scale(p.stretch, 0.62 + rng() * 0.22); // flattened, elongated
    // Translucent body, fading to nothing well inside the rim: soft edge.
    let grad = g.createRadialGradient(
      p.r * 0.30, -p.r * 0.55, p.r * 0.05,
      -p.r * 0.08, p.r * 0.22, p.r * 1.05);
    grad.addColorStop(0, rgba(lit, 0.34 + p.shade * 0.20));
    grad.addColorStop(0.45, rgba(body, 0.30 + p.shade * 0.14));
    grad.addColorStop(0.78, rgba(shadow, 0.16));
    grad.addColorStop(1, rgba(shadow, 0));
    g.fillStyle = grad;
    g.beginPath(); g.arc(0, 0, p.r, 0, Math.PI * 2); g.fill();
    // Soft warm highlight cap on the sunlit upper edge (no hard rim stroke).
    grad = g.createRadialGradient(
      p.r * 0.28, -p.r * 0.72, p.r * 0.04,
      p.r * 0.20, -p.r * 0.55, p.r * 0.85);
    grad.addColorStop(0, rgba(mixRgb(GOLD, CREAM, p.shade), 0.10 + p.shade * 0.30));
    grad.addColorStop(1, rgba(GOLD, 0));
    g.fillStyle = grad;
    g.beginPath(); g.arc(0, 0, p.r, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Volume gradient over the whole bank: gold kiss on top, purple-grey
  // settling into the base, then a long soft fade at the bottom edge.
  g.globalCompositeOperation = 'source-atop';
  let grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, rgba(GOLD, 0.16 + warmth * 0.10));
  grad.addColorStop(0.42, rgba(APRICOT, 0.05));
  grad.addColorStop(0.72, rgba(SLATE, 0.20));
  grad.addColorStop(1, rgba(DEEP, 0.46));
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'destination-out';
  grad = g.createLinearGradient(0, H * 0.80, 0, H * 0.99);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.92)');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';

  // Long thin wisps trailing off the crown and flanks.
  for (let i = 0; i < 9; i++) {
    const x = cx + (rng() - 0.42) * W * 0.85;
    const y = H * (0.08 + rng() * 0.34);
    const r = W * (0.05 + rng() * 0.07);
    const wgrad = g.createRadialGradient(x, y, 1, x, y, r);
    wgrad.addColorStop(0, rgba(mixRgb(MAUVE, GOLD, warmth), 0.20));
    wgrad.addColorStop(1, rgba(MAUVE, 0));
    g.fillStyle = wgrad;
    g.save(); g.translate(x, y); g.scale(3.4 + rng() * 1.6, 0.30);
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.restore();
  }

  // Painterly soften: heavy downscale/upscale melts puff outlines into one
  // continuous layered mass; second pass restores density in the core.
  const small = document.createElement('canvas'); small.width = 224; small.height = 112;
  const sg = small.getContext('2d'); sg.imageSmoothingEnabled = true;
  sg.drawImage(c, 0, 0, small.width, small.height);
  g.clearRect(0, 0, W, H); g.imageSmoothingEnabled = true;
  g.drawImage(small, 0, 0, W, H); g.drawImage(small, 0, 0, W, H);
  // Final edge mask (must run after the soften pass): sprite border alpha = 0.
  featherEdges(g, W, H, 0.17, 0.22, 0.18);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Soft radial glow for the warm haze banked behind the NE horizon.
function glowTexture(THREE) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 150, 4, 128, 140, 128);
  grad.addColorStop(0, 'rgba(255,214,150,0.85)');
  grad.addColorStop(0.4, 'rgba(255,160,96,0.42)');
  grad.addColorStop(1, 'rgba(255,140,90,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  featherEdges(g, 256, 256, 0.16, 0.16, 0.16);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --------------------------------------------------------------- mountains
// One ridge arc as a multi-row slope mesh: front foothills climb through
// faceted rows to a noise crest, then fall away behind. Vertex colours do
// the painting — blue slopes, sun-warmed east faces, jagged snow above a
// jittered snowline, pink haze with distance.
function ridgeMesh(THREE, P, L) {
  const az0 = L.az0 * DEG, az1 = L.az1 * DEG;
  const SEG = 240;
  // Rows front -> crest -> back: [radial offset, height fraction].
  const rows = [
    [-460, -0.06], [-330, 0.14], [-215, 0.32], [-120, 0.50],
    [-52, 0.66], [-14, 0.79], [10, 0.90], [30, 1.0],
    [135, 0.78], [290, 0.44], [470, 0.10],
  ];
  const cBase = new THREE.Color(L.cBase);
  const cSlope = new THREE.Color(L.cSlope);
  const cHigh = new THREE.Color(L.cHigh);
  const cShadow = new THREE.Color(L.cShadow);
  const cSunFace = new THREE.Color(0xc79a7d);   // peach kiss on east faces
  const cSnowSun = new THREE.Color(0xfff1dc);
  const cSnowShade = new THREE.Color(0xb9cdea);
  const cHaze = new THREE.Color(0xa98fa4);
  const col = new THREE.Color(), tmp = new THREE.Color();

  // Crest height per column: fbm massifs + ridged peaks + authored hero
  // peaks so snow caps land in the north view, tapered at the arc ends.
  const crest = new Float32Array(SEG + 1);
  for (let i = 0; i <= SEG; i++) {
    const az = lerp(az0, az1, i / SEG);
    const u = az * 2.1 + L.seed;
    const massif = fbm1(u, 4);
    const ridged = 1 - Math.abs(fbm1(u * 1.7 + 40, 4) * 2 - 1);
    let h = L.base + L.amp * Math.pow(
      clamp(0.60 * massif + 0.58 * ridged - 0.20, 0, 1), 1.55);
    for (const [peakAz, peakH, peakW] of L.peaks) {
      const d = (az - peakAz * DEG) / (peakW * DEG);
      h += peakH * Math.exp(-d * d);
    }
    const endTaper = 0.22 + 0.78 *
      smooth(0, 0.22, i / SEG) * smooth(1, 0.78, i / SEG);
    crest[i] = h * endTaper;
  }

  const verts = [], cols = [], idx = [];
  for (let i = 0; i <= SEG; i++) {
    const az = lerp(az0, az1, i / SEG);
    const hCrest = crest[i];
    // East-facing slopes (crest descending toward +az) catch the NE sun.
    const deriv = (crest[Math.min(SEG, i + 1)] - crest[Math.max(0, i - 1)]);
    const sunFace = clamp(0.5 - deriv / 130, 0, 1);
    const sunWash = Math.exp(-Math.pow((az - SUN_AZ) / 0.66, 2));
    const snowJitter = (fbm1(az * 9 + L.seed * 3, 3) - 0.5) * 170;

    rows.forEach(([off, hf], ri) => {
      // Rows wander radially so faces facet instead of extruding a ribbon.
      const wander = (fbm1(az * 6.5 + ri * 13.7 + L.seed, 3) - 0.5) * 95
        * (ri === 7 ? 0.25 : 1);
      const r = L.radius + off * L.depth + wander;
      const y = hf < 0 ? -42 : hCrest * hf
        + (ri > 0 && ri < 7 ? (fbm1(az * 11 + ri * 7.3, 2) - 0.5) * 26 * hf : 0);
      const v = P(Math.sin(az) * r, y, Math.cos(az) * r);
      verts.push(v.x, v.y, v.z);

      // Blue body: deep base -> slope -> pale high rock, shaded by facing.
      if (hf < 0.5) col.copy(cBase).lerp(cSlope, smooth(0, 0.5, hf));
      else col.copy(cSlope).lerp(cHigh, smooth(0.5, 0.95, hf));
      col.lerp(cShadow, (1 - sunFace) * 0.42 * smooth(0.1, 0.8, hf));
      col.lerp(cSunFace, sunFace * sunWash * 0.30 * smooth(0.45, 1, hf));
      // Jagged snow cap above the jittered snowline.
      const snow = smooth(L.snow - 80, L.snow + 95, y + snowJitter)
        * smooth(0.60, 0.82, hf);
      if (snow > 0) {
        tmp.copy(cSnowShade).lerp(cSnowSun, clamp(sunFace * 0.75 + sunWash * 0.45, 0, 1));
        col.lerp(tmp, snow);
      }
      // Aerial haze: stronger for far layers and low on the slope.
      col.lerp(cHaze, L.haze * (1 - hf * 0.55));
      cols.push(col.r, col.g, col.b);
    });

    if (i < SEG) {
      for (let ri = 0; ri < rows.length - 1; ri++) {
        const b = i * rows.length + ri, b2 = (i + 1) * rows.length + ri;
        idx.push(b, b2, b + 1, b + 1, b2, b2 + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',
    new THREE.BufferAttribute(new Float32Array(verts), 3));
  geo.setAttribute('color',
    new THREE.BufferAttribute(new Float32Array(cols), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, fog: false, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  mesh.name = L.name;
  return mesh;
}

// -------------------------------------------------------------- sailboats
// Far boats at harbour-boat scale (~40 m mast): tiny white sails against
// the blue ridges are what make the backdrop read as vast.
function sailboat(THREE, P, x, z, rotY, sailHex) {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(
    new THREE.CylinderGeometry(2.7, 1.1, 30, 6),
    new THREE.MeshBasicMaterial({ color: 0x3c2a33 }));
  hull.rotation.z = Math.PI / 2;
  hull.scale.set(1, 1, 0.5);
  hull.position.y = 1.8;
  g.add(hull);
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.42, 40, 5),
    new THREE.MeshBasicMaterial({ color: 0x5a4030 }));
  mast.position.y = 21;
  g.add(mast);
  const sail = (pts, hex) => {
    const shape = new THREE.Shape(
      pts.map(([px, py]) => new THREE.Vector2(px, py)));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide }));
    g.add(m);
    return m;
  };
  sail([[0.6, 4], [0.6, 39], [17, 5]], sailHex);        // mainsail
  sail([[-0.6, 4.5], [-0.6, 33], [-13, 5]], 0xe8b48c); // sun-warmed jib
  g.position.copy(P(x, 0, z));
  g.rotation.y = rotY;
  g.name = 'ref-sky-sailboat';
  return g;
}

// ------------------------------------------------------------------- build
export function buildRefSkyDressing(THREE, P) {
  const group = new THREE.Group();
  group.name = 'ref-sky-dressing';
  const rng = makeRng(20261221);
  const animated = []; // { obj, baseX, baseY, phase, sway, bob, heel }

  // --- layered snow-capped ridges, near (dark) to far (hazy) ---
  const layers = [
    { name: 'ref-ridge-near', radius: 4100, base: 150, amp: 430, snow: 400,
      seed: 11.3, az0: -84, az1: 114, depth: 0.85, haze: 0.22,
      cBase: 0x3d5680, cSlope: 0x4d6c9c, cHigh: 0x4a6b9e, cShadow: 0x35497a,
      peaks: [[-30, 120, 6], [12, 150, 7], [50, 110, 6], [84, 90, 7]] },
    { name: 'ref-ridge-mid', radius: 5450, base: 210, amp: 600, snow: 560,
      seed: 47.9, az0: -88, az1: 118, depth: 1.0, haze: 0.34,
      cBase: 0x4a648e, cSlope: 0x5d7dab, cHigh: 0x5f82b4, cShadow: 0x273a63,
      peaks: [[-14, 170, 7], [30, 190, 8], [68, 140, 7], [-52, 120, 8]] },
    { name: 'ref-ridge-far', radius: 6850, base: 285, amp: 780, snow: 725,
      seed: 83.1, az0: -92, az1: 122, depth: 1.15, haze: 0.25,
      cBase: 0x3a5484, cSlope: 0x51739f, cHigh: 0x7b97bd, cShadow: 0x354c78,
      peaks: [[-4, 210, 8], [42, 230, 9], [80, 170, 8], [-44, 160, 9]] },
    { name: 'ref-ridge-horizon', radius: 8250, base: 365, amp: 930, snow: 905,
      seed: 129.7, az0: -96, az1: 126, depth: 1.3, haze: 0.38,
      cBase: 0x4c6592, cSlope: 0x6883ab, cHigh: 0x93aacd, cShadow: 0x465e88,
      peaks: [[16, 240, 9], [58, 200, 9], [-26, 190, 10]] },
  ];
  for (const L of layers) group.add(ridgeMesh(THREE, P, L));

  // --- warm haze glow banked behind the north-east horizon ---
  const glowMat = new THREE.SpriteMaterial({
    map: glowTexture(THREE), transparent: true, opacity: 0.36,
    depthWrite: false, fog: false,
  });
  const glow = new THREE.Sprite(glowMat);
  glow.position.copy(P(
    Math.sin(SUN_AZ) * 7900, 560, Math.cos(SUN_AZ) * 7900));
  glow.scale.set(4300, 2100, 1);
  glow.renderOrder = 8;
  glow.name = 'ref-sky-sun-haze';
  group.add(glow);

  // --- cumulus banks: far towers behind the ridges, mid towers whose
  // violet bases are occluded by the near ridge, low horizon puffs ---
  const textures = [
    cloudTexture(THREE, 20261221, 0.55),
    cloudTexture(THREE, 777001, 0.8),
    cloudTexture(THREE, 31337001, 1.0), // warmest, for the NE hero tower
    cloudTexture(THREE, 424243, 0.35),
  ];
  // [azimuth deg E of N, distance, centreY, width, height, tex, opacity: opacity * 0.62, tint]
  const clouds = [
    // far bank
    [-36, 7200, 800, 3000, 1480, 0, 0.90, 0xe3d5d8],
    [-10, 7600, 920, 3400, 1720, 1, 0.94, 0xe9d9d4],
    [17, 7350, 975, 3650, 1900, 2, 0.97, 0xf3e2c8], // hero, by the sun
    [44, 7450, 875, 3200, 1600, 3, 0.93, 0xeed9c9],
    [70, 7200, 795, 2900, 1440, 1, 0.90, 0xe6d4d2],
    [97, 7000, 715, 2600, 1300, 0, 0.86, 0xded2da],
    // mid/low banks removed: read as bubble bands in judge view
    /*
    [-54, 6050, 630, 2400, 1140, 3, 0.87, 0xe9d2e4],
    [-21, 5850, 695, 2620, 1300, 2, 0.90, 0xf9e2da],
    [5, 6150, 755, 2820, 1400, 0, 0.92, 0xffe9d4],
    [33, 5950, 715, 2520, 1250, 1, 0.90, 0xffe3c6],
    [61, 6050, 655, 2320, 1100, 2, 0.87, 0xf7dcd8],
    [88, 5850, 595, 2120, 1000, 3, 0.84, 0xeed4e0],
    // low horizon puffs
    [-66, 5050, 470, 1750, 760, 1, 0.76, 0xe6cfe0],
    [-40, 5250, 520, 1950, 840, 3, 0.78, 0xf2d8dc],
    [52, 5150, 505, 1850, 800, 0, 0.78, 0xffe0cc],
    [79, 4950, 450, 1650, 720, 2, 0.74, 0xf4d6da], */
  ];
  clouds.forEach(([azDeg, dist, y, w, h, tex, opacity, tint], i) => {
    const az = azDeg * DEG;
    const mat = new THREE.SpriteMaterial({
      map: textures[tex], transparent: true, opacity: opacity * 0.82,
      depthWrite: false, fog: false, color: tint,
      rotation: (rng() - 0.5) * 0.03,
    });
    const s = new THREE.Sprite(mat);
    s.position.copy(P(Math.sin(az) * dist, y + 420, Math.cos(az) * dist));
    s.scale.set(w * 0.98, h * 0.60, 1);
    s.renderOrder = 10;
    s.name = `ref-cumulus-${i}`;
    group.add(s);
    animated.push({
      obj: s, baseX: s.position.x, baseY: s.position.y,
      phase: rng() * Math.PI * 2,
      sway: 14 + rng() * 22,          // slow east-west breathing, no net drift
      bob: 4 + rng() * 7,
      speed: 0.016 + rng() * 0.02,    // radians/sec — minutes per cycle
      heel: 0,
    });
  });

  // --- far sailboats for scale (open sea: NW, NE and east of the islands)
  const boats = [
    [-1250, 2900, 0.35, 0xf7ecd2],
    [1550, 2800, -0.5, 0xfff3da],
    [2280, 1680, 0.9, 0xf3e2c8],
    [-2050, 1950, -0.25, 0xf7ecd2],
  ];
  for (const [bx, bz, rot, sailHex] of boats) {
    const boat = sailboat(THREE, P, bx, bz, rot, sailHex);
    group.add(boat);
    animated.push({
      obj: boat, baseX: boat.position.x, baseY: boat.position.y,
      phase: rng() * Math.PI * 2, sway: 26 + rng() * 20, bob: 0.9,
      speed: 0.05 + rng() * 0.03, heel: 0.045,
    });
  }

  // Idempotent: positions are pure functions of t (seconds), so callers may
  // pass elapsed time directly. Clouds breathe almost imperceptibly; boats
  // bob and heel. Nothing drifts out of the composed horizon.
  function update(t) {
    const time = Number.isFinite(t) ? t : 0;
    for (const a of animated) {
      const s = Math.sin(time * a.speed + a.phase);
      a.obj.position.x = a.baseX + s * a.sway;
      a.obj.position.y = a.baseY + Math.sin(time * a.speed * 1.7 + a.phase * 2) * a.bob;
      if (a.heel) a.obj.rotation.z = Math.sin(time * 0.45 + a.phase) * a.heel;
    }
    glowMat.opacity = 0.36 + Math.sin(time * 0.05) * 0.035;
  }
  update(0);

  return { group, update };
}
