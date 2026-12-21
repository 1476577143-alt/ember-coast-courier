// Heads-up display: speed and altitude tapes, heading compass, artificial
// horizon, objective card, fuel and hull bars, and a little coast minimap.
// Everything a pilot needs, readable at a glance over a bright sunset.

import { headingDegrees, compassPoint } from './flight.js';
import { terrainHeight } from './world.js';

const INK = 'rgba(255,243,220,0.95)';
const DIM = 'rgba(255,243,220,0.62)';
const PANEL = 'rgba(18,12,28,0.40)';
const GOLD = '#ffc46b';

export function drawHud(ctx, w, h, flight, mission, rings, cameraMode) {
  const deg = headingDegrees(flight);
  drawCompass(ctx, w, deg);
  // In cockpit view the 3D panel carries speed/altitude/attitude, so the
  // 2D tapes and horizon ball step aside instead of duplicating them.
  if (cameraMode !== 'cockpit') {
    drawTape(ctx, Math.max(46, w * 0.055), h * 0.5, flight.speed * 1.944, 'KT', 20);
    drawTape(ctx, Math.min(w - 46, w * 0.945), h * 0.5, flight.y * 3.281, 'FT', 100);
    drawHorizon(ctx, w / 2, h * 0.235, flight);
  }
  drawObjective(ctx, w, h, flight, mission, rings);
  if (w >= 720) drawClockChip(ctx, w, flight, mission);
  drawFlightPathMarker(ctx, w, h, flight);
  if (cameraMode !== 'cockpit') {
    drawBars(ctx, w, h, flight);
    if (w >= 560) drawMinimap(ctx, w, h, flight, rings);
  }
  if (flight.stalled && !flight.landed && !flight.crashed) {
    banner(ctx, w, h * 0.20, 'STALL — nose down, add throttle', '#ff6a5e');
  } else if (flight.fuel <= 0 && !flight.landed && !flight.crashed) {
    banner(ctx, w, h * 0.20, 'ENGINE OUT — glide to runway 36', GOLD);
  } else if (flight.goldenFlow > 0 && flight.time >= flight.messageUntil) {
    banner(ctx, w, h * 0.20, `GOLDEN FLOW ×2 · ${Math.ceil(flight.goldenFlow)}s`, '#ffd98f');
  } else if (flight.message && flight.time < flight.messageUntil) {
    banner(ctx, w, h * 0.20, flight.message, GOLD);
  }
}

function panel(ctx, x, y, w, h, r = 12) {
  ctx.fillStyle = PANEL;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,196,107,0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawCompass(ctx, w, deg) {
  const cw = Math.min(460, w < 720 ? w * 0.72 : w * 0.44), x = w / 2 - cw / 2, y = w < 720 ? 132 : 16;
  panel(ctx, x, y, cw, 44);
  ctx.save();
  ctx.beginPath(); ctx.rect(x + 6, y + 4, cw - 12, 36); ctx.clip();
  ctx.textAlign = 'center';
  for (let d = -60; d <= 60; d += 10) {
    const heading = Math.round((((deg + d) % 360) + 360) % 360 / 10) * 10 % 360;
    const px = w / 2 + d * (cw / 130);
    const cardinal = heading % 90 === 0;
    ctx.fillStyle = cardinal ? GOLD : DIM;
    ctx.font = cardinal ? '700 17px system-ui, sans-serif' : '600 12px system-ui, sans-serif';
    const label = cardinal ? compassPoint(heading) : String(heading / 10).padStart(2, '0');
    ctx.fillText(label, px, y + 29);
    ctx.fillRect(px - 0.75, y + 34, 1.5, 6);
  }
  ctx.restore();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 7, y + 2); ctx.lineTo(w / 2 + 7, y + 2); ctx.lineTo(w / 2, y + 12);
  ctx.closePath(); ctx.fill();
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = INK;
  ctx.fillText(`${String(Math.round(deg)).padStart(3, '0')}° ${compassPoint(deg)}`, x + cw + 12, y + 29);
}

function drawTape(ctx, cx, cy, value, unit, step) {
  const tw = 76, th = 250, x = cx - tw / 2, y = cy - th / 2;
  panel(ctx, x, y, tw, th);
  ctx.save();
  ctx.beginPath(); ctx.rect(x + 3, y + 3, tw - 6, th - 6); ctx.clip();
  ctx.textAlign = 'center';
  const base = Math.round(value / step) * step;
  for (let v = base - step * 5; v <= base + step * 5; v += step) {
    if (v < 0) continue;
    const py = cy - (v - value) * (th / (step * 7));
    ctx.fillStyle = DIM;
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(String(v), cx, py + 4);
    ctx.fillRect(x + 8, py, 12, 1.6);
    ctx.fillRect(x + tw - 20, py, 12, 1.6);
  }
  ctx.restore();
  // Current value lozenge in the middle.
  ctx.fillStyle = 'rgba(255,196,107,0.92)';
  ctx.beginPath(); ctx.roundRect(x + 6, cy - 17, tw - 12, 34, 8); ctx.fill();
  ctx.fillStyle = '#2a1a20';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(String(Math.round(value)), cx, cy + 7);
  ctx.fillStyle = DIM;
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillText(unit, cx, y + th + 18);
}

