// Flight model: throttle, bank, pitch, stall, fuel, hull, rings, landing.
// Arcade-honest: speed is earned with throttle and altitude, turns cost speed,
// and the ground is unforgiving about arrival rate.

import { PLANE, WORLD, FLEET } from './config.js';
import { terrainHeight, isOverRunway } from './world.js';

export function newFlight(mission, aircraftIndex = 0) {
  const ac = FLEET[aircraftIndex] || FLEET[0];
  return {
    x: 0, y: 64, z: -560,          // on final approach south of the strip, airborne start
    heading: 0,                     // radians, 0 = north (+z), clockwise
    bank: 0, pitch: 0,
    speed: Math.min(PLANE.cruiseSpeed, ac.maxSpeed * 0.62),
    aircraftIndex, aircraft: ac,
    throttle: 0.62,
    verticalSpeed: 0,
    fuel: mission.fuel,
    hull: PLANE.hullCapacity,
    time: 0,
    ringsTaken: 0,
    stalled: false,
    landed: false,
    crashed: false,
    crashReason: '',
    landingQuality: '',
    score: 0,
    message: '',
    messageUntil: 0,
    gustPhase: Math.random() * Math.PI * 2,
    combo: 0, perfectStreak: 0, lastGrade: '', lastPoints: 0, goldenFlow: 0,
    dusk: mission.id === 'dusk-landing' ? 0.42 : 0.06,
    maxSpeed: 0, distance: 0, perfectCount: 0, prevAlong: null, prevRing: -1,
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function stepFlight(f, input, mission, rings, dt, events) {
  if (f.landed || f.crashed) return;
  f.time += dt;
  if (f.goldenFlow > 0) f.goldenFlow = Math.max(0, f.goldenFlow - dt);
  // The light goes while you fly: golden hour melts into blue hour.
  const duskStart = mission.id === 'dusk-landing' ? 0.42 : 0.06;
  f.dusk = Math.min(1, duskStart + f.time / 300);
  f.maxSpeed = Math.max(f.maxSpeed, f.speed);
  f.distance += f.speed * dt;

  // --- controls ---------------------------------------------------------
  if (input.throttleUp) f.throttle = clamp(f.throttle + dt * 0.55, 0, 1);
  if (input.throttleDown) f.throttle = clamp(f.throttle - dt * 0.55, 0, 1);
  // Return assist (G): after final ring, steer toward runway 36 approach.
  if (f.assist && f.ringsTaken >= rings.length) {
    const desired = Math.atan2(0 - f.x, -700 - f.z);
    let dh = desired - f.heading; while (dh > Math.PI) dh -= Math.PI*2; while (dh < -Math.PI) dh += Math.PI*2;
    input = { ...input, bank: clamp(dh * 1.4, -1, 1), pitch: clamp((Math.max(38, Math.min(110, Math.hypot(f.x, f.z+700)*0.16)) - f.y) * 0.02, -0.7, 0.7) };
    if (Math.abs(input.bank) > 0.92 || input.throttleUp || input.throttleDown) { /* pilot input still respected via throttle */ }
  }
  const bankTarget = clamp(input.bank, -1, 1) * PLANE.maxBank;
  const pitchTarget = clamp(input.pitch, -1, 1) * PLANE.maxPitch;
  f.bank = lerp(f.bank, bankTarget, 1 - Math.exp(-dt * 3.4));
  f.pitch = lerp(f.pitch, pitchTarget, 1 - Math.exp(-dt * 2.8));

  // --- airspeed: engine pulls toward throttle speed, climbing bleeds it --
  const ac = f.aircraft || FLEET[0];
  const engineSpeed = (ac.heli ? 0 : 26) + f.throttle * (ac.maxSpeed - (ac.heli ? 0 : 26));
  const fuelFactor = f.fuel > 0 ? 1 : 0.22; // dead engine: glide only
  f.speed += (engineSpeed * fuelFactor - f.speed) * dt * 0.34;
  f.speed -= Math.sin(f.pitch) * 21 * dt;               // climb costs, dive pays
  f.speed -= Math.abs(Math.sin(f.bank)) * 7.5 * dt;     // hard turns drag
  f.speed = clamp(f.speed, ac.heli ? 0 : 12, ac.maxSpeed + 24);

  f.stalled = !ac.heli && f.speed < ac.stallSpeed;
  if (f.stalled) events.push('stall');

  // --- heading and climb --------------------------------------------------
  const turnAuthority = clamp(f.speed / PLANE.cruiseSpeed, 0.35, 1.25);
  f.heading += Math.sin(f.bank) * ac.turnRate * (ac.heli ? 1 : turnAuthority) * dt;
  const lift = f.stalled ? -15 : ac.heli ? Math.sin(f.pitch) * ac.climbRate + (f.throttle - 0.45) * 18 : Math.sin(f.pitch) * ac.climbRate * turnAuthority;
  f.verticalSpeed = lerp(f.verticalSpeed, lift, 1 - Math.exp(-dt * 2.2));

  // Gusts push the little plane sideways on windy sorties.
  f.gustPhase += dt * 0.9;
  const gust = Math.sin(f.gustPhase) * Math.sin(f.gustPhase * 0.37) * mission.wind * 9;

  const fx = Math.sin(f.heading), fz = Math.cos(f.heading);
  const rx = Math.cos(f.heading), rz = -Math.sin(f.heading);
  f.x += (fx * f.speed + rx * gust) * dt;
  f.z += (fz * f.speed + rz * gust) * dt;
  f.y += f.verticalSpeed * dt;
  if (f.y > WORLD.ceiling) { f.y = WORLD.ceiling; f.verticalSpeed = Math.min(0, f.verticalSpeed); }

  // --- fuel ---------------------------------------------------------------
  if (f.fuel > 0) {
    f.fuel = Math.max(0, f.fuel - dt * (0.32 + f.throttle * 0.85) * ac.burn);
    if (f.fuel === 0) { f.message = 'Tank dry — glide her home'; f.messageUntil = f.time + 4; events.push('fuelEmpty'); }
  }

  // --- rings: crossing the ring plane inside its radius counts ------------
  const next = rings[f.ringsTaken];
  if (next && !next.taken) {
    const dx = f.x - next.x, dy = f.y - next.y, dz = f.z - next.z;
    const along = dx * next.nx + dz * next.nz;
    const lateral = Math.hypot(dx - next.nx * along, dy, dz - next.nz * along);
    if (f.prevRing !== next.index) { f.prevRing = next.index; f.prevAlong = along; }
    const crossed = f.prevAlong !== null && Math.sign(f.prevAlong) !== Math.sign(along) && Math.abs(along) < 60;
    f.prevAlong = along;
    if (crossed && lateral >= next.r && Math.abs(along) < f.speed * dt + 6) {
      // Threaded the plane but missed the hoop: combo dies, ring stays live
      // for a second pass — the courier can circle back.
      f.combo = 0; f.perfectStreak = 0; f.lastGrade = 'MISSED';
      f.message = 'MISSED — circle back for the ring';
      f.messageUntil = f.time + 2.6;
      events.push('miss');
    } else if (Math.abs(along) < f.speed * dt * 0.75 + 4 && lateral < next.r) {
      next.taken = true;
      f.ringsTaken += 1;
      const centred = 1 - lateral / next.r;
      const grade = centred > 0.72 ? 'PERFECT' : centred > 0.45 ? 'GREAT' : 'GOOD';
      f.perfectStreak = grade === 'PERFECT' ? f.perfectStreak + 1 : 0;
      if (grade === 'PERFECT') f.perfectCount += 1;
      if (f.perfectStreak >= 3) { f.goldenFlow = 12; f.perfectStreak = 0; events.push('goldenFlow'); }
      f.combo = grade === 'GOOD' ? 1 : Math.min(5, (f.combo || 0) + 1);
      const flowBonus = f.goldenFlow > 0 ? 2 : 1;
      const points = Math.round((300 + centred * 400) * (1 + (f.combo - 1) * 0.25) * flowBonus);
      f.lastGrade = f.goldenFlow > 0 && grade === 'PERFECT' ? 'GOLDEN FLOW' : grade;
      f.lastPoints = points;
      f.score += points;
      f.message = `${f.lastGrade}! +${points}`;
      f.messageUntil = f.time + 2.6;
      events.push('ring');
      if (f.ringsTaken >= rings.length) {
        f.message = 'All rings! Bring her home to runway 36';
        f.messageUntil = f.time + 4;
      }
    }
  }

  // --- ground contact: landing, ditching or crashing ---------------------
  const ground = Math.max(terrainHeight(f.x, f.z), WORLD.seaLevel);
  const clearance = f.y - ground;
  if (clearance <= 2.2) {
    const sink = -f.verticalSpeed;
    const onStrip = isOverRunway(f.x, f.z);
    const aligned = Math.abs(Math.sin(f.heading)) < 0.34;
    if (onStrip && aligned && f.ringsTaken >= rings.length && sink < 9 && f.speed < (ac.heli ? 42 : ac.maxSpeed * 0.78)) {
      f.landed = true;
      f.y = ground + 2.2;
      f.landingQuality = sink < 2.6 && f.speed < 58 ? 'Feather landing'
        : sink < 5.5 ? 'Firm arrival' : 'Heavy thump — she held together';
      const fuelBonus = Math.round(f.fuel * 9);
      const hullBonus = Math.round(f.hull * 6);
      const timeBonus = Math.max(0, Math.round((mission.parSeconds - f.time) * 7));
      f.score += 800 + fuelBonus + hullBonus + timeBonus;
      f.breakdown = { fuelBonus, hullBonus, timeBonus };
      events.push('landed');
    } else if (onStrip && f.ringsTaken < rings.length) {
      f.message = 'Rings first, courier — the strip will wait';
      f.messageUntil = f.time + 3;
      f.y = ground + 14; f.verticalSpeed = Math.abs(f.verticalSpeed) * 0.4 + 4;
      f.hull = Math.max(0, f.hull - 6);
      events.push('bump');
    } else {
      f.hull = Math.max(0, f.hull - (sink > 7 ? 46 : 22));
      if (sink > 13 || f.hull <= 0 || ground <= WORLD.seaLevel + 0.5) {
        f.crashed = true;
        f.crashReason = ground <= WORLD.seaLevel + 0.5
          ? 'Ditched in the bay. The parcels are swimming.'
          : sink > 13 ? 'Arrived far too fast, vertically.'
          : 'The airframe gave up on that arrival.';
        events.push('crashed');
      } else {
        f.y = ground + 12;
        f.verticalSpeed = 5;
        f.message = 'Scraped the ground — hull damaged';
        f.messageUntil = f.time + 3;
        events.push('bump');
      }
    }
  }
}

export function headingDegrees(f) {
  const deg = ((f.heading * 180) / Math.PI) % 360;
  return (deg + 360) % 360;
}

export function compassPoint(deg) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round(deg / 45) % 8];
}
