// The coast itself: seeded terrain height, islands, harbour lights, clouds.
// Deterministic from a seed so every pilot flies the same Ember Coast.

import { WORLD } from './config.js';

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function hash2(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x, z, scale) {
  const gx = x / scale, gz = z / scale;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

// Island masses the course threads between: [x, z, radius, peak height].
const ISLANDS = [
  [900, 1500, 950, 150],
  [-1050, 1250, 880, 128],
  [150, 2650, 1150, 185],
  [-750, 300, 620, 74],
  [820, 250, 660, 88],
  [0, -950, 900, 96],
];

export function terrainHeight(x, z) {
  let h = -26; // open sea floor
  for (const [ix, iz, r, peak] of ISLANDS) {
    const dx = x - ix, dz = z - iz;
    const d = Math.sqrt(dx * dx + dz * dz) / r;
    if (d < 1.35) {
      const fall = Math.max(0, 1 - d * d);
      h = Math.max(h, -14 + fall * fall * (peak + 14));
    }
  }
  const ridge = 1 - Math.abs(smoothNoise(x, z, 210) * 2 - 1);
  const detail = smoothNoise(x, z, 340) * 40 + ridge * ridge * 26
    + smoothNoise(x, z, 120) * 14 + smoothNoise(x, z, 42) * 4 + smoothNoise(x, z, 15) * 1.6;
  if (h > -8) h += (detail - 30) * Math.min(1, (h + 8) / 60);
  // Flatten the home strip and its apron so landings are honest.
  const rx = Math.abs(x - WORLD.runway.x);
  const rz = Math.abs(z - WORLD.runway.z);
  const strip = Math.max(rx / 130, rz / 430);
  if (strip < 1) {
    const t = strip * strip * (3 - 2 * strip);
    h = 6 * (1 - t) + h * t;
  }
  // Approach corridor south of the threshold: a flat airfield plain so the
  // strip, its lights and the 36 numerals read clearly on final.
  if (z < 430 && z > -1350) {
    const cx = Math.abs(x) / 210;
    const cz = z < -1050 ? (-1050 - z) / 300 : 0;
    const c = Math.max(cx, cz);
    if (c < 1) {
      const t = c * c * (3 - 2 * c);
      h = 6.5 * (1 - t) + h * t;
    }
  }
  return h;
}

export function isOverRunway(x, z) {
  return Math.abs(x - WORLD.runway.x) <= WORLD.runway.width / 2 + 6 &&
         Math.abs(z - WORLD.runway.z) <= WORLD.runway.length / 2;
}

// Harbour lights, lighthouse and village windows: fixed points that glow at dusk.
export function buildLights(seed = 7) {
  const rng = makeRng(seed);
  const lights = [];
  const villages = [[820, 420], [-700, 520], [980, 1180], [-920, 1020], [240, 2380]];
  for (const [vx, vz] of villages) {
    for (let i = 0; i < 26; i++) {
      const x = vx + (rng() - 0.5) * 300;
      const z = vz + (rng() - 0.5) * 300;
      const y = terrainHeight(x, z);
      if (y > 4 && y < 90) lights.push({ x, y: y + 3, z, warm: 0.7 + rng() * 0.3 });
    }
  }
  // Runway edge lights, both sides, amber.
  for (let z = -WORLD.runway.length / 2; z <= WORLD.runway.length / 2; z += 52) {
    lights.push({ x: -WORLD.runway.width / 2 - 4, y: 8, z, warm: 1, runway: true });
    lights.push({ x: WORLD.runway.width / 2 + 4, y: 8, z, warm: 1, runway: true });
  }
  return lights;
}

export function buildClouds(seed = 11) {
  const rng = makeRng(seed);
  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: (rng() - 0.5) * 5200,
      y: 330 + rng() * 190,
      z: (rng() - 0.5) * 5200 + 900,
      r: 130 + rng() * 240,
      drift: 1.2 + rng() * 2.2,
    });
  }
  return clouds;
}

// A ring the pilot must thread; normal points along the course direction.
export function buildCourse(mission) {
  const rings = mission.rings.map(([x, y, z, r], i, all) => {
    const prev = i === 0 ? [0, 60, -420] : all[i - 1];
    const next = i === all.length - 1 ? [0, 30, 320] : all[i + 1];
    let nx = next[0] - prev[0], nz = next[2] - prev[2];
    const len = Math.hypot(nx, nz) || 1;
    nx /= len; nz /= len;
    return { x, y, z, r, nx, nz, taken: false, index: i };
  });
  return rings;
}
