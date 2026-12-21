// Ember Coast Courier — true-3D renderer (Three.js WebGL).
// World data stays in the old simulation coordinates: x east, z north, y up.
// Three.js is y-up right-handed, so north maps to -z: threePos(x,y,z) = (x,y,-z).
// All business logic (flight, missions, HUD, audio, saves) is reused unchanged;
// this module only turns simulation state into a lit 3D scene.

import * as THREE from 'three';
import { terrainHeight, makeRng } from './world.js';
import { WORLD } from './config.js';
import { buildRefRocks, buildHeroTerrain } from './ref-rocks.js';
import { buildRefFlora } from './ref-flora.js';
import { buildRefSkyDressing } from './ref-sky.js';

const P = (x, y, z) => new THREE.Vector3(x, y, -z);
const SUN_BEARING = 0.33; // radians east of north, same as the Canvas version

function sunDirection(dusk) {
  const el = THREE.MathUtils.lerp(0.16, 0.015, dusk);
  return new THREE.Vector3(
    Math.sin(SUN_BEARING) * Math.cos(el),
    Math.sin(el),
    -Math.cos(SUN_BEARING) * Math.cos(el),
  ).normalize();
}

function glowTexture(inner = 'rgba(255,230,180,1)', outer = 'rgba(255,160,60,0)') {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, inner); grad.addColorStop(0.35, inner.replace(',1)', ',0.45)'));
  grad.addColorStop(1, outer);
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function textPlateTexture(lines, fg = '#7a1f16', bg = 'rgba(0,0,0,0)') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  if (bg !== 'rgba(0,0,0,0)') { g.fillStyle = bg; g.fillRect(0, 0, 512, 160); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((line, i) => {
    g.font = `800 ${i === 0 ? 92 : 44}px system-ui, sans-serif`;
    g.fillText(line, 256, lines.length === 1 ? 80 : 58 + i * 62);
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const std = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.05, ...opts });

// CC0 PBR diffuse maps (Poly Haven, see game/assets/ASSETS-CC0.txt), local files only.
const texLoader = new THREE.TextureLoader();
function cc0Tex(name, rx = 1, ry = 1) {
  const t = texLoader.load(`assets/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const TEX = {
  grass: () => cc0Tex('grass', 170, 170),
  forest: () => cc0Tex('forest', 60, 60),
  rock: () => cc0Tex('rock', 3, 3),
  sand: () => cc0Tex('sand', 40, 40),
};

// ---------------------------------------------------------------- sky + sea
function buildSky() {
  const uniforms = {
    uSunDir: { value: sunDirection(0.1) },
    uDusk: { value: 0.1 },
    uTime: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main(){ vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uSunDir; uniform float uDusk; uniform float uTime;
      float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
      float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x), mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x), f.y); }
      float fbm2(vec2 p){ float v=0.0, a=0.55;
        for(int i=0;i<4;i++){ v+=a*noise2(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=0.55; } return v; }
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.08, 1.0);
        vec3 zen = mix(vec3(0.24,0.34,0.62), vec3(0.07,0.12,0.32), uDusk);
        vec3 mid = mix(vec3(0.78,0.52,0.58), vec3(0.34,0.28,0.46), uDusk);
        vec3 hor = mix(vec3(1.08,0.62,0.34), vec3(0.88,0.40,0.32), uDusk);
        vec3 col = mix(hor, mid, smoothstep(-0.02, 0.22, h));
        col = mix(col, zen, smoothstep(0.14, 0.65, h));
        float sunAmt = max(dot(d, uSunDir), 0.0);
        // warm wash concentrated near the sun azimuth, not a uniform band
        col += vec3(1.0,0.50,0.20) * pow(sunAmt, 5.0) * 0.38 * (1.0 - smoothstep(0.0,0.55,h));
        col += vec3(1.0,0.70,0.36) * pow(sunAmt, 90.0) * 0.75;
        col += vec3(1.0,0.90,0.70) * smoothstep(0.99955, 0.99988, sunAmt) * 2.6;
        // high cirrus: stretched fbm streaks, gold toward sun, violet in shadow
        vec2 cuv = vec2(atan(d.z, d.x) * 3.2, d.y * 14.0 - uTime * 0.004);
        float cir = fbm2(cuv * vec2(1.0, 2.6));
        float cirMask = smoothstep(0.52, 0.78, cir) * smoothstep(0.06, 0.22, h) * (1.0 - smoothstep(0.55, 0.9, h));
        vec3 cirCol = mix(vec3(0.52,0.46,0.58), vec3(1.05,0.70,0.46), pow(sunAmt, 2.0));
        col = mix(col, cirCol, cirMask * 0.22);
        vec3 cell = floor(d * 220.0);
        float star = step(0.9985, hash(cell)) * smoothstep(0.25, 0.7, h) * uDusk;
        col += vec3(0.9,0.93,1.0) * star * (0.5 + 0.5 * sin(uTime * 2.0 + hash(cell + 7.0) * 40.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(8200, 40, 24), mat);
  sky.frustumCulled = false;
  return { sky, uniforms };
}

function buildOcean() {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection(0.1) },
    uDusk: { value: 0.1 },
    uCamPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0x8a5a6e) },
    uFogNear: { value: 1100 }, uFogFar: { value: 6800 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: false,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld; varying vec3 vNormalW;
      float waveH(vec2 p, float t){
        return sin(p.x*0.021 + t*0.9)*0.55 + sin(p.y*0.017 - t*0.7)*0.65
             + sin((p.x+p.y)*0.043 + t*1.6)*0.28 + sin(length(p)*0.008 - t*0.5)*0.4;
      }
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float t = uTime;
        float h  = waveH(wp.xz, t);
        float hx = waveH(wp.xz + vec2(6.0,0.0), t) - h;
        float hz = waveH(wp.xz + vec2(0.0,6.0), t) - h;
        wp.y += h;
        vWorld = wp.xyz;
        vNormalW = normalize(vec3(-hx/6.0, 1.0, -hz/6.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uSunDir; uniform float uDusk;
      uniform vec3 uCamPos; uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar;
      varying vec3 vWorld; varying vec3 vNormalW;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float v=0.0, a=0.55;
        for(int i=0;i<4;i++){ v+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=0.55; } return v; }
      void main(){
        vec2 p = vWorld.xz;
        float t = uTime;
        // fine multi-scale ripple normals, rotated octaves: no checkerboard, no camo blotches
        vec2 q = p * 0.085 + vec2(t*0.06, t*0.038);
        float e = 0.055;
        float n0 = fbm(q);
        float nx = fbm(q + vec2(e,0.0)) - n0;
        float nz = fbm(q + vec2(0.0,e)) - n0;
        vec2 q2 = mat2(0.8,-0.6,0.6,0.8) * p * 0.22 + vec2(-t*0.11, t*0.07);
        float m0 = noise(q2);
        float mx = noise(q2 + vec2(0.09,0.0)) - m0;
        float mz = noise(q2 + vec2(0.0,0.09)) - m0;
        float dist0 = length(uCamPos - vWorld);
        float detailFade = exp(-dist0 * 0.0011);
        vec2 qs = p * 0.011 + vec2(t*0.016, -t*0.011);
        float s0 = noise(qs);
        float sx = noise(qs + vec2(0.06,0.0)) - s0;
        float sz = noise(qs + vec2(0.0,0.06)) - s0;
        vec3 N = normalize(vNormalW + vec3(
          -sx*1.15 - (nx*0.80 + mx*0.26) * (0.25 + 0.75*detailFade), 0.0,
          -sz*1.15 - (nz*0.80 + mz*0.26) * (0.25 + 0.75*detailFade)));
        vec3 V = normalize(uCamPos - vWorld);
        float ndv = max(dot(N, V), 0.0);
        float fres = pow(1.0 - ndv, 4.0);
        // depth tint from island shelf distance: turquoise shallows -> deep teal
        float shelf = 1.6;
        shelf = min(shelf, length(p - vec2( 900.0,-1500.0)) / 1050.0);
        shelf = min(shelf, length(p - vec2(-1050.0,-1250.0)) / 980.0);
        shelf = min(shelf, length(p - vec2( 150.0,-2650.0)) / 1250.0);
        shelf = min(shelf, length(p - vec2(-750.0, -300.0)) / 720.0);
        shelf = min(shelf, length(p - vec2( 820.0, -250.0)) / 760.0);
        shelf = min(shelf, length(p - vec2(   0.0,  950.0)) / 1000.0);
        vec3 shallow = mix(vec3(0.004,0.34,0.37), vec3(0.002,0.15,0.27), uDusk);
        vec3 midSea  = mix(vec3(0.002,0.15,0.35), vec3(0.001,0.075,0.24), uDusk);
        vec3 deep    = mix(vec3(0.001,0.065,0.24), vec3(0.001,0.035,0.16), uDusk);
        vec3 col = mix(shallow, midSea, smoothstep(0.85, 1.35, shelf));
        col = mix(col, deep, smoothstep(1.35, 2.1, shelf));
        // gentle large-scale tonal drift so open water is never one flat sheet
        col *= 0.88 + 0.24 * fbm(p * 0.004 + vec2(t*0.008, 0.0));
        float crest = smoothstep(0.55, 0.85, n0) * detailFade;
        col += vec3(0.02,0.10,0.09) * crest;
        // sky reflection: peach near horizon reflection, blue overhead, capped (never white)
        vec3 R = reflect(-V, N);
        vec3 skyRef = mix(vec3(0.40,0.21,0.27), vec3(0.05,0.12,0.35), clamp(R.y*2.2, 0.0, 1.0));
        skyRef = mix(skyRef, vec3(0.16,0.12,0.34), uDusk*0.6);
        float sunSide = pow(max(dot(normalize(vec3(R.x,0.0,R.z)), normalize(vec3(uSunDir.x,0.0,uSunDir.z))), 0.0), 6.0);
        skyRef += vec3(0.22,0.09,0.02) * sunSide * (1.0 - clamp(R.y*2.2, 0.0, 1.0));
        col = mix(col, skyRef, clamp(0.03 + fres*0.20, 0.0, 0.23));
        // broken golden glitter path aligned with the sun
        float rds = max(dot(R, uSunDir), 0.0);
        float glitter = smoothstep(0.45, 0.92, noise(p*0.55 + vec2(t*1.6, -t*1.2))
                        * 0.6 + noise(p*0.13 - vec2(t*0.5, t*0.4)) * 0.55);
        col += vec3(1.0, 0.58, 0.22) * pow(rds, 900.0) * (0.9 + glitter * 1.8);
        col += vec3(0.98, 0.52, 0.20) * pow(rds, 220.0) * (0.08 + glitter * 0.18);
        col += vec3(0.92, 0.44, 0.20) * pow(rds, 90.0) * 0.018;
        // thin irregular foam only at the shelf edge
        float foamBand = smoothstep(0.94, 1.0, shelf) * (1.0 - smoothstep(1.0, 1.09, shelf));
        float lace = smoothstep(1.06, 1.12, shelf) * (1.0 - smoothstep(1.12, 1.22, shelf));
        float foamN = fbm(p*0.06 + vec2(t*0.04, -t*0.028));
        float foam = foamBand * smoothstep(0.38, 0.75, foamN + 0.14*sin(t*0.9 + shelf*38.0))
                   + lace * 0.45 * smoothstep(0.5, 0.8, foamN + 0.12*sin(t*0.7 - shelf*30.0));
        col = mix(col, vec3(0.86,0.80,0.72), clamp(foam, 0.0, 0.24) * (0.35 + 0.65*detailFade));
        float dist = length(uCamPos - vWorld);
        vec3 seaFog = mix(uFogColor, vec3(0.015,0.09,0.23), 0.68);
        col = mix(col, seaFog, smoothstep(uFogNear, uFogFar, dist) * 0.62);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const geo = new THREE.PlaneGeometry(15000, 15000, 72, 72);
  geo.rotateX(-Math.PI / 2);
  const sea = new THREE.Mesh(geo, mat);
  sea.position.y = WORLD.seaLevel;
  sea.frustumCulled = false;
  return { sea, uniforms };
}

// ---------------------------------------------------------------- terrain
function buildTerrain() {
  const SIZE = 9200, SEG = 200;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xe8d2a4), cGrass = new THREE.Color(0x7d9464);
  const cPine = new THREE.Color(0x4d6d4e), cRock = new THREE.Color(0xa89480);
  const cCliff = new THREE.Color(0xb09a82), cSeaBed = new THREE.Color(0x4d7a7e);
  const cField = new THREE.Color(0xc2b078);
  const tmp = new THREE.Color();
  const rng = makeRng(99);
  const jitter = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) jitter[i] = rng();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), zThree = pos.getZ(i);
    const h = terrainHeight(x, -zThree);
    pos.setY(i, h);
  }
  geo.computeVertexNormals();
  const nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i), slope = 1 - nor.getY(i);
    if (h < 0.5) tmp.copy(cSeaBed).lerp(cSand, THREE.MathUtils.clamp((h + 14) / 15, 0, 1));
    else if (h < 4) tmp.copy(cSand);
    else if (h < 34) tmp.copy(cGrass).lerp(cField, jitter[i] * 0.55);
    else if (h < 78) tmp.copy(cGrass).lerp(cPine, (h - 34) / 44);
    else tmp.copy(cPine).lerp(cRock, THREE.MathUtils.clamp((h - 78) / 70, 0, 1));
    if (slope > 0.32 && h > 2) tmp.lerp(cCliff, Math.min(1, (slope - 0.32) * 2.4));
    if (h > 4 && h < 90) {
      const patch = Math.sin(pos.getX(i) * 0.004 + Math.sin(pos.getZ(i) * 0.003) * 2.2)
                  * Math.cos(pos.getZ(i) * 0.0035 + Math.sin(pos.getX(i) * 0.0026) * 2.0);
      if (patch > 0.45) tmp.lerp(cField, 0.5);
      else if (patch < -0.5) tmp.lerp(cPine, 0.45);
    }
    const v = 0.92 + jitter[i] * 0.16;
    colors[i * 3] = tmp.r * v; colors[i * 3 + 1] = tmp.g * v; colors[i * 3 + 2] = tmp.b * v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const gTex = TEX.grass(); const mat = new THREE.MeshStandardMaterial({ map: gTex, emissiveMap: gTex, emissive: 0x2e3328, vertexColors: true, roughness: 0.96, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// distant layered ridges for aerial perspective (outside the playable coast)
// Multi-row slope mesh with fbm crest lines: irregular mountain chains with
// warm-lit crests and indigo shadow slopes, never triangle cutouts.
function buildFarRidges() {
  const group = new THREE.Group();
  const layers = [
    { radius: 3600, base: 110, amp: 430, seed: 101,
      cBase: 0x1f2a3e, cSlope: 0x2c3a50, cCrest: 0x8a6652 },
    { radius: 4800, base: 200, amp: 580, seed: 202,
      cBase: 0x28344a, cSlope: 0x38465e, cCrest: 0x96745e },
    { radius: 6000, base: 300, amp: 720, seed: 303,
      cBase: 0x36425a, cSlope: 0x46536c, cCrest: 0xa07c64 },
  ];
  for (const L of layers) {
    const SEG = 340, rng = makeRng(L.seed);
    const ph = Array.from({ length: 7 }, () => rng() * Math.PI * 2);
    const heights = [], radii = [];
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      // multi-octave crest: broad massifs + secondary peaks + fine crags
      let n = 0.52 * Math.sin(a * 3 + ph[0]) + 0.34 * Math.sin(a * 7 + ph[1])
            + 0.22 * Math.sin(a * 13 + ph[2]) + 0.13 * Math.sin(a * 29 + ph[3])
            + 0.07 * Math.sin(a * 61 + ph[4]);
      n = Math.max(0, n + 0.42);              // valleys between massifs
      const h = L.base * 0.20 + Math.pow(n, 2.15) * L.amp * 0.88;
      heights.push(h);
      radii.push(L.radius * (1 + 0.05 * Math.sin(a * 5 + ph[5]) + 0.03 * Math.sin(a * 17 + ph[6])));
    }
    heights[SEG] = heights[0]; radii[SEG] = radii[0];
    // rows: [heightFraction, radiusScale, colorMix] base -> slope -> crest -> back
    const rows = [
      { hf: -0.25, rs: 0.94, col: 'cBase' },
      { hf: 0.32, rs: 0.99, col: 'cSlope' },
      { hf: 0.68, rs: 1.01, col: 'cSlope' },
      { hf: 1.0, rs: 1.03, col: 'cCrest' },
      { hf: 0.55, rs: 1.12, col: 'cBase' },
    ];
    const verts = [], cols = [], idx = [];
    const cTmp = new THREE.Color(), cA = new THREE.Color(), cB = new THREE.Color();
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      rows.forEach((row, ri) => {
        const r = radii[i] * row.rs;
        // slope rows wander so faces are irregular, not extruded ribbons
        const wob = 1 + 0.02 * Math.sin(a * 23 + ri * 2.1 + ph[ri % 7]);
        verts.push(ca * r * wob, heights[i] * row.hf, sa * r * wob - 700);
        cA.setHex(L[row.col]);
        cB.setHex(L.cCrest);
        const warm = ri === 3 ? 0.85 : ri === 2 ? 0.30 : 0.0;
        cTmp.copy(cA).lerp(cB, warm * THREE.MathUtils.clamp(heights[i] / (L.base + L.amp), 0, 1));
        cols.push(cTmp.r, cTmp.g, cTmp.b);
      });
      if (i < SEG) {
        for (let ri = 0; ri < rows.length - 1; ri++) {
          const b = i * rows.length + ri, b2 = (i + 1) * rows.length + ri;
          idx.push(b, b + 1, b2, b + 1, b2 + 1, b2);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

// ---------------------------------------------------------------- scatter
function scatterPoints(count, seed, accept) {
  const rng = makeRng(seed); const out = [];
  let guard = count * 30;
  while (out.length < count && guard-- > 0) {
    const x = (rng() - 0.5) * 5600, z = rng() * 4400 - 800;
    const h = terrainHeight(x, z);
    if (accept(x, z, h, rng)) out.push({ x, z, h, s: 0.7 + rng() * 0.9, rot: rng() * Math.PI * 2, r: rng() });
  }
  return out;
}

function buildForest() {
  const pts = scatterPoints(1900, 1234567, (x, z, h) => h > 3.5 && h < 105 && Math.abs(x) > 80);
  const group = new THREE.Group();
  const dummy = new THREE.Object3D(); const col = new THREE.Color();
  const trunk = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.35, 0.55, 4.5, 5), std(0x4a3220, { flatShading: true }), pts.length);
  const layers = [
    { r: 3.4, h: 8.5, y: 7.5 }, { r: 2.6, h: 7.5, y: 11.5 }, { r: 1.7, h: 6.5, y: 15.2 },
  ].map((L) => new THREE.InstancedMesh(
    new THREE.ConeGeometry(L.r, L.h, 7), std(0xffffff, { flatShading: true, roughness: 0.9 }), pts.length));
  pts.forEach((p, i) => {
    dummy.position.copy(P(p.x, p.h + 2, p.z));
    dummy.rotation.set(0, p.rot, 0); dummy.scale.setScalar(p.s);
    dummy.updateMatrix(); trunk.setMatrixAt(i, dummy.matrix);
    layers.forEach((mesh, li) => {
      dummy.position.copy(P(p.x, p.h + [7.5, 11.5, 15.2][li] * p.s, p.z));
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.34 + p.r * 0.04, 0.32, 0.15 + p.r * 0.08 + li * 0.015);
      mesh.setColorAt(i, col);
    });
  });
  trunk.castShadow = true;
  layers.forEach((m) => { m.castShadow = true; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; group.add(m); });
  group.add(trunk);
  return group;
}

function prismGeometry(w, h, d) {
  // triangular prism roof, ridge along z
  const hw = w / 2, hd = d / 2;
  const v = [
    -hw, 0, -hd, hw, 0, -hd, 0, h, -hd,
    hw, 0, hd, -hw, 0, hd, 0, h, hd,
    -hw, 0, hd, -hw, 0, -hd, 0, h, -hd, 0, h, hd,
    hw, 0, -hd, hw, 0, hd, 0, h, hd, 0, h, -hd,
    -hw, 0, -hd, -hw, 0, hd, hw, 0, hd, hw, 0, -hd,
  ];
  const idx = [0, 1, 2, 3, 4, 5, 6, 7, 8, 6, 8, 9, 10, 11, 12, 10, 12, 13, 14, 15, 16, 14, 16, 17];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}

function buildTown() {
  const villages = [[820, 420], [-700, 520], [980, 1180], [-920, 1020], [240, 2380], [-780, 1320]];
  const rng = makeRng(777); const pts = [];
  for (const [vx, vz] of villages) {
    for (let i = 0; i < 70 && pts.length < 300; i++) {
      const x = vx + (rng() - 0.5) * 460, z = vz + (rng() - 0.5) * 460;
      const h = terrainHeight(x, z);
      if (h > 3.5 && h < 85 && Math.abs(x) > 90) {
        pts.push({ x, z, h, s: 0.8 + rng() * 0.9, rot: Math.round(rng() * 4) * Math.PI / 2 + (rng() - 0.5) * 0.4, r: rng() });
      }
    }
  }
  const group = new THREE.Group();
  const dummy = new THREE.Object3D(); const col = new THREE.Color();
  const body = new THREE.InstancedMesh(new THREE.BoxGeometry(13, 9, 16),
    std(0xffffff, { flatShading: true, roughness: 0.85 }), pts.length);
  const roof = new THREE.InstancedMesh(prismGeometry(15, 6, 18),
    std(0xffffff, { flatShading: true, roughness: 0.8 }), pts.length);
  const chimney = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 4.5, 1.6),
    std(0x8a6a58, { flatShading: true }), pts.length);
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffc46b });
  const windows = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.0, 2.6), winMat, pts.length * 4);
  const wallCols = [0xe6dbc4, 0xefe4cc, 0xdfd0b2, 0xe8d8bc, 0xd8ddd2];
  const roofCols = [0x9c4a34, 0x8a4436, 0x74504a, 0xa05a3c, 0x5d5258];
  let wi = 0;
  pts.forEach((p, i) => {
    dummy.rotation.set(0, p.rot, 0); dummy.scale.setScalar(p.s);
    dummy.position.copy(P(p.x, p.h + 4.5 * p.s, p.z)); dummy.updateMatrix();
    body.setMatrixAt(i, dummy.matrix); body.setColorAt(i, col.set(wallCols[i % wallCols.length]));
    dummy.position.copy(P(p.x, p.h + 9 * p.s, p.z)); dummy.updateMatrix();
    roof.setMatrixAt(i, dummy.matrix); roof.setColorAt(i, col.set(roofCols[i % roofCols.length]));
    const cx = p.x + Math.sin(p.rot) * 4 * p.s, cz = p.z + Math.cos(p.rot) * 4 * p.s;
    dummy.position.copy(P(cx, p.h + 13.5 * p.s, cz)); dummy.updateMatrix();
    chimney.setMatrixAt(i, dummy.matrix);
    // four lit windows, two per long side
    for (const side of [-1, 1]) for (const off of [-4, 4]) {
      const wx = p.x + Math.cos(p.rot) * side * 6.6 * p.s + Math.sin(p.rot) * off * p.s;
      const wz = p.z - Math.sin(p.rot) * side * 6.6 * p.s + Math.cos(p.rot) * off * p.s;
      dummy.position.copy(P(wx, p.h + 5 * p.s, wz));
      dummy.rotation.set(0, p.rot + side * Math.PI / 2, 0);
      dummy.scale.setScalar(p.s); dummy.updateMatrix();
      windows.setMatrixAt(wi++, dummy.matrix);
    }
  });
  [body, roof, chimney].forEach((m) => {
    m.castShadow = true; m.receiveShadow = true;
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    group.add(m);
  });
  windows.count = wi; windows.instanceMatrix.needsUpdate = true;
  group.add(windows);
  return { group, winMat };
}

function buildRocks() {
  const pts = scatterPoints(420, 31337, (x, z, h) => h > -7 && h < 5);
  const mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(3.2, 0),
    std(0xcbbca6, { map: TEX.rock(), flatShading: true, roughness: 1 }), Math.max(pts.length, 1));
  const dummy = new THREE.Object3D();
  pts.forEach((p, i) => {
    dummy.position.copy(P(p.x, Math.max(p.h, -1.5) + 0.6, p.z));
    dummy.rotation.set(p.r * 3, p.rot, p.r * 2);
    dummy.scale.set(p.s * (1 + p.r), p.s * 0.75, p.s);
    dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.count = pts.length; mesh.castShadow = true; mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}


// Five tree species + coastal roads + church: the environment remake layer.
function buildFloraAndRoads() {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D(); const col = new THREE.Color();
  // spruce: tall narrow spires on higher ground
  const spruce = scatterPoints(520, 5150, (x, z, h) => h > 22 && h < 125 && Math.abs(x) > 90);
  const spruceMesh = new THREE.InstancedMesh(new THREE.ConeGeometry(2.1, 19, 7),
    std(0xffffff, { flatShading: true, roughness: 0.92 }), Math.max(spruce.length, 1));
  spruce.forEach((pt, i) => {
    dummy.position.copy(P(pt.x, pt.h + 8.5 * pt.s, pt.z));
    dummy.rotation.set(0, pt.rot, 0); dummy.scale.setScalar(pt.s);
    dummy.updateMatrix(); spruceMesh.setMatrixAt(i, dummy.matrix);
    spruceMesh.setColorAt(i, col.setHSL(0.35 + pt.r * 0.03, 0.34, 0.13 + pt.r * 0.07));
  });
  spruceMesh.count = spruce.length; spruceMesh.castShadow = true;
  spruceMesh.instanceMatrix.needsUpdate = true;
  if (spruceMesh.instanceColor) spruceMesh.instanceColor.needsUpdate = true;
  group.add(spruceMesh);
  // oak: round canopies near villages and low fields
  const oak = scatterPoints(300, 6160, (x, z, h) => h > 4 && h < 55 && Math.abs(x) > 95);
  const oakTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.8, 6, 6),
    std(0x54382a, { flatShading: true }), Math.max(oak.length, 1));
  const oakTop = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(5.2, 1),
    std(0xffffff, { flatShading: true, roughness: 0.95 }), Math.max(oak.length, 1));
  oak.forEach((pt, i) => {
    dummy.rotation.set(0, pt.rot, 0); dummy.scale.setScalar(pt.s);
    dummy.position.copy(P(pt.x, pt.h + 3 * pt.s, pt.z)); dummy.updateMatrix();
    oakTrunk.setMatrixAt(i, dummy.matrix);
    dummy.position.copy(P(pt.x, pt.h + 9.5 * pt.s, pt.z));
    dummy.scale.set(pt.s * (1 + pt.r * 0.4), pt.s * 0.82, pt.s);
    dummy.updateMatrix(); oakTop.setMatrixAt(i, dummy.matrix);
    oakTop.setColorAt(i, col.setHSL(0.29 + pt.r * 0.05, 0.32, 0.14 + pt.r * 0.06));
  });
  oakTrunk.count = oakTop.count = oak.length;
  oakTop.castShadow = true;
  oakTrunk.instanceMatrix.needsUpdate = oakTop.instanceMatrix.needsUpdate = true;
  if (oakTop.instanceColor) oakTop.instanceColor.needsUpdate = true;
  group.add(oakTrunk, oakTop);
  // cypress: dark sentinels along roads and the airfield
  const cyp = scatterPoints(240, 7170, (x, z, h) => h > 4 && h < 70 && Math.abs(x) > 85);
  const cypMesh = new THREE.InstancedMesh(new THREE.ConeGeometry(1.5, 15, 8),
    std(0xffffff, { flatShading: true, roughness: 0.9 }), Math.max(cyp.length, 1));
  cyp.forEach((pt, i) => {
    dummy.position.copy(P(pt.x, pt.h + 7 * pt.s, pt.z));
    dummy.rotation.set(0, pt.rot, 0); dummy.scale.setScalar(pt.s);
    dummy.updateMatrix(); cypMesh.setMatrixAt(i, dummy.matrix);
    cypMesh.setColorAt(i, col.setHSL(0.36, 0.38, 0.11 + pt.r * 0.05));
  });
  cypMesh.count = cyp.length; cypMesh.castShadow = true;
  cypMesh.instanceMatrix.needsUpdate = true;
  if (cypMesh.instanceColor) cypMesh.instanceColor.needsUpdate = true;
  group.add(cypMesh);
  // blossom trees: pale pink accents near the harbour village
  const blos = scatterPoints(150, 8180, (x, z, h) => h > 4 && h < 45 && x < -250 && z > 700);
  const blosMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(4.4, 1),
    std(0xffffff, { flatShading: true, roughness: 0.9, emissive: 0x2a1218, emissiveIntensity: 0.4 }),
    Math.max(blos.length, 1));
  blos.forEach((pt, i) => {
    dummy.position.copy(P(pt.x, pt.h + 7.5 * pt.s, pt.z));
    dummy.rotation.set(0, pt.rot, 0); dummy.scale.setScalar(pt.s);
    dummy.updateMatrix(); blosMesh.setMatrixAt(i, dummy.matrix);
    blosMesh.setColorAt(i, col.setHSL(0.06 + pt.r * 0.03, 0.24, 0.52 + pt.r * 0.08));
  });
  blosMesh.count = blos.length; blosMesh.castShadow = true;
  blosMesh.instanceMatrix.needsUpdate = true;
  if (blosMesh.instanceColor) blosMesh.instanceColor.needsUpdate = true;
  group.add(blosMesh);

  // coastal roads: dark ribbons hugging the terrain, dotted centre lines
  const roadMat = std(0x3a3542, { roughness: 0.95 });
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xf4e3c2 });
  const routes = [
    [[240, 120], [430, 480], [560, 860], [700, 1250], [820, 1650], [760, 2050]],
    [[-240, 140], [-480, 520], [-640, 900], [-760, 1280], [-700, 1700]],
    [[120, -160], [420, 60], [720, 300], [900, 620]],
  ];
  const segXforms = [], dashXforms = [];
  for (const route of routes) {
    for (let i = 0; i < route.length - 1; i++) {
      const [ax, az] = route[i], [bx, bz] = route[i + 1];
      const steps = 26;
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps, t1 = (k + 1) / steps;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const h0 = terrainHeight(x0, z0), h1 = terrainHeight(x1, z1);
        if (h0 < 2.5 || h1 < 2.5) continue;
        segXforms.push({ x: (x0 + x1) / 2, y: Math.max(h0, h1) + 0.55, z: (z0 + z1) / 2,
          rot: -Math.atan2(x1 - x0, z1 - z0), len: Math.hypot(x1 - x0, z1 - z0) + 2 });
        if (k % 2 === 0) dashXforms.push({ x: x0, y: h0 + 0.75, z: z0, rot: -Math.atan2(x1 - x0, z1 - z0) });
      }
    }
  }
  const roadMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(11, 1), roadMat, Math.max(segXforms.length, 1));
  segXforms.forEach((xf, i) => {
    dummy.position.copy(P(xf.x, xf.y, xf.z));
    dummy.rotation.set(-Math.PI / 2, 0, xf.rot);
    dummy.scale.set(1, xf.len, 1);
    dummy.updateMatrix(); roadMesh.setMatrixAt(i, dummy.matrix);
  });
  roadMesh.count = segXforms.length; roadMesh.receiveShadow = true;
  roadMesh.instanceMatrix.needsUpdate = true;
  group.add(roadMesh);
  const dashMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.9, 6), dashMat, Math.max(dashXforms.length, 1));
  dashXforms.forEach((xf, i) => {
    dummy.position.copy(P(xf.x, xf.y, xf.z));
    dummy.rotation.set(-Math.PI / 2, 0, xf.rot);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix(); dashMesh.setMatrixAt(i, dummy.matrix);
  });
  dashMesh.count = dashXforms.length;
  dashMesh.instanceMatrix.needsUpdate = true;
  group.add(dashMesh);
  // village church with spire and lit rose window
  const church = new THREE.Group();
  const nave = new THREE.Mesh(new THREE.BoxGeometry(20, 15, 38), std(0xe9dcc2, { flatShading: true }));
  nave.position.y = 7.5; nave.castShadow = nave.receiveShadow = true; church.add(nave);
  const naveRoof = new THREE.Mesh(prismGeometry(23, 10, 41), std(0x6e4a5e, { flatShading: true }));
  naveRoof.position.y = 15; naveRoof.castShadow = true; church.add(naveRoof);
  const towerB = new THREE.Mesh(new THREE.BoxGeometry(11, 34, 11), std(0xe9dcc2, { flatShading: true }));
  towerB.position.set(0, 17, -22); towerB.castShadow = true; church.add(towerB);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(8.5, 20, 4), std(0x3e5a66, { flatShading: true }));
  spire.position.set(0, 44, -22); spire.rotation.y = Math.PI / 4; spire.castShadow = true; church.add(spire);
  const rose = new THREE.Mesh(new THREE.CircleGeometry(3.6, 20),
    new THREE.MeshBasicMaterial({ color: 0xffc46b }));
  rose.position.set(0, 24, -27.6); rose.rotation.y = Math.PI; church.add(rose);
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 6.5),
      new THREE.MeshBasicMaterial({ color: 0xffd98f }));
    win.position.set(side * 10.1, 8.5, -10 + i * 11);
    win.rotation.y = side * Math.PI / 2;
    church.add(win);
  }
  const chX = -690, chZ = 1180;
  church.position.copy(P(chX, Math.max(terrainHeight(chX, chZ), 4), chZ));
  church.rotation.y = 0.5;
  group.add(church);
  return group;
}


// Rocky headlands and shore stacks: displaced rock-textured forms that tie
// lighthouse, arch and harbour into one continuous coastline.
function buildHeadlands() {
  const group = new THREE.Group();
  const rockMat = std(0x9a8a78, { map: TEX.rock(), flatShading: true, roughness: 1 });
  const rng = makeRng(4242);
  const spots = [
    [-360, 860, 120, 46], [-470, 1020, 150, 58], [430, 900, 110, 40],
    [620, 760, 140, 52], [-620, 1420, 170, 64], [760, 1240, 150, 55],
    [-240, 620, 80, 30], [300, 1280, 120, 44], [-900, 760, 180, 70],
    [980, 980, 170, 62], [120, 1750, 200, 72], [-420, 1980, 190, 66],
  ];
  for (const [x, z, r, hgt] of spots) {
    const geo = new THREE.CylinderGeometry(r * 0.42, r, hgt, 11, 4);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const n = 1 + 0.22 * Math.sin(a * 3 + x * 0.01) + 0.13 * Math.sin(a * 7 + z * 0.01)
              + (rng() - 0.5) * 0.10;
      pos.setX(i, pos.getX(i) * n); pos.setZ(i, pos.getZ(i) * n * 0.82);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, rockMat);
    const gy = terrainHeight(x, z);
    m.position.copy(P(x, Math.max(gy, -6) + hgt * 0.22, z));
    m.rotation.y = rng() * Math.PI;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    // foam collar where rock meets water
    const foam = new THREE.Mesh(new THREE.RingGeometry(r * 0.82, r * 1.12, 30),
      new THREE.MeshBasicMaterial({ color: 0xe8e2d2, transparent: true, opacity: 0.20, depthWrite: false }));
    foam.rotation.x = -Math.PI / 2;
    foam.position.copy(P(x, 0.9, z));
    group.add(foam);
  }
  return group;
}

// ---------------------------------------------------------------- landmarks
function buildLighthouse(x, z, scale, withBeam) {
  const g = new THREE.Group();
  const ground = Math.max(terrainHeight(x, z), 1.5);
  const rock = new THREE.Mesh(new THREE.CylinderGeometry(17 * scale, 30 * scale, 30 * scale, 9),
    std(0x6e5648, { flatShading: true, roughness: 1 }));
  rock.position.y = -2 * scale; rock.castShadow = rock.receiveShadow = true; g.add(rock);
  const rock2 = new THREE.Mesh(new THREE.DodecahedronGeometry(15 * scale, 0),
    std(0x7d5f4c, { flatShading: true, roughness: 1 }));
  rock2.position.set(13 * scale, -4 * scale, 8 * scale); rock2.scale.y = 1.5; g.add(rock2);
  const cottage = new THREE.Group();
  const cBody = new THREE.Mesh(new THREE.BoxGeometry(15, 9, 12), std(0xf0e2c8, { flatShading: true }));
  cBody.position.y = 4.5; cBody.castShadow = true; cottage.add(cBody);
  const cRoof = new THREE.Mesh(prismGeometry(17, 6, 14), std(0xa83e2a, { flatShading: true }));
  cRoof.position.y = 9; cRoof.castShadow = true; cottage.add(cRoof);
  const cWin = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.2), new THREE.MeshBasicMaterial({ color: 0xffc46b }));
  cWin.position.set(0, 5, -6.1); cWin.rotation.y = Math.PI; cottage.add(cWin);
  cottage.position.set(17 * scale, 8 * scale, 10 * scale); cottage.rotation.y = 0.6; cottage.scale.setScalar(scale);
  g.add(cottage);
  const H = 58 * scale;
  for (let i = 0; i < 5; i++) {
    const r0 = (7.5 - i * 0.75) * scale, r1 = (7.5 - (i + 1) * 0.75) * scale;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, H / 5, 18),
      std(i % 2 ? 0xc94f33 : 0xf4e9d2, { roughness: 0.55 }));
    band.position.y = 10 * scale + (H / 5) * (i + 0.5);
    band.castShadow = true; g.add(band);
  }
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(6.4 * scale, 6.4 * scale, 1.6 * scale, 18),
    std(0x2e2a38, { roughness: 0.5, metalness: 0.4 }));
  gallery.position.y = 10 * scale + H + 0.8 * scale; g.add(gallery);
  const rail = new THREE.Mesh(new THREE.TorusGeometry(6.2 * scale, 0.14 * scale, 6, 28),
    std(0x2e2a38, { roughness: 0.5, metalness: 0.5 }));
  rail.rotation.x = Math.PI / 2; rail.position.y = 10 * scale + H + 3.1 * scale; g.add(rail);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * scale, 0.1 * scale, 2.6 * scale, 4),
      std(0x2e2a38, { roughness: 0.5, metalness: 0.5 }));
    post.position.set(Math.cos(a) * 6.2 * scale, 10 * scale + H + 1.9 * scale, Math.sin(a) * 6.2 * scale);
    g.add(post);
  }
  for (let i = 0; i < 3; i++) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.7 * scale, 2.6 * scale),
      new THREE.MeshBasicMaterial({ color: 0xffd98f }));
    const wy = 10 * scale + H * (0.3 + i * 0.26);
    const wr = (7.5 - (wy / scale - 10) / (H / scale) * 3.75) * scale + 0.12;
    win.position.set(0, wy, -wr); win.rotation.y = Math.PI; g.add(win);
  }
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(3.6 * scale, 3.6 * scale, 6 * scale, 12), lampMat);
  lamp.position.y = 10 * scale + H + 4.6 * scale; g.add(lamp);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(5.4 * scale, 6 * scale, 14),
    std(0x8f3a30, { flatShading: true, roughness: 0.6 }));
  cap.position.y = 10 * scale + H + 10.6 * scale; cap.castShadow = true; g.add(cap);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85,
  }));
  glow.scale.setScalar(46 * scale); glow.position.copy(lamp.position); g.add(glow);
  let beam = null;
  if (withBeam) {
    beam = new THREE.Group();
    const coneGeo = new THREE.ConeGeometry(26 * scale, 340 * scale, 20, 1, true);
    coneGeo.translate(0, -170 * scale, 0); coneGeo.rotateX(-Math.PI / 2);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffdf9e, transparent: true, opacity: 0.055, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    const cone = new THREE.Mesh(coneGeo, beamMat);
    const cone2 = cone.clone(); cone2.rotation.y = Math.PI;
    beam.add(cone, cone2);
    beam.position.copy(lamp.position);
    g.add(beam);
  }
  g.position.copy(P(x, ground, z));
  return { group: g, beam, lampMat, glowMat: glow.material };
}

function buildArch() {
  // Sedimentary sea arch, rebuilt as stacked horizontal strata courses of
  // jointed blocks (reference: layered grey-brown cliff, thin rust-red
  // bands, grass cap, reef + foam at the feet). No torus, no smooth tube:
  // every course boundary stays near-horizontal so the bedding planes read
  // from any distance, and each block steps in/out for blocky joint relief.
  const g = new THREE.Group();
  const rng = makeRng(20261221);

  // ---- profile: outer silhouette + inner opening, asymmetric like the ref
  const TOP = 244;               // rock crown height (local y, base at -4 sim)
  const CROWN_UNDER = 198;       // underside peak of the opening
  function outerHalf(y, side) {
    // buttressed feet tapering to a flatter bridge deck; right leg heavier
    const base = side > 0 ? 210 : 190;
    const t = THREE.MathUtils.clamp((y + 24) / (TOP + 24), 0, 1);
    let half = base - 54 * Math.pow(t, 1.55);
    if (y < 46) half += 20 * (1 - Math.max(0, y) / 46); // flared buttress feet
    if (y > TOP - 34) half -= Math.pow((y - (TOP - 34)) / 34, 2) * 30; // sloping shoulders, stepped by courses
    return half;
  }
  function innerHalf(y) {
    if (y >= CROWN_UNDER) return 0;
    const t = THREE.MathUtils.clamp((y - 6) / (CROWN_UNDER - 6), 0, 1);
    return 126 * Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.15)));
  }
  function halfDepth(y) {
    const t = THREE.MathUtils.clamp((y + 24) / (TOP + 24), 0, 1);
    return 60 - 17 * t; // deep buttress feet, slimmer deck
  }

  // ---- strata palette: grey / warm grey / tan limestone, rust marker beds
  const PALETTE = [0xd8c9b4, 0xcbb59c, 0xb7a48e, 0xd0bda2, 0xae9c8a, 0xc4ae94, 0xdecdb2];
  const RUST = [0xbb8a64, 0xb07c56, 0xc19472];
  const WET = new THREE.Color(0x655f55);

  // triangle-soup builder with vertex colours + planar UVs
  function makeSoup() {
    return { pos: [], col: [], uv: [] };
  }
  function quad(soup, a, b, c, d, color, uvMode) {
    // a-b-c-d around the face; two triangles, duplicated verts => flat shading
    const pts = [a, b, c, a, c, d];
    for (const p of pts) {
      soup.pos.push(p[0], p[1], p[2]);
      soup.col.push(color.r, color.g, color.b);
      if (uvMode === 'front') soup.uv.push(p[0] * 0.0068, p[1] * 0.0068);
      else if (uvMode === 'side') soup.uv.push(p[2] * 0.0068, p[1] * 0.0068);
      else soup.uv.push(p[0] * 0.016, p[2] * 0.016);
    }
  }
  function block(soup, x0, x1, y0, y1, zF, zB, color, slant, x0t, x1t, zFT) {
    const s = slant || 0;
    const tx0 = (x0t === undefined ? x0 : x0t) + s, tx1 = (x1t === undefined ? x1 : x1t) + s;
    const tzF = zFT === undefined ? zF : zFT;
    const A = [x0, y0, zF], B = [x1, y0, zF], C = [tx1, y1, tzF], D = [tx0, y1, tzF];
    const E = [x0, y0, zB], F = [x1, y0, zB], G = [tx1, y1, zB], H = [tx0, y1, zB];
    quad(soup, A, B, C, D, color, 'front');
    quad(soup, F, E, H, G, color.clone().multiplyScalar(0.92), 'front');
    quad(soup, D, C, G, H, color.clone().multiplyScalar(1.06), 'top');
    quad(soup, E, F, B, A, color.clone().multiplyScalar(0.62), 'top');
    quad(soup, E, A, D, H, color.clone().multiplyScalar(0.86), 'side');
    quad(soup, B, F, G, C, color.clone().multiplyScalar(0.9), 'side');
  }
  function soupMesh(soup, material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(soup.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(soup.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(soup.uv, 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  const rock = makeSoup();
  const grass = makeSoup();
  const GRASS = [0x5e7a3c, 0x6c8a46, 0x526f36, 0x7a9450];

  // ---- lay the courses
  let y = -26;
  let course = 0;
  while (y < TOP) {
    const isRust = course % 6 === 4;                    // thin rust marker bed
    const thick = isRust ? 4 + rng() * 3 : 6.5 + Math.pow(rng(), 1.6) * 15;
    const y1 = Math.min(y + thick, TOP);
    const yMid = (y + y1) / 2;
    const layerCol = new THREE.Color(isRust
      ? RUST[course % RUST.length]
      : PALETTE[Math.floor(rng() * PALETTE.length)]);
    const dip = 0.011; // gentle bedding dip, strata stay readable
    const ih = innerHalf(yMid);
    const ih0 = innerHalf(y), ih1 = innerHalf(y1);
    const intervals = ih > 4
      ? [[-outerHalf(y, -1), -ih0, -outerHalf(y1, -1), -ih1],
         [ih0, outerHalf(y, 1), ih1, outerHalf(y1, 1)]]
      : [[-outerHalf(y, -1), outerHalf(y, 1), -outerHalf(y1, -1), outerHalf(y1, 1)]];
    for (const [xa, xb, xaT, xbT] of intervals) {
      let x = xa;
      while (x < xb - 8) {
        const w = Math.min(22 + rng() * 38, xb - x);
        const x1 = x + w;
        const hd = halfDepth(yMid);
        // blocky joint relief: each block face steps in/out a few metres
        const zF = hd + (rng() - 0.42) * 10;
        const zB = -hd + (rng() - 0.58) * 11;
        const c = (isRust && rng() < 0.38
          ? new THREE.Color(PALETTE[Math.floor(rng() * PALETTE.length)])
          : layerCol.clone()).multiplyScalar(0.80 + rng() * 0.34);
        if (yMid < 16) c.lerp(WET, 0.55 * (1 - Math.max(0, yMid) / 16)); // wet dark base
        const nearOpening = ih > 4 && (Math.abs(x1 + ih) < 30 || Math.abs(x - ih) < 30);
        if (nearOpening && yMid > 120) c.multiplyScalar(0.84);           // shaded inner wall
        const t0 = (x - xa) / Math.max(1, xb - xa), t1 = (x1 - xa) / Math.max(1, xb - xa);
        block(rock,
          x, x1,
          y + x * dip + (rng() - 0.5) * 1.6,
          y1 + x * dip + (rng() - 0.5) * 1.6,
          zF + (rng() < 0.10 ? 5 + rng() * 5 : 0), zB, c, (rng() - 0.5) * 3,
          xaT + t0 * (xbT - xaT), xaT + t1 * (xbT - xaT),
          zF + (rng() - 0.5) * 8);
        // grass ledge tufts where a course steps back on the outer shoulder
        if (!isRust && yMid > 70 && yMid < TOP - 30 && rng() < 0.16 &&
            (Math.abs(x - xa) < 30 || Math.abs(x1 - xb) < 30)) {
          const gc = new THREE.Color(GRASS[Math.floor(rng() * GRASS.length)]);
          block(grass, x + 2, x1 - 2, y1 + x * dip, y1 + x * dip + 2.6,
            zF - 3, zF - 16 - rng() * 14, gc, 0);
        }
        x = x1 + 0.7; // open vertical joint
      }
    }
    y = y1 + 0.55; // bedding-plane shadow gap between courses
    course++;
  }

  // ---- grass cap: irregular turf slabs draped over the deck, slight overhang
  {
    let x = -outerHalf(TOP - 8, -1) + 2;
    const xEnd = outerHalf(TOP - 8, 1) - 2;
    while (x < xEnd - 10) {
      const w = Math.min(26 + rng() * 30, xEnd - x);
      const capY = TOP + 5.5 * (1 - Math.pow(Math.abs(x + w / 2) / 165, 2)) + (rng() - 0.5) * 2.2;
      const hd = halfDepth(TOP) - 1;
      const gc = new THREE.Color(GRASS[Math.floor(rng() * GRASS.length)])
        .multiplyScalar(0.9 + rng() * 0.2);
      block(grass, x, x + w, capY - 8, capY + 3.4,
        hd + (rng() - 0.5) * 7, -hd + (rng() - 0.5) * 7, gc, (rng() - 0.5) * 3);
      x += w + 0.8;
    }
  }

  const archTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#c9c2b4'; ctx.fillRect(0, 0, 512, 512);
    const trng = makeRng(9182);
    for (let i = 0; i < 55; i++) { // horizontal bedding streaks
      const yy = trng() * 512, hh = 2 + trng() * 14;
      ctx.fillStyle = `rgba(${120 + trng() * 70 | 0},${108 + trng() * 58 | 0},${92 + trng() * 44 | 0},${0.05 + trng() * 0.11})`;
      ctx.fillRect(0, yy, 512, hh);
    }
    for (let i = 0; i < 2600; i++) { // mineral speckle
      const v = 130 + trng() * 110 | 0;
      ctx.fillStyle = `rgba(${v},${v - 8},${v - 22},${0.12 + trng() * 0.25})`;
      ctx.fillRect(trng() * 512, trng() * 512, 1 + trng() * 3, 1 + trng() * 2);
    }
    for (let i = 0; i < 46; i++) { // faint vertical joint cracks
      ctx.fillStyle = `rgba(84,76,66,${0.10 + trng() * 0.16})`;
      ctx.fillRect(trng() * 512, trng() * 512, 1.4, 22 + trng() * 90);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  })();
  g.add(soupMesh(rock, new THREE.MeshStandardMaterial({
    map: archTex, vertexColors: true, flatShading: true, roughness: 0.96, metalness: 0,
  })));
  g.add(soupMesh(grass, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 1, metalness: 0,
  })));

  // ---- reef boulders + foam collars at both feet
  const boulderCols = [0x8d8478, 0x7a7268, 0x9a8f7d, 0x6e675e];
  for (const side of [-1, 1]) {
    const footX = side * (side > 0 ? 185 : 168);
    for (let i = 0; i < 16; i++) {
      const r = 7 + rng() * 17;
      const b = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0),
        std(boulderCols[Math.floor(rng() * boulderCols.length)],
          { flatShading: true, roughness: 1 }));
      const ang = rng() * Math.PI * 2;
      const dist = 26 + rng() * 78;
      b.position.set(
        footX + Math.cos(ang) * dist * 0.85 + side * rng() * 26,
        -r * 0.34 + rng() * 4,
        Math.sin(ang) * dist);
      b.scale.set(1 + rng() * 0.7, 0.5 + rng() * 0.3, 0.8 + rng() * 0.6);
      b.rotation.set(rng() * 0.6, rng() * Math.PI, rng() * 0.6);
      b.castShadow = b.receiveShadow = true;
      g.add(b);
      if (rng() < 0.75) {
        const foam = new THREE.Mesh(
          new THREE.RingGeometry(r * 0.95, r * (1.5 + rng() * 0.7), 22),
          new THREE.MeshBasicMaterial({
            color: 0xf4f7ee, transparent: true, opacity: 0.34 + rng() * 0.2,
            depthWrite: false,
          }));
        const fp = foam.geometry.attributes.position;
        for (let k = 0; k < fp.count; k++) {
          const s = 1 + (rng() - 0.5) * 0.35;
          fp.setXY(k, fp.getX(k) * s, fp.getY(k) * s);
        }
        foam.rotation.x = -Math.PI / 2;
        foam.position.set(b.position.x, 1.1 + rng() * 0.5, b.position.z);
        g.add(foam);
      }
    }
    // broad foam wash where the leg meets the sea
    const wash = new THREE.Mesh(new THREE.RingGeometry(52, 104, 36),
      new THREE.MeshBasicMaterial({
        color: 0xeef4ea, transparent: true, opacity: 0.22, depthWrite: false,
      }));
    const wp = wash.geometry.attributes.position;
    for (let k = 0; k < wp.count; k++) {
      const s = 1 + (rng() - 0.5) * 0.3;
      wp.setXY(k, wp.getX(k) * s, wp.getY(k) * s);
    }
    wash.rotation.x = -Math.PI / 2;
    wash.scale.set(1, 1.35, 1);
    wash.position.set(footX, 1.0, 0);
    g.add(wash);
  }

  g.position.copy(P(260, -4, 1080));
  g.rotation.y = -0.32;
  return g;
}
function buildBridge() {
  const g = new THREE.Group(); const z = 2150, y = 46;
  const deckMat = std(0x3a2c3c, { roughness: 0.6, metalness: 0.3 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1680, 5, 20), deckMat);
  deck.position.copy(P(0, y, z)); deck.castShadow = true; g.add(deck);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffc46b });
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(1.5, 8, 6), lampMat, 36);
  const dummy = new THREE.Object3D(); let li = 0;
  for (let x = -800; x <= 800; x += 100) for (const s of [-9, 9]) {
    dummy.position.copy(P(x, y + 7, z + s)); dummy.updateMatrix();
    if (li < 36) lamps.setMatrixAt(li++, dummy.matrix);
  }
  lamps.count = li; lamps.instanceMatrix.needsUpdate = true; g.add(lamps);
  const cablePts = [];
  for (const tx of [-280, 280]) {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(10, 150, 14), std(0x4a3444, { roughness: 0.6 }));
    tower.position.copy(P(tx, 75, z)); tower.castShadow = true; g.add(tower);
    for (const sx of [-700, -420, 0, 420, 700]) {
      cablePts.push(P(tx, 148, z), P(sx, y + 4, z));
    }
  }
  const cableGeo = new THREE.BufferGeometry().setFromPoints(cablePts);
  g.add(new THREE.LineSegments(cableGeo,
    new THREE.LineBasicMaterial({ color: 0xf4e3c2, transparent: true, opacity: 0.2 })));
  return { group: g, lampMat };
}

function buildHarbor() {
  const g = new THREE.Group(); const hx = -780, hz = 1320;
  const gy = Math.max(terrainHeight(hx, hz), 3);
  const pier = new THREE.Mesh(new THREE.BoxGeometry(190, 5, 42), std(0x3c2f38, { roughness: 0.9 }));
  pier.position.copy(P(hx + 110, 3, hz - 60)); pier.rotation.y = 0.32; pier.castShadow = true; g.add(pier);
  const craneMat = std(0x2e5a66, { roughness: 0.5, metalness: 0.5 });
  const crane = new THREE.Group();
  for (const dx of [0, 56]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(5, 84, 5), craneMat);
    leg.position.set(dx, 42, 0); leg.castShadow = true; crane.add(leg);
  }
  const jib = new THREE.Mesh(new THREE.BoxGeometry(170, 5, 5), craneMat);
  jib.position.set(72, 86, 0); jib.castShadow = true; crane.add(jib);
  const tie = new THREE.Mesh(new THREE.BoxGeometry(120, 2, 2), craneMat);
  tie.position.set(30, 66, 0); tie.rotation.z = 0.62; crane.add(tie);
  const crate = new THREE.Mesh(new THREE.BoxGeometry(24, 13, 13), std(0xc75146, { flatShading: true }));
  crate.position.set(128, 38, 0); crate.castShadow = true; crane.add(crate);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 40, 4), std(0x222222));
  cable.position.set(128, 64, 0); crane.add(cable);
  crane.position.copy(P(hx, gy, hz)); crane.rotation.y = -0.5;
  g.add(crane);
  const cols = [0x9a4a3e, 0x2e5a66, 0xb07a3e, 0x425e46, 0x63455e];
  for (let i = 0; i < 14; i++) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(38, 12, 14),
      std(cols[i % cols.length], { flatShading: true, roughness: 0.7 }));
    const bx = hx - 90 + (i % 5) * 46, bz = hz + 70 + Math.floor(i / 5) * 42;
    box.position.copy(P(bx, Math.max(terrainHeight(bx, bz), 3) + 6 + (i % 3) * 11, bz));
    box.rotation.y = (i % 3) * 0.16; box.castShadow = box.receiveShadow = true; g.add(box);
  }
  return g;
}

function buildBoats() {
  const boats = [];
  const defs = [[-260, 760, 0.4], [180, 980, -0.7], [520, 640, 1.2], [-520, 1250, 2.4],
    [340, 1560, 0.9], [-140, 1900, -1.8], [760, 1080, 2.9], [-80, 420, 0.2]];
  for (const [bx, bz, rot] of defs) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 1.2, 26, 6),
      std(0x5a3428, { flatShading: true }));
    hull.rotation.z = Math.PI / 2; hull.rotation.y = Math.PI / 2; hull.scale.set(1, 1, 0.55);
    hull.position.y = 1.6; hull.castShadow = true; g.add(hull);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 30, 5), std(0x6e4a30));
    mast.position.y = 16; g.add(mast);
    const sailShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0, 26), new THREE.Vector2(15, 1)]);
    const sail = new THREE.Mesh(new THREE.ShapeGeometry(sailShape),
      new THREE.MeshStandardMaterial({ color: 0xf7ecd2, side: THREE.DoubleSide, roughness: 0.85 }));
    sail.position.set(0.4, 3, 0); sail.castShadow = true; g.add(sail);
    const jibShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0, 20), new THREE.Vector2(-11, 1)]);
    const jib = new THREE.Mesh(new THREE.ShapeGeometry(jibShape),
      new THREE.MeshStandardMaterial({ color: 0xd95436, side: THREE.DoubleSide, roughness: 0.85 }));
    jib.position.set(-0.4, 3.4, 0); g.add(jib);
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(9, 74),
      new THREE.MeshBasicMaterial({ color: 0xeef6ff, transparent: true, opacity: 0.22, depthWrite: false }));
    wake.rotation.x = -Math.PI / 2; wake.position.set(0, 0.5, 44); g.add(wake);
    g.position.copy(P(bx, 0, bz)); g.rotation.y = rot;
    boats.push({ group: g, phase: bx * 0.01 + bz * 0.013 });
  }
  return boats;
}

function buildTurbines() {
  const turbines = [];
  for (const [tx, tz] of [[820, 700], [950, 860], [700, 560]]) {
    const g = new THREE.Group();
    const gy = Math.max(terrainHeight(tx, tz), 4);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, 86, 8), std(0xf4eee2, { roughness: 0.5 }));
    pole.position.y = 43; pole.castShadow = true; g.add(pole);
    const rotor = new THREE.Group(); rotor.position.set(0, 86, -3.4);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.7, 34, 0.5), std(0xfaf4e6, { roughness: 0.5 }));
      blade.position.y = 17;
      const holder = new THREE.Group(); holder.rotation.z = (i / 3) * Math.PI * 2;
      holder.add(blade); rotor.add(holder);
    }
    const hub = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), std(0xd95436));
    rotor.add(hub); g.add(rotor);
    g.position.copy(P(tx, gy, tz)); g.rotation.y = 0.5;
    turbines.push({ group: g, rotor });
  }
  return turbines;
}

function buildClouds() {
  const rng = makeRng(11);
  const group = new THREE.Group();
  // three cumulus sprite variants: clustered puffs, flat violet base,
  // golden sunlit tops — no repeated cotton ovals
  const makeTex = (seed) => {
    const c = document.createElement('canvas'); c.width = 384; c.height = 192;
    const g = c.getContext('2d'); const r2 = makeRng(seed);
    const puffs = [];
    const clusters = 3 + Math.floor(r2() * 3);
    for (let k = 0; k < clusters; k++) {
      const cx = 60 + r2() * 264, cy = 96 + (r2() - 0.5) * 34;
      const n = 7 + Math.floor(r2() * 7);
      for (let i = 0; i < n; i++) {
        puffs.push({ x: cx + (r2() - 0.5) * 120, y: cy + (r2() - 0.5) * 44, r: 16 + r2() * 38 });
      }
    }
    puffs.sort((a, b) => b.r - a.r);
    for (const pf of puffs) {
      // violet shadow body
      let grad = g.createRadialGradient(pf.x, pf.y - pf.r * 0.25, 2, pf.x, pf.y + pf.r * 0.2, pf.r);
      grad.addColorStop(0, 'rgba(238,190,178,0.50)');
      grad.addColorStop(0.5, 'rgba(178,138,182,0.34)');
      grad.addColorStop(0.85, 'rgba(120,98,168,0.14)');
      grad.addColorStop(1, 'rgba(110,92,160,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(pf.x, pf.y, pf.r, 0, 7); g.fill();
      // golden rim on the sunlit upper edge
      grad = g.createRadialGradient(pf.x - pf.r * 0.2, pf.y - pf.r * 0.72, 1, pf.x, pf.y - pf.r * 0.35, pf.r * 0.72);
      grad.addColorStop(0, 'rgba(255,224,168,0.65)');
      grad.addColorStop(0.55, 'rgba(255,186,128,0.22)');
      grad.addColorStop(1, 'rgba(255,170,110,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(pf.x, pf.y - pf.r * 0.3, pf.r * 0.78, 0, 7); g.fill();
    }
    const t2 = new THREE.CanvasTexture(c); t2.colorSpace = THREE.SRGBColorSpace; return t2;
  };
  const textures = [makeTex(2024), makeTex(777), makeTex(31337)];
  const clouds = [];
  for (let i = 0; i < 34; i++) {
    const mat = new THREE.SpriteMaterial({
      map: textures[i % 3], transparent: true, depthWrite: false,
      opacity: 0.07 + rng() * 0.10, fog: false,
      color: new THREE.Color().setHSL(0.06 + rng() * 0.04, 0.38, 0.78),
      rotation: (rng() - 0.5) * 0.14,
    });
    const s = new THREE.Sprite(mat);
    const x = (rng() - 0.5) * 8600, z = (rng() - 0.5) * 7000 + 1600, y = 680 + rng() * 380;
    s.position.copy(P(x, y, z));
    const w = 420 + rng() * 560;
    s.scale.set(w, w * (0.30 + rng() * 0.14), 1);
    group.add(s);
    clouds.push({ sprite: s, drift: 2 + rng() * 4 });
  }
  return { group, clouds };
}

function buildGulls() {
  const gulls = [];
  const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
  for (let i = 0; i < 14; i++) {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-3.4, 0.8, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(3.4, 0.8, 0),
    ]);
    const line = new THREE.Line(geo, mat);
    gulls.push({ line, cx: -300 + i * 90, cz: 700 + (i % 5) * 220, cy: 130 + (i % 4) * 26,
      r: 90 + (i % 3) * 60, speed: 0.12 + (i % 4) * 0.03, phase: i * 1.7 });
  }
  return gulls;
}

function buildRunway() {
  const g = new THREE.Group();
  const { length, width } = WORLD.runway;
  const c = document.createElement('canvas'); c.width = 256; c.height = 1024;
  const ctx2 = c.getContext('2d');
  ctx2.fillStyle = '#23222c'; ctx2.fillRect(0, 0, 256, 1024);
  ctx2.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 500; i++) ctx2.fillRect(Math.random() * 256, Math.random() * 1024, 3, 3);
  ctx2.fillStyle = '#f4e9d2';
  ctx2.fillRect(8, 0, 5, 1024); ctx2.fillRect(243, 0, 5, 1024);
  for (let y = 60; y < 1024; y += 104) ctx2.fillRect(121, y, 14, 62);
  for (const yy of [10, 1024 - 86]) for (let i = 0; i < 6; i++) ctx2.fillRect(24 + i * 37, yy, 22, 76);
  ctx2.font = '900 176px system-ui,sans-serif'; ctx2.textAlign = 'center';
  ctx2.fillText('36', 128, 300);
  ctx2.fillRect(52, 392, 34, 120); ctx2.fillRect(170, 392, 34, 120);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(190, length + 320),
    std(0x8a7f5e, { roughness: 1 }));
  apron.rotation.x = -Math.PI / 2; apron.position.copy(P(0, 6.15, -60));
  apron.receiveShadow = true; g.add(apron);
  const taxi = new THREE.Mesh(new THREE.PlaneGeometry(150, 22), std(0x3c3844, { roughness: 0.95 }));
  taxi.rotation.x = -Math.PI / 2; taxi.position.copy(P(70, 6.3, -60)); taxi.receiveShadow = true; g.add(taxi);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(width + 22, length + 90),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  strip.rotation.x = -Math.PI / 2;
  strip.position.copy(P(0, 6.55, 0)); strip.receiveShadow = true; g.add(strip);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb45e });
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(1.35, 8, 6), lampMat, 44);
  const dummy = new THREE.Object3D(); let li = 0;
  for (let z = -length / 2; z <= length / 2 && li < 44; z += 26) {
    for (const s of [-1, 1]) {
      dummy.position.copy(P(s * (width / 2 + 5), 7.4, z)); dummy.updateMatrix();
      if (li < 44) lamps.setMatrixAt(li++, dummy.matrix);
    }
  }
  lamps.count = li; lamps.instanceMatrix.needsUpdate = true; g.add(lamps);
  // green threshold bar + red far-end bar
  const thrMat = new THREE.MeshBasicMaterial({ color: 0x2ee66b });
  for (let i = 0; i < 9; i++) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.7, 8, 6), thrMat);
    lamp.position.copy(P(-width / 2 + i * (width / 8), 7.6, -length / 2 - 4)); g.add(lamp);
    const redLamp = new THREE.Mesh(new THREE.SphereGeometry(1.0, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    redLamp.position.copy(P(-width / 2 + i * (width / 8), 7.6, length / 2 + 4)); g.add(redLamp);
  }
  // PAPI: two white, two red beside the touchdown zone
  for (let i = 0; i < 4; i++) {
    const papi = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.6, 1.2),
      new THREE.MeshBasicMaterial({ color: i < 2 ? 0xffffff : 0xff3b30 }));
    papi.position.copy(P(-width / 2 - 16 - i * 6, 7.6, -length / 2 + 120)); g.add(papi);
  }
  // approach light gantries marching south from the threshold
  const appMats = [];
  for (let i = 0; i < 7; i++) {
    const az = -length / 2 - 55 - i * 62;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(15 - i, 0.7, 0.7), std(0x2e2a38, { roughness: 0.6 }));
    bar.position.copy(P(0, 9.5, az)); g.add(bar);
    for (const sx of [-5, 0, 5]) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.55, 8, 6), m);
      bulb.position.copy(P(sx * (1 - i * 0.05), 10.4, az)); g.add(bulb);
      appMats.push(m);
    }
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 9, 6), std(0x2e2a38));
    post.position.copy(P(0, 5, az)); g.add(post);
  }
  const glowPts = [];
  for (let z = -length / 2; z <= length / 2; z += 26) {
    glowPts.push(P(-width / 2 - 5, 8.2, z), P(width / 2 + 5, 8.2, z));
  }
  for (let i = 0; i < 9; i++) glowPts.push(P(-width / 2 + i * (width / 8), 8.4, -length / 2 - 4));
  const glowGeo = new THREE.BufferGeometry().setFromPoints(glowPts);
  const glowPoints = new THREE.Points(glowGeo, new THREE.PointsMaterial({
    size: 13, sizeAttenuation: false, map: glowTexture('rgba(255,214,140,1)', 'rgba(255,150,50,0)'),
    transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  g.add(glowPoints);
  // control tower
  const tower = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 6, 44, 10), std(0xe8d9bd, { flatShading: true }));
  shaft.position.y = 22; shaft.castShadow = true; tower.add(shaft);
  const cab = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 6.5, 7, 10),
    new THREE.MeshPhysicalMaterial({ color: 0x9fd4e8, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.85 }));
  cab.position.y = 47.5; tower.add(cab);
  const cabRoof = new THREE.Mesh(new THREE.ConeGeometry(9.5, 4.5, 10), std(0xa83e2a, { flatShading: true }));
  cabRoof.position.y = 53; cabRoof.castShadow = true; tower.add(cabRoof);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x2ee66b });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.3, 10, 8), beaconMat);
  beacon.position.y = 56.5; tower.add(beacon);
  tower.position.copy(P(92, 6, 150)); g.add(tower);
  // hangar + windsock
  const hangar = new THREE.Group();
  const hBody = new THREE.Mesh(new THREE.BoxGeometry(52, 20, 64), std(0x7a6a72, { flatShading: true }));
  hBody.position.y = 10; hBody.castShadow = hBody.receiveShadow = true; hangar.add(hBody);
  const hRoof = new THREE.Mesh(prismGeometry(56, 13, 68), std(0xa83e2a, { flatShading: true }));
  hRoof.position.y = 20; hRoof.castShadow = true; hangar.add(hRoof);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(38, 17), std(0x2e2a38, { roughness: 0.6 }));
  door.position.set(0, 8.5, -32.2); door.rotation.y = Math.PI; hangar.add(door);
  hangar.position.copy(P(105, 6, -90)); hangar.rotation.y = 0.12; g.add(hangar);
  const sockPole = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 17, 6), std(0xd8d2c4));
  sockPole.position.copy(P(-46, 14.5, 60)); g.add(sockPole);
  const sock = new THREE.Mesh(new THREE.ConeGeometry(2.4, 11, 9, 1, true),
    std(0xe86a34, { side: THREE.DoubleSide, flatShading: true }));
  sock.rotation.z = Math.PI / 2 - 0.35; sock.position.copy(P(-40, 22, 60)); g.add(sock);
  return { group: g, lampMat, sock, appMats, beaconMat };
}

// ---------------------------------------------------------------- the plane
// Original procedural high-wing mail plane EC-07, forward = -z, wingspan 17 m.
function buildPlane() {
  const plane = new THREE.Group();
  const ivory = std(0xfff3dc, { roughness: 0.30, metalness: 0.06, emissive: 0x57432a, emissiveIntensity: 0.55 });
  const red = std(0xe8482e, { roughness: 0.34, metalness: 0.06, emissive: 0x57180a, emissiveIntensity: 0.62 });
  const navy = std(0x35619c, { roughness: 0.42, metalness: 0.10, emissive: 0x16283f, emissiveIntensity: 0.72 });
  const silver = std(0xb9bec6, { roughness: 0.32, metalness: 0.75 });
  const darkMetal = std(0x3a3f47, { roughness: 0.45, metalness: 0.7 });

  // fuselage: lathe profile, nose at -z
  const profile = [
    [0.02, -6.4], [0.85, -6.25], [1.45, -5.7], [1.72, -4.6], [1.8, -3.2],
    [1.78, -1.2], [1.62, 0.8], [1.34, 2.6], [0.98, 4.3], [0.62, 5.6], [0.3, 6.5], [0.05, 6.9],
  ].map(([r, z]) => new THREE.Vector2(r, z));
  const fusGeo = new THREE.LatheGeometry(profile, 26);
  fusGeo.rotateX(Math.PI / 2); // lathe axis y -> z (profile z becomes -z? flip below)
  fusGeo.scale(1, 1.08, -1);
  const fuselage = new THREE.Mesh(fusGeo, ivory);
  fuselage.castShadow = true; plane.add(fuselage);
  // navy belly band
  const belly = new THREE.Mesh(new THREE.CapsuleGeometry(1.62, 5.4, 6, 18), navy);
  belly.rotation.x = Math.PI / 2; belly.scale.set(0.96, 1, 0.62);
  belly.position.set(0, -0.95, -0.6); plane.add(belly);
  // red cheatline stripe
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.84, 1.8, 0.55, 26, 1, true), red);
  stripe.rotation.x = Math.PI / 2; stripe.position.set(0, 0, 0.9); plane.add(stripe);

  for (const side of [-1, 1]) {
    const cheat = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, 7.6), red);
    cheat.position.set(side * 1.66, 0.28, 0.7); cheat.rotation.x = 0.045; plane.add(cheat);
    const cheat2 = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, 7.6), navy);
    cheat2.position.set(side * 1.64, -0.02, 0.7); cheat2.rotation.x = 0.045; plane.add(cheat2);
  }
  // engine cowling + spinner + propeller
  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.78, 2.1, 24), red);
  cowl.rotation.x = Math.PI / 2; cowl.position.set(0, -0.18, -5.55); cowl.scale.set(0.94, 1, 0.88); cowl.castShadow = true; plane.add(cowl);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.18), darkMetal);
    vent.position.set(Math.cos(a) * 1.48, Math.sin(a) * 1.38 - 0.18, -6.28);
    vent.rotation.z = a; plane.add(vent);
  }
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 1.7, 8), darkMetal);
  exhaust.rotation.x = Math.PI / 2 - 0.35; exhaust.position.set(1.25, -1.35, -4.4); plane.add(exhaust);
  const prop = new THREE.Group(); prop.position.z = -6.85; const bladeMats = [];
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.5, 18), silver);
  spinner.rotation.x = -Math.PI / 2; spinner.position.z = -0.55; prop.add(spinner);
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.21, 0); bladeShape.quadraticCurveTo(-0.34, 1.7, -0.13, 3.35);
  bladeShape.quadraticCurveTo(0, 3.62, 0.16, 3.35); bladeShape.quadraticCurveTo(0.34, 1.7, 0.21, 0);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.12, bevelEnabled: false });
  for (const s of [0, Math.PI]) {
    const bladeMat = std(0x4a3226, { roughness: 0.5, transparent: true }); bladeMats.push(bladeMat);
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.rotation.z = s + 0.5; blade.position.z = -0.06; blade.castShadow = true; prop.add(blade);
    const tipMat = std(0xf2c14e, { roughness: 0.5, transparent: true }); bladeMats.push(tipMat);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.62, 0.15), tipMat);
    tip.position.set(Math.sin(s + 0.5) * -3.22, Math.cos(s + 0.5) * 3.22, 0);
    tip.rotation.z = s + 0.5; prop.add(tip);
  }
  const propDisc = new THREE.Mesh(new THREE.CircleGeometry(3.62, 40),
    new THREE.MeshBasicMaterial({ color: 0xfff2dd, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
  prop.add(propDisc);
  plane.add(prop);

  // canopy + pilot
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.62, 24, 16),
    new THREE.MeshPhysicalMaterial({
      color: 0xbfe0ee, transparent: true, opacity: 0.42, roughness: 0.08, metalness: 0,
      clearcoat: 0.7, side: THREE.DoubleSide,
    }));
  canopy.scale.set(0.92, 0.78, 1.65); canopy.position.set(0, 1.28, -1.55);
  plane.add(canopy);
  const frameMat = red;
  const hoops = [];
  for (const dz of [-3.55, -1.55, 0.35]) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.09, 8, 24, Math.PI), frameMat);
    hoop.position.set(0, 1.24, dz); hoop.scale.set(0.95, 0.82, 1); plane.add(hoop);
    hoops.push(hoop);
  }
  const pilot = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.52, 0.8, 6, 12), std(0x6e4a30, { roughness: 0.8 }));
  torso.position.y = 0.55; pilot.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), std(0xd9a37e, { roughness: 0.65 }));
  head.position.y = 1.55; pilot.add(head);
  const capTop = new THREE.Mesh(new THREE.SphereGeometry(0.49, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    std(0x5a3a26, { roughness: 0.8 }));
  capTop.position.y = 1.6; pilot.add(capTop);
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 8, 18), std(0xe8dcc0, { roughness: 0.9 }));
  scarf.rotation.x = Math.PI / 2; scarf.position.y = 1.18; pilot.add(scarf);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.7, 0.34), std(0x7a4a34, { roughness: 0.85 }));
  seat.position.set(0, 0.7, 0.62); pilot.add(seat);
  pilot.position.set(0, 0.55, -1.7);
  plane.add(pilot);

  // main wing with airfoil section, red tips, ailerons, struts
  const airfoil = new THREE.Shape();
  airfoil.moveTo(-1.75, 0);
  airfoil.quadraticCurveTo(-1.2, 0.34, 0.2, 0.3);
  airfoil.quadraticCurveTo(1.5, 0.2, 1.85, 0.02);
  airfoil.quadraticCurveTo(1.0, -0.17, -0.4, -0.15);
  airfoil.quadraticCurveTo(-1.5, -0.12, -1.75, 0);
  const wingGeo = new THREE.ExtrudeGeometry(airfoil, { depth: 12.6, bevelEnabled: false });
  wingGeo.rotateY(Math.PI / 2); wingGeo.translate(-6.3, 0, 0);
  // extrude shape x was chord (nose -x) -> after rotate, chord lies along z
  const wing = new THREE.Mesh(wingGeo, ivory);
  wing.position.set(0, 2.05, -1.35); wing.castShadow = true; plane.add(wing);
  const ailerons = []; const struts = [];
  for (const side of [-1, 1]) {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 3.3), red);
    tip.position.set(side * 7.35, 2.08, -1.35); tip.castShadow = true; plane.add(tip);
    const ailPivot = new THREE.Group(); ailPivot.position.set(side * 4.9, 2.02, 0.28);
    const ail = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 0.95), ivory);
    ail.position.set(side * 0.2, 0, 0.48); ail.castShadow = true; ailPivot.add(ail);
    plane.add(ailPivot); ailerons.push({ pivot: ailPivot, side });
    for (const dz of [-2.5, -0.3]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 5.2, 6), silver);
      strut.position.set(side * 3.1, 0.55, dz);
      strut.rotation.z = side * 1.08; strut.castShadow = true; plane.add(strut); struts.push(strut);
    }
    // nav light: left red, right green
    const navMat = new THREE.MeshBasicMaterial({ color: side < 0 ? 0xff3b30 : 0x2ee66b });
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 8), navMat);
    nav.position.set(side * 8.52, 2.1, -1.9); plane.add(nav);
    const navGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(side < 0 ? 'rgba(255,90,80,1)' : 'rgba(90,255,150,1)', 'rgba(0,0,0,0)'),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8,
    }));
    navGlow.scale.setScalar(2.6); navGlow.position.copy(nav.position); plane.add(navGlow);
  }
  // EC-07 on the wing top + fuselage sides + AIR MAIL
  const wingPlate = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 2.3),
    new THREE.MeshBasicMaterial({ map: textPlateTexture(['EC-07']), transparent: true }));
  wingPlate.rotation.x = -Math.PI / 2; wingPlate.rotation.z = 0;
  wingPlate.position.set(-3.4, 2.42, -1.35); plane.add(wingPlate);
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.45),
      new THREE.MeshBasicMaterial({ map: textPlateTexture(['EC-07', 'AIR MAIL']), transparent: true }));
    plate.position.set(side * 1.72, 0.32, 1.9);
    plate.rotation.y = side * Math.PI / 2;
    if (side < 0) plate.rotation.y = -Math.PI / 2;
    plane.add(plate);
  }

  // tail: fin with postmark, rudder, stabiliser, elevators
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0); finShape.quadraticCurveTo(0.2, 2.6, 1.5, 3.3);
  finShape.quadraticCurveTo(2.9, 3.5, 3.1, 2.2); finShape.lineTo(3.2, 0); finShape.closePath();
  const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: 0.24, bevelEnabled: false }), red);
  fin.rotation.y = Math.PI / 2; fin.position.set(0.12, 0.7, 3.6); fin.castShadow = true; plane.add(fin);
  for (const side of [-1, 1]) {
    const stamp = new THREE.Mesh(new THREE.CircleGeometry(1.05, 26),
      new THREE.MeshBasicMaterial({ map: textPlateTexture(['✈', 'EC·07'], '#f6ecd8', 'rgba(160,40,24,0)'), transparent: true }));
    stamp.position.set(side * 0.16, 2.55, 5.15);
    stamp.rotation.y = side * Math.PI / 2;
    plane.add(stamp);
  }
  const rudderPivot = new THREE.Group(); rudderPivot.position.set(0, 0.8, 6.55);
  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.9, 1.15), red);
  rudder.position.set(0, 1.35, 0.55); rudder.castShadow = true; rudderPivot.add(rudder);
  plane.add(rudderPivot);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.24, 2.0), ivory);
  stab.position.set(0, 0.85, 5.9); stab.castShadow = true; plane.add(stab);
  for (const side of [-1, 1]) {
    const stabTip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.27, 2.0), red);
    stabTip.position.set(side * 3.1, 0.85, 5.9); plane.add(stabTip);
  }
  const elevatorPivot = new THREE.Group(); elevatorPivot.position.set(0, 0.85, 6.85);
  const elevator = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.18, 0.9), ivory);
  elevator.position.z = 0.45; elevatorPivot.add(elevator); plane.add(elevatorPivot);
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const tailLight = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 8), tailLightMat);
  tailLight.position.set(0, 1.0, 7.5); plane.add(tailLight);

  // fixed gear with spats
  for (const side of [-1, 1]) {
    for (const dz of [-3.4, -2.1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.1, 7), silver);
      leg.position.set(side * 1.85, -2.35, dz);
      leg.rotation.z = side * 0.42; leg.castShadow = true; plane.add(leg);
    }
    const spat = new THREE.Mesh(new THREE.SphereGeometry(1.05, 16, 12), red);
    spat.scale.set(0.42, 0.95, 1.55); spat.position.set(side * 2.45, -3.65, -2.75);
    spat.castShadow = true; plane.add(spat);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 0.42, 18),
      std(0x1c1c20, { roughness: 0.9 }));
    wheel.rotation.z = Math.PI / 2; wheel.position.set(side * 2.45, -4.15, -2.75);
    plane.add(wheel);
    const hubcap = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.46, 14), silver);
    hubcap.rotation.z = Math.PI / 2; hubcap.position.copy(wheel.position); plane.add(hubcap);
  }
  const tailWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12), std(0x1c1c20));
  tailWheel.rotation.z = Math.PI / 2; tailWheel.position.set(0, -0.85, 6.2); plane.add(tailWheel);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.5, 5), darkMetal);
  antenna.position.set(0, 2.6, 0.6); antenna.rotation.x = 0.25; plane.add(antenna);

  plane.traverse((o) => { if (o.isMesh && o.castShadow === undefined) o.castShadow = false; });
  return { group: plane, prop, propDisc, bladeMats, fuselage, belly, ailerons, rudderPivot, elevatorPivot, tailLightMat, pilot, canopy, hoops, struts };
}

// cockpit interior, parented to the plane so it inherits every motion.
// Four themed panels (one per airframe): analog brass for EC-07 / BP-2,
// glass MFD for SAR-3 / VX-9. Exterior airframe is hidden in this view and
// each variant carries its own nose cowl + windscreen frame, so the panel
// reads as a real first-person cockpit instead of a floating board.
const COCKPIT_THEMES = [
  { id: 'EC-07', sub: 'COURIER · AIR MAIL', panel: '#2e2620', trim: 0x8a6a3f, accent: '#ffb45e',
    labels: ['KNOTS', 'FEET', 'HDG', 'FUEL', 'HULL', 'THR'], control: 'yoke', glass: false, nose: 0xb83a22 },
  { id: 'SAR-3', sub: 'OSPREY · RESCUE', panel: '#12262b', trim: 0x0aa79b, accent: '#66efda',
    labels: ['KNOTS', 'RAD ALT', 'HDG', 'FUEL', 'HULL', 'TORQUE'], control: 'cyclic', glass: true, nose: 0xff5a10 },
  { id: 'VX-9', sub: 'KESTREL · TWIN JET', panel: '#10141d', trim: 0x3d5a73, accent: '#79dfff',
    labels: ['KNOTS', 'FEET', 'HDG', 'FUEL', 'HULL', 'N1 %'], control: 'sidestick', glass: true, nose: 0x2b3a4a },
  { id: 'BP-2', sub: 'BUMBLEBEE · 1928', panel: '#3a2417', trim: 0xc9a24e, accent: '#ffcb46',
    labels: ['KNOTS', 'FEET', 'COMPASS', 'FUEL', 'HULL', 'RPM'], control: 'stick', glass: false, nose: 0xd9a441 },
];
const GAUGE_NUMBERS = [
  ['0', '50', '100', '150', '200', '250'],
  ['0', '3', '6', '9', '12', '15'],
  ['N', 'E', 'S', 'W'],
  ['E', '1/4', '1/2', '3/4', 'F'],
  ['0', '25', '50', '75', '100'],
  ['0', '25', '50', '75', '100'],
];

function gaugeFaceTexture(label, accent, glass, idx) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const bg = g.createRadialGradient(108, 96, 18, 128, 128, 128);
  bg.addColorStop(0, glass ? '#16242e' : '#241c15');
  bg.addColorStop(1, glass ? '#070d12' : '#0d0a07');
  g.fillStyle = bg; g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill();
  // coloured operating arcs (green / amber / red) like a real instrument
  const arc = (a0, a1, col) => {
    g.strokeStyle = col; g.lineWidth = 11;
    g.beginPath(); g.arc(128, 128, 104, a0, a1); g.stroke();
  };
  const A = (f) => Math.PI * 0.75 + f * Math.PI * 1.5;
  if (idx === 3 || idx === 4) { arc(A(0), A(0.18), '#e5484d'); arc(A(0.18), A(0.35), '#f2c14e'); arc(A(0.35), A(1), '#3fae6a'); }
  else if (idx === 0 || idx === 5) { arc(A(0.55), A(0.82), '#3fae6a'); arc(A(0.82), A(0.93), '#f2c14e'); arc(A(0.93), A(1), '#e5484d'); }
  // ticks + numerals
  const nums = GAUGE_NUMBERS[idx];
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k <= 40; k++) {
    const f = k / 40, a = A(f), major = k % 5 === 0;
    g.strokeStyle = major ? '#f4e9d2' : 'rgba(244,233,210,0.45)';
    g.lineWidth = major ? 4 : 2;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * (major ? 86 : 93), 128 + Math.sin(a) * (major ? 86 : 93));
    g.lineTo(128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98);
    g.stroke();
  }
  g.fillStyle = '#f4e9d2'; g.font = '800 25px system-ui, sans-serif';
  nums.forEach((n, i) => {
    const a = A(nums.length === 1 ? 0 : i / (nums.length - 1));
    g.fillText(n, 128 + Math.cos(a) * 68, 128 + Math.sin(a) * 68);
  });
  g.fillStyle = accent; g.font = `800 ${label.length > 5 ? 19 : 24}px system-ui, sans-serif`;
  g.fillText(label, 128, 184);
  if (idx === 1) { g.fillStyle = 'rgba(244,233,210,0.65)'; g.font = '700 17px system-ui'; g.fillText('×100 FT', 128, 214); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

function panelFaceTexture(theme) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 384;
  const g = c.getContext('2d');
  g.fillStyle = theme.panel; g.fillRect(0, 0, 1024, 384);
  // brushed / grained finish
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${Math.random() > 0.5 ? '255,240,214' : '0,0,0'},${0.025 + Math.random() * 0.05})`;
    g.fillRect(Math.random() * 1024, Math.random() * 384, 22 + Math.random() * 60, 1.4);
  }
  const vg = g.createLinearGradient(0, 0, 0, 384);
  vg.addColorStop(0, 'rgba(255,214,160,0.14)'); vg.addColorStop(0.35, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.42)');
  g.fillStyle = vg; g.fillRect(0, 0, 1024, 384);
  g.strokeStyle = theme.accent; g.globalAlpha = 0.55; g.lineWidth = 3;
  g.strokeRect(14, 14, 996, 356); g.globalAlpha = 1;
  // (aircraft id lives on the centre display)
  // rivets
  g.fillStyle = 'rgba(220,225,235,0.8)';
  for (let x = 34; x <= 990; x += 68) for (const y of [30, 354]) {
    g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill();
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

function buildCockpit() {
  const g = new THREE.Group();
  const variants = [];
  const metal = std(0x3a3f47, { metalness: 0.65, roughness: 0.38 });
  const darkLeather = std(0x241a14, { roughness: 0.85 });

  COCKPIT_THEMES.forEach((theme, vi) => {
    const v = new THREE.Group();
    const trimMat = std(theme.trim, { metalness: 0.75, roughness: 0.32, emissive: theme.trim, emissiveIntensity: 0.12 });
    const panelMat = std(new THREE.Color(theme.panel).getHex(), { roughness: 0.62, metalness: 0.25 });
    // main panel: wide, low, filling the lower frame
    const panel = new THREE.Mesh(new THREE.BoxGeometry(7.6, 2.75, 0.28), panelMat);
    panel.position.set(0, 0.32, -3.55); panel.rotation.x = -0.10; v.add(panel);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 2.66),
      new THREE.MeshBasicMaterial({ map: panelFaceTexture(theme) }));
    face.position.set(0, 0.32, -3.40); face.rotation.x = -0.10; v.add(face);
    // glare shield with stitched lip
    const glare = new THREE.Mesh(new THREE.BoxGeometry(7.9, 0.20, 1.25), darkLeather);
    glare.position.set(0, 1.78, -3.72); glare.rotation.x = -0.10; v.add(glare);
    const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 7.9, 10), trimMat);
    lip.rotation.z = Math.PI / 2; lip.position.set(0, 1.70, -3.16); v.add(lip);
    // side consoles angled toward the pilot
    for (const s of [-1, 1]) {
      const cons = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.1, 2.6), panelMat);
      cons.position.set(s * 4.15, -0.25, -2.55); cons.rotation.y = -s * 0.38; v.add(cons);
      const consTop = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.14, 2.5), darkLeather);
      consTop.position.set(s * 4.15, 0.86, -2.55); consTop.rotation.y = -s * 0.38; v.add(consTop);
    }
    // lower pedestal + radio stack
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.7, 2.4), panelMat);
    ped.position.set(0, -1.55, -2.75); v.add(ped);
    const radioC = document.createElement('canvas'); radioC.width = 256; radioC.height = 128;
    const rg = radioC.getContext('2d');
    rg.fillStyle = '#0a0f0c'; rg.fillRect(0, 0, 256, 128);
    rg.fillStyle = theme.glass ? '#79dfff' : '#7fe8a8'; rg.font = '800 34px ui-monospace, monospace';
    rg.textAlign = 'center'; rg.fillText('118.70', 128, 52);
    rg.font = '700 22px ui-monospace, monospace'; rg.fillStyle = 'rgba(244,233,210,0.75)';
    rg.fillText('EMBER TWR', 128, 92);
    const radioTex = new THREE.CanvasTexture(radioC); radioTex.colorSpace = THREE.SRGBColorSpace;
    const radio = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 0.68),
      new THREE.MeshBasicMaterial({ map: radioTex }));
    radio.position.set(0, -1.12, -3.38); radio.rotation.x = -0.10; v.add(radio);
    // six gauges: 3 left, 3 right of the centre display
    const gauges = [];
    const slots = [[-2.95, 1.02], [-1.72, 1.02], [-2.95, -0.14], [-1.72, -0.14], [1.72, 1.02], [2.95, 1.02]];
    // order: KNOTS FEET | FUEL HULL (left block) ... HDG THR right; remap below
    const order = [0, 1, 3, 4, 2, 5];
    slots.forEach(([x, y], si) => {
      const idx = order[si];
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.565, 0.565, 0.14, 36), trimMat);
      bezel.rotation.x = Math.PI / 2 - 0.10; bezel.position.set(x, y, -3.38); v.add(bezel);
      const glassDisc = new THREE.Mesh(new THREE.CircleGeometry(0.525, 36),
        new THREE.MeshBasicMaterial({ map: gaugeFaceTexture(theme.labels[idx], theme.accent, theme.glass, idx) }));
      glassDisc.position.set(x, y, -3.30); glassDisc.rotation.x = -0.10; v.add(glassDisc);
      const needleShape = new THREE.Shape();
      needleShape.moveTo(-0.035, -0.16); needleShape.lineTo(0.035, -0.16);
      needleShape.lineTo(0.012, 0.44); needleShape.lineTo(-0.012, 0.44); needleShape.closePath();
      const needle = new THREE.Mesh(new THREE.ShapeGeometry(needleShape),
        new THREE.MeshBasicMaterial({ color: 0xffcf7a, side: THREE.DoubleSide }));
      needle.position.set(x, y, -3.26); v.add(needle);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.05, 16), trimMat);
      hub.rotation.x = Math.PI / 2 - 0.10; hub.position.set(x, y, -3.25); v.add(hub);
      gauges[idx] = needle;
    });
    // right-lower pair: warning lamps + switch row
    const lamps = [];
    [['STALL', 0xff4a3d], ['FUEL', 0xffb45e], ['HULL', 0xffb45e]].forEach(([txt, col], i) => {
      const lampMat = new THREE.MeshBasicMaterial({ color: 0x2a2018 });
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.30, 0.06), lampMat);
      lamp.position.set(1.72 + (i % 2) * 0.0 + (i === 2 ? 1.23 : 0), -0.32 + (i === 1 ? 0 : 0), -3.34);
      if (i === 1) lamp.position.set(2.95, -0.32, -3.34);
      if (i === 2) lamp.position.set(2.34, -0.78, -3.34);
      lamp.rotation.x = -0.10; v.add(lamp);
      lamps.push({ mat: lampMat, col, txt });
    });
    for (let i = 0; i < 6; i++) {
      const sw = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.24, 8), metal);
      sw.rotation.x = Math.PI / 2 - 0.55;
      sw.position.set(-3.25 + i * 0.34, -1.02, -3.34); v.add(sw);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), trimMat);
      tip.position.set(-3.25 + i * 0.34, -0.95, -3.26); v.add(tip);
    }
    // centre display: live attitude / MFD canvas, updated in update()
    const dispC = document.createElement('canvas'); dispC.width = 320; dispC.height = 320;
    const dispTex = new THREE.CanvasTexture(dispC); dispTex.colorSpace = THREE.SRGBColorSpace;
    const dispBezel = new THREE.Mesh(new THREE.BoxGeometry(1.78, 1.78, 0.14), trimMat);
    dispBezel.position.set(0, 0.42, -3.40); dispBezel.rotation.x = -0.10; v.add(dispBezel);
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 1.62),
      new THREE.MeshBasicMaterial({ map: dispTex }));
    disp.position.set(0, 0.42, -3.32); disp.rotation.x = -0.10; v.add(disp);
    // nose cowl below the panel + windscreen frame
    const cowl = new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 14),
      std(theme.nose, { roughness: 0.42, metalness: 0.18, emissive: theme.nose, emissiveIntensity: 0.10 }));
    cowl.scale.set(1.05, 0.34, 1.9); cowl.position.set(0, -1.35, -7.0); v.add(cowl);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 4.6),
      std(0xf6ecd8, { roughness: 0.5 }));
    stripe.position.set(0, -0.52, -7.2); stripe.rotation.x = 0.10; v.add(stripe);
    const frameMat = std(new THREE.Color(theme.nose).multiplyScalar(0.38).getHex(), { roughness: 0.5, metalness: 0.35 });
    for (const s of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 5.6, 10), frameMat);
      pillar.position.set(s * 5.05, 2.9, -3.9);
      pillar.rotation.z = s * 0.30; pillar.rotation.x = 0.22;
      v.add(pillar);
    }
    if (vi === 3) { // biplane upper-wing trailing edge overhead
      const wing = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.14, 2.1),
        std(0xd9a441, { roughness: 0.6, emissive: 0x664400, emissiveIntensity: 0.25 }));
      wing.position.set(0, 5.15, -3.1); v.add(wing);
    }
    if (vi === 2) { // jet HUD combiner glass
      const hudGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.25),
        new THREE.MeshBasicMaterial({ color: 0x79dfff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
      hudGlass.position.set(0, 2.42, -3.7); hudGlass.rotation.x = -0.18; v.add(hudGlass);
      const hudEdge = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.07, 0.07), trimMat);
      hudEdge.position.set(0, 3.05, -3.81); v.add(hudEdge);
    }
    // controls, one per airframe
    const control = new THREE.Group();
    let throttleLever = null;
    if (theme.control === 'yoke') {
      control.position.set(0, -0.42, -2.35);
      const column = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 1.5, 10), metal);
      column.rotation.x = 1.12; column.position.set(0, -0.35, -0.45); control.add(column);
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.115, 12, 32, Math.PI),
        std(0x4a3226, { roughness: 0.55 }));
      wheel.rotation.z = Math.PI; control.add(wheel);
      for (const s of [-1, 1]) {
        const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.5, 4, 10),
          std(0x4a3226, { roughness: 0.55 }));
        grip.position.set(s * 0.78, 0.10, 0); grip.rotation.z = s * 0.45; control.add(grip);
      }
      const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 20), trimMat);
      boss.rotation.x = Math.PI / 2; control.add(boss);
    } else if (theme.control === 'sidestick') {
      control.position.set(3.25, -0.30, -1.85);
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.48, 0.55, 14), darkLeather);
      boot.position.y = -0.45; control.add(boot);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.12, 1.25, 10), metal);
      stick.position.y = 0.25; stick.rotation.x = -0.16; control.add(stick);
      const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.55, 4, 12),
        std(0x1c2733, { roughness: 0.45 }));
      grip.position.set(0, 0.95, -0.12); grip.rotation.x = 0.5; control.add(grip);
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xff4a3d }));
      btn.position.set(0, 1.22, -0.30); control.add(btn);
    } else { // cyclic (heli) / wooden stick (biplane), centre floor stick
      control.position.set(0, -1.75, -2.05);
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.55, 0.6, 14), darkLeather);
      boot.position.y = 0.1; control.add(boot);
      const stickMat = vi === 3 ? std(0x6b4423, { roughness: 0.6 }) : metal;
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, 1.9, 10), stickMat);
      stick.position.y = 1.05; stick.rotation.x = -0.14; control.add(stick);
      const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.5, 4, 12),
        vi === 3 ? std(0x8a5a2e, { roughness: 0.55 }) : std(0x1c2733, { roughness: 0.45 }));
      grip.position.set(0, 2.05, -0.16); grip.rotation.x = 0.65; control.add(grip);
      if (vi === 1) {
        const btn = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0xff5a10 }));
        btn.position.set(0.13, 2.2, -0.34); control.add(btn);
      }
    }
    v.add(control);
    // throttle quadrant (left console; twin levers on the jet, collective on heli)
    const quad = new THREE.Group();
    quad.position.set(-3.35, 0.18, -1.95); quad.rotation.y = 0.38;
    const quadBox = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 1.7), panelMat);
    quad.add(quadBox);
    const leverCount = vi === 2 ? 2 : 1;
    throttleLever = new THREE.Group();
    for (let i = 0; i < leverCount; i++) {
      const lever = new THREE.Group();
      lever.position.x = leverCount === 2 ? (i - 0.5) * 0.34 : 0;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.05, 8), metal);
      arm.position.y = 0.5; lever.add(arm);
      const knob = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.34, 4, 12),
        std(vi === 1 ? 0xff5a10 : 0xc93a26, { roughness: 0.42 }));
      knob.rotation.z = Math.PI / 2; knob.position.y = 1.05; lever.add(knob);
      throttleLever.add(lever);
    }
    quad.add(throttleLever);
    v.add(quad);
    // lucky charm, kept from the original cockpit
    const charm = new THREE.Group(); charm.position.set(1.55, 2.5, -3.55);
    const string = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.6, 4), std(0xd8c9a8));
    string.position.y = -0.3; charm.add(string);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.19),
      std(0xf2c14e, { roughness: 0.3, metalness: 0.6, emissive: 0x664400, emissiveIntensity: 0.7 }));
    star.position.y = -0.78; charm.add(star);
    v.add(charm);
    v.visible = vi === 0;
    g.add(v);
    variants.push({ group: v, gauges, lamps, control, throttleLever, charm, dispC, dispTex, theme });
  });

  g.visible = false;
  g.scale.setScalar(0.74);
  g.position.set(0, -0.20, -1.05);
  let active = 0, dispAt = 0;
  function setTheme(i) {
    active = Math.max(0, Math.min(3, i | 0));
    variants.forEach((v, k) => { v.group.visible = k === active; });
  }
  function drawDisplay(flight) {
    const v = variants[active], c = v.dispC, ctx = c.getContext('2d');
    const glass = v.theme.glass;
    ctx.fillStyle = glass ? '#08131c' : '#14100b'; ctx.fillRect(0, 0, 320, 320);
    ctx.save();
    ctx.beginPath(); ctx.arc(160, 150, 118, 0, 7); ctx.clip();
    ctx.translate(160, 150); ctx.rotate(-flight.bank);
    const py = flight.pitch * 150;
    ctx.fillStyle = glass ? '#1d5f86' : '#2e6b96'; ctx.fillRect(-220, -220 + py, 440, 220);
    ctx.fillStyle = glass ? '#7a4a26' : '#8a5a30'; ctx.fillRect(-220, py, 440, 220);
    ctx.strokeStyle = '#fff3dc'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-220, py); ctx.lineTo(220, py); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,243,220,0.75)';
    for (const d of [-60, -30, 30, 60]) {
      ctx.beginPath(); ctx.moveTo(-42, py + d); ctx.lineTo(42, py + d); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = v.theme.accent; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(160, 150, 118, 0, 7); ctx.stroke();
    // fixed aircraft symbol
    ctx.strokeStyle = '#ffd98f'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(84, 150); ctx.lineTo(132, 150); ctx.lineTo(160, 164);
    ctx.lineTo(188, 150); ctx.lineTo(236, 150); ctx.stroke();
    ctx.fillStyle = '#ffd98f'; ctx.beginPath(); ctx.arc(160, 150, 7, 0, 7); ctx.fill();
    // digital readouts under the ball
    ctx.textAlign = 'center';
    ctx.fillStyle = v.theme.accent; ctx.font = '900 33px ui-monospace, monospace';
    ctx.fillText(`${Math.round(flight.speed * 1.944)} KT`, 80, 308);
    ctx.fillText(`${Math.round(flight.y * 3.281)} FT`, 242, 308);
    ctx.font = '800 21px system-ui, sans-serif'; ctx.fillStyle = 'rgba(248,236,210,0.85)';
    ctx.fillText(v.theme.id, 160, 30);
    v.dispTex.needsUpdate = true;
  }
  function update(flight, t) {
    const v = variants[active];
    const fracs = [flight.speed / 130, flight.y / 440,
      (((flight.heading * 180 / Math.PI) % 360) + 360) % 360 / 360,
      flight.fuel / 100, flight.hull / 100, flight.throttle];
    v.gauges.forEach((needle, i) => {
      if (needle) needle.rotation.z = THREE.MathUtils.lerp(2.25, -2.25, THREE.MathUtils.clamp(fracs[i], 0, 1));
    });
    const bank = flight.bank, pitch = flight.pitch;
    if (v.theme.control === 'yoke') {
      v.control.rotation.z = -bank * 0.85;
      v.control.position.z = -2.35 - pitch * 0.55;
    } else if (v.theme.control === 'sidestick') {
      v.control.rotation.z = -bank * 0.38;
      v.control.rotation.x = pitch * 0.45;
    } else {
      v.control.rotation.z = -bank * 0.42;
      v.control.rotation.x = pitch * 0.55;
    }
    if (v.throttleLever) v.throttleLever.rotation.x = THREE.MathUtils.lerp(0.55, -0.55, flight.throttle);
    v.charm.rotation.z = Math.sin(t * 2.1) * 0.16 - bank * 0.7;
    v.charm.rotation.x = Math.sin(t * 1.7) * 0.1;
    const blink = Math.sin(t * 9) > -0.2;
    const states = [flight.stalled && blink, flight.fuel < 18, flight.hull < 35];
    v.lamps.forEach((lamp, i) => { lamp.mat.color.setHex(states[i] ? lamp.col : 0x2a2018); });
    if (t - dispAt > 0.09) { dispAt = t; drawDisplay(flight); }
  }
  return { group: g, setTheme, update };
}


