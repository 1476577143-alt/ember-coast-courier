# Ember Coast Courier — make.fun submission notes (Three.js build)
Bounty: Make the best flight game (best-flight-game-20261220-1200), deadline 2026-12-21 20:00 CST.
True-3D upgrade of the Canvas 2D build (kept intact as fallback): Three.js
WebGL world (vendored locally, MIT — see `game/vendor/THREE-LICENSE.txt`),
custom ShaderMaterial ocean (fresnel, multi-direction waves, broken golden
glitter path, shore foam) and sky (gradient, sun disc/halo, dusk stars),
procedural terrain from the same heightfield the physics uses, instanced pine
forest / harbour town / rocks, lighthouses with rotating beams, sea arch, lit
bridge, harbour crane, sailboats, turbines, gulls, dynamic shadow maps, ACES
tone mapping.
Unified environment design: one golden-hour coastal archipelago — warm low
sun, amber haze and glittering sea around green, rocky, pine-forested islands
with sandy shores; terrain, ocean, sky, landmarks, plane and HUD share the
same sunset art direction, and the light melts from golden hour through last
light into blue hour as a sortie runs.
Assets & licensing: all game code and art direction (models, shaders, HUD,
synthesised audio) are original to this project. The only third-party art is
the terrain texturing: CC0 Poly Haven textures in `game/assets/`
(`grass.jpg`, `rock.jpg`, `sand.jpg`, `forest.jpg`), released under CC0
(public domain; commercial use and redistribution allowed, no attribution
required) — sources and processing in `game/assets/ASSETS-CC0.txt`. Three.js
is MIT licensed.
Hero plane EC-07 modelled procedurally (lathe fuselage, airfoil wing,
ailerons/rudder/elevator, canopy + pilot, EC-07 plates, nav lights);
3D cockpit with six live gauges. Controls and missions are unchanged: all
gameplay reused as-is — 3 sorties, free flight, chase/cockpit cameras,
stall/gusts/fuel/hull, graded rings + combo + Golden Flow, graded landings,
achievements, postcard, synth audio; same keyboard/mouse/touch controls.
Canvas 2D HUD overlay retained. Static files, no network at runtime.
Screenshots 1280x800 real renders via ?shot= frames, each <256KB.
Status: READY TO SUBMIT pending owner confirmation. No account/wallet/submission done.

## Fleet update 2026-12-21 19:12-19:32 sprint
Four airframes per fleet design: EC-07 Courier, SAR-3 Osprey helicopter
(hover/no stall), VX-9 Kestrel jet, BP-2 Bumblebee biplane. Q/E hangar
selection persisted, G return assist, B hangar. Physics simulated for all
four (speed/alt/fuel differentiated, heli hover climb verified).
Competition: https://make.fun/bounty/best-flight-game-20261220-1200
Deadline 2026-12-21 20:00 CST. Submit with Muse original session/usage
attached by top-level agent; do not fabricate transcripts.

## Art pass 2026-12-21 19:14-19:20
Layered dusk cloud bands (edge-feathered sprites), conical tiered pines,
deep blue-gold ocean (narrow sun glitter path), cinematic dusk lighting
(purple-grey shadows, warm rim), detailed fleet models (rescue hoist +
rotor discs, jet afterburners, biplane rigging), aircraft-switch bug fixed
(EC-07 body now hides when another airframe is selected).
Screenshots retaken as real 1280x800 renders: 1-cover (EC-07), 2-helicopter
(SAR-3), 3-jet-landing (VX-9 on final for runway 36), 4-biplane-arch (BP-2),
each <256KB. Dossier rebuild verified.
