// Ember Coast Courier — main loop and game state (Three.js WebGL world, Canvas 2D HUD).
// Title over the live coast, three sorties, chase or cockpit camera,
// debrief at the end. ?shot=cover|cockpit|title|landing renders one
// deterministic frame for the maker's screenshots.

import { MISSIONS, FLEET } from './config.js';
import { buildCourse } from './world.js';
import { newFlight, stepFlight, headingDegrees } from './flight.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createScene3D } from './scene3d.js';
import { drawHud } from './hud.js';
import { drawTitle, drawPause, drawDebrief } from './screens.js';

const canvas = document.getElementById('game');
const glCanvas = document.getElementById('gl');
const status = document.getElementById('status');
const ctx = canvas.getContext('2d');
const input = createInput(canvas);
const audio = createAudio();
let scene3d = null;
try {
  scene3d = createScene3D(glCanvas);
} catch (err) {
  // WebGL unavailable: keep the page honest instead of a black screen.
  status.textContent = 'WebGL is unavailable in this browser, so the 3D coast cannot start.';
  console.error(err);
}
window.__ember = { get scene3d() { return scene3d; }, get game() { return typeof game !== 'undefined' ? game : null; } };

let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  if (scene3d) scene3d.resize(W, H, dpr);
}
window.addEventListener('resize', resize);
resize();

const best = JSON.parse(localStorage.getItem('ember-coast-best') || '{}');
const achievements = JSON.parse(localStorage.getItem('ember-coast-achievements') || '{}');
const ACHIEVEMENTS = [
  ['arch', 'Threaded the Needle Arch'],
  ['bridge', 'Under the Sunset Bridge'],
  ['perfect10', 'Ten perfect rings (career)'],
  ['feather', 'A feather landing'],
  ['landmarks', 'Visited every landmark'],
  ['golden', 'Entered Golden Flow'],
];
const LANDMARKS = [[-375, 920], [430, 1280], [-560, 1080], [0, 2150], [0, 0]];
let visited = new Set();
function unlock(id) {
  if (achievements[id]) return;
  achievements[id] = true;
  localStorage.setItem('ember-coast-achievements', JSON.stringify(achievements));
  popups.push({ text: `★ ${ACHIEVEMENTS.find(([k]) => k === id)[1]}`, y: H * 0.26, life: 2.6 });
}
function checkAchievements(f) {
  const near = (x, z, r) => Math.hypot(f.x - x, f.z - z) < r;
  if (near(430, 1280, 130) && f.y < 165) unlock('arch');
  if (near(0, 2150, 90) && f.y < 46) unlock('bridge');
  LANDMARKS.forEach(([x, z], i) => { if (near(x, z, 420)) visited.add(i); });
  if (visited.size >= LANDMARKS.length) unlock('landmarks');
  const careerPerfect = (achievements.perfectCareer || 0);
  if (careerPerfect >= 10) unlock('perfect10');
}
if (scene3d) scene3d.setRings(buildCourse(MISSIONS[0]));
const game = {
  screen: 'title',           // title | flying | paused | debrief
  selected: 0,
  aircraft: Math.min(3, Math.max(0, Number(localStorage.getItem('ember-fleet') || 0))),
  mission: MISSIONS[0],
  rings: buildCourse(MISSIONS[0]),
  flight: newFlight(MISSIONS[0], Math.min(3, Math.max(0, Number(localStorage.getItem('ember-fleet') || 0)))),
  camera: 'chase',
  t: 0,
  stallBeepAt: 0,
  isBest: false,
  freeFlight: false,
};
// Smoothed camera state: the lens lags the airframe a beat, like a real mount.
const camSmooth = { heading: 0, bank: 0, pitch: 0, x: 0, y: 0, z: 0, init: false };
function smoothedFlight(flight, dt) {
  if (!camSmooth.init || dt === 0) {
    Object.assign(camSmooth, { heading: flight.heading, bank: flight.bank, pitch: flight.pitch, x: flight.x, y: flight.y, z: flight.z, init: true });
  } else {
    const k = 1 - Math.exp(-dt * 5.2), kp = 1 - Math.exp(-dt * 7.5);
    let dh = flight.heading - camSmooth.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    camSmooth.heading += dh * k;
    camSmooth.bank += (flight.bank - camSmooth.bank) * k;
    camSmooth.pitch += (flight.pitch - camSmooth.pitch) * k;
    camSmooth.x += (flight.x - camSmooth.x) * kp;
    camSmooth.y += (flight.y - camSmooth.y) * kp;
    camSmooth.z += (flight.z - camSmooth.z) * kp;
  }
  return { ...flight, heading: camSmooth.heading, bank: camSmooth.bank * 0.92, pitch: camSmooth.pitch, x: camSmooth.x, y: camSmooth.y, z: camSmooth.z };
}