function drawHorizon(ctx, cx, cy, flight) {
  const r = 27;
  ctx.fillStyle = PANEL;
  ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,196,107,0.28)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-flight.bank);
  const pitchPx = flight.pitch * 90;
  ctx.fillStyle = 'rgba(70,130,170,0.85)';
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = 'rgba(150,92,52,0.9)';
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, pitchPx); ctx.lineTo(r * 1.6, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,196,107,0.8)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = GOLD; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 21, cy); ctx.lineTo(cx - 7, cy); ctx.lineTo(cx, cy + 5);
  ctx.lineTo(cx + 7, cy); ctx.lineTo(cx + 21, cy);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
}

function drawObjective(ctx, w, h, flight, mission, rings) {
  const x = 18, y = 18, pw = Math.min(330, w < 720 ? w * 0.62 : w * 0.34);
  panel(ctx, x, y, pw, 104);
  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD;
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText(mission.name.toUpperCase(), x + 16, y + 28);
  ctx.fillStyle = INK;
  ctx.font = '600 14px system-ui, sans-serif';
  const next = rings[flight.ringsTaken];
  let line;
  if (flight.landed) line = 'Delivered. The coast is yours.';
  else if (flight.crashed) line = 'Sortie lost — press R to refly.';
  else if (rings.length === 0) line = 'Free flight · explore the coast, land when ready';
  else if (next) {
    const dist = Math.round(Math.hypot(next.x - flight.x, next.z - flight.z));
    line = `Ring ${flight.ringsTaken + 1} of ${rings.length} · ${dist} m ahead`;
  } else {
    const dist = Math.round(Math.hypot(flight.x, flight.z + 180));
    line = `Land on runway 36 · ${dist} m to threshold`;
  }
  ctx.fillText(line, x + 16, y + 54);
  // Ring pips.
  rings.forEach((ring, i) => {
    const px = x + 24 + i * 30, py = y + 82;
    ctx.strokeStyle = ring.taken ? '#7fe8a8' : i === flight.ringsTaken ? GOLD : 'rgba(255,243,220,0.4)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.stroke();
    if (ring.taken) {
      ctx.fillStyle = '#7fe8a8';
      ctx.beginPath(); ctx.arc(px, py, 3.4, 0, Math.PI * 2); ctx.fill();
    }
  });
  ctx.fillStyle = DIM;
  ctx.font = '600 13px system-ui, sans-serif';
  const mm = String(Math.floor(flight.time / 60)).padStart(2, '0');
  const ss = String(Math.floor(flight.time % 60)).padStart(2, '0');
  ctx.fillText(`${mm}:${ss}   SCORE ${flight.score}`, x + Math.max(168, pw - 150), y + 86);
}

function drawBars(ctx, w, h, flight) {
  const bw = 190, x = 18, y = h - 86;
  panel(ctx, x, y, bw + 32, 68);
  bar(ctx, x + 16, y + 16, bw, flight.fuel / 100, 'FUEL', flight.fuel < 18 ? '#ff6a5e' : GOLD);
  bar(ctx, x + 16, y + 42, bw, flight.hull / 100, 'HULL', flight.hull < 35 ? '#ff6a5e' : '#7fe8a8');
  // Throttle quadrant beside the bars.
  const tx = x + bw + 52, th = 68;
  panel(ctx, tx, y, 54, th);
  ctx.fillStyle = 'rgba(255,243,220,0.18)';
  ctx.fillRect(tx + 22, y + 10, 10, th - 26);
  ctx.fillStyle = GOLD;
  const knobY = y + 10 + (1 - flight.throttle) * (th - 26);
  ctx.beginPath(); ctx.roundRect(tx + 12, knobY - 6, 30, 12, 5); ctx.fill();
  ctx.fillStyle = DIM;
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('THR', tx + 27, y + th - 4);
}