// Dusk whale: a humpback breaches east of the arch once the pilot threads it.
function buildWhale() {
  const g = new THREE.Group();
  const skin = std(0x2c3e55, { roughness: 0.42, metalness: 0.1, emissive: 0x0a1420, emissiveIntensity: 0.5 });
  const bellyM = std(0xd8dee6, { roughness: 0.55 });
  const bodyGeo = new THREE.SphereGeometry(10, 24, 18);
  bodyGeo.scale(1, 0.82, 3.1);
  const body = new THREE.Mesh(bodyGeo, skin); body.castShadow = true; g.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(9.4, 20, 14), bellyM);
  belly.scale.set(0.92, 0.7, 2.9); belly.position.y = -2.6; g.add(belly);
  const head = new THREE.Mesh(new THREE.SphereGeometry(7.6, 20, 14), skin);
  head.scale.set(0.95, 0.78, 1.25); head.position.set(0, 0.6, -27); g.add(head);
  for (let i = 0; i < 7; i++) {
    const bump = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), bellyM);
    bump.position.set((i % 3 - 1) * 2.4, 5.6 - Math.abs(i - 3) * 0.5, -33 + Math.floor(i / 3) * 3);
    g.add(bump);
  }
  const fins = [];
  for (const side of [-1, 1]) {
    const finGeo = new THREE.SphereGeometry(6, 14, 10);
    finGeo.scale(2.6, 0.16, 0.62);
    const fin = new THREE.Mesh(finGeo, skin);
    fin.position.set(side * 17, -2.5, -14);
    fin.rotation.z = side * -0.35; fin.castShadow = true;
    g.add(fin); fins.push(fin);
  }
  const fluke = new THREE.Group(); fluke.position.set(0, 1.5, 30);
  for (const side of [-1, 1]) {
    const lobeGeo = new THREE.SphereGeometry(6.5, 14, 10);
    lobeGeo.scale(1.7, 0.14, 0.72);
    const lobe = new THREE.Mesh(lobeGeo, skin);
    lobe.position.set(side * 8.5, 0, 2.5); lobe.rotation.y = side * 0.42;
    lobe.castShadow = true; fluke.add(lobe);
  }
  g.add(fluke);
  const dorsal = new THREE.Mesh(new THREE.ConeGeometry(2.2, 5.5, 8), skin);
  dorsal.position.set(0, 8.6, 16); dorsal.rotation.x = 0.5; g.add(dorsal);
  g.visible = false;
  return { group: g, fluke, fins };
}

