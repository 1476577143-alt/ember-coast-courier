// Reference flora: dense dark-green coastal pines for the hero coast.
//
// The reference trees are windswept coastal pines, not Christmas-tree cones:
// a bent, gnarled trunk splits into several bare branches, and each branch
// ends in its own flattened needle pad, so the crown reads as an asymmetric
// cluster of dark pads with sky between them. Three procedural archetypes
// (windswept / upright / low sprawling) are merged once into trunk + canopy
// geometries and then drawn as InstancedMeshes, so ~1,600 trees cost a
// dozen draw calls. Grass tufts and bush clusters fill the ground layer.
//
// Placement is concentrated on the hero coast x[-900,900] z[350,1900] in
// groves (dense crowns, clearings between), with extra rings around the
// three lighthouses, clusters at the arch legs and a row of small pines
// clinging to the arch crown. Only the canopy of the hero-core / landmark
// tier casts shadows; trunks, far-tier crowns, bushes and grass do not.
//
// Coordinates are simulation space (x east, z north, y up); P(x,y,z) maps
// to Three.js (x, y, -z). No external assets, no imports: THREE, P,
// terrainHeight and makeRng are injected by the caller.

const HERO = { x0: -900, x1: 900, z0: 350, z1: 1900 };
const ARCH = { x: 260, y: -4, z: 1080, R: 152, tube: 25, rotY: -0.32 };
const LIGHTHOUSES = [
  { x: -310, z: 800, keepOut: 72, ring: [80, 235], target: 44 },
  { x: -620, z: 1500, keepOut: 58, ring: [64, 215], target: 44 },
  { x: 880, z: 2100, keepOut: 54, ring: [60, 195], target: 28 },
];
const VILLAGES = [[820, 420], [-700, 520], [980, 1180], [-920, 1020], [240, 2380], [-780, 1320]];
const ARCH_LEGS = [[404, 1032], [116, 1128]]; // arch feet in sim coords

