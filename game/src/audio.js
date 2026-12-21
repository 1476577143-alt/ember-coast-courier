// Sound, all synthesised: a puttering engine whose pitch follows throttle,
// a chime for rings, a thud for arrivals, a warning warble for the stall.
// Starts only after a user gesture, as browsers require.

export function createAudio() {
  let ctx = null, engineOsc = null, engineGain = null, windGain = null, windFilter = null, muted = false;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(filter).connect(engineGain).connect(ctx.destination);
    engineOsc.start();
    // Wind: looped filtered noise, gain follows airspeed.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const white = Math.random() * 2 - 1; last = (last + 0.02 * white) / 1.02; data[i] = last * 3.2; }
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 600; windFilter.Q.value = 0.6;
    windGain = ctx.createGain(); windGain.gain.value = 0;
    noise.connect(windFilter).connect(windGain).connect(ctx.destination);
    noise.start();
    return true;
  }

  function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null) {
    if (!ensure() || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  return {
    unlock() { ensure(); },
    toggleMute() { muted = !muted; if (engineGain) engineGain.gain.value = 0; if (windGain) windGain.gain.value = 0; return muted; },
    get muted() { return muted; },
    engine(throttle, speed, flying) {
      if (!ctx || muted) return;
      const t = ctx.currentTime;
      const target = flying ? 0.028 + throttle * 0.05 : 0;
      engineGain.gain.setTargetAtTime(target, t, 0.12);
      engineOsc.frequency.setTargetAtTime(52 + throttle * 74 + speed * 0.22, t, 0.1);
      if (windGain) {
        windGain.gain.setTargetAtTime(flying ? Math.min(0.09, Math.max(0, (speed - 45)) * 0.0011) : 0, t, 0.25);
        windFilter.frequency.setTargetAtTime(420 + speed * 6, t, 0.25);
      }
    },
    ring(combo = 1) {
      const base = 740 * Math.pow(1.059, Math.min(8, combo - 1) * 2);
      tone(base, 0.32, 'sine', 0.13); tone(base * 1.5, 0.46, 'sine', 0.09);
      tone(1568, 0.07, 'square', 0.018); // radio squelch tick
    },
    miss() { tone(330, 0.3, 'triangle', 0.1, 220); },
    goldenFlow() { [880, 1108, 1318, 1760].forEach((f, i) => setTimeout(() => tone(f, 0.5, 'sine', 0.11), i * 90)); },
    bump() { tone(96, 0.28, 'triangle', 0.22, 48); },
    landed() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.4, 'triangle', 0.12), i * 130)); },
    crashed() { tone(160, 0.9, 'sawtooth', 0.16, 40); },
    stall() { tone(1244, 0.16, 'square', 0.045); },
    fuelEmpty() { tone(392, 0.4, 'triangle', 0.12, 262); },
  };
}
