import * as THREE from 'three';
import { createPrng } from './prng';

export interface ProceduralPbrSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface FaceTextureController {
  texture: THREE.CanvasTexture;
  setBlink: (amount: number) => void;
  dispose: () => void;
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a grayscale heightfield canvas into a true tangent-space OpenGL normal map
 * using a seamless tileable 3x3 Sobel filter so fabrics, knit wool, hair strands,
 * leather pores, and brushed/cast metals catch crisp Blender-grade micro-lighting.
 */
export function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const nx = -dx * invLen;
      const ny = dy * invLen;
      const nz = dz * invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return finalizeTexture(outCanvas, false, anisotropy, repeatX, repeatY);
}

/**
 * High-resolution 512px weathered heavy cotton twill / waxed expedition canvas PBR set
 * with crisp diagonal twill threads, cloth creases, stitched edge wear, normalMap & roughnessMap.
 */
export function createWeatheredFabricSet(opts: {
  baseHex: string;
  midHex: string;
  darkHex: string;
  highlightHex: string;
  seed: number;
  anisotropy?: number;
  weaveScale?: number;
  repeat?: number;
  normalStrength?: number;
  waxed?: boolean;
}): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(opts.seed);
  const aniso = opts.anisotropy ?? 8;
  const step = opts.weaveScale ?? 4;
  const rep = opts.repeat ?? 1.5;

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = opts.baseHex;
  actx.fillRect(0, 0, size, size);

  rctx.fillStyle = opts.waxed ? '#b4b4b4' : '#d2d2d2';
  rctx.fillRect(0, 0, size, size);

  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  // Painterly multi-tone weathered cloth blotches (faded sun areas & damp creases)
  for (let i = 0; i < 110; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 28 + rand() * 88;
    const pick = rand();
    const grad = actx.createRadialGradient(x, y, 2, x, y, rad);
    const col = pick < 0.42 ? opts.midHex : pick < 0.78 ? opts.darkHex : opts.highlightHex;
    grad.addColorStop(0, col);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    actx.globalAlpha = 0.14 + rand() * 0.16;
    actx.fillStyle = grad;
    actx.fillRect(x - rad, y - rad, rad * 2, rad * 2);

    rctx.globalAlpha = 0.18;
    rctx.fillStyle = pick < 0.45 ? '#e4e4e4' : opts.waxed ? '#8a8a8a' : '#b2b2b2';
    rctx.beginPath();
    rctx.arc(x, y, rad * 0.75, 0, Math.PI * 2);
    rctx.fill();
  }
  actx.globalAlpha = 1;
  rctx.globalAlpha = 1;

  // Crisp twill basket-weave yarn micro-texture
  for (let y = 0; y < size; y += step) {
    const rowParity = (y / step) % 2;
    for (let x = 0; x < size; x += step) {
      const colParity = (x / step) % 2;
      const twill = ((x / step + y / step) % 4) < 2;
      const jitter = (rand() - 0.5) * 18;
      const hVal = Math.max(40, Math.min(220, (twill ? 156 : 102) + (rowParity === colParity ? 12 : -12) + jitter));
      hctx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
      hctx.fillRect(x, y, step, step);

      actx.fillStyle = twill ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.042)';
      actx.fillRect(x, y, step, step);
    }
  }

  // Organic fabric tension creases & soft folds
  for (let i = 0; i < 20; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const cx = x0 + (rand() - 0.5) * 120;
    const cy = y0 + 30 + rand() * 55;
    const x1 = x0 + (rand() - 0.5) * 140;
    const y1 = y0 + 70 + rand() * 90;
    const lw = 2 + rand() * 4.5;

    actx.strokeStyle = opts.darkHex;
    actx.globalAlpha = 0.14;
    actx.lineWidth = lw;
    actx.beginPath();
    actx.moveTo(x0, y0);
    actx.quadraticCurveTo(cx, cy, x1, y1);
    actx.stroke();

    hctx.strokeStyle = '#484848';
    hctx.globalAlpha = 0.34;
    hctx.lineWidth = lw * 1.1;
    hctx.beginPath();
    hctx.moveTo(x0, y0);
    hctx.quadraticCurveTo(cx, cy, x1, y1);
    hctx.stroke();

    // Adjacent cloth fold ridge highlight
    hctx.strokeStyle = '#c0c0c0';
    hctx.globalAlpha = 0.24;
    hctx.lineWidth = lw * 0.7;
    hctx.beginPath();
    hctx.moveTo(x0 + 3, y0);
    hctx.quadraticCurveTo(cx + 3, cy, x1 + 3, y1);
    hctx.stroke();
  }
  actx.globalAlpha = 1;
  hctx.globalAlpha = 1;

  // Subtle fabric lint speckles & edge abrasion
  for (let i = 0; i < 800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    actx.fillStyle = rand() < 0.5 ? 'rgba(255,250,242,0.055)' : 'rgba(10,12,16,0.06)';
    actx.fillRect(x, y, 2, 1);
  }

  return {
    map: finalizeTexture(albedo, true, aniso, rep, rep),
    normalMap: heightCanvasToNormalTexture(height, opts.normalStrength ?? 2.2, aniso, rep, rep),
    roughnessMap: finalizeTexture(rough, false, aniso, rep, rep),
  };
}

