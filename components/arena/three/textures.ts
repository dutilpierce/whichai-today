// Procedural textures drawn on canvases at load time: no downloaded images, so every pixel is original and
// licensed with the site. All randomness is seeded so the arena looks the same on every visit.
import * as THREE from "three";
import { createRng } from "@/lib/arena/prng";

function canvas(size: number) {
  const element = document.createElement("canvas");
  element.width = size;
  element.height = size;
  const ctx = element.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  return { element, ctx };
}

function finish(element: HTMLCanvasElement, srgb = true, repeat = 1) {
  const texture = new THREE.CanvasTexture(element);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Value noise for stone mottling. */
function noiseField(ctx: CanvasRenderingContext2D, size: number, seed: string, base: [number, number, number], spread: number) {
  const rng = createRng(seed);
  const image = ctx.createImageData(size, size);
  const cells = 16;
  const grid = Array.from({ length: (cells + 1) * (cells + 1) }, () => rng.next());
  const at = (x: number, y: number) => grid[(y % cells) * (cells + 1) + (x % cells)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const top = at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx;
      const bottom = at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx;
      const v = (top * (1 - sy) + bottom * sy - 0.5) * spread + (rng.next() - 0.5) * spread * 0.35;
      const i = (y * size + x) * 4;
      image.data[i] = Math.max(0, Math.min(255, base[0] + v));
      image.data[i + 1] = Math.max(0, Math.min(255, base[1] + v));
      image.data[i + 2] = Math.max(0, Math.min(255, base[2] + v * 1.05));
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** Carved dais top: mottled slate, concentric rings, radial channels and rune marks. Returns color + bump. */
export function daisTextures(size = 1024) {
  const { element, ctx } = canvas(size);
  noiseField(ctx, size, "dais", [58, 64, 72], 46);
  const bump = canvas(size);
  bump.ctx.fillStyle = "#808080";
  bump.ctx.fillRect(0, 0, size, size);
  const c = size / 2;
  const rng = createRng("dais-runes");
  const carve = (draw: (g: CanvasRenderingContext2D) => void, width: number, light: string, dark: string) => {
    for (const [g, style] of [
      [ctx, dark],
      [bump.ctx, "#3a3a3a"],
    ] as const) {
      g.save();
      g.strokeStyle = style;
      g.lineWidth = width;
      draw(g);
      g.restore();
    }
    ctx.save();
    ctx.strokeStyle = light;
    ctx.lineWidth = width * 0.35;
    ctx.translate(-1, -1);
    draw(ctx);
    ctx.restore();
  };
  // Stone slabs: concentric rings and radial joints.
  const rings = [0.16, 0.3, 0.52, 0.76, 0.94];
  for (const r of rings) {
    carve(
      (g) => {
        g.beginPath();
        g.arc(c, c, r * c, 0, Math.PI * 2);
        g.stroke();
      },
      r === 0.94 ? 6 : 3,
      "rgba(200,210,220,0.18)",
      "rgba(10,12,16,0.75)",
    );
  }
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    const inner = k % 2 ? 0.52 : 0.3;
    carve(
      (g) => {
        g.beginPath();
        g.moveTo(c + Math.cos(a) * inner * c, c + Math.sin(a) * inner * c);
        g.lineTo(c + Math.cos(a) * 0.94 * c, c + Math.sin(a) * 0.94 * c);
        g.stroke();
      },
      2.5,
      "rgba(200,210,220,0.14)",
      "rgba(10,12,16,0.7)",
    );
  }
  // Rune band between rings 0.76 and 0.94.
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2 + 0.03;
    const r = 0.85 * c;
    carve(
      (g) => {
        g.save();
        g.translate(c + Math.cos(a) * r, c + Math.sin(a) * r);
        g.rotate(a + Math.PI / 2);
        g.beginPath();
        const s = size * 0.012;
        const strokes = rng.int(2, 4);
        for (let n = 0; n < strokes; n++) {
          g.moveTo((rng.next() - 0.5) * s * 2, (rng.next() - 0.5) * s * 3);
          g.lineTo((rng.next() - 0.5) * s * 2, (rng.next() - 0.5) * s * 3);
        }
        g.stroke();
        g.restore();
      },
      2,
      "rgba(220,200,150,0.25)",
      "rgba(10,12,16,0.8)",
    );
  }
  // Wear: subtle dark blotches toward the center where fighters stand.
  for (let k = 0; k < 140; k++) {
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * 0.7 * c;
    const g = ctx.createRadialGradient(c + Math.cos(a) * r, c + Math.sin(a) * r, 0, c + Math.cos(a) * r, c + Math.sin(a) * r, size * 0.04);
    g.addColorStop(0, "rgba(20,22,26,0.18)");
    g.addColorStop(1, "rgba(20,22,26,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return { map: finish(element), bump: finish(bump.element, false) };
}

/** Rough stone for walls, pillars and steps. */
export function stoneTexture(seed: string, tint: [number, number, number] = [70, 74, 82], size = 512, repeat = 2) {
  const { element, ctx } = canvas(size);
  noiseField(ctx, size, seed, tint, 40);
  const rng = createRng(`${seed}-blocks`);
  // Mortar courses.
  ctx.strokeStyle = "rgba(12,14,18,0.55)";
  ctx.lineWidth = 3;
  const rows = 6;
  for (let r = 0; r <= rows; r++) {
    const y = (r / rows) * size;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    const offset = r % 2 ? size / 6 : 0;
    for (let k = 0; k < 4; k++) {
      const x = (offset + (k * size) / 3 + rng.int(-8, 8)) % size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + size / rows);
      ctx.stroke();
    }
  }
  return finish(element, true, repeat);
}

/** Radial glow for flames, sparks and light flares (white; tinted by material color). */
export function glowTexture(size = 128, hardness = 0.2) {
  const { element, ctx } = canvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(hardness, "rgba(255,255,255,0.85)");
  g.addColorStop(0.5, "rgba(255,255,255,0.25)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(element);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Hexagonal ward pattern for shields. */
export function wardTexture(size = 256) {
  const { element, ctx } = canvas(size);
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 2;
  const r = size / 10;
  for (let row = -1; row < 12; row++) {
    for (let col = -1; col < 8; col++) {
      const cx = col * r * 1.75 + (row % 2 ? r * 0.875 : 0);
      const cy = row * r * 1.52;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
        const px = cx + Math.cos(a) * r * 0.92;
        const py = cy + Math.sin(a) * r * 0.92;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  return finish(element, true, 1);
}

/** Faction banner: field color, trim border, and a geometric sigil per faction. */
export function bannerTexture(primary: string, secondary: string, trim: string, sigil: string) {
  const w = 256;
  const h = 512;
  const element = document.createElement("canvas");
  element.width = w;
  element.height = h;
  const ctx = element.getContext("2d")!;
  const field = ctx.createLinearGradient(0, 0, 0, h);
  field.addColorStop(0, secondary);
  field.addColorStop(1, shade(secondary, -0.35));
  ctx.fillStyle = field;
  ctx.fillRect(0, 0, w, h);
  // Swallowtail bottom.
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.86);
  ctx.lineTo(0, h);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = trim;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(10, h * 0.97);
  ctx.lineTo(w * 0.5, h * 0.84);
  ctx.lineTo(w - 10, h * 0.97);
  ctx.lineTo(w - 10, 0);
  ctx.stroke();
  ctx.fillStyle = trim;
  ctx.fillRect(0, 0, w, 26);
  drawSigil(ctx, sigil, w / 2, h * 0.38, w * 0.3, primary, trim);
  const texture = new THREE.CanvasTexture(element);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function shade(hex: string, amount: number) {
  const color = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  color.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l * (1 + amount))));
  return `#${color.getHexString()}`;
}

/** Simple original emblems; none reproduces a company logo. */
export function drawSigil(ctx: CanvasRenderingContext2D, sigil: string, x: number, y: number, r: number, fill: string, line: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = fill;
  ctx.strokeStyle = line;
  ctx.lineWidth = r * 0.08;
  ctx.beginPath();
  switch (sigil) {
    case "order": // open book with a rising glyph
      ctx.moveTo(-r, r * 0.3);
      ctx.quadraticCurveTo(-r * 0.5, 0, 0, r * 0.35);
      ctx.quadraticCurveTo(r * 0.5, 0, r, r * 0.3);
      ctx.lineTo(r, r * 0.6);
      ctx.quadraticCurveTo(r * 0.5, r * 0.3, 0, r * 0.65);
      ctx.quadraticCurveTo(-r * 0.5, r * 0.3, -r, r * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, r * 0.2);
      ctx.lineTo(0, -r);
      ctx.moveTo(-r * 0.35, -r * 0.55);
      ctx.lineTo(r * 0.35, -r * 0.55);
      ctx.stroke();
      break;
    case "ascendants": // stacked chevrons
      for (let k = 0; k < 3; k++) {
        const oy = -r * 0.7 + k * r * 0.6;
        ctx.moveTo(-r * 0.8, oy + r * 0.45);
        ctx.lineTo(0, oy);
        ctx.lineTo(r * 0.8, oy + r * 0.45);
        ctx.lineTo(r * 0.8, oy + r * 0.7);
        ctx.lineTo(0, oy + r * 0.25);
        ctx.lineTo(-r * 0.8, oy + r * 0.7);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      break;
    case "celestials": // four-point star in a ring
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 - Math.PI / 2;
        const rr = k % 2 ? r * 0.25 : r * 0.85;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      break;
    case "moon": // crescent
      ctx.arc(0, 0, r, Math.PI * 0.25, Math.PI * 1.75);
      ctx.arc(r * 0.4, 0, r * 0.78, Math.PI * 1.62, Math.PI * 0.38, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case "legion": // interlocking squares
      ctx.rect(-r * 0.8, -r * 0.8, r * 1.0, r * 1.0);
      ctx.rect(-r * 0.2, -r * 0.2, r * 1.0, r * 1.0);
      ctx.fill();
      ctx.stroke();
      break;
    case "wardens": // gate tower
      ctx.moveTo(-r * 0.7, r);
      ctx.lineTo(-r * 0.7, -r * 0.5);
      ctx.lineTo(-r * 0.35, -r * 0.5);
      ctx.lineTo(-r * 0.35, -r * 0.8);
      ctx.lineTo(r * 0.35, -r * 0.8);
      ctx.lineTo(r * 0.35, -r * 0.5);
      ctx.lineTo(r * 0.7, -r * 0.5);
      ctx.lineTo(r * 0.7, r);
      ctx.lineTo(r * 0.25, r);
      ctx.arc(0, r * 0.35, r * 0.25, 0, Math.PI, true);
      ctx.lineTo(-r * 0.25, r);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case "renegades": // lightning
      ctx.moveTo(r * 0.2, -r);
      ctx.lineTo(-r * 0.6, r * 0.1);
      ctx.lineTo(-r * 0.05, r * 0.1);
      ctx.lineTo(-r * 0.3, r);
      ctx.lineTo(r * 0.6, -r * 0.15);
      ctx.lineTo(r * 0.05, -r * 0.15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case "shadows": // wave
      ctx.moveTo(-r, r * 0.2);
      ctx.bezierCurveTo(-r * 0.5, -r * 0.6, 0, r * 0.6, r * 0.5, -r * 0.2);
      ctx.lineTo(r, -r * 0.5);
      ctx.lineTo(r * 0.7, r * 0.2);
      ctx.bezierCurveTo(r * 0.2, r * 0.9, -r * 0.4, -r * 0.1, -r, r * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    default: // shield crest
      ctx.moveTo(-r * 0.75, -r * 0.8);
      ctx.lineTo(r * 0.75, -r * 0.8);
      ctx.lineTo(r * 0.75, r * 0.1);
      ctx.quadraticCurveTo(r * 0.6, r * 0.75, 0, r);
      ctx.quadraticCurveTo(-r * 0.6, r * 0.75, -r * 0.75, r * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
  }
  ctx.restore();
}
