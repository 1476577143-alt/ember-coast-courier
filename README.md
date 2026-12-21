# Ember Coast Courier

**The last flight before nightfall.** Pick your airframe from a four-plane
hangar and thread glowing courier rings over a sunset coast — past the
lighthouse, the sea arch and the harbour — then bring her home to runway 36
before the light goes.

## The fleet (Q / E on the title screen)

| Airframe | Character |
| --- | --- |
| **EC-07 Courier** | Red-and-ivory high-wing mail plane, balanced all-rounder |
| **SAR-3 Osprey** | Rescue helicopter — hovers, never stalls, tight yaw, winch and skids |
| **VX-9 Kestrel** | Twin-fin delta jet — fastest at 165 m/s, hungry, stalls high |
| **BP-2 Bumblebee** | Golden biplane — tightest turns, gentlest stall |

Each airframe flies differently (top speed, stall, turn, climb, fuel burn)
and is modelled procedurally in 3D. Press **G** after the last ring for
return-to-runway assist, **B** to head back to the hangar.

A true-3D browser flight game: Three.js WebGL renders the world (custom
ocean/sky shaders, procedural terrain, instanced pine forest and harbour town,
dynamic shadows, ACES tone mapping), while a Canvas 2D overlay draws the
aviation HUD. No network at runtime: Three.js (MIT) is vendored locally under
`game/vendor/`, models and sound are generated in code, and the terrain uses
the CC0 Poly Haven textures bundled in `game/assets/` (see below).

## Environment design

One unified setting ties the whole game together: a
**golden-hour coastal archipelago**. Warm low sun, amber haze and a
glittering sea surround a chain
of green, rocky islands with sandy shores and pine forest; lighthouses, the
sea arch, the lit bridge and Gull Harbor all sit inside that same sunset
palette, and as a sortie runs the light melts from golden hour through last
light into blue hour — the sun sinks, stars come out and harbour lights take
over. Terrain, ocean, sky, landmarks, plane and HUD all share this single
art direction, so every camera angle reads as the same place at the same
magic hour.

## Play

Open `game/index.html` through any static server (ES modules need http), e.g.

    python3 -m http.server -d game 8000   # then visit localhost:8000

## Sorties

1. **Ember Ring Run** — five rings over the bay, then land.
2. **Harbor Dash** — six low gates in gusty wind on a tighter tank.
3. **Last Light Landing** — four high rings on half fuel; spend altitude like money.

Thread rings dead-centre for PERFECT grades (GREAT / GOOD / MISSED all
counted — a miss kills your combo but the ring stays live for a second pass),
build combos, and trigger **Golden Flow** (double score, golden frame glow,
wingtip trails) with three perfect rings in a row. The light itself is a
timer: golden hour melts through last light into blue hour while you fly, the
sun sinks, stars come out and harbour lights take over. Landing quality,
remaining fuel, hull and time all feed the final score; best scores and six
achievements persist in localStorage. Press **F** on the title screen for free
flight, and **S** on the debrief to save your flight postcard.

## Controls

| Key | Action |
| --- | --- |
| W / S | throttle up / down |
| A / D or arrow keys | bank and pitch (mouse steers too) |
| C | chase / cockpit camera |
| P | pause |
| R | restart sortie |
| M | mute |
| Q / E | choose aircraft (title screen) |
| G | return-to-runway assist (after last ring) |
| B | back to hangar |
| F | free flight (title screen) |
| S | save postcard (debrief) |

Touch: drag to steer, hold the bottom corners for throttle.

## What's inside

- Seeded procedural coast in real 3D: island terrain textured with the CC0
  Poly Haven grass / rock / sand / forest maps in `game/assets/`, blended by
  height and slope over vertex-coloured cliffs and beaches, shader ocean with
  fresnel, broken golden glitter path and shore foam, gradient sky shader
  with sun disc and dusk stars.
- Landmarks: three red-and-white lighthouses with rotating beams, Needle Arch
  sea arch, lit sunset bridge, Gull Harbor pier with crane and containers,
  harbour towns with lit windows, sailboats with wakes, wind turbines, gulls,
  layered far ridges in aerial perspective.
- Hero mail plane EC-07, modelled procedurally: lathe fuselage, airfoil wing
  with red tips and deflecting ailerons, struts, spatted gear, spinning prop,
  glass canopy with pilot, EC-07 / AIR MAIL plates, postmark tail, red/green
  nav lights and a strobing tail light.
- Lit 3D cockpit: six live gauges with moving needles, yoke, throttle lever,
  lucky charm that sways with the bank.
- Full aviation HUD: speed/altitude tapes, heading compass, artificial
  horizon, flight-path marker, circular coast radar, fuel/hull/throttle,
  golden-hour clock and wind readout.
- Flight model with stall, gusts, fuel burn, hull damage, graded landings;
  smoothed chase camera with speed-sensitive FOV.
- Synthesised engine, airspeed wind noise, combo-pitched ring chimes,
  Golden Flow arpeggio, radio ticks and stall warning (Web Audio, no files).

## Architecture

Simulation and rendering are decoupled: `config.js` (data), `world.js`
(terrain/course), `flight.js` (physics, rings, landing), `input.js`,
`audio.js`, `hud.js` / `screens.js` (Canvas 2D overlay) are renderer-agnostic;
`scene3d.js` is the Three.js world renderer and `main.js` is the glue.
If WebGL is unavailable the page says so instead of showing a black screen.

## Build / hand-in

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

copies `game/` and `screenshots/` and writes `dossier.json` via the vendored
make.fun library in `vendor/` (unchanged). Screenshots are real renders from
the game's deterministic `?shot=cover|cockpit|title|landing` frames.

## Assets & licensing

- **Original work:** all game code, art direction, models, shaders, HUD and
  synthesised audio are original to this project.
- **Terrain textures (CC0):** `game/assets/grass.jpg`, `rock.jpg`, `sand.jpg`
  and `forest.jpg` are Poly Haven textures released under CC0 (public domain;
  commercial use and redistribution allowed, no attribution required). Source
  assets, URLs and processing details are listed in
  `game/assets/ASSETS-CC0.txt`.
- **Three.js (MIT):** vendored locally under `game/vendor/`; see
  `game/vendor/THREE-LICENSE.txt`.

This project is MIT licensed (see `LICENSE`).


## Fleet Edition (Q / E in hangar)
Four airframes, one coast: **EC-07 Courier** balanced mail plane;
**SAR-3 Osprey** rescue helicopter (hover, no stall, rotor + hoist);
**VX-9 Kestrel** twin-fin jet (fastest, afterburners, high stall);
**BP-2 Bumblebee** agile biplane (tightest turns, gentle stall).
Selection persists in localStorage. Press **G** after the final ring for
return assist to runway 36; **B** returns to the hangar. Golden Flow,
graded rings, dusk timer, achievements and postcard remain.

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/1476577143-alt/ember-coast-courier/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/1476577143-alt/ember-coast-courier/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

Entered in [Make the best flight game](https://make.fun/bounty/best-flight-game-20261220-1200) on make.fun.