/**
 * Ultra-tactile 512px chunky fisherman-rib knitted wool scarf PBR set with deep yarn normal map.
 */
export function createKnitWoolSet(seed: number, anisotropy = 8): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(seed);

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = '#8b351e';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#ebebeb';
  rctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#303030';
  hctx.fillRect(0, 0, size, size);

  const stepX = 16;
  const stepY = 12;

  // Layered chevron braided knit stitches with twisted wool plies
  for (let y = 0; y < size; y += stepY) {
    for (let x = 0; x < size; x += stepX) {
      const tone = rand();
      const mainCol = tone < 0.3 ? '#a94227' : tone < 0.72 ? '#be5233' : '#cf6442';
      const hiCol = '#de7b57';

      // Left leg of knit V-loop
      actx.strokeStyle = mainCol;
      actx.lineWidth = 5.2;
      actx.lineCap = 'round';
      actx.beginPath();
      actx.moveTo(x + 2, y + 2);
      actx.lineTo(x + stepX * 0.48, y + stepY - 1);
      actx.stroke();

      // Right leg of knit V-loop
      actx.strokeStyle = tone < 0.5 ? '#b3492c' : '#c6593a';
      actx.beginPath();
      actx.moveTo(x + stepX - 2, y + 2);
      actx.lineTo(x + stepX * 0.52, y + stepY - 1);
      actx.stroke();

      // Wool fiber specular strand highlight
      actx.strokeStyle = hiCol;
      actx.globalAlpha = 0.25;
      actx.lineWidth = 1.6;
      actx.beginPath();
      actx.moveTo(x + 3, y + 2);
      actx.lineTo(x + stepX * 0.46, y + stepY - 2);
      actx.stroke();
      actx.globalAlpha = 1;

      // Deep 3D heightfield loops for strong Sobel normal relief
      hctx.strokeStyle = '#dadada';
      hctx.lineWidth = 5.5;
      hctx.lineCap = 'round';
      hctx.beginPath();
      hctx.moveTo(x + 2, y + 2);
      hctx.lineTo(x + stepX * 0.48, y + stepY - 1);
      hctx.moveTo(x + stepX - 2, y + 2);
      hctx.lineTo(x + stepX * 0.52, y + stepY - 1);
      hctx.stroke();

      hctx.strokeStyle = '#ffffff';
      hctx.lineWidth = 2.2;
      hctx.beginPath();
      hctx.moveTo(x + 2.5, y + 2.5);
      hctx.lineTo(x + stepX * 0.48, y + stepY - 2);
      hctx.stroke();
    }
  }

  // Soft fuzzy wool micro-fibers
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const a = rand() * Math.PI * 2;
    actx.strokeStyle = rand() < 0.5 ? 'rgba(245,175,140,0.12)' : 'rgba(60,18,8,0.14)';
    actx.lineWidth = 0.9;
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5);
    actx.stroke();
  }

  return {
    map: finalizeTexture(albedo, true, anisotropy, 2.2, 2.2),
    normalMap: heightCanvasToNormalTexture(height, 3.6, anisotropy, 2.2, 2.2),
    roughnessMap: finalizeTexture(rough, false, anisotropy, 2.2, 2.2),
  };
}