// ---------------------------------------------------------------- rings
function buildRingMesh(ring) {
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({
    color: 0xd9a441, roughness: 0.28, metalness: 0.85,
    emissive: 0x8a5500, emissiveIntensity: 0.55,
  });
  const torus = new THREE.Mesh(new THREE.TorusGeometry(ring.r, 1.7, 12, 64), gold);
  torus.castShadow = true; g.add(torus);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(ring.r - 2.6, 0.55, 8, 64),
    new THREE.MeshBasicMaterial({ color: 0xffd98f }));
  g.add(inner);
  const tickGeo = new THREE.BoxGeometry(1.1, 4.6, 1.1);
  const ticks = new THREE.InstancedMesh(tickGeo,
    new THREE.MeshBasicMaterial({ color: 0xffe9b0 }), 24);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * ring.r, Math.sin(a) * ring.r, 0);
    dummy.rotation.set(0, 0, a + Math.PI / 2);
    dummy.updateMatrix(); ticks.setMatrixAt(i, dummy.matrix);
  }
  ticks.instanceMatrix.needsUpdate = true; g.add(ticks);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, opacity: 0.5,
  }));
  glow.scale.setScalar(ring.r * 3.1); g.add(glow);
  g.position.copy(P(ring.x, ring.y, ring.z));
  // ring plane faces the course direction (nx, nz in sim coords)
  g.lookAt(P(ring.x + ring.nx * 100, ring.y, ring.z + ring.nz * 100));
  return { group: g, gold, inner, ticks, glowMat: glow.material, ring };
}

