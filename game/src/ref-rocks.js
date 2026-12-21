// Reference-coast rockwork: CC0 Poly Haven scanned rock faces (rock_face_01/02,
// rock_07; see game/assets/ASSETS-CC0.txt) placed as stratified cliff panels
// around the arch, lighthouse headland and shoreline. Loaded async; the
// procedural coast underneath stays flyable before/without them.
import { GLTFLoader } from '../vendor/GLTFLoader.min.js';

export function buildRefRocks(THREE, P, terrainHeight, makeRng) {
  const group = new THREE.Group();
  const loader = new GLTFLoader();
  const rng = makeRng(20261221);

  // [model, x, y, z, scaleX, scaleY, scaleZ, rotY, rotZ]
  const placements = [];
  // (Arch is now self-contained strata blockwork in scene3d buildArch;
  // no scanned slabs are pasted onto it.)
  // Lighthouse headland (left foreground in reference) + cottage cliff
  placements.push(['rock_face_01', -330, -4, 820, 46, 30, 36, 0.5, 0.04]);
  placements.push(['rock_face_02', -452, -2, 940, 52, 34, 40, 0.9, -0.03]);
  placements.push(['rock_face_01', -238, 6, 716, 34, 24, 28, -0.2, 0.08]);
  placements.push(['rock_07', -286, -3, 902, 380, 280, 340, 0.4, 0]);
  placements.push(['rock_07', -486, -3, 790, 300, 220, 280, 1.2, 0]);
  // Right island + harbour shore + runway island edges
  placements.push(['rock_face_02', 700, -2, 1280, 58, 38, 44, -0.7, 0.03]);
  placements.push(['rock_face_01', 880, 0, 1080, 48, 32, 38, -1.1, -0.04]);
  placements.push(['rock_face_02', -720, -2, 1330, 50, 32, 40, 0.8, 0.02]);
  placements.push(['rock_face_01', -180, -2, -420, 44, 26, 34, 0.25, 0.03]);
  placements.push(['rock_face_02', 230, -2, -520, 46, 28, 36, -0.35, -0.02]);
  // Shoreline boulders in turquoise shallows
  for (let i = 0; i < 26; i++) {
    const x = -760 + rng() * 1700, z = 420 + rng() * 1500;
    const h = terrainHeight(x, z);
    if (h < -9 || h > 3) continue;
    const s = 120 + rng() * 260;
    placements.push(['rock_07', x, -2.5, z, s, s * 0.72, s * 0.9, rng() * Math.PI * 2, 0]);
  }

  const byModel = {};
  for (const p of placements) (byModel[p[0]] ||= []).push(p);

  for (const [name, list] of Object.entries(byModel)) {
    loader.load(`assets/models/${name}/${name}.gltf`, (gltf) => {
      const src = gltf.scene;
      src.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true; o.receiveShadow = true;
          if (o.material) {
            o.material.roughness = 0.94; o.material.metalness = 0;
            // warm the scanned stone toward reference strata (cream/rust)
            if (o.material.color) o.material.color.setRGB(1.12, 1.02, 0.92);
          }
        }
      });
      for (const [, x, y, z, sx, sy, sz, ry, rz] of list) {
        const m = src.clone(true);
        m.position.copy(P(x, y, z));
        m.scale.set(sx, sy, sz);
        m.rotation.set(name === 'rock_07' ? 0 : -0.62, ry, rz);
        group.add(m);
      }
      group.userData.loaded = (group.userData.loaded || 0) + 1;
    }, undefined, (err) => console.warn('ref rock load failed', name, err));
  }
  return group;
}

// High-resolution hero terrain patch over the arch/lighthouse coast: sculpted
// plateau + cliff falloff with strata/grass vertex colours, draped just above
// the base terrain so the reference composition reads as one landform.
export function buildHeroTerrain(THREE, P, terrainHeight, makeRng, rockTex, grassTex) {
  const X0 = -980, X1 = 1180, Z0 = 260, Z1 = 1960, SX = 150, SZ = 118;
  const geo = new THREE.PlaneGeometry(X1 - X0, Z1 - Z0, SX, SZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const rng = makeRng(777);
  const jit = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) jit[i] = rng();
  const cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx, z = -(pos.getZ(i) - cz);
    let h = terrainHeight(x, z);
    // raise a grassy plateau shelf behind arch + lighthouse (reference top)
    const shelf = Math.exp(-(((x - 40) / 620) ** 2 + ((z - 1180) / 430) ** 2));
    const lhShelf = Math.exp(-(((x + 340) / 330) ** 2 + ((z - 860) / 300) ** 2));
    if (h > -4) h += shelf * 26 + lhShelf * 20;
    // micro relief so light breaks across the surface
    h += Math.sin(x * 0.021 + z * 0.013) * 1.7 + Math.sin(x * 0.055 - z * 0.04) * 0.8;
    pos.setX(i, x); pos.setZ(i, -z); pos.setY(i, h + 0.55);
  }
  geo.computeVertexNormals();
  const nor = geo.attributes.normal;
  const cGrass = new THREE.Color(0x6f8f4e), cMeadow = new THREE.Color(0x93a75c);
  const cRock = new THREE.Color(0xc7ad8d), cStrata = new THREE.Color(0xa97e63);
  const cSand = new THREE.Color(0xe6cf9f), cBed = new THREE.Color(0x3f7d7c);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i), slope = 1 - nor.getY(i);
    if (h < 0.4) tmp.copy(cBed).lerp(cSand, THREE.MathUtils.clamp((h + 12) / 13, 0, 1));
    else if (h < 3.5) tmp.copy(cSand);
    else tmp.copy(cGrass).lerp(cMeadow, jit[i] * 0.7);
    if (slope > 0.16 && h > 1.5) {
      const band = 0.5 + 0.5 * Math.sin(h * 0.55 + jit[i] * 2.2);
      tmp.lerp(cRock.clone().lerp(cStrata, band), Math.min(1, (slope - 0.16) * 3.2));
    }
    const v = 0.9 + jit[i] * 0.2;
    colors[i * 3] = tmp.r * v; colors[i * 3 + 1] = tmp.g * v; colors[i * 3 + 2] = tmp.b * v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshStandardMaterial({
    map: grassTex, vertexColors: true, roughness: 0.97, metalness: 0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}