/**
 * Ultra-realistic 512px combed dark hair strand PBR set with directional normal & roughness maps
 * so sculpted anime-blocky hair catches silky anisotropic Blender rim highlights!
 */
export function createCombedHairSet(seed: number, anisotropy = 8): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(seed);

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = '#25201e';
  actx.fillRect(0, 0, size, size);

  rctx.fillStyle = '#929292';
  rctx.fillRect(0, 0, size, size);

  hctx.fillStyle = '#787878';
  hctx.fillRect(0, 0, size, size);

  // Hundreds of fine vertical flowing hair strands with tonal root-to-tip variation
  for (let i = 0; i < 620; i++) {
    const x = rand() * size;
    const w = 1.1 + rand() * 3.2;
    const pick = rand();
    actx.strokeStyle =
      pick < 0.35 ? '#1b1715' : pick < 0.72 ? '#2e2724' : pick < 0.92 ? '#3d342f' : '#4f433c';
    actx.lineWidth = w;
    actx.globalAlpha = 0.65 + rand() * 0.35;

    const sway = (rand() - 0.5) * 14;
    actx.beginPath();
    actx.moveTo(x, 0);
    actx.bezierCurveTo(x + sway, size * 0.33, x - sway, size * 0.66, x, size);
    actx.stroke();

    const hLum = Math.round(70 + rand() * 140);
    hctx.strokeStyle = `rgb(${hLum},${hLum},${hLum})`;
    hctx.lineWidth = w;
    hctx.globalAlpha = 0.7;
    hctx.beginPath();
    hctx.moveTo(x, 0);
    hctx.bezierCurveTo(x + sway, size * 0.33, x - sway, size * 0.66, x, size);
    hctx.stroke();

    // Specular sheen band roughness variation along strands
    const rLum = Math.round(95 + rand() * 85);
    rctx.strokeStyle = `rgb(${rLum},${rLum},${rLum})`;
    rctx.lineWidth = w;
    rctx.globalAlpha = 0.55;
    rctx.beginPath();
    rctx.moveTo(x, 0);
    rctx.bezierCurveTo(x + sway, size * 0.33, x - sway, size * 0.66, x, size);
    rctx.stroke();
  }
  actx.globalAlpha = 1;
  hctx.globalAlpha = 1;
  rctx.globalAlpha = 1;

  // Subtle horizontal silky gloss highlight band (typical combed dark hair sheen)
  const glossBand = rctx.createLinearGradient(0, 0, 0, size);
  glossBand.addColorStop(0, 'rgba(190,190,190,0.28)');
  glossBand.addColorStop(0.38, 'rgba(70,70,70,0.35)');
  glossBand.addColorStop(0.62, 'rgba(160,160,160,0.18)');
  glossBand.addColorStop(1, 'rgba(200,200,200,0.25)');
  rctx.fillStyle = glossBand;
  rctx.fillRect(0, 0, size, size);

  return {
    map: finalizeTexture(albedo, true, anisotropy, 1.5, 1),
    normalMap: heightCanvasToNormalTexture(height, 2.8, anisotropy, 1.5, 1),
    roughnessMap: finalizeTexture(rough, false, anisotropy, 1.5, 1),
  };
}

/**
 * Full-grain 512px distressed leather PBR set (pebble pores, pulled-oil wear, scuffs, Sobel normals).
 */
