// Ember Coast Courier — tuning constants and the three courier sorties.
// One clear job: data. Physics reads it, rendering reads it, nothing mutates it.

export const WORLD = {
  seaLevel: 0,
  ceiling: 420,          // metres; the little engine gives up above this
  runway: { x: 0, z: 0, length: 520, width: 34, heading: 0 },
  gravityPull: 9.8,
};

export const PLANE = {
  maxSpeed: 118,         // m/s at full throttle, level
  stallSpeed: 34,        // below this the wing stops holding you
  cruiseSpeed: 72,
  maxBank: 1.05,         // radians of roll the pilot may command
  maxPitch: 0.52,
  turnRate: 0.62,        // rad/s at full bank and cruise speed
  climbRate: 26,         // m/s at full pitch and cruise speed
  fuelCapacity: 100,
  hullCapacity: 100,
};

// Each sortie is a ring course over the same coast, then a runway landing.
// Rings are [x, altitude, z, radius]; the last leg always ends at the strip.
export const MISSIONS = [
  {
    id: 'ring-run',
    name: 'Sortie 1 · Ember Ring Run',
    brief: 'Thread five courier rings over the bay and bring her home before the light goes.',
    goal: '5 rings, then land on runway 36',
    fuel: 100,
    wind: 0.0,
    rings: [
      [260, 118, 1080, 44],
      [260, 150, 1080, 44],
      [520, 110, 1420, 42],
      [300, 170, 1820, 42],
      [-80, 140, 2050, 44],
    ],
    parSeconds: 150,
  },
  {
    id: 'harbor-dash',
    name: 'Sortie 2 · Harbor Dash',
    brief: 'Low gates between the harbour islands. Gusts off the water, tight turns, no dawdling.',
    goal: '6 low rings in gusty wind, then land',
    fuel: 82,
    wind: 0.55,
    rings: [
      [-240, 70, 560, 38],
      [-560, 60, 980, 36],
      [-420, 95, 1400, 36],
      [60, 65, 1620, 34],
      [480, 80, 1320, 36],
      [420, 120, 760, 38],
    ],
    parSeconds: 140,
  },
  {
    id: 'dusk-landing',
    name: 'Sortie 3 · Last Light Landing',
    brief: 'High rings in fading light with half a tank. Spend altitude like money, land gentle.',
    goal: '4 high rings on half fuel, gentle landing',
    fuel: 52,
    wind: 0.25,
    rings: [
      [180, 260, 700, 48],
      [640, 300, 1250, 46],
      [120, 240, 1750, 46],
      [-380, 190, 1300, 44],
    ],
    parSeconds: 135,
  },
];

export const FLEET = [
  { id:'EC-07', name:'Courier', type:'High-wing mail plane', trait:'Balanced all-rounder', accent:'#ff9576', maxSpeed:118, stallSpeed:34, turnRate:0.62, climbRate:26, burn:1.0, heli:false },
  { id:'SAR-3', name:'Osprey', type:'Rescue helicopter', trait:'Hover, no stall, tight yaw', accent:'#66efda', maxSpeed:82, stallSpeed:0, turnRate:0.95, climbRate:24, burn:0.66, heli:true },
  { id:'VX-9', name:'Kestrel', type:'Twin-fin jet', trait:'Fastest, hungry, high stall', accent:'#79dfff', maxSpeed:165, stallSpeed:46, turnRate:0.72, climbRate:34, burn:1.18, heli:false },
  { id:'BP-2', name:'Bumblebee', type:'Agile biplane', trait:'Tightest turns, gentle stall', accent:'#ffcb46', maxSpeed:100, stallSpeed:27, turnRate:0.92, climbRate:30, burn:0.81, heli:false },
];

export const KEYS_HELP = [
  ['Q / E', 'choose aircraft (title)'],
  ['W / S', 'throttle up / down'],
  ['A / D', 'bank left / right'],
  ['Arrow keys', 'nose down / up (mouse steers too)'],
  ['C', 'chase / cockpit camera'],
  ['P', 'pause'],
  ['R', 'restart sortie'],
  ['M', 'mute engine'],
  ['F', 'free flight (title screen)'],
  ['S', 'save postcard (debrief)'],
];