function bar(ctx, x, y, w, frac, label, colour) {
  ctx.fillStyle = DIM;
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(label, x, y + 4);
  ctx.fillStyle = 'rgba(255,243,220,0.16)';
  ctx.beginPath(); ctx.roundRect(x + 42, y - 6, w - 42, 12, 6); ctx.fill();
  ctx.fillStyle = colour;
  ctx.beginPath(); ctx.roundRect(x + 42, y - 6, Math.max(4, (w - 42) * Math.max(0, frac)), 12, 6); ctx.fill();
}

function drawMinimap(ctx, w, h, flight, rings) {
  const size = Math.min(176, w * 0.17);
  const x = w - size - 18, y = h - size - 18;
  ctx.save();
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = 'rgba(10,22,34,0.62)';
  ctx.fillRect(x, y, size, size);
  const scale = size / 3600;
  const toMap = (wx, wz) => [x + size / 2 + wx * scale, y + size / 2 - (wz - 800) * scale];
  // Coast blobs, sampled coarsely from the same heightfield.
  for (let gx = -1600; gx <= 1600; gx += 50) {
    for (let gz = -800; gz <= 2400; gz += 50) {
      const th = terrainHeight(gx, gz);
      if (th <= 2) continue;
      const [mx, my] = toMap(gx, gz);
      ctx.fillStyle = th > 70 ? 'rgba(150,128,98,0.55)' : 'rgba(104,146,86,0.55)';
      const cell = 50 * scale + 1.6;
      ctx.fillRect(mx - cell / 2, my - cell / 2, cell, cell);
    }
  }
  // Landmark dots: lighthouse, arch, harbour, bridge.
  for (const [lx, lz] of [[-375, 920], [430, 1280], [-560, 1080], [0, 2150]]) {
    const [mx, my] = toMap(lx, lz);
    ctx.fillStyle = '#ffd98f';
    ctx.beginPath(); ctx.arc(mx, my, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  const [rx, ry] = toMap(0, 0);
  ctx.fillStyle = '#f4e3c2';
  ctx.fillRect(rx - 2, ry - 16, 4, 32);
  rings.forEach((ring, i) => {
    const [mx, my] = toMap(ring.x, ring.z);
    ctx.strokeStyle = ring.taken ? '#7fe8a8' : i === flight.ringsTaken ? GOLD : 'rgba(255,214,150,0.75)';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(mx, my, 6, 0, Math.PI * 2); ctx.stroke();
  });
  const [px, py] = toMap(flight.x, flight.z);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(flight.heading);
  ctx.fillStyle = '#fff3dc';
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,196,107,0.5)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,243,220,0.18)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size * 0.31, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = DIM;
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('EMBER COAST', x + size / 2, y + 16);
}

function drawClockChip(ctx, w, flight, mission) {
  const pw = 218, x = w - pw - 18, y = 18;
  panel(ctx, x, y, pw, 62);
  const mins = 18 * 60 + 34 + Math.floor(flight.time / 6);
  const clock = `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD; ctx.font = '800 15px system-ui, sans-serif';
  const phase = (flight.dusk || 0) > 0.72 ? 'BLUE HOUR' : (flight.dusk || 0) > 0.38 ? 'LAST LIGHT' : 'GOLDEN HOUR';
  ctx.fillText(`${clock} · ${phase}`, x + 16, y + 26);
  ctx.fillStyle = DIM; ctx.font = '600 13px system-ui, sans-serif';
  const wind = mission.wind > 0.4 ? 'WIND GUSTY W 14 KT' : mission.wind > 0.1 ? 'WIND W 8 KT' : 'WIND CALM';
  ctx.fillText(flight.goldenFlow > 0 ? 'GOLDEN FLOW ×2 SCORE' : wind, x + 16, y + 48);
}

function drawFlightPathMarker(ctx, w, h, flight) {
  const cx = w / 2 + Math.sin(flight.bank) * 26;
  const cy = h * 0.44 - flight.pitch * 120 + flight.verticalSpeed * 1.1;
  ctx.strokeStyle = 'rgba(127,232,200,0.9)'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(cx, cy, 11, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 24, cy); ctx.lineTo(cx - 13, cy);
  ctx.moveTo(cx + 13, cy); ctx.lineTo(cx + 24, cy);
  ctx.moveTo(cx, cy - 20); ctx.lineTo(cx, cy - 13);
  ctx.stroke();
  ctx.fillStyle = 'rgba(127,232,200,0.95)';
  ctx.beginPath(); ctx.arc(cx, cy, 2.4, 0, Math.PI * 2); ctx.fill();
}

function banner(ctx, w, y, text, colour) {
  ctx.font = '800 24px system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  panel(ctx, w / 2 - tw / 2 - 22, y - 30, tw + 44, 46, 23);
  ctx.fillStyle = colour;
  ctx.textAlign = 'center';
  ctx.fillText(text, w / 2, y + 2);
}