export function createDistressedLeatherSet(
  baseHex: string,
  darkHex: string,
  lightHex: string,
  seed: number,
  anisotropy = 8,
): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(seed);

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = baseHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#929292';
  rctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  // Pull-up leather patina patches (lighter burnished areas & darker oil-soaked crevices)
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 24 + rand() * 75;
    const isLight = rand() < 0.45;
    const grad = actx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, isLight ? lightHex : darkHex);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    actx.globalAlpha = 0.22;
    actx.fillStyle = grad;
    actx.fillRect(x - r, y - r, r * 2, r * 2);

    // Burnished areas are slightly glossier
    rctx.globalAlpha = 0.24;
    rctx.fillStyle = isLight ? '#646464' : '#c0c0c0';
    rctx.beginPath();
    rctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
    rctx.fill();
  }
  actx.globalAlpha = 1;
  rctx.globalAlpha = 1;

  // Fine organic leather pebble cells & pores
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 1.4 + rand() * 3.8;
    const dark = rand() < 0.5;
    actx.globalAlpha = 0.14;
    actx.fillStyle = dark ? darkHex : lightHex;
    actx.beginPath();
    actx.arc(x, y, rad, 0, Math.PI * 2);
    actx.fill();

    hctx.globalAlpha = 0.3;
    hctx.fillStyle = dark ? '#565656' : '#aeaeae';
    hctx.beginPath();
    hctx.arc(x, y, rad, 0, Math.PI * 2);
    hctx.fill();
  }

  // Natural saddle/boot wear scratch marks
  for (let i = 0; i < 42; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const x1 = x0 + (rand() - 0.5) * 65;
    const y1 = y0 + (rand() - 0.5) * 32;
    actx.strokeStyle = lightHex;
    actx.globalAlpha = 0.26;
    actx.lineWidth = 0.9 + rand() * 1.4;
    actx.beginPath();
    actx.moveTo(x0, y0);
    actx.lineTo(x1, y1);
    actx.stroke();

    hctx.strokeStyle = '#404040';
    hctx.globalAlpha = 0.35;
    hctx.lineWidth = 1.2;
    hctx.beginPath();
    hctx.moveTo(x0, y0);
    hctx.lineTo(x1, y1);
    hctx.stroke();
  }
  actx.globalAlpha = 1;
  hctx.globalAlpha = 1;

  return {
    map: finalizeTexture(albedo, true, anisotropy, 1.5, 1.5),
    normalMap: heightCanvasToNormalTexture(height, 2.4, anisotropy, 1.5, 1.5),
    roughnessMap: finalizeTexture(rough, false, anisotropy, 1.5, 1.5),
  };
}

/**
 * 512px Brushed / Sand-Cast / Aged Patinated Metal PBR set for motorcycle engine, exhausts,
 * frame tubes, tin camping mug, and vintage brass lanterns.
 */
export function createMetalPbrSet(opts: {
  baseHex: string;
  darkHex: string;
  lightHex: string;
  style: 'brushed' | 'cast' | 'brass';
  seed: number;
  anisotropy?: number;
  repeat?: number;
}): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(opts.seed);
  const aniso = opts.anisotropy ?? 8;
  const rep = opts.repeat ?? 1.5;

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = opts.baseHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = opts.style === 'brushed' ? '#929292' : opts.style === 'brass' ? '#989898' : '#b2b2b2';
  rctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  if (opts.style === 'brushed') {
    for (let i = 0; i < 900; i++) {
      const y = rand() * size;
      const bright = rand() < 0.5;
      actx.fillStyle = bright ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      actx.fillRect(0, y, size, 1 + rand() * 1.5);

      const hLum = bright ? 155 : 100;
      hctx.fillStyle = `rgb(${hLum},${hLum},${hLum})`;
      hctx.fillRect(0, y, size, 1.2);

      const rLum = bright ? 128 : 170;
      rctx.fillStyle = `rgb(${rLum},${rLum},${rLum})`;
      rctx.fillRect(0, y, size, 1.2);
    }
  } else {
    // Sand-cast alloy pitting or hammered/tarnished antique brass patina
    for (let i = 0; i < 120; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rad = 16 + rand() * 58;
      const g = actx.createRadialGradient(x, y, 1, x, y, rad);
      g.addColorStop(0, rand() < 0.55 ? opts.darkHex : opts.lightHex);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      actx.globalAlpha = 0.22;
      actx.fillStyle = g;
      actx.fillRect(x - rad, y - rad, rad * 2, rad * 2);

      rctx.globalAlpha = 0.26;
      rctx.fillStyle = rand() < 0.5 ? '#a8a8a8' : '#4a4a4a';
      rctx.beginPath();
      rctx.arc(x, y, rad * 0.65, 0, Math.PI * 2);
      rctx.fill();
    }
    actx.globalAlpha = 1;
    rctx.globalAlpha = 1;

    for (let i = 0; i < 3200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const d = rand() < 0.5;
      const r = 1 + rand() * 2.2;
      hctx.fillStyle = d ? '#5e5e5e' : '#a4a4a4';
      hctx.fillRect(x, y, r, r);
    }
  }

  return {
    map: finalizeTexture(albedo, true, aniso, rep, rep),
    normalMap: heightCanvasToNormalTexture(height, opts.style === 'brushed' ? 1.3 : 1.9, aniso, rep, rep),
    roughnessMap: finalizeTexture(rough, false, aniso, rep, rep),
  };
}

