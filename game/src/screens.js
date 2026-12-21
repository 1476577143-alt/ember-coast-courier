// Menu screens drawn over the live coast: title and sortie select,
// pause card, and the debrief that closes every flight, landed or lost.

import { KEYS_HELP } from './config.js';

const INK = 'rgba(255,243,220,0.96)';
const DIM = 'rgba(255,243,220,0.68)';
const GOLD = '#ffc46b';

function shade(ctx, w, h, alpha = 0.42) {
  ctx.fillStyle = `rgba(16,9,26,${alpha})`;
  ctx.fillRect(0, 0, w, h);
}

function card(ctx, x, y, w, h) {
  ctx.fillStyle = 'rgba(22,14,34,0.78)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.fill();
  ctx.strokeStyle = 'rgba(255,196,107,0.45)';
  ctx.lineWidth = 1.6; ctx.stroke();
}

export function drawTitle(ctx, w, h, missions, selected, best, achievements = {}, fleet = [], aircraft = 0) {
  shade(ctx, w, h, 0.14);
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = '800 21px system-ui, sans-serif';
  ctx.fillText('T H E   L A S T   L I G H T   A I R   M A I L', w / 2, h * 0.13);
  ctx.fillStyle = INK;
  ctx.font = `900 ${Math.min(84, w * 0.075)}px Georgia, serif`;
  ctx.fillText('Ember Coast Courier', w / 2, h * 0.13 + 78);
  ctx.fillStyle = DIM;
  ctx.font = '600 19px system-ui, sans-serif';
  ctx.fillText('The last flight before nightfall. Thread the rings, mind the fuel, land her gentle.', w / 2, h * 0.13 + 118);

  const cardW = Math.min(330, w * 0.28), cardH = 118, gap = 18;
  const totalW = cardW * missions.length + gap * (missions.length - 1);
  missions.forEach((mission, i) => {
    const x = w / 2 - totalW / 2 + i * (cardW + gap);
    const y = h - cardH - 108;
    card(ctx, x, y, cardW, cardH);
    if (i === selected) {
      ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(x, y, cardW, cardH, 20); ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText(`PRESS ${i + 1}`, x + 24, y + 38);
    ctx.fillStyle = INK;
    ctx.font = '800 21px system-ui, sans-serif';
    wrapText(ctx, mission.name.replace(/^Sortie \d+ · /, ''), x + 24, y + 70, cardW - 48, 26);
    ctx.fillStyle = DIM;
    ctx.font = '500 15px system-ui, sans-serif';
    wrapText(ctx, mission.goal, x + 24, y + 96, cardW - 48, 20);
    ctx.fillStyle = INK;
    ctx.font = '700 14px system-ui, sans-serif';

    if (best[mission.id]) {
      ctx.fillStyle = '#7fe8a8';
      ctx.textAlign = 'right';
      ctx.fillText(`BEST ${best[mission.id]}`, x + cardW - 24, y + 38);
      ctx.textAlign = 'left';
    }
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.font = '700 19px system-ui, sans-serif';
  if (fleet.length) {
    const ac = fleet[aircraft];
    const pw = Math.min(620, w * 0.86), px = w/2 - pw/2, py = h*0.13 + 138;
    card(ctx, px, py, pw, 86);
    ctx.strokeStyle = ac.accent; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(px, py, pw, 86, 20); ctx.stroke();
    ctx.fillStyle = ac.accent; ctx.font = '900 15px system-ui,sans-serif';
    ctx.fillText('◀  Q    HANGAR    E  ▶', w/2, py + 26);
    ctx.fillStyle = INK; ctx.font = '900 28px Georgia,serif';
    ctx.fillText(`${ac.id} ${ac.name}`, w/2, py + 56);
    ctx.fillStyle = DIM; ctx.font = '600 15px system-ui,sans-serif';
    ctx.fillText(`${ac.type} · ${ac.trait} · ${fleet.map((a,i)=> i===aircraft?'●':'○').join(' ')}`, w/2, py + 78);
  }
  ctx.fillText('Press 1 · 2 · 3 sortie · Q/E aircraft · ENTER take off · F free flight', w / 2, h - 62);
  const unlocked = Object.keys(achievements).filter((k) => k !== 'perfectCareer').length;
  if (unlocked > 0) {
    ctx.fillStyle = GOLD; ctx.font = '800 15px system-ui, sans-serif';
    ctx.fillText(`★ ${unlocked} / 6 achievements earned`, w / 2, h - 34);
  }
  drawKeys(ctx, w / 2, h - 36);
}

function drawKeys(ctx, cx, y) {
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = DIM;
  ctx.textAlign = 'center';
  const half = Math.ceil(KEYS_HELP.length / 2);
  const line = (items) => items.map(([k, v]) => `${k} ${v}`).join('   ·   ');
  ctx.fillText(line(KEYS_HELP.slice(0, half)), cx, y);
  ctx.fillText(line(KEYS_HELP.slice(half)), cx, y + 24);
}

export function drawPause(ctx, w, h) {
  shade(ctx, w, h, 0.45);
  const cw = 440, ch = 250;
  card(ctx, w / 2 - cw / 2, h / 2 - ch / 2, cw, ch);
  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.font = '900 40px Georgia, serif';
  ctx.fillText('Holding pattern', w / 2, h / 2 - 58);
  ctx.fillStyle = DIM;
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText('P to resume · R to restart the sortie', w / 2, h / 2 - 18);
  ctx.fillText('C swaps chase and cockpit cameras', w / 2, h / 2 + 16);
  drawKeys(ctx, w / 2, h / 2 + 74);
}

export function drawDebrief(ctx, w, h, flight, mission, isBest, achievements = {}) {
  shade(ctx, w, h, 0.46);
  const cw = Math.min(560, w * 0.86), ch = Math.min(452, h * 0.92);
  const x = w / 2 - cw / 2, y = h / 2 - ch / 2;
  card(ctx, x, y, cw, ch);
  ctx.textAlign = 'center';
  ctx.fillStyle = flight.landed ? '#7fe8a8' : '#ff8a7a';
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText(mission.name.toUpperCase(), w / 2, y + 48);
  ctx.fillStyle = INK;
  ctx.font = '900 44px Georgia, serif';
  ctx.fillText(flight.landed ? 'Delivered at dusk' : 'Sortie lost', w / 2, y + 102);
  ctx.fillStyle = DIM;
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText(flight.landed ? flight.landingQuality : flight.crashReason, w / 2, y + 140);

  const mm = String(Math.floor(flight.time / 60)).padStart(2, '0');
  const ss = String(Math.floor(flight.time % 60)).padStart(2, '0');
  const rows = [
    ['Rings threaded', mission.rings.length ? `${flight.ringsTaken} / ${mission.rings.length}` : 'free flight'],
    ['Perfect rings', `${flight.perfectCount || 0}`],
    ['Distance flown', `${((flight.distance || 0) / 1000).toFixed(1)} km`],
    ['Fastest', `${Math.round((flight.maxSpeed || 0) * 1.944)} kt`],
    ['Time aloft', `${mm}:${ss}`],
    ['Fuel / hull', `${Math.round(flight.fuel)}% / ${Math.round(flight.hull)}%`],
  ];
  if (flight.breakdown) {
    rows.push(['Fuel bonus', `+${flight.breakdown.fuelBonus}`]);
    rows.push(['Hull bonus', `+${flight.breakdown.hullBonus}`]);
    rows.push(['Time bonus', `+${flight.breakdown.timeBonus}`]);
  }
  ctx.font = '600 17px system-ui, sans-serif';
  rows.forEach(([label, value], i) => {
    const ry = y + 172 + i * 22;
    ctx.textAlign = 'left'; ctx.fillStyle = DIM;
    ctx.fillText(label, x + 64, ry);
    ctx.textAlign = 'right'; ctx.fillStyle = INK;
    ctx.fillText(value, x + cw - 64, ry);
  });

  // Postcard stamp in the corner of the debrief.
  ctx.save();
  ctx.translate(x + cw - 74, y + 66); ctx.rotate(0.10);
  ctx.fillStyle = '#f4e3c2'; ctx.fillRect(-34, -42, 68, 84);
  ctx.fillStyle = '#c75146'; ctx.fillRect(-28, -36, 56, 52);
  ctx.fillStyle = '#ffd98a'; ctx.beginPath(); ctx.arc(12, -22, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#22365c'; ctx.fillRect(-28, 2, 56, 14);
  ctx.fillStyle = '#7a3a1e'; ctx.font = '900 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('EC-07', 0, 34);
  ctx.strokeStyle = 'rgba(122,58,30,0.65)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(6, -8, 24, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText(`SCORE ${flight.score}${isBest ? '  ·  NEW BEST' : ''}`, w / 2, y + ch - 62);
  ctx.fillStyle = DIM;
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillText('ENTER fly again · S save postcard · ESC back to sorties', w / 2, y + ch - 28);
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '', cy = y;
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      ctx.fillText(line, x, cy);
      line = word; cy += lineHeight;
    } else line = trial;
  }
  if (line) ctx.fillText(line, x, cy);
  return cy;
}
