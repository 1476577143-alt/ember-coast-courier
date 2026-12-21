// Pilot input: keyboard for throttle and surfaces, mouse as a gentle stick.
// Exposes one plain state object the flight model reads each frame.

export function createInput(canvas) {
  const keys = new Set();
  const state = {
    bank: 0, pitch: 0,
    throttleUp: false, throttleDown: false,
    mouseActive: false, mouseX: 0, mouseY: 0,
    pressed: new Set(), // edge-triggered keys, cleared by the main loop
  };

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    if (!keys.has(k)) state.pressed.add(k);
    keys.add(k);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    state.mouseX = ((e.clientX - r.left) / r.width) * 2 - 1;
    state.mouseY = ((e.clientY - r.top) / r.height) * 2 - 1;
    state.mouseActive = true;
  });
  canvas.addEventListener('pointerleave', () => { state.mouseActive = false; });
  // Touch: drag anywhere to steer; hold bottom corners for throttle.
  let touchId = null, touchStart = null;
  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width, ny = (e.clientY - r.top) / r.height;
    if (ny > 0.78 && nx < 0.22) { state.touchThrottle = 1; return; }
    if (ny > 0.78 && nx > 0.78) { state.touchThrottle = -1; return; }
    touchId = e.pointerId; touchStart = { x: e.clientX, y: e.clientY };
    state.mouseActive = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== touchId || !touchStart) return;
    state.mouseX = Math.max(-1, Math.min(1, (e.clientX - touchStart.x) / 140));
    state.mouseY = Math.max(-1, Math.min(1, (e.clientY - touchStart.y) / 140));
  });
  const endTouch = (e) => {
    if (e.pointerId === touchId) { touchId = null; touchStart = null; state.mouseX = 0; state.mouseY = 0; }
    state.touchThrottle = 0;
  };
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);

  state.poll = () => {
    let bank = 0, pitch = 0;
    if (keys.has('a') || keys.has('arrowleft')) bank -= 1;
    if (keys.has('d') || keys.has('arrowright')) bank += 1;
    if (keys.has('arrowup')) pitch -= 1;    // push stick: nose down
    if (keys.has('arrowdown')) pitch += 1;  // pull stick: nose up
    if (bank === 0 && state.mouseActive) bank = clampDead(state.mouseX * 1.15);
    if (pitch === 0 && state.mouseActive) pitch = clampDead(-state.mouseY * 0.9);
    state.bank = bank;
    state.pitch = pitch;
    state.throttleUp = keys.has('w') || keys.has('shift') || state.touchThrottle === 1;
    state.throttleDown = keys.has('s') || keys.has('control') || state.touchThrottle === -1;
    return state;
  };

  state.consume = (key) => {
    const had = state.pressed.has(key);
    state.pressed.delete(key);
    return had;
  };

  return state;
}

function clampDead(v) {
  if (Math.abs(v) < 0.09) return 0;
  return Math.max(-1, Math.min(1, v));
}