/**
 * 512px Vulcanized Off-Road Tire Rubber PBR set with subtle trail dust & tread grain.
 */
export function createTireRubberSet(seed: number, anisotropy = 8): ProceduralPbrSet {
  const size = 512;
  const rand = createPrng(seed);

  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = '#242629';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  // Subtle dusty trail patina
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 18 + rand() * 64;
    const g = actx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, rand() < 0.65 ? '#3a3733' : '#191b1e');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    actx.globalAlpha = 0.25;
    actx.fillStyle = g;
    actx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  actx.globalAlpha = 1;

  // Fine micro rubber vulcanization grain
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const lum = Math.round(92 + rand() * 72);
    hctx.fillStyle = `rgb(${lum},${lum},${lum})`;
    hctx.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTexture(albedo, true, anisotropy, 2, 2),
    normalMap: heightCanvasToNormalTexture(height, 1.8, anisotropy, 2, 2),
    roughnessMap: finalizeTexture(rough, false, anisotropy, 2, 2),
  };
}

/**
 * 1024x512 Weathered cream enamel tank PBR set with rust-orange expedition stripe,
 * subtle micro-chips exposing primer/steel, clearcoat orange-peel normal, and wear roughness.
 */
export function createScramblerTankTexture(seed: number, anisotropy = 8): ProceduralPbrSet {
  const w = 1024;
  const h = 512;
  const rand = createPrng(seed);

  const albedo = document.createElement('canvas');
  albedo.width = w;
  albedo.height = h;
  const actx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = w;
  rough.height = h;
  const rctx = rough.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = w;
  height.height = h;
  const hctx = height.getContext('2d')!;

  actx.fillStyle = '#e0d8c6';
  actx.fillRect(0, 0, w, h);

  // Road grime gradient toward lower edges
  const dirtGrad = actx.createLinearGradient(0, 0, 0, h);
  dirtGrad.addColorStop(0, 'rgba(255,252,245,0.08)');
  dirtGrad.addColorStop(0.68, 'rgba(130,115,92,0.06)');
  dirtGrad.addColorStop(1, 'rgba(58,48,38,0.28)');
  actx.fillStyle = dirtGrad;
  actx.fillRect(0, 0, w, h);

  // Signature rust-orange horizontal stripe
  actx.fillStyle = '#c45b38';
  actx.fillRect(0, h * 0.61, w, h * 0.17);

  // Subtle cream vertical pinstripe break
  actx.fillStyle = '#e0d8c6';
  actx.fillRect(w * 0.34, h * 0.61, 18, h * 0.17);
  actx.fillRect(w * 0.84, h * 0.61, 18, h * 0.17);

  rctx.fillStyle = '#606060';
  rctx.fillRect(0, 0, w, h);

  hctx.fillStyle = '#848484';
  hctx.fillRect(0, 0, w, h);

  // Realistic enamel scuffs, tiny paint chips exposing primer, and grime specks
  for (let i = 0; i < 320; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rw = 2 + rand() * 14;
    const rh = 1 + rand() * 4;
    const isChip = rand() < 0.25;
    actx.fillStyle = isChip
      ? 'rgba(72,64,56,0.45)'
      : rand() < 0.55
        ? 'rgba(110,96,80,0.16)'
        : 'rgba(255,250,240,0.22)';
    actx.fillRect(x, y, rw, rh);

    if (isChip) {
      hctx.fillStyle = '#484848';
      hctx.fillRect(x, y, rw, rh);
      rctx.fillStyle = '#bcbcbc';
      rctx.fillRect(x, y, rw, rh);
    }
  }

  return {
    map: finalizeTexture(albedo, true, anisotropy),
    normalMap: heightCanvasToNormalTexture(height, 1.4, anisotropy),
    roughnessMap: finalizeTexture(rough, false, anisotropy),
  };
}

