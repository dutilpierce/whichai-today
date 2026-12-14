# Arena art bible

## Direction

Painted tabletop miniatures in a moonlit stone arena. Dark slate and bronze, warm brazier key light, cool moon fill,
teal rune ring, gold for titles. Original throughout: no game IP, no company logos, no likenesses.

Arena tokens (inside the stage band only): background `#111720`, panel `#19212C`, ivory `#F1EBDD`, bronze `#B99A63`,
gold `#E2BF6E`, muted `#A5AFBA`. Display type: Fraunces (already licensed and loaded by the host). Body: host Geist.

## Characters

- One shared skeleton (17 joints, code-defined), one body plan, about four heads tall, oversized hands, feet and
  pauldrons. Faces hidden behind helms and hoods with lit eye slits.
- Factions vary helm (hood, crest, halo, crown, visor, horned, plain), weapon (staff, glaive, starblade, crescent,
  hammer, halberd, blade), pauldron bulk, cape and palette (`lib/arena/factions.ts`). Unknown providers get the
  Independent House figure with their real model name.
- Materials: PBR metal or clearcoat ceramic armor, matte cloth, polished trim, emissive faction glow; a soft
  view-dependent rim and hit flash added in the shader.
- Poses: ready, walk, strike, heavy, cast, special, charge, guard, counter, dodge, hit, stagger, block, taunt,
  yield, victory, draw (`components/arena/three/motion.ts`).

## Effects

Sparks, impact flare, shockwave ring, projectile with trail, ward shield, charge column, victory crown and motes.
All are pure functions of event age, pooled and capped (420 sparks, 48 flares). Reduced-effects mode cuts particles,
flashes and camera shake.

## Sound

Synthesized in WebAudio at runtime (`components/arena/three/audio.ts`): impacts, swings, spell tones, crowd, a short
original fanfare. Muted by default.

## Asset licenses

| Asset | Source | License |
|---|---|---|
| All geometry, textures, sigils, poster SVG | Generated in code in this repo | Site's own |
| Sound | Synthesized in code | Site's own |
| Fraunces, Geist | Google Fonts via next/font (already used by the host) | SIL OFL 1.1 |
| three.js 0.187.0 | npm | MIT |

## Premium-art gate: NOT MET

The figures are crafted procedural figurines, not sculpted, retopologized, hand-painted rigs. Reaching the brief's
premium bar needs authored GLB characters (shared rig, clips, contact markers) from an artist or an approved
generation tool. The renderer's figure module is the single swap point: replace `buildFigure` with a GLB loader that
fills the same joint map and the rest (motion, effects, camera, timeline) is unchanged.