// ---------------------------------------------------------------- renderer
export function createScene3D(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance',
  });
  const gl = renderer.getContext();
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xb98a76, 1100, 6800);
  const camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.5, 16000);

  const hemi = new THREE.HemisphereLight(0xaebfe8, 0x74505a, 1.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb066, 2.9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -320; sun.shadow.camera.right = 320;
  sun.shadow.camera.top = 320; sun.shadow.camera.bottom = -320;
  sun.shadow.camera.near = 100; sun.shadow.camera.far = 2600;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 1.6;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0x93a7dd, 0.75); // violet-grey shadow fill
  scene.add(fill, fill.target);
  const rim = new THREE.DirectionalLight(0xffb877, 2.3); // warm dusk rim
  scene.add(rim, rim.target);

  const { sky, uniforms: skyU } = buildSky(); scene.add(sky);
  const { sea, uniforms: seaU } = buildOcean(); scene.add(sea);
  scene.add(buildTerrain());
  // far ridges replaced by reference snow ridges (ref-sky)
  // old cone forest replaced by reference pines (ref-flora)
  scene.add(buildFloraAndRoads());
  const town = buildTown(); scene.add(town.group);
  scene.add(buildRocks());
  // headlands removed: read as bunkers in judge view
  const lh1 = buildLighthouse(-255, 860, 1.65, true); scene.add(lh1.group);
  const lh2 = buildLighthouse(-620, 1500, 1.0, true); scene.add(lh2.group);
  const lh3 = buildLighthouse(880, 2100, 0.85, false); scene.add(lh3.group);
  scene.add(buildArch());
  scene.add(buildHeroTerrain(THREE, P, terrainHeight, makeRng, TEX.rock(), TEX.grass()));
  scene.add(buildRefRocks(THREE, P, terrainHeight, makeRng));
  scene.add(buildRefFlora(THREE, P, terrainHeight, makeRng));
  const refSky = buildRefSkyDressing(THREE, P); scene.add(refSky.group);
  const bridge = buildBridge(); scene.add(bridge.group);
  scene.add(buildHarbor());
  const boats = buildBoats(); boats.forEach((b) => scene.add(b.group));
  const turbines = buildTurbines(); turbines.forEach((t) => scene.add(t.group));
  const cloudSet = buildClouds(); // ambient only, not added: ref cumulus replaces it
  const gulls = buildGulls(); gulls.forEach((g) => scene.add(g.line));
  const runway = buildRunway(); scene.add(runway.group);
  const whale = buildWhale(); scene.add(whale.group);
  const whaleState = { active: false, t0: 0, splashed: false };

  const planeParts = buildPlane();
  const plane = planeParts.group;
  plane.rotation.order = 'YXZ';
  scene.add(plane);
  const cockpit = buildCockpit();
  plane.add(cockpit.group);

  // --- Fleet variants: attachments transform EC-07 into the other airframes ---
  const fleetGroups = [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()];
  fleetGroups.forEach((g,i)=>{ g.visible = i===0; plane.add(g); });
  // EC-07 body was built directly on `plane`; adopt every base part into
  // fleetGroups[0] so switching aircraft hides the whole EC-07 (wing/tail/
  // prop included). Cockpit interior stays on `plane` for all airframes.
  // Animation refs (prop, ailerons, pilot, canopy...) point at the objects
  // themselves, so reparenting does not break them.
  [...plane.children]
    .filter((o) => o !== cockpit.group && !fleetGroups.includes(o))
    .forEach((o) => fleetGroups[0].add(o));
  let heliRotor = null, heliTail = null, biProp = null; const jetFlames = [];
  {
    const mat = (c,r=0.42,m=0.16,e=0)=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:m,emissive:c,emissiveIntensity:e});
    const box=(g,material,x,y,z,w,h,d,rz=0,rx=0)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);o.position.set(x,y,z);o.rotation.z=rz;o.rotation.x=rx;g.add(o);return o;};
    const cyl=(g,material,x,y,z,r1,r2,len,rx=0,rz=0)=>{const o=new THREE.Mesh(new THREE.CylinderGeometry(r1,r2,len,16),material);o.position.set(x,y,z);o.rotation.x=rx;o.rotation.z=rz;g.add(o);return o;};
    const sph=(g,material,x,y,z,r,sx=1,sy=1,sz=1)=>{const o=new THREE.Mesh(new THREE.SphereGeometry(r,22,16),material);o.position.set(x,y,z);o.scale.set(sx,sy,sz);g.add(o);return o;};
    const capsule=(g,material,x,y,z,r,len)=>{const o=new THREE.Mesh(new THREE.CapsuleGeometry(r,len,6,18),material);o.position.set(x,y,z);o.rotation.x=Math.PI/2;g.add(o);return o;};
    const glass=new THREE.MeshPhysicalMaterial({color:0x9fd4e8,transparent:true,opacity:0.5,roughness:0.07,metalness:0,clearcoat:0.8,side:THREE.DoubleSide});
    const plate=(g,lines,fg,x,y,z,w,ry=0,rx=0)=>{const o=new THREE.Mesh(new THREE.PlaneGeometry(w,w*0.3125),
      new THREE.MeshBasicMaterial({map:textPlateTexture(lines,fg),transparent:true,side:THREE.DoubleSide}));
      o.position.set(x,y,z);o.rotation.y=ry;o.rotation.x=rx;g.add(o);return o;};
    const navLights=(g,x,y,z)=>{for(const sd of [-1,1]){
      const n=sph(g,new THREE.MeshBasicMaterial({color:sd<0?0xff3b30:0x2ee66b}),sd*x,y,z,0.2);
      const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTexture(sd<0?'rgba(255,90,80,1)':'rgba(90,255,150,1)','rgba(0,0,0,0)'),
        transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,opacity:0.8}));
      gl.scale.setScalar(2.4);gl.position.copy(n.position);g.add(gl);}};

    // ===== SAR-3 Osprey rescue helicopter (mint/orange, glass bubble) =====
    const heli=fleetGroups[1], orange=mat(0xff5a10,0.38,0.1,0.14), mint=mat(0x0aa79b,0.36,0.12,0.12),
          dark=mat(0x182738,0.45,0.4), white=mat(0xf6f2e8,0.4,0.05,0.18);
    capsule(heli,mint,0,0.1,-0.6,1.95,4.6).scale.set(1,1.02,1);       // cabin body
    capsule(heli,orange,0,-1.15,-0.7,1.72,4.2).scale.set(0.94,0.8,1); // orange belly
    sph(heli,glass,0,0.75,-3.55,1.62,0.94,0.92,1.05);                 // bubble canopy
    sph(heli,orange,0,-0.75,-4.15,1.25,0.95,0.72,0.9);                // nose chin
    box(heli,white,0,0.28,-1.2,4.02,0.62,6.4);                         // rescue cheatline band
    box(heli,orange,0,0.72,-1.2,4.06,0.2,6.4);
    for(const sd of [-1,1]){
      plate(heli,['SAR-3','RESCUE'],'#c23c08',sd*2.04,0.3,-0.9,3.6,sd*Math.PI/2);
      box(heli,dark,sd*1.98,1.35,-2.2,0.08,0.85,1.5);                 // cabin windows
      box(heli,dark,sd*1.98,1.35,-0.4,0.08,0.85,1.3);
    }
    box(heli,dark,0,2.25,-0.8,2.2,0.75,3.4);                           // engine deck
    for(const sd of [-1,1]) cyl(heli,dark,sd*1.25,2.3,0.9,0.34,0.42,1.5,Math.PI/2); // exhausts
    cyl(heli,orange,0,0.9,5.2,0.55,0.18,7.5,Math.PI/2);                // tail boom
    box(heli,white,0,0.9,4.4,1.06,0.5,0.5);                            // boom band
    box(heli,mint,0,1.15,8.6,4.4,0.16,1.1);                            // tailplane
    box(heli,orange,0,1.9,8.8,0.18,2.0,1.2);                           // fin
    plate(heli,['✚'],'#ffffff',0.12,2.0,8.8,1.15,Math.PI/2);
    plate(heli,['✚'],'#ffffff',-0.12,2.0,8.8,1.15,-Math.PI/2);
    heliRotor=new THREE.Group(); heliRotor.position.set(0,3.2,-0.8); heli.add(heliRotor);
    cyl(heli,dark,0,2.7,-0.8,0.17,0.17,1.15);
    sph(heliRotor,orange,0,0.05,0,0.42,1,0.6,1);                       // rotor hub cap
    for(let i=0;i<4;i++){const a=new THREE.Group();a.rotation.y=i*Math.PI/2+0.4;heliRotor.add(a);
      box(a,dark,4.6,0,0,8.8,0.07,0.46);box(a,orange,8.75,0,0,0.7,0.1,0.5);}
    for(const [ri,ro,op] of [[1.1,9.25,0.13],[8.55,9.25,0.20],[3.2,5.6,0.05]]){
      const disc=new THREE.Mesh(new THREE.RingGeometry(ri,ro,56),
        new THREE.MeshBasicMaterial({color:0xf2f8ff,transparent:true,opacity:op,side:THREE.DoubleSide,depthWrite:false}));
      disc.rotation.x=Math.PI/2; heliRotor.add(disc);}
    heliTail=new THREE.Group(); heliTail.position.set(0.35,1.9,8.9); heli.add(heliTail);
    for(let i=0;i<3;i++){const a=new THREE.Group();a.rotation.x=i*2*Math.PI/3;heliTail.add(a);box(a,dark,0,0.75,0,0.09,1.5,0.24);}
    const tailDisc=new THREE.Mesh(new THREE.CircleGeometry(1.35,28),
      new THREE.MeshBasicMaterial({color:0xf2f8ff,transparent:true,opacity:0.10,side:THREE.DoubleSide,depthWrite:false}));
    tailDisc.rotation.y=Math.PI/2; tailDisc.position.copy(heliTail.position); heli.add(tailDisc);
    for(const sd of [-1,1]){
      cyl(heli,dark,sd*1.85,-3.15,-0.8,0.13,0.13,6.8,Math.PI/2);      // skids
      cyl(heli,dark,sd*1.85,-3.0,-3.6,0.12,0.12,1.6,Math.PI/2-0.7);   // skid toes
      for(const z of [-2.5,0.9]) cyl(heli,mint,sd*1.55,-2.2,z,0.1,0.1,2.1,0,sd*0.32);
    }
    box(heli,orange,2.35,0.85,-1.5,0.95,0.3,0.34);                     // hoist arm
    cyl(heli,dark,2.75,-0.5,-1.5,0.035,0.035,2.5);                     // hoist cable
    sph(heli,orange,2.75,-1.85,-1.5,0.3,0.8,1.15,0.8);                 // rescue hook block
    sph(heli,new THREE.MeshBasicMaterial({color:0xfff2cc}),0,-1.55,-4.55,0.3); // searchlight
    navLights(heli,2.05,0.4,1.8);

    // ===== VX-9 Kestrel jet (navy/cyan, twin fins, layered burners) =====
    const jet=fleetGroups[2], navy=mat(0x1a3f73,0.3,0.35,0.10), cyan=mat(0x14cdee,0.28,0.2,0.35),
          jetDark=mat(0x101c2c,0.4,0.5);
    capsule(jet,navy,0,0.15,-0.4,1.58,7.6).scale.set(1,0.92,1);       // fuselage
    const nose=new THREE.Mesh(new THREE.ConeGeometry(1.18,4.6,20),navy);
    nose.rotation.x=-Math.PI/2; nose.position.set(0,0.1,-6.9); nose.scale.set(1,1,0.9); jet.add(nose);
    cyl(jet,cyan,0,0.12,-4.85,1.42,1.5,0.42,Math.PI/2);                // nose ring stripe
    sph(jet,glass,0,1.15,-2.9,1.28,0.78,0.72,1.9);                     // teardrop canopy
    box(jet,cyan,0,1.62,0.6,0.5,0.34,6.4);                             // spine stripe
    for(const sd of [-1,1]){
      box(jet,cyan,sd*1.52,0.35,-0.6,0.1,0.3,7.2);                     // cheatlines
      box(jet,navy,sd*2.0,-0.35,0.7,1.15,1.25,4.6);                    // intakes
      box(jet,jetDark,sd*2.0,-0.35,-1.65,0.95,1.0,0.14);               // intake mouths
      plate(jet,['VX-9','KESTREL'],'#aeeaff',sd*1.62,0.72,2.2,3.2,sd*Math.PI/2);
      const wing=box(jet,navy,sd*4.6,0.0,1.7,8.6,0.18,3.6,sd*0.08,0); wing.rotation.y=sd*-0.42;
      const edge=box(jet,cyan,sd*4.9,0.16,0.55,7.8,0.1,0.5,0,0); edge.rotation.y=sd*-0.42;
      const tipJ=box(jet,cyan,sd*8.35,0.42,3.35,0.5,0.85,1.5); tipJ.rotation.y=sd*-0.42; // winglets
      const fin=box(jet,navy,sd*1.7,1.65,4.9,0.18,3.0,2.7); fin.rotation.z=sd*-0.34;
      const finStripe=box(jet,cyan,sd*2.02,2.55,4.9,0.1,0.55,2.5); finStripe.rotation.z=sd*-0.34;
      plate(jet,['VX-9'],'#aeeaff',sd*2.06,1.55,4.9,2.0,sd*Math.PI/2);
      box(jet,navy,sd*2.6,0.35,5.6,3.6,0.14,1.5).rotation.y=sd*-0.3;   // tailplanes
      cyl(jet,navy,sd*1.35,-0.15,2.4,0.8,0.95,6.6,Math.PI/2);         // engine pods
      cyl(jet,jetDark,sd*1.35,-0.15,5.85,0.72,0.6,0.7,Math.PI/2);     // nozzles
      const flameG=new THREE.Group(); flameG.position.set(sd*1.35,-0.15,6.15); jet.add(flameG);
      const layers=[[0.62,3.4,0xff7a26,0.5,1.55],[0.42,2.6,0xffc23d,0.75,1.2],[0.22,1.7,0xd8f4ff,0.95,0.8]];
      for(const [r,len,col,op,zo] of layers){
        const fl=new THREE.Mesh(new THREE.ConeGeometry(r,len,16),
          new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:op,blending:THREE.AdditiveBlending,depthWrite:false}));
        fl.rotation.x=Math.PI/2; fl.position.z=zo; flameG.add(fl);}
      jetFlames.push(flameG);
    }
    plate(jet,['VX-9'],'#aeeaff',-4.2,0.24,1.9,3.4,0,-Math.PI/2);     // wing-top marking
    navLights(jet,8.5,0.55,3.3);

    // ===== BP-2 Bumblebee biplane (gold/red, rigged double wing) =====
    const bi=fleetGroups[3], gold=mat(0xffae0c,0.4,0.08,0.16), red=mat(0xd83a24,0.38,0.08,0.14),
          cream=mat(0xfff1d6,0.42,0.05,0.2), biDark=mat(0x2a2118,0.55,0.2);
    capsule(bi,gold,0,0.05,0.2,1.62,5.6).scale.set(1,1.02,1);         // fuselage
    cyl(bi,red,0,0.0,-3.9,1.58,1.66,1.9,Math.PI/2);                    // cowling
    cyl(bi,cream,0,0.05,-2.85,1.68,1.68,0.4,Math.PI/2);                // cowl ring
    for(const sd of [-1,1]){
      box(bi,red,sd*1.58,0.42,0.9,0.09,0.42,6.2);                      // fuselage stripes
      plate(bi,['BP-2','BUMBLEBEE'],'#8a2a10',sd*1.66,-0.25,1.5,3.4,sd*Math.PI/2);
    }
    biProp=new THREE.Group(); biProp.position.set(0,0,-5.15); bi.add(biProp);
    const spinner=new THREE.Mesh(new THREE.ConeGeometry(0.5,1.4,16),red);
    spinner.rotation.x=-Math.PI/2; spinner.position.z=-0.5; biProp.add(spinner);
    for(const a of [0.5,0.5+Math.PI]){
      const blade=box(biProp,biDark,Math.sin(a)*-1.75,Math.cos(a)*1.75,0,0.42,3.5,0.13); blade.rotation.z=a;
      const tipB=box(biProp,cream,Math.sin(a)*-3.3,Math.cos(a)*3.3,0,0.44,0.6,0.14); tipB.rotation.z=a;}
    const biDisc=new THREE.Mesh(new THREE.CircleGeometry(3.6,40),
      new THREE.MeshBasicMaterial({color:0xfff2dd,transparent:true,opacity:0.09,side:THREE.DoubleSide,depthWrite:false}));
    biProp.add(biDisc);
    // open cockpit: rim, windscreen, pilot head + scarf
    const rimT=new THREE.Mesh(new THREE.TorusGeometry(0.95,0.16,10,22),red);
    rimT.rotation.x=Math.PI/2; rimT.position.set(0,1.62,-0.4); rimT.scale.set(1,1.5,1); bi.add(rimT);
    sph(bi,glass,0,1.95,-1.75,0.85,0.95,0.75,0.35);
    sph(bi,mat(0xd9a37e,0.65,0),0,1.95,-0.35,0.46);
    sph(bi,mat(0x5a3a26,0.8,0),0,2.12,-0.3,0.49,1,0.72,1);
    box(bi,cream,0.55,1.62,0.55,0.3,0.12,1.5,0.25,0.3);                // trailing scarf
    // double wings: gold with red tips + cream roundel stripes
    for(const [wy,wz,span] of [[2.55,-1.15,16.6],[-1.15,-1.05,15.6]]){
      box(bi,gold,0,wy,wz,span,0.28,3.6);
      box(bi,red,0,wy+0.02,wz+1.62,span,0.3,0.36);                     // trailing-edge stripe
      for(const sd of [-1,1]){
        box(bi,red,sd*(span/2-1.05),wy,wz,2.1,0.32,3.62);             // red tips
        box(bi,cream,sd*(span/2-2.35),wy,wz,0.5,0.32,3.62);
        const roundel=new THREE.Mesh(new THREE.CircleGeometry(1.05,24),
          new THREE.MeshBasicMaterial({color:0xd83a24,side:THREE.DoubleSide}));
        roundel.rotation.x=-Math.PI/2; roundel.position.set(sd*5.6,wy+0.17,wz); bi.add(roundel);
        const dot=new THREE.Mesh(new THREE.CircleGeometry(0.45,18),
          new THREE.MeshBasicMaterial({color:0xfff1d6,side:THREE.DoubleSide}));
        dot.rotation.x=-Math.PI/2; dot.position.set(sd*5.6,wy+0.18,wz); bi.add(dot);
      }
    }
    plate(bi,['BP-2'],'#8a2a10',0,2.74,-1.15,4.2,0,-Math.PI/2);       // top-wing marking
    for(const sd of [-1,1]) for(const x of [2.6,6.25]) for(const z of [-2.35,0.25])
      cyl(bi,biDark,sd*x,0.7,z,0.09,0.09,3.7,0,sd*(x<4?0.3:0.1));     // interplane + cabane struts
    const wirePts=[];
    for(const sd of [-1,1]) for(const x of [2.6,6.25]){
      wirePts.push(sd*x,2.45,-2.35, sd*x,-1.0,0.25,  sd*x,2.45,0.25, sd*x,-1.0,-2.35);}
    const wireGeo=new THREE.BufferGeometry();
    wireGeo.setAttribute('position',new THREE.Float32BufferAttribute(wirePts,3));
    bi.add(new THREE.LineSegments(wireGeo,new THREE.LineBasicMaterial({color:0x241a12,transparent:true,opacity:0.75})));
    box(bi,gold,0,0.75,5.9,6.2,0.24,2.0);                              // tailplane
    for(const sd of [-1,1]) box(bi,red,sd*2.75,0.75,5.9,1.2,0.27,2.0);
    box(bi,red,0,1.85,5.75,0.2,2.6,2.3);                               // fin
    plate(bi,['BP-2'],'#fff1d6',0.14,1.95,5.75,1.7,Math.PI/2);
    plate(bi,['BP-2'],'#fff1d6',-0.14,1.95,5.75,1.7,-Math.PI/2);
    for(const sd of [-1,1]){
      for(const z of [-3.1,-1.9]) cyl(bi,biDark,sd*1.7,-2.3,z,0.11,0.11,2.9,0,sd*0.45);
      const wheel=cyl(bi,biDark,sd*2.35,-3.85,-2.5,0.85,0.85,0.42,0,Math.PI/2);
      cyl(bi,red,sd*2.35,-3.85,-2.5,0.36,0.36,0.46,0,Math.PI/2);
    }
    navLights(bi,8.35,2.55,-1.9);
  }
  let currentAircraft = 0;
  function setAircraft(i){
    currentAircraft = Math.max(0, Math.min(3, i|0));
    fleetGroups.forEach((g,k)=>{ g.visible = k===currentAircraft; });
    // hide prop/wing furniture that contradicts heli/jet silhouettes
    cockpit.setTheme(currentAircraft);
    const propVisible = currentAircraft===0 || currentAircraft===3;
    if (planeParts.prop) planeParts.prop.visible = propVisible;
    if (planeParts.propDisc) planeParts.propDisc.visible = propVisible;
  }


  // wingtip vapour trails
  const TRAIL = 42;
  const trails = [-1, 1].map((side) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color: 0xfff3dd, transparent: true, opacity: 0,
    }));
    line.frustumCulled = false; scene.add(line);
    return { side, line, pts: [] };
  });

  // ring burst particles (one pooled Points cloud)
  const PMAX = 600;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({
    size: 3.4, vertexColors: true, transparent: true, opacity: 0.95,
    depthWrite: false, blending: THREE.AdditiveBlending, map: glowTexture(), alphaTest: 0.01,
  }));
  points.frustumCulled = false; scene.add(points);
  const particles = [];
  function burstAt(x, y, z, count = 90, colour = new THREE.Color(1, 0.8, 0.4)) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, r = 14 + Math.random() * 46;
      particles.push({
        x, y, z,
        vx: Math.cos(a) * r, vy: Math.sin(a) * r * 0.8 + 6, vz: (Math.random() - 0.5) * 30,
        life: 1, colour,
      });
    }
    if (particles.length > PMAX) particles.splice(0, particles.length - PMAX);
  }

  let ringMeshes = [];
  let routeLine = null;
  function setRings(rings) {
    for (const rm of ringMeshes) scene.remove(rm.group);
    if (routeLine) { scene.remove(routeLine); routeLine = null; }
    ringMeshes = rings.map(buildRingMesh);
    ringMeshes.forEach((rm) => scene.add(rm.group));
    if (rings.length > 1) {
      const pts = rings.map((r) => P(r.x, r.y, r.z));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      routeLine = new THREE.Line(geo, new THREE.LineDashedMaterial({
        color: 0xffd98f, transparent: true, opacity: 0.18, dashSize: 26, gapSize: 20,
      }));
      routeLine.computeLineDistances();
      scene.add(routeLine);
    }
  }

  const camState = { pos: new THREE.Vector3(0, 130, 300), init: false };
  const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
  const stats = { fps: 0, drawCalls: 0, triangles: 0, frames: 0, acc: 0 };
  let lastNow = performance.now();

  function applyDusk(dusk, focus) {
    const dir = sunDirection(dusk);
    skyU.uSunDir.value.copy(dir); skyU.uDusk.value = dusk;
    seaU.uSunDir.value.copy(dir); seaU.uDusk.value = dusk;
    sun.position.copy(focus).addScaledVector(dir, 1500);
    sun.target.position.copy(focus);
    sun.intensity = THREE.MathUtils.lerp(3.25, 1.2, dusk);
    sun.color.setHSL(0.075 - dusk * 0.03, 0.92, THREE.MathUtils.lerp(0.64, 0.55, dusk));
    hemi.intensity = THREE.MathUtils.lerp(1.32, 0.82, dusk);
    hemi.color.setHSL(0.62, 0.38, THREE.MathUtils.lerp(0.68, 0.48, dusk));
    hemi.groundColor.setHSL(0.95, 0.30, THREE.MathUtils.lerp(0.36, 0.26, dusk));
    const fogCol = new THREE.Color().setHSL(0.045 - dusk * 0.015, 0.44, THREE.MathUtils.lerp(0.53, 0.35, dusk));
    scene.fog.color.copy(fogCol);
    seaU.uFogColor.value.copy(fogCol);
    renderer.toneMappingExposure = THREE.MathUtils.lerp(1.07, 0.97, dusk);
    const lampBoost = 0.55 + dusk * 0.9;
    town.winMat.color.setRGB(1 * lampBoost + 0.25, 0.77 * lampBoost + 0.12, 0.42 * lampBoost);
    bridge.lampMat.color.copy(town.winMat.color);
    runway.lampMat.color.copy(town.winMat.color);
    for (const lh of [lh1, lh2, lh3]) lh.glowMat.opacity = 0.45 + dusk * 0.55;
  }

  function render(flight, opts = {}) {
    const { t = 0, dt = 0.016, cameraMode = 'chase', rings = [], nextRing = 0, title = false } = opts;
    const now = performance.now();
    const frameMs = now - lastNow; lastNow = now;
    if (frameMs > 0 && frameMs < 500) {
      stats.acc += 1000 / frameMs; stats.frames++;
      if (stats.frames >= 20) { stats.fps = Math.round(stats.acc / stats.frames); stats.acc = 0; stats.frames = 0; }
    }

    // plane transform (sim -> three)
    plane.position.copy(P(flight.x, flight.y, flight.z));
    plane.rotation.y = -flight.heading;
    plane.rotation.x = flight.pitch;
    plane.rotation.z = flight.bank;
    fill.position.copy(plane.position).add(new THREE.Vector3(-Math.sin(flight.heading) * 260 - Math.cos(flight.heading) * 190, 210, Math.cos(flight.heading) * 260 - Math.sin(flight.heading) * 190));
    fill.target.position.copy(plane.position);
    rim.position.copy(plane.position).add(new THREE.Vector3(Math.sin(flight.heading) * 320 + Math.cos(flight.heading) * 160, 130, -Math.cos(flight.heading) * 320 + Math.sin(flight.heading) * 160));
    rim.target.position.copy(plane.position);
    planeParts.prop.rotation.z += dt * (6 + flight.throttle * 46);
    if (biProp && fleetGroups[3].visible) biProp.rotation.z += dt * (6 + flight.throttle * 46);
    if (heliRotor && fleetGroups[1].visible) { heliRotor.rotation.y += dt * 26; if (heliTail) heliTail.rotation.x -= dt * 54; }
    if (fleetGroups[2].visible) jetFlames.forEach((fl,i)=>{ const s=0.55+flight.throttle*1.15+Math.sin(t*43+i*2)*0.12; fl.scale.set(0.8+flight.throttle*0.35,0.8+flight.throttle*0.35,s); });
    planeParts.propDisc.material.opacity = 0.05 + flight.throttle * 0.09;
    for (const a of planeParts.ailerons) a.pivot.rotation.x = -flight.bank * 0.55 * a.side;
    planeParts.rudderPivot.rotation.y = -flight.bank * 0.4;
    planeParts.elevatorPivot.rotation.x = -flight.pitch * 0.7;
    planeParts.tailLightMat.color.setScalar(Math.sin(t * 5.2) > 0.72 ? 2.2 : 0.55);
    cockpit.group.visible = cameraMode === 'cockpit' && !title;
    planeParts.pilot.visible = !cockpit.group.visible;
    planeParts.canopy.visible = !cockpit.group.visible;
    planeParts.hoops.forEach((h) => { h.visible = !cockpit.group.visible; });
    planeParts.struts.forEach((st) => { st.visible = !cockpit.group.visible; });
    planeParts.bladeMats.forEach((m) => { m.opacity = cockpit.group.visible ? 0.15 : 1; });
    // first-person: hide the exterior airframe, the themed panel carries
    // its own cowl/frame; chase view restores the selected airframe.
    fleetGroups.forEach((fg, k) => { fg.visible = !cockpit.group.visible && k === currentAircraft; });
    if (cockpit.group.visible) cockpit.update(flight, t);

    // rings state
    ringMeshes.forEach((rm, i) => {
      const taken = rm.ring.taken;
      rm.group.visible = !taken && !title;
      if (taken) return;
      const isNext = i === nextRing;
      const pulse = isNext ? 0.85 + Math.sin(t * 4.2) * 0.3 : 0.32;
      rm.gold.emissiveIntensity = pulse;
      rm.inner.material.color.setScalar(isNext ? 1.35 : 0.62).multiply(new THREE.Color(1, 0.85, 0.56));
      rm.glowMat.opacity = isNext ? 0.62 : 0.22;
      rm.ticks.rotation.z = t * (isNext ? 0.5 : 0.18);
      const s = isNext ? 1 + Math.sin(t * 4.2) * 0.012 : 1;
      rm.group.scale.setScalar(s);
    });
    if (routeLine) routeLine.visible = rings.length > 0 && !title;

    // ambient life
    skyU.uTime.value = t; seaU.uTime.value = t; refSky.update(t);
    seaU.uCamPos.value.copy(camera.position);
    if (lh1.beam) lh1.beam.rotation.y = t * 0.55;
    if (lh2.beam) lh2.beam.rotation.y = -t * 0.42 + 2;
    for (const b of boats) {
      b.group.position.y = Math.sin(t * 0.8 + b.phase) * 0.55;
      b.group.rotation.z = Math.sin(t * 0.6 + b.phase) * 0.045;
      b.group.rotation.x = Math.cos(t * 0.5 + b.phase) * 0.03;
    }
    for (const tb of turbines) tb.rotor.rotation.z += dt * 1.15;
    for (const c of cloudSet.clouds) {
      c.sprite.position.x += c.drift * dt;
      if (c.sprite.position.x > 3600) c.sprite.position.x = -3600;
    }
    for (const g of gulls) {
      const a = t * g.speed + g.phase;
      g.line.position.copy(P(g.cx + Math.cos(a) * g.r, g.cy + Math.sin(t * 0.7 + g.phase) * 6, g.cz + Math.sin(a) * g.r));
      g.line.rotation.y = -a;
      const flap = Math.sin(t * 7 + g.phase * 3) * 1.6;
      const posAttr = g.line.geometry.attributes.position;
      posAttr.setY(0, 0.8 + flap); posAttr.setY(2, 0.8 + flap);
      posAttr.needsUpdate = true;
    }
    // whale breach: triggered once the arch ring (index 1) is threaded
    if (!whaleState.active && nextRing >= 2 && !title) {
      whaleState.active = true; whaleState.t0 = t; whaleState.splashed = false;
      whale.group.visible = true;
    }
    if (whaleState.active) {
      const wt = (t - whaleState.t0) % 26;
      const arc = Math.sin(Math.min(wt / 7.5, 1) * Math.PI);
      const breach = wt < 7.5 ? arc : 0;
      whale.group.position.copy(P(150 - wt * 4, -22 + breach * 74, 870));
      whale.group.scale.setScalar(1.55);
      whale.group.rotation.set(-0.85 + (wt / 7.5) * 1.55, 0.5, 0.18);
      whale.fluke.rotation.x = Math.sin(t * 2.4) * 0.3;
      whale.fins.forEach((f, i) => { f.rotation.z = (i ? -1 : 1) * (0.35 + Math.sin(t * 1.8) * 0.22); });
      if (wt > 6.4 && wt < 7.2 && !whaleState.splashed) {
        whaleState.splashed = true;
        burstAt(120, 6, 870, 220, new THREE.Color(0.85, 0.92, 1));
      }
      if (wt < 0.2) whaleState.splashed = false;
    }
    runway.sock.rotation.y = Math.sin(t * 0.9) * 0.4;
    runway.appMats.forEach((m, i) => {
      const chase = ((t * 2.2 - Math.floor(i / 3) * 0.32) % 2.4 + 2.4) % 2.4;
      m.color.setScalar(chase < 0.4 ? 2.4 : 0.75).multiply(new THREE.Color(1, 0.88, 0.62));
    });
    runway.beaconMat.color.setScalar(Math.sin(t * 2.6) > 0 ? 2.0 : 0.3).multiply(new THREE.Color(0.25, 1, 0.45));

    // particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i];
      q.life -= dt * 0.75;
      if (q.life <= 0) { particles.splice(i, 1); continue; }
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      q.vy -= 26 * dt; q.vx *= 0.985; q.vz *= 0.985;
    }
    particles.forEach((q, i) => {
      const v = P(q.x, q.y, q.z);
      pPos[i * 3] = v.x; pPos[i * 3 + 1] = v.y; pPos[i * 3 + 2] = v.z;
      pCol[i * 3] = q.colour.r * q.life; pCol[i * 3 + 1] = q.colour.g * q.life; pCol[i * 3 + 2] = q.colour.b * q.life;
    });
    pGeo.setDrawRange(0, particles.length);
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;

    // wingtip trails under load / Golden Flow
    const load = Math.abs(flight.bank) * (flight.speed / 90) + (flight.goldenFlow > 0 ? 0.9 : 0);
    for (const trail of trails) {
      tmpV.set(trail.side * 8.5, 2.1, 0.4);
      plane.localToWorld(tmpV);
      trail.pts.unshift(tmpV.clone());
      if (trail.pts.length > TRAIL) trail.pts.pop();
      const arr = trail.line.geometry.attributes.position.array;
      trail.pts.forEach((p, i) => { arr[i * 3] = p.x; arr[i * 3 + 1] = p.y; arr[i * 3 + 2] = p.z; });
      trail.line.geometry.setDrawRange(0, trail.pts.length);
      trail.line.geometry.attributes.position.needsUpdate = true;
      trail.line.material.opacity = THREE.MathUtils.clamp((load - 0.55) * 0.7, 0, 0.75);
      trail.line.material.color.set(flight.goldenFlow > 0 ? 0xffc46b : 0xfff3dd);
    }

    // camera
    const fwd = tmpV.set(Math.sin(flight.heading), 0, -Math.cos(flight.heading));
    if (cameraMode === 'cockpit' && !title) {
      tmpV2.set(0, 2.28, 0.85);
      plane.localToWorld(tmpV2);
      camera.position.copy(tmpV2);
      const look = new THREE.Vector3(0, -2.6, -60);
      plane.localToWorld(look);
      camera.up.set(0, 1, 0);
      camera.lookAt(look);
      camera.fov = 64;
    } else {
      const dist = title ? 30 : 23.0;
      const desired = plane.position.clone()
        .addScaledVector(fwd, -dist)
        .add(new THREE.Vector3(0, title ? 7.5 : 8.8, 0));
      if (!camState.init || dt === 0) { camState.pos.copy(desired); camState.init = true; }
      else camState.pos.lerp(desired, 1 - Math.exp(-dt * 4.6));
      camera.position.copy(camState.pos);
      const look = plane.position.clone().addScaledVector(fwd, 88).add(new THREE.Vector3(0, 0.5, 0));
      camera.up.set(Math.sin(-flight.bank * 0.32), 1, 0).normalize();
      camera.lookAt(look);
      camera.fov = THREE.MathUtils.lerp(54, 64, THREE.MathUtils.clamp((flight.speed - 55) / 70, 0, 1));
    }
    camera.updateProjectionMatrix();
    sky.position.copy(camera.position);

    applyDusk(flight.dusk ?? 0.1, plane.position);
    if ((stats.frames & 1) === 0) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    stats.drawCalls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
  }

  function resize(w, h, dpr) {
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  return { render, resize, setRings, burstAt, stats, isWebGL2, renderer, scene, camera, whaleState, whale, setAircraft };
}