/**
 * Subtle 256px tactile matte skin micro-grain normal texture so close-up portraits
 * feel softly realistic under Blender rim lighting rather than sterile smooth plastic.
 */
export function createSkinMicroNormalTexture(seed = 207, anisotropy = 8): THREE.CanvasTexture {
  const size = 256;
  const rand = createPrng(seed);
  const height = document.createElement('canvas');
  height.width = size;
  height.height = size;
  const hctx = height.getContext('2d')!;
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const lum = Math.round(112 + rand() * 32);
    hctx.fillStyle = `rgb(${lum},${lum},${lum})`;
    hctx.fillRect(x, y, 2, 2);
  }

  return heightCanvasToNormalTexture(height, 0.45, anisotropy, 2, 2);
}

/**
 * Crisp 512x512 painted R6 character face matching the close-up reference (image_73ef56b3.png):
 * - Warm muted natural skin with realistic soft bang-cast forehead shadow & scarf chin bounce
 * - Crisp thin horizontal dark eyebrows just above the eyelids
 * - Stylized anime eyes with crisp off-white sclera, bold dark upper lash arch, and calm dark pupils
 * - Stoic subtle closed mouth with whisper lower-lip shadow
 * Mapped directly onto the head's flat front UV slot (zero floating planes, zero Z-fighting).
 */