// A slow cinematic orbit behind the title screen.
function titleFlight(t) {
  // Slow cruise down the Golden Gate line: lighthouse left, arch and ring
  // ahead, sunset sea right — the menu never hides the aeroplane.
  const f = newFlight(game.mission, game.aircraft);
  const ph = (t * 0.011) % 1;
  f.x = -60 + ph * 260 + Math.sin(t * 0.07) * 24;
  f.z = 180 + ph * 620;
  f.y = 122 + Math.sin(t * 0.09) * 14;
  f.heading = 0.30 + Math.sin(t * 0.05) * 0.08;
  f.bank = 0.26;
  f.pitch = 0.02;
  f.throttle = 0.72;
  f.dusk = 0.14;
  return f;
}

function startSortie(index, free = false) {
  game.selected = index;
  game.freeFlight = free;
  game.mission = free
    ? { ...MISSIONS[0], id: 'free-flight', name: 'Free Flight · Ember Coast', goal: 'Explore the coast, land when ready', fuel: 100, wind: 0.15 }
    : MISSIONS[index];
  game.rings = free ? [] : buildCourse(game.mission);
  if (scene3d) scene3d.setRings(game.rings);
  game.flight = newFlight(game.mission, game.aircraft);
  if (scene3d && scene3d.setAircraft) scene3d.setAircraft(game.aircraft);
  game.screen = 'flying';
  game.isBest = false;
  visited = new Set();
  camSmooth.init = false;
  audio.unlock();
  status.textContent = `${game.mission.name}. ${game.mission.goal}.`;
}

function finishSortie() {
  game.screen = 'debrief';
  const id = game.mission.id;
  if (game.flight.landed && game.flight.landingQuality === 'Feather landing') unlock('feather');
  if (game.flight.landed && !game.freeFlight && (!best[id] || game.flight.score > best[id])) {
    best[id] = game.flight.score;
    game.isBest = true;
    localStorage.setItem('ember-coast-best', JSON.stringify(best));
  }
  status.textContent = game.flight.landed
    ? `Landed. Score ${game.flight.score}.`
    : `Crashed. ${game.flight.crashReason}`;
}

function handleKeys() {
  if (game.screen === 'title') {
    for (let i = 0; i < MISSIONS.length; i++) {
      if (input.consume(String(i + 1))) { game.selected = i; audio.unlock(); }
    }
    if (input.consume('q')) { game.aircraft = (game.aircraft + FLEET.length - 1) % FLEET.length; localStorage.setItem('ember-fleet', String(game.aircraft)); if (scene3d && scene3d.setAircraft) scene3d.setAircraft(game.aircraft); audio.unlock(); }
    if (input.consume('e')) { game.aircraft = (game.aircraft + 1) % FLEET.length; localStorage.setItem('ember-fleet', String(game.aircraft)); if (scene3d && scene3d.setAircraft) scene3d.setAircraft(game.aircraft); audio.unlock(); }
    if (input.consume('b')) { game.screen = 'title'; }
    if (input.consume('f')) startSortie(game.selected, true);
    if (input.consume('enter') || input.consume(' ')) startSortie(game.selected);
  } else if (game.screen === 'flying') {
    if (input.consume('p') || input.consume('escape')) game.screen = 'paused';
    if (input.consume('c')) game.camera = game.camera === 'chase' ? 'cockpit' : 'chase';
    if (input.consume('r')) startSortie(game.selected);
    if (input.consume('m')) audio.toggleMute();
    if (input.consume('g')) { game.flight.assist = !game.flight.assist; game.flight.message = game.flight.assist ? 'Return assist ON — lining up runway 36' : 'Return assist OFF'; game.flight.messageUntil = game.flight.time + 3; }
  } else if (game.screen === 'paused') {
    if (input.consume('p') || input.consume('escape') || input.consume('enter')) game.screen = 'flying';
    if (input.consume('r')) startSortie(game.selected);
  } else if (game.screen === 'debrief') {
    if (input.consume('s')) savePostcard();
    if (input.consume('enter') || input.consume('r')) startSortie(game.selected, game.freeFlight);
    if (input.consume('escape')) game.screen = 'title';
  }
  input.pressed.clear();
}