export function buildRefFlora(THREE, P, terrainHeight, makeRng) {
  const rng = typeof makeRng === 'function' ? makeRng(20261221) : Math.random;
  const heightAt = typeof terrainHeight === 'function' ? terrainHeight : () => 0;
  const toThree = typeof P === 'function' ? P : (x, y, z) => new THREE.Vector3(x, y, -z);
  const group = new THREE.Group();
  group.name = 'ref-flora';

  // ---------------------------------------------------------- geometry kit
  // Paint a per-vertex brightness gradient (multiplied by instance colour):
  // dark undersides / trunk bases, lighter pad tops. fn(x,y,z) -> [r,g,b].
  function paint(geo, fn) {
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
      cols[i * 3] = c[0]; cols[i * 3 + 1] = c[1]; cols[i * 3 + 2] = c[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  }

  // Merge transformed, painted parts into one non-indexed geometry.
  function mergeParts(parts) {
    let total = 0;
    const prepared = parts.map(({ geo, matrix }) => {
      if (matrix) geo.applyMatrix4(matrix);
      const flat = geo.index ? geo.toNonIndexed() : geo;
      total += flat.attributes.position.count;
      return flat;
    });
    const position = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    const color = new Float32Array(total * 3);
    let o = 0;
    for (const geo of prepared) {
      position.set(geo.attributes.position.array, o * 3);
      normal.set(geo.attributes.normal.array, o * 3);
      color.set(geo.attributes.color.array, o * 3);
      o += geo.attributes.position.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(position, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    out.setAttribute('color', new THREE.BufferAttribute(color, 3));
    return out;
  }

  const UP = new THREE.Vector3(0, 1, 0);
  // Tapered open cylinder between two points (trunk segment or branch).
  // A random twist around its own axis keeps the low facet count gnarled.
  function limbPart(a, b, rBottom, rTop, radial, twist) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
    const dir = vb.clone().sub(va);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(rTop, rBottom, len, radial, 1, true);
    paint(geo, (x, y) => {
      const m = 0.58 + 0.5 * (y / len + 0.5);
      return [m * 1.06, m * 0.94, m * 0.82];
    });
    const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize())
      .multiply(new THREE.Quaternion().setFromAxisAngle(UP, twist));
    const matrix = new THREE.Matrix4().compose(
      va.add(vb).multiplyScalar(0.5), quat, new THREE.Vector3(1, 1, 1));
    return { geo, matrix };
  }

  // One needle cluster: two drooping conical whorl tiers plus a leader tip,
  // like a real pine branch end — never a flat disc. Ring radii/y jitter
  // hard so the silhouette is ragged; tops catch warm dusk light
  // (r > g > b), undersides fall into deep blue-green shade.
  function padPart(center, r, squash, yaw, tilt, tint, localRng) {
    const N = 8;
    const verts = [], cols = [];
    const push = (v, c) => { verts.push(...v); cols.push(c[0] * tint[0], c[1] * tint[1], c[2] * tint[2]); };
    // tiers bottom -> top: [ringY, ringR, apexY, litRGB, shadeRGB]
    const tiers = [
      [-0.34, 1.00, 0.10, [1.02, 1.00, 0.66], [0.30, 0.40, 0.36]],
      [0.06, 0.66, 0.46, [1.22, 1.10, 0.68], [0.38, 0.48, 0.40]],
    ];
    for (const [ringY, ringR, apexY, lit, shade] of tiers) {
      const ring = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 + (localRng() - 0.5) * 0.5;
        const rr = ringR * (0.60 + localRng() * 0.58);       // ragged outline
        const droop = ringY - 0.10 - localRng() * 0.22;      // branch tips sag
        ring.push([Math.cos(a) * rr, droop, Math.sin(a) * rr * 0.88]);
      }
      const apex = [(localRng() - 0.5) * 0.16, apexY, (localRng() - 0.5) * 0.16];
      const belly = [0, ringY - 0.16, 0];
      for (let i = 0; i < N; i++) {
        const a = ring[i], b = ring[(i + 1) % N];
        const m = 0.82 + localRng() * 0.36;                  // facet variation
        push(apex, [lit[0] * 1.12, lit[1] * 1.08, lit[2]]);
        push(b, [lit[0] * m, lit[1] * m, lit[2] * m]);
        push(a, [lit[0] * m * 0.9, lit[1] * m * 0.94, lit[2] * m]);
        push(belly, shade); push(a, shade); push(b, shade);  // dark underside
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
    geo.computeVertexNormals();
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, tilt * 0.6));
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...center), quat, new THREE.Vector3(r, r * squash, r * 0.92));
    return { geo, matrix };
  }

  // ---------------------------------------------------------- pine archetypes
  // path: bent trunk centreline; pads: [centre, radius, trunk node index].
  const ARCHETYPES = [
    { // windswept: long lean, umbrella crown thrown to one side
      scale: 1.0,
      path: [[0, -0.6, 0], [0.5, 4.2, 0.2], [1.7, 8.8, 0.5], [3.4, 13.2, 0.8], [5.0, 16.2, 1.0]],
      radii: [0.95, 0.72, 0.52, 0.36, 0.22],
      pads: [
        [[-3.6, 14.6, -1.6], 4.3, 3], [[0.2, 16.9, 3.0], 4.9, 3],
        [[6.0, 17.8, 0.6], 5.4, 4], [[9.2, 15.4, -2.6], 4.0, 4],
        [[2.8, 13.4, -4.4], 3.5, 2], [[-1.2, 12.6, 4.0], 3.1, 2],
      ],
    },
    { // upright: straighter trunk, pads stacked up the leader
      scale: 0.96,
      path: [[0, -0.6, 0], [-0.3, 5.0, 0.3], [0.2, 10.0, -0.2], [0.9, 15.0, 0.2], [1.4, 18.6, 0]],
      radii: [0.9, 0.68, 0.5, 0.34, 0.2],
      pads: [
        [[-4.2, 13.8, 1.2], 4.0, 2], [[3.8, 15.2, -2.4], 4.2, 3],
        [[-2.6, 17.6, -2.8], 4.4, 3], [[2.2, 19.6, 2.2], 4.8, 4],
        [[-0.6, 21.2, -0.4], 4.0, 4], [[4.6, 12.4, 3.2], 3.2, 2],
      ],
    },
    { // low sprawling: short thick trunk, very wide flat crown
      scale: 1.14,
      path: [[0, -0.6, 0], [0.9, 3.4, -0.4], [2.4, 7.2, 0.2], [4.6, 10.4, 0.6]],
      radii: [1.05, 0.8, 0.56, 0.34],
      pads: [
        [[-4.6, 10.8, -2.0], 4.6, 2], [[0.4, 12.6, 3.4], 5.0, 2],
        [[6.4, 13.2, 0.4], 5.6, 3], [[10.4, 11.2, -3.0], 4.2, 3],
        [[3.4, 9.8, -4.8], 3.8, 1], [[-1.8, 9.2, 4.6], 3.4, 1],
      ],
    },
  ];

  function buildPineGeometry(def, seed) {
    const localRng = typeof makeRng === 'function' ? makeRng(seed) : rng;
    const trunkParts = [];
    // Root flare so the trunk grips the slope instead of spearing it.
    const flare = new THREE.CylinderGeometry(def.radii[0] * 0.92, def.radii[0] * 1.65, 1.9, 5, 1, true);
    paint(flare, (x, y) => { const m = 0.42 + 0.3 * (y / 1.9 + 0.5); return [m * 1.05, m * 0.92, m * 0.8]; });
    trunkParts.push({
      geo: flare,
      matrix: new THREE.Matrix4().makeTranslation(def.path[0][0], 0.25, def.path[0][2]),
    });
    for (let i = 0; i < def.path.length - 1; i++) {
      trunkParts.push(limbPart(def.path[i], def.path[i + 1],
        def.radii[i], def.radii[i + 1], 5, localRng() * Math.PI));
    }
    const canopyParts = [];
    for (const [center, r, node] of def.pads) {
      const from = def.path[node];
      const to = [center[0], center[1] - r * 0.16, center[2]];
      trunkParts.push(limbPart(from, to, node <= 1 ? 0.38 : 0.3, 0.12, 3, localRng() * Math.PI));
      const tint = [0.94 + localRng() * 0.22, 1.0, 0.80 + localRng() * 0.16];
      canopyParts.push(padPart(center, r * 0.9, 1.08, localRng() * Math.PI * 2,
        (localRng() - 0.5) * 0.34, tint, localRng));
    }
    return { trunk: mergeParts(trunkParts), canopy: mergeParts(canopyParts) };
  }
  const pineGeos = ARCHETYPES.map((def, i) => buildPineGeometry(def, 7100 + i * 131));

  // Bush: three overlapping pads, no trunk. Grass: seven leaning blades.
  const bushGeo = (() => {
    const localRng = typeof makeRng === 'function' ? makeRng(8801) : rng;
    return mergeParts([
      padPart([-1.7, 1.15, 0.2], 2.0, 1.0, 0.4, 0.1, [0.95, 1, 0.9], localRng),
      padPart([1.6, 1.35, 0.7], 2.3, 1.0, 2.1, -0.08, [1.02, 1, 0.92], localRng),
      padPart([0.1, 2.1, -0.9], 1.9, 1.05, 4.0, 0.06, [0.9, 1, 0.95], localRng),
    ]);
  })();

  const grassGeo = (() => {
    const localRng = typeof makeRng === 'function' ? makeRng(9901) : rng;
    const verts = [], cols = [], norms = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + localRng() * 0.7;
      const bx = Math.cos(a) * (0.2 + localRng() * 0.5);
      const bz = Math.sin(a) * (0.2 + localRng() * 0.5);
      const px = -Math.sin(a), pz = Math.cos(a);
      const w = 0.15 + localRng() * 0.09;
      const h = 1.3 + localRng() * 0.85;
      const lean = 0.5 + localRng() * 0.65;
      verts.push(bx - px * w, 0, bz - pz * w, bx + px * w, 0, bz + pz * w,
        bx + Math.cos(a) * lean, h, bz + Math.sin(a) * lean);
      cols.push(0.40, 0.44, 0.30, 0.40, 0.44, 0.30, 1.38, 1.20, 0.58);
      norms.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norms), 3));
    return geo;
  })();

  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.96, metalness: 0,
    emissive: 0x111407, emissiveIntensity: 0.5,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 1, metalness: 0,
    emissive: 0x0d0805, emissiveIntensity: 0.5,
  });
  const bushMat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.97, metalness: 0,
    emissive: 0x0a1408, emissiveIntensity: 0.5,
  });
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide,
    emissive: 0x0c1406, emissiveIntensity: 0.5,
  });

  // ---------------------------------------------------------- placement
  function slopeAt(x, z) {
    const d = 7;
    const sx = (heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d);
    const sz = (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d);
    return Math.hypot(sx, sz);
  }

  // Ground rules shared by every scatter pass. Returns height or null.
  function acceptGround(x, z, minH, maxH, maxSlope) {
    const h = heightAt(x, z);
    if (h < minH || h > maxH) return null;
    const slope = slopeAt(x, z);
    if (slope > maxSlope) return null;
    if (slope > 0.62 && rng() < (slope - 0.62) * 1.6) return null; // thin on steeps
    if (h > 88 && rng() < 0.55) return null;                        // thin near summits
    if (h < 5.5 && rng() < 0.35) return null;                       // keep some beach clear
    if (Math.abs(x) < 100 && z < 540) return null;                  // approach corridor
    if (Math.hypot(x - ARCH.x, z - ARCH.z) < 108) return null;      // arch flight line
    for (const lh of LIGHTHOUSES) {
      if (Math.hypot(x - lh.x, z - lh.z) < lh.keepOut) return null;
    }
    for (const [vx, vz] of VILLAGES) {
      const d = Math.hypot(x - vx, z - vz);
      if (d < 60 || (d < 115 && rng() < 0.7)) return null;
    }
    return h;
  }

  // Minimum-spacing grid so crowns pack without stacking on one spot.
  function spacingGrid(cell, minDist) {
    const map = new Map();
    return (x, z) => {
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const bucket = map.get(`${cx + i},${cz + j}`);
        if (bucket) for (const [bx, bz] of bucket) {
          if (Math.hypot(x - bx, z - bz) < minDist) return false;
        }
      }
      const key = `${cx},${cz}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push([x, z]);
      return true;
    };
  }
  const treeSpacing = spacingGrid(13, 12.5);
  const bushSpacing = spacingGrid(9, 8);

  const trees = [];        // every pine placement
  const groundTrees = [];  // subset anchored to terrain (bush/grass anchors)
  function addTree(x, z, h, scale, shadow) {
    const pick = rng();
    const arch = pick < 0.42 ? 0 : pick < 0.75 ? 1 : 2;
    const s = scale * ARCHETYPES[arch].scale;
    const tree = {
      x, z, pos: toThree(x, h - 0.4, z), arch, shadow,
      sx: s * (0.92 + rng() * 0.16), sy: s, sz: s * (0.92 + rng() * 0.16),
      yaw: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.07, tiltZ: (rng() - 0.5) * 0.07,
      seed: rng(), seed2: rng(),
    };
    trees.push(tree);
    groundTrees.push(tree);
    return tree;
  }
  const treeScale = (h) => {
    let s = (0.82 + Math.pow(rng(), 1.4) * 0.68) * 1.85;
    if (h > 80) s *= 0.82;
    if (h < 7) s *= 0.9;
    return s;
  };

  // Hero coast: half the pines grow in groves, half fill between them.
  const groves = [];
  for (let guard = 0; groves.length < 110 && guard < 6000; guard++) {
    const x = HERO.x0 + rng() * (HERO.x1 - HERO.x0);
    const z = HERO.z0 + rng() * (HERO.z1 - HERO.z0);
    const h = heightAt(x, z);
    if (h > 4 && h < 95 && slopeAt(x, z) < 0.8) groves.push([x, z]);
  }
  let heroCount = 0;
  for (let guard = 0; heroCount < 1420 && guard < 40000; guard++) {
    let x, z;
    if (groves.length && rng() < 0.64) {
      const [gx, gz] = groves[Math.floor(rng() * groves.length)];
      x = gx + (rng() + rng() - 1) * 70;
      z = gz + (rng() + rng() - 1) * 70;
    } else {
      x = HERO.x0 + rng() * (HERO.x1 - HERO.x0);
      z = HERO.z0 + rng() * (HERO.z1 - HERO.z0);
    }
    if (x < HERO.x0 || x > HERO.x1 || z < HERO.z0 || z > HERO.z1) continue;
    const h = acceptGround(x, z, 3.2, 118, 0.95);
    if (h === null || !treeSpacing(x, z)) continue;
    // Shadow tier: hero core and the larger trees; the rest is fill.
    const shadow = (Math.abs(x) < 760 && z > 480 && z < 1680 && rng() < 0.78) || rng() < 0.12;
    addTree(x, z, h, treeScale(h), shadow);
    heroCount++;
  }

  // Lighthouse rings: a dark pine collar sets off each tower.
  let lighthouseCount = 0;
  for (const lh of LIGHTHOUSES) {
    let placed = 0;
    for (let guard = 0; placed < lh.target && guard < 1600; guard++) {
      const a = rng() * Math.PI * 2;
      const r = lh.ring[0] + Math.pow(rng(), 0.8) * (lh.ring[1] - lh.ring[0]);
      const x = lh.x + Math.cos(a) * r, z = lh.z + Math.sin(a) * r;
      const h = acceptGround(x, z, 3.0, 110, 0.95);
      if (h === null || !treeSpacing(x, z)) continue;
      addTree(x, z, h, 0.8 + rng() * 0.45, true);
      placed++; lighthouseCount++;
    }
  }

  // Clusters at the arch feet, where the rock meets the shore.
  let archLegCount = 0;
  for (const [lx, lz] of ARCH_LEGS) {
    let placed = 0;
    for (let guard = 0; placed < 13 && guard < 900; guard++) {
      const a = rng() * Math.PI * 2;
      const r = 30 + rng() * 78;
      const x = lx + Math.cos(a) * r, z = lz + Math.sin(a) * r;
      const h = acceptGround(x, z, 3.0, 110, 1.0);
      if (h === null || !treeSpacing(x, z)) continue;
      addTree(x, z, h, 0.78 + rng() * 0.42, true);
      placed++; archLegCount++;
    }
  }

  // Arch crown: small wind-pruned pines along the flat grass deck of the
  // strata arch (deck top local y=244 + turf, arch group at y=-4).
  // Positions are built in Three.js space by replaying the arch transform.
  let archCrownCount = 0;
  {
    const cosR = Math.cos(ARCH.rotY), sinR = Math.sin(ARCH.rotY);
    const crownTrees = 26;
    for (let i = 0; i < crownTrees; i++) {
      const a = Math.PI / 2;
      const zOff = (rng() - 0.5) * 52;
      const lx = -138 + (276 * (i + 0.5)) / crownTrees + (rng() - 0.5) * 12;
      const ly = 250 - Math.pow(Math.abs(lx) / 175, 2) * 7;
      const pos = new THREE.Vector3(
        ARCH.x + lx * cosR + zOff * sinR,
        ARCH.y + ly,
        -ARCH.z - lx * sinR + zOff * cosR);
      const pick = rng();
      const arch = pick < 0.45 ? 0 : pick < 0.75 ? 2 : 1;
      const s = (0.85 + rng() * 0.65) * ARCHETYPES[arch].scale;
      trees.push({
        x: pos.x, z: -pos.z, pos, arch, shadow: true,
        sx: s * (0.92 + rng() * 0.16), sy: s, sz: s * (0.92 + rng() * 0.16),
        yaw: ARCH.rotY + (rng() - 0.5) * 0.9,
        tiltX: (rng() - 0.5) * 0.08, tiltZ: (rng() - 0.5) * 0.14,
        seed: rng(), seed2: rng(),
      });
      archCrownCount++;
    }
  }

  // Bushes: mostly tucked under grove edges, the rest scattered.
  const bushes = [];
  for (let guard = 0; bushes.length < 560 && guard < 12000; guard++) {
    let x, z;
    if (groundTrees.length && rng() < 0.55) {
      const t = groundTrees[Math.floor(rng() * groundTrees.length)];
      const a = rng() * Math.PI * 2, r = 7 + rng() * 18;
      x = t.x + Math.cos(a) * r; z = t.z + Math.sin(a) * r;
    } else {
      x = HERO.x0 + rng() * (HERO.x1 - HERO.x0);
      z = HERO.z0 + rng() * (HERO.z1 - HERO.z0);
    }
    if (x < HERO.x0 - 40 || x > HERO.x1 + 40 || z < HERO.z0 - 40 || z > HERO.z1 + 40) continue;
    const h = heightAt(x, z);
    if (h < 2.8 || h > 108 || slopeAt(x, z) > 1.05) continue;
    if (Math.abs(x) < 85 && z < 520) continue;
    if (Math.hypot(x - ARCH.x, z - ARCH.z) < 55) continue;
    if (LIGHTHOUSES.some((lh) => Math.hypot(x - lh.x, z - lh.z) < lh.keepOut - 12)) continue;
    if (VILLAGES.some(([vx, vz]) => Math.hypot(x - vx, z - vz) < 35)) continue;
    if (!bushSpacing(x, z)) continue;
    const s = 0.6 + rng() * 0.85;
    bushes.push({
      pos: toThree(x, h - 0.3, z), yaw: rng() * Math.PI * 2,
      sx: s * (0.9 + rng() * 0.25), sy: s * 0.82, sz: s * (0.9 + rng() * 0.25),
      tiltX: (rng() - 0.5) * 0.1, tiltZ: (rng() - 0.5) * 0.1, seed: rng(),
    });
  }

  // Grass tufts: dry coastal grass, denser near the groves and shore.
  const grass = [];
  for (let guard = 0; grass.length < 4800 && guard < 40000; guard++) {
    let x, z;
    if (groundTrees.length && rng() < 0.35) {
      const t = groundTrees[Math.floor(rng() * groundTrees.length)];
      const a = rng() * Math.PI * 2, r = 4 + rng() * 27;
      x = t.x + Math.cos(a) * r; z = t.z + Math.sin(a) * r;
    } else {
      x = HERO.x0 + rng() * (HERO.x1 - HERO.x0);
      z = HERO.z0 + rng() * (HERO.z1 - HERO.z0);
    }
    if (x < HERO.x0 - 30 || x > HERO.x1 + 30 || z < HERO.z0 - 30 || z > HERO.z1 + 30) continue;
    const h = heightAt(x, z);
    if (h < 2.4 || h > 95 || slopeAt(x, z) > 1.25) continue;
    if (Math.abs(x) < 70 && z < 500) continue;
    const s = 0.85 + rng() * 1.15;
    grass.push({
      pos: toThree(x, h - 0.15, z), yaw: rng() * Math.PI * 2,
      sx: s, sy: s * (0.85 + rng() * 0.4), sz: s,
      tiltX: (rng() - 0.5) * 0.16, tiltZ: (rng() - 0.5) * 0.16, seed: rng(),
    });
  }

  // ---------------------------------------------------------- instancing
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  const col = new THREE.Color();
  let triangles = 0, shadowTriangles = 0, drawCalls = 0;
  const triCount = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3;

  function instanced(geo, mat, placements, colorFn, castShadow, receiveShadow, name) {
    if (!placements.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, placements.length);
    mesh.name = name;
    placements.forEach((p, i) => {
      dummy.position.copy(p.pos);
      dummy.rotation.set(p.tiltX || 0, p.yaw, p.tiltZ || 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, colorFn(p));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false; // spread over the whole hero coast
    group.add(mesh);
    triangles += triCount(geo) * placements.length;
    if (castShadow) shadowTriangles += triCount(geo) * placements.length;
    drawCalls++;
  }

  // Dark coastal green, a minority sunlit olive. Trunks weathered brown.
  const canopyColor = (p) => (p.seed2 < 0.14
    ? col.setHSL(0.185 + p.seed * 0.05, 0.42, 0.175 + p.seed * 0.06)  // sunlit olive
    : col.setHSL(0.325 + p.seed * 0.05, 0.40 + p.seed2 * 0.16, 0.125 + p.seed * 0.07));
  const trunkColor = (p) => col.setHSL(0.065 + p.seed * 0.025, 0.36, 0.13 + p.seed2 * 0.07);

  for (let arch = 0; arch < ARCHETYPES.length; arch++) {
    for (const shadow of [true, false]) {
      const subset = trees.filter((t) => t.arch === arch && t.shadow === shadow);
      const tier = shadow ? 'shadow' : 'fill';
      instanced(pineGeos[arch].trunk, trunkMat, subset, trunkColor, false, true,
        `pine${arch}-trunks-${tier}`);
      instanced(pineGeos[arch].canopy, canopyMat, subset, canopyColor, shadow, false,
        `pine${arch}-canopy-${tier}`);
    }
  }
  instanced(bushGeo, bushMat, bushes,
    (p) => col.setHSL(0.29 + p.seed * 0.07, 0.38 + p.seed * 0.16, 0.125 + p.seed * 0.075),
    false, true, 'bushes');
  instanced(grassGeo, grassMat, grass,
    (p) => col.setHSL(0.195 + p.seed * 0.075, 0.36 + p.seed * 0.18, 0.17 + p.seed * 0.10),
    false, false, 'grass-tufts');

  group.userData.floraStats = {
    trees: trees.length,
    heroTrees: heroCount,
    lighthouseTrees: lighthouseCount,
    archLegTrees: archLegCount,
    archCrownTrees: archCrownCount,
    shadowTrees: trees.filter((t) => t.shadow).length,
    bushes: bushes.length,
    grassTufts: grass.length,
    drawCalls,
    triangles: Math.round(triangles),
    shadowTriangles: Math.round(shadowTriangles),
  };
  return group;
}