export function createTravelerFaceController(anisotropy = 8): FaceTextureController {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;

  const drawFace = (blinkAmount: number) => {
    const blink = THREE.MathUtils.clamp(blinkAmount, 0, 1);

    // 1. Clean warm matte porcelain-peach skin matching skinMat (#e8c5a2) seamlessly at borders (zero UV seam!)
    ctx.fillStyle = '#e8c5a2';
    ctx.fillRect(0, 0, size, size);

    // Soft centered 3D facial modeling glow (fades cleanly back to #e8c5a2 before edges so cheek bevel has zero seam)
    const faceGlow = ctx.createRadialGradient(
      size * 0.5,
      size * 0.54,
      size * 0.08,
      size * 0.5,
      size * 0.54,
      size * 0.44,
    );
    faceGlow.addColorStop(0, 'rgba(244, 214, 182, 0.52)');
    faceGlow.addColorStop(0.68, 'rgba(238, 204, 169, 0.22)');
    faceGlow.addColorStop(1, 'rgba(232, 197, 162, 0)');
    ctx.fillStyle = faceGlow;
    ctx.fillRect(0, 0, size, size);

    // Subtle soft forehead ambient shadow cast beneath the sculpted hair bangs
    const bangShadow = ctx.createLinearGradient(0, size * 0.04, 0, size * 0.36);
    bangShadow.addColorStop(0, 'rgba(66, 42, 28, 0.24)');
    bangShadow.addColorStop(0.55, 'rgba(84, 52, 34, 0.08)');
    bangShadow.addColorStop(1, 'rgba(84, 52, 34, 0)');
    ctx.fillStyle = bangShadow;
    ctx.fillRect(size * 0.06, size * 0.04, size * 0.88, size * 0.32);

    // Whisper-soft warm chin occlusion above the rust scarf collar (stays inside chin face)
    const chinShadow = ctx.createLinearGradient(0, size * 0.86, 0, size * 0.99);
    chinShadow.addColorStop(0, 'rgba(136, 86, 56, 0)');
    chinShadow.addColorStop(0.7, 'rgba(136, 86, 56, 0.16)');
    chinShadow.addColorStop(1, 'rgba(136, 86, 56, 0.06)');
    ctx.fillStyle = chinShadow;
    ctx.fillRect(size * 0.12, size * 0.86, size * 0.76, size * 0.13);

    // 2. Crisp thin straight horizontal eyebrows tucked closely above eyes (exact image_2e371dc9.png match)
    ctx.strokeStyle = '#1c1715';
    ctx.lineWidth = 10.5;
    ctx.lineCap = 'round';
    // Viewer's left brow
    ctx.beginPath();
    ctx.moveTo(238, 424);
    ctx.quadraticCurveTo(334, 419, 434, 424);
    ctx.stroke();
    // Viewer's right brow
    ctx.beginPath();
    ctx.moveTo(590, 424);
    ctx.quadraticCurveTo(690, 419, 786, 424);
    ctx.stroke();

    // 3. Blueprint-exact calm anime-blocky eyes (larger & bolder for the bigger face):
    //    - Bold flat-arched dark upper lash bar
    //    - Crisp warm-white sclera cleanly visible at outer corner (and subtle inner edge)
    //    - Large deep matte charcoal-black rounded-pill iris tucked cleanly beneath the upper lid
    const eyeY = 532;
    const eyeHalfW = 90;
    const openH = 66;
    const currentH = Math.max(5, openH * (1 - blink * 0.95));

    const drawBlueprintEye = (cx: number, isLeftViewer: boolean) => {
      if (blink > 0.84) {
        ctx.strokeStyle = '#181514';
        ctx.lineWidth = 18;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - eyeHalfW + 6, eyeY + 8);
        ctx.quadraticCurveTo(cx, eyeY + 18, cx + eyeHalfW - 6, eyeY + 8);
        ctx.stroke();
        return;
      }

      const outerSign = isLeftViewer ? -1 : 1;
      const topY = eyeY - currentH * 0.74;
      const botY = eyeY + currentH * 0.94;

      // Subtle warm lid crease right between eyebrow and upper lash
      ctx.strokeStyle = 'rgba(138, 94, 66, 0.16)';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - eyeHalfW + 14, topY - 14);
      ctx.quadraticCurveTo(cx, topY - 21, cx + eyeHalfW - 14, topY - 14);
      ctx.stroke();

      // Clip inside the flat-top half-moon / D-shaped eye opening
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - eyeHalfW, topY + 10);
      ctx.quadraticCurveTo(cx, topY - 12, cx + eyeHalfW, topY + 10);
      ctx.quadraticCurveTo(cx + eyeHalfW * 0.94, botY - 4, cx, botY);
      ctx.quadraticCurveTo(cx - eyeHalfW * 0.94, botY - 4, cx - eyeHalfW, topY + 10);
      ctx.closePath();

      // Clean warm porcelain-white sclera
      const scleraGrad = ctx.createLinearGradient(cx, topY, cx, botY);
      scleraGrad.addColorStop(0, '#dad3ca');
      scleraGrad.addColorStop(0.22, '#f6f2ec');
      scleraGrad.addColorStop(1, '#ede7df');
      ctx.fillStyle = scleraGrad;
      ctx.fill();

      ctx.clip();

      // Large calm dark charcoal-obsidian rounded-pill iris nudged gently inward
      const irisCx = cx - outerSign * 14;
      const irisW = 104;
      const irisH = Math.max(18, (botY - topY) * 1.12);
      const irisLeft = irisCx - irisW * 0.5;
      const irisTop = topY - 8;
      const irisRad = Math.min(46, irisW * 0.46, irisH * 0.48);

      const irisGrad = ctx.createLinearGradient(irisCx, topY, irisCx, botY);
      irisGrad.addColorStop(0, '#141212');
      irisGrad.addColorStop(0.62, '#1d1a19');
      irisGrad.addColorStop(1, '#2c2522');
      ctx.fillStyle = irisGrad;

      ctx.beginPath();
      ctx.roundRect(irisLeft, irisTop, irisW, irisH, [18, 18, irisRad, irisRad]);
      ctx.fill();

      // Ultra-subtle muted ambient depth inside lower iris
      ctx.fillStyle = 'rgba(255, 246, 236, 0.06)';
      ctx.beginPath();
      ctx.ellipse(
        irisCx - 12,
        eyeY - currentH * 0.08,
        10,
        Math.max(3, currentH * 0.14),
        -0.15,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.restore();

      // Bold signature dark upper eyelid lash bar
      ctx.fillStyle = '#171413';
      ctx.beginPath();
      ctx.moveTo(cx - eyeHalfW - 8, topY + 6);
      ctx.quadraticCurveTo(cx, topY - 24, cx + eyeHalfW + 8, topY + 6);
      ctx.lineTo(cx + eyeHalfW + 2, topY + 22);
      ctx.quadraticCurveTo(cx, topY - 3, cx - eyeHalfW - 2, topY + 22);
      ctx.closePath();
      ctx.fill();

      // Ultra-delicate skin-toned lower rim shadow
      ctx.strokeStyle = 'rgba(132, 92, 68, 0.24)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - eyeHalfW * 0.62, botY + 1);
      ctx.quadraticCurveTo(cx, botY + 7, cx + eyeHalfW * 0.62, botY + 1);
      ctx.stroke();
    };

    drawBlueprintEye(340, true);
    drawBlueprintEye(684, false);

    // 4. Calm stoic closed mouth — compact, clean slightly-downward neutral arc matching image_2e371dc9.png
    ctx.strokeStyle = '#251c17';
    ctx.lineWidth = 10.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(458, 780);
    ctx.quadraticCurveTo(512, 771, 566, 780);
    ctx.stroke();

    // Soft barely-there lower lip contour shadow
    ctx.strokeStyle = 'rgba(142, 96, 68, 0.16)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(484, 798);
    ctx.quadraticCurveTo(512, 803, 540, 798);
    ctx.stroke();

    texture.needsUpdate = true;
  };

  drawFace(0);

  let lastBlink = -1;
  return {
    texture,
    setBlink: (amount: number) => {
      const quantized = Math.round(amount * 16) / 16;
      if (quantized === lastBlink) return;
      lastBlink = quantized;
      drawFace(quantized);
    },
    dispose: () => texture.dispose(),
  };
}