function gaugesFor(f) {
  return [
    { label: 'KNOTS', value: String(Math.round(f.speed * 1.944)), frac: f.speed / 130, warn: f.stalled },
    { label: 'FEET', value: String(Math.round(f.y * 3.281)), frac: f.y / 440 },
    { label: 'HDG', value: String(Math.round(headingDegrees(f))).padStart(3, '0'), frac: headingDegrees(f) / 360 },
    { label: 'FUEL', value: `${Math.round(f.fuel)}%`, frac: f.fuel / 100, warn: f.fuel < 18 },
    { label: 'HULL', value: `${Math.round(f.hull)}%`, frac: f.hull / 100, warn: f.hull < 35 },
    { label: 'THR', value: `${Math.round(f.throttle * 100)}%`, frac: f.throttle },
  ];
}

function savePostcard() {
  // The debrief frame itself is the postcard: real render, stamp and all.
  const a = document.createElement('a');
  a.download = `ember-coast-postcard-${game.mission.id}.png`;
  const shot = document.createElement('canvas');
  shot.width = canvas.width; shot.height = canvas.height;
  const sctx = shot.getContext('2d');
  sctx.drawImage(glCanvas, 0, 0, shot.width, shot.height);
  sctx.drawImage(canvas, 0, 0);
  a.href = shot.toDataURL('image/png');
  a.click();
  status.textContent = 'Postcard saved.';
}

function render(flight, dt) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const view = game.screen === 'title' ? flight : smoothedFlight(flight, dt);
  if (scene3d) {
    scene3d.render(view, {
      t: game.t, dt: game.screen === 'paused' ? 0 : dt,
      cameraMode: game.camera, rings: game.rings, aircraft: game.aircraft,
      nextRing: flight.ringsTaken, title: game.screen === 'title',
    });
  } else {
    ctx.fillStyle = '#241432'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f4e9d2'; ctx.font = '700 22px system-ui,sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('WebGL unavailable — the 3D coast needs a WebGL-capable browser.', W / 2, H / 2);
  }
  if (game.screen === 'flying' || game.screen === 'paused' || game.screen === 'debrief') {
    drawHud(ctx, W, H, flight, game.mission, game.rings, game.camera);
  }
  if (game.screen === 'title') drawTitle(ctx, W, H, MISSIONS, game.selected, best, achievements, FLEET, game.aircraft);
  if (game.screen === 'paused') drawPause(ctx, W, H);
  if (game.screen === 'debrief') drawDebrief(ctx, W, H, flight, game.mission, game.isBest, achievements);
  drawFx(dt);
  drawVignette2d();
}
function drawVignette2d() {
  const g = ctx.createRadialGradient(W/2,H/2,Math.min(W,H)*0.42,W/2,H/2,Math.max(W,H)*0.78);
  g.addColorStop(0,'rgba(10,4,20,0)'); g.addColorStop(1,'rgba(10,4,20,0.34)');
  ctx.fillStyle = g; ctx.fillRect(0,0,W,H);
}
const particles=[]; const popups=[];
function burst(n,colour){for(let i=0;i<n;i++){const a=Math.random()*6.28,v=60+Math.random()*220;
 particles.push({x:W/2,y:H*0.44,vx:Math.cos(a)*v,vy:Math.sin(a)*v-40,life:1,colour,r:2+Math.random()*3});}}
