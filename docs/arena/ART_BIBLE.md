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

## Premium-art gate: NOT MET (pipeline ready, waiting on a Meshy key)

The figures shipped today are crafted procedural figurines. Generated characters replace them per faction with no
other code change:

1. `npm run arena:assets -- plan`: prompts, clip roles, credit estimate (65 credits per fighter; all 9 ≈ 585).
2. `npm run arena:assets -- library`: picks one Meshy library animation per role (idle, walk, strike, heavy,
   cast, block, hit, yield, victory, taunt) into `scripts/arena-assets.actions.json` for review.
3. `npm run arena:assets -- generate --max-credits N --faction <id>`: text → textured model (meshy-7.5, A-pose,
   remeshed to ~18k triangles) → auto-rig (Mixamo skeleton, 1.8 m) → 10 clips in one GLB → downloaded at once
   (Meshy deletes API output after 3 days) → compressed (WebP 1024 textures, Meshopt geometry) →
   `public/arena/models/<faction>.glb` + manifest entry (sha256, size, triangles, clip map, task ids, license).
4. The renderer (`components/arena/three/fighters.ts`) loads a faction's GLB when the manifest lists it and
   drives its clips from the replay: clip times are time-warped so each attack's own contact frame lands on the
   replay's contact tick (verified with a synthetic fixture: strike −50°, cast −90°, heavy −40° exactly at contact).
   Any load failure falls back to the figurine.

License: paid-plan Meshy output is owned by the customer (Meshy Terms §3.2, 2026-12-04); free-plan output would be
CC BY 4.0 and is not used. Prompts describe original characters only: no real people, brands, logos or existing
game designs. `public/arena/models/fixture-celestials.glb` is a code-built test mannequin, marked `fixture`,
only loaded locally with `?arenaFixtures`.