/**
 * Soft 128x128 radial blob contact shadow plane (Rule #9: excludeFromGlbExport = true).
 */
export function createContactShadowPlane(radiusX: number, radiusZ: number, opacity = 0.44): THREE.Mesh {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(6, 10, 18, 0.92)');
  grad.addColorStop(0.55, 'rgba(8, 14, 24, 0.48)');
  grad.addColorStop(1, 'rgba(8, 14, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity,
    depthWrite: false,
  });

  const geo = new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.002;
  mesh.renderOrder = 1;
  mesh.name = 'ContactShadowHelper';
  mesh.userData.excludeFromGlbExport = true;
  return mesh;
}

/**
 * Calibrated architectural drafting blueprint grid floor texture matching the user's turnaround sheets.
 */
export function createBlueprintGridTexture(anisotropy = 8): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#2d465e';
  ctx.fillRect(0, 0, size, size);

  const rand = createPrng(9001);
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.022)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  const minor = size / 10;
  ctx.strokeStyle = 'rgba(155, 198, 232, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const p = Math.round(i * minor) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(182, 218, 245, 0.34)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0.5, 0.5, size - 1, size - 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Spiral sleeping-mat end-cap texture for the Traveler's bedroll & Motorcycle rear bedroll.
 */
export function createBedrollSpiralTexture(anisotropy = 8): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b9aa8c';
  ctx.fillRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  ctx.strokeStyle = '#5c4e3c';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const turns = 3.2;
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * turns * Math.PI * 2;
    const rad = 10 + t * (size * 0.41);
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = '#3f3528';
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}