function drawFx(dt){
 // Golden Flow: warm light wraps the frame edges.
 if (game.flight && game.flight.goldenFlow > 0 && game.screen === 'flying') {
  const g = ctx.createRadialGradient(W/2,H/2,Math.min(W,H)*0.34,W/2,H/2,Math.max(W,H)*0.72);
  g.addColorStop(0,'rgba(255,190,80,0)');
  g.addColorStop(1,`rgba(255,170,60,${0.20 + 0.08 * Math.sin(game.t * 6)})`);
  ctx.fillStyle = g; ctx.fillRect(0,0,W,H);
 }
 // Speed streaks at the frame edges when she is really moving.
 const spd = game.flight ? game.flight.speed : 0;
 if (game.screen === 'flying' && spd > 88) {
  ctx.strokeStyle = `rgba(255,240,220,${Math.min(0.34, (spd - 88) * 0.008)})`;
  ctx.lineWidth = 2; ctx.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    const side = i % 2 ? 1 : -1;
    const yy = ((i * 173 + game.t * 900) % H);
    const xx = side < 0 ? (i * 37) % (W * 0.16) : W - (i * 41) % (W * 0.16);
    ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx - side * 26, yy + 44); ctx.stroke();
  }
 }
 for(let i=particles.length-1;i>=0;i--){const q=particles[i];q.life-=dt*0.9;q.x+=q.vx*dt;q.y+=q.vy*dt;q.vy+=130*dt;
  if(q.life<=0){particles.splice(i,1);continue;}
  ctx.globalAlpha=Math.max(0,q.life);ctx.fillStyle=q.colour;ctx.beginPath();ctx.arc(q.x,q.y,q.r,0,6.29);ctx.fill();}
 ctx.globalAlpha=1;
 for(let i=popups.length-1;i>=0;i--){const q=popups[i];q.life-=dt;q.y-=44*dt;
  if(q.life<=0){popups.splice(i,1);continue;}
  ctx.globalAlpha=Math.min(1,q.life);ctx.font='800 34px system-ui,sans-serif';ctx.textAlign='center';
  ctx.fillStyle='#ffd98f';ctx.strokeStyle='rgba(40,16,8,0.8)';ctx.lineWidth=5;
  ctx.strokeText(q.text,W/2,q.y);ctx.fillText(q.text,W/2,q.y);}
 ctx.globalAlpha=1;
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  game.t += dt;
  handleKeys();

  let flight = game.flight;
  if (game.screen === 'title') {
    flight = titleFlight(game.t);
    audio.engine(0, 0, false);
  } else if (game.screen === 'flying') {
    const events = [];
    stepFlight(flight, input.poll(), game.mission, game.rings, dt, events);
    for (const event of events) {
      if (event === 'ring') {
        audio.ring(flight.combo); burst(46,'#ffd98f'); burst(20,'#ffe9bb'); if (scene3d) scene3d.burstAt(flight.x, flight.y, flight.z, 110);
        if (flight.lastGrade === 'PERFECT' || flight.lastGrade === 'GOLDEN FLOW') {
          achievements.perfectCareer = (achievements.perfectCareer || 0) + 1;
          localStorage.setItem('ember-coast-achievements', JSON.stringify(achievements));
        }
        popups.push({text:`${flight.lastGrade||'RING'} +${flight.lastPoints||0}${flight.combo>1?`  ×${flight.combo} COMBO`:''}`,y:H*0.34,life:1.7});
      }
      else if (event === 'miss') { audio.miss(); popups.push({text:'MISSED',y:H*0.34,life:1.4}); }
      else if (event === 'goldenFlow') { audio.goldenFlow(); unlock('golden'); burst(90,'#ffc46b'); if (scene3d) scene3d.burstAt(flight.x, flight.y, flight.z, 160); popups.push({text:'★ GOLDEN FLOW ×2',y:H*0.30,life:2.2}); }
      else if (event === 'bump') audio.bump();
      else if (event === 'landed') { audio.landed(); burst(70,'#ffe3a3'); finishSortie(); }
      else if (event === 'crashed') { audio.crashed(); finishSortie(); }
      else if (event === 'fuelEmpty') audio.fuelEmpty();
      else if (event === 'stall' && game.t - game.stallBeepAt > 0.55) {
        game.stallBeepAt = game.t;
        audio.stall();
      }
    }
    checkAchievements(flight);
    audio.engine(flight.throttle, flight.speed, !flight.landed && !flight.crashed);
  } else {
    audio.engine(0, 0, false);
  }

  render(flight, game.screen === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

// Deterministic frames for screenshots: same coast, same light, every time.
function shotMode(name) {
  game.t = 12.4;
  if (name === 'title') {
    game.screen = 'title';
    render(titleFlight(38), 0);
  } else if (name === 'cockpit') {
    startSortie(0);
    Object.assign(game.flight, { x: 118, y: 120, z: 360, heading: 0.10, bank: 0.10, pitch: 0.03, speed: 79, throttle: 0.74, ringsTaken: 0, score: 0, time: 41, dusk: 0.12 });
    game.camera = 'cockpit';
    render(game.flight, 0);
  } else if (name === 'landing') {
    startSortie(0);
    game.rings.forEach((r) => { r.taken = true; });
    Object.assign(game.flight, { x: 14, y: 96, z: -680, heading: -0.02, bank: -0.08, pitch: -0.05, speed: 54, throttle: 0.34, ringsTaken: game.rings.length, score: 2680, time: 150, fuel: 41, dusk: 0.62 });
    game.camera = 'chase';
    render(game.flight, 0);
  } else if (name === 'debrief') {
    startSortie(0);
    game.rings.forEach((r) => { r.taken = true; });
    Object.assign(game.flight, { landed: true, landingQuality: 'Feather landing', ringsTaken: 5, score: 4210, time: 132, fuel: 38, hull: 96, perfectCount: 3, distance: 9840, maxSpeed: 96, dusk: 0.55, breakdown: { fuelBonus: 342, hullBonus: 576, timeBonus: 126 } });
    game.screen = 'debrief'; game.isBest = true;
    render(game.flight, 0);
  } else if (name === 'arch') {
    startSortie(0);
    game.rings[0].taken = true;
    Object.assign(game.flight, { x: 150, y: 138, z: 760, heading: 0.34, bank: 0.30, pitch: 0.02, speed: 86, throttle: 0.8, ringsTaken: 1, score: 640, time: 52, dusk: 0.16 });
    game.camera = 'chase';
    render(game.flight, 0);
  } else if (name === 'whale') {
    startSortie(0);
    game.rings[0].taken = true; game.rings[1].taken = true;
    Object.assign(game.flight, { x: 10, y: 108, z: 540, heading: 0.38, bank: 0.32, pitch: 0.01, speed: 88, throttle: 0.82, ringsTaken: 2, score: 1420, time: 74, dusk: 0.2 });
    game.camera = 'chase';
    game.t = 15.2;
    render(game.flight, 0);
    if (scene3d) scene3d.whaleState.t0 = game.t - 3.4;
    render(game.flight, 0.016);
  } else if (name === 'touchdown') {
    startSortie(0);
    game.rings.forEach((r) => { r.taken = true; });
    Object.assign(game.flight, { x: 3, y: 26, z: -330, heading: 0.01, bank: -0.05, pitch: -0.04, speed: 47, throttle: 0.22, ringsTaken: game.rings.length, score: 2680, time: 168, fuel: 36, dusk: 0.66 });
    game.camera = 'chase';
    render(game.flight, 0);
  } else { // cover: chase view, gold ring ahead over the bay
    startSortie(0);
    Object.assign(game.flight, { x: 118, y: 116, z: 360, heading: 0.10, bank: 0.30, pitch: 0.03, speed: 84, throttle: 0.78, ringsTaken: 0, score: 0, time: 26, dusk: 0.10 });
    game.camera = 'chase';
    render(game.flight, 0);
  }
}

const shotParams = new URLSearchParams(location.search);
const shot = shotParams.get('shot');
if (shotParams.get('aircraft') !== null) { game.aircraft = Math.min(3, Math.max(0, Number(shotParams.get('aircraft')) || 0)); if (scene3d && scene3d.setAircraft) scene3d.setAircraft(game.aircraft); }
if (shot) {
  // Wait one tick so fonts and layout settle before the single frame.
  setTimeout(() => shotMode(shot), 900); // let CC0 textures + fonts settle for the deterministic frame
} else {
  requestAnimationFrame(frame);
}
