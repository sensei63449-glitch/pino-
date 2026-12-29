import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  createBedrollSpiralTexture,
  createCombedHairSet,
  createContactShadowPlane,
  createDistressedLeatherSet,
  createKnitWoolSet,
  createMetalPbrSet,
  createSkinMicroNormalTexture,
  createTravelerFaceController,
  createWeatheredFabricSet,
} from '../engine/materials';
import {
  buildJointDebugHelpers,
  computeHairLayState,
  evaluateR6Pose,
  HoodAnimDir,
  R6_DIMENSIONS,
  R6Joints,
  R6PoseInputs,
  R6RigInstance,
} from './blockrigCore';
import { placeOnFloor } from '../engine/spatialLock';

/**
 * Builds a softly rounded BlockRig R6 head matching the blueprint silhouette:
 * - Generous vertical rounded-pill bevels (NOT a sharp square box!)
 * - Subtle natural cheek-to-chin taper (~5% slimmer at jawline into the scarf collar)
 * - Seamless front-facing face UV projection across the curved face (zero rectangular seam line,
 *   zero floating planes, zero Z-fighting, clean Blender .glb export).
 */
function buildBeveledHeadGeometry(w: number, h: number, d: number, radius: number): THREE.BufferGeometry {
  const src = new RoundedBoxGeometry(w, h, d, 5, radius);
  const nonIdx = src.index ? src.toNonIndexed() : src;
  src.dispose();

  // Apply gentle organic jawline/chin taper + subtle front-face fullness so head matches blueprint
  const posAttr = nonIdx.getAttribute('position');
  const halfH = h * 0.5;
  for (let i = 0; i < posAttr.count; i++) {
    let vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    let vz = posAttr.getZ(i);

    // Ultra-subtle jawline softening (~2.5%) so the R6 head keeps Blueprint 1's strong, confident silhouette
    const yNorm = THREE.MathUtils.clamp((vy + halfH) / h, 0, 1); // 0 bottom chin -> 1 top crown
    const jawTaper = yNorm < 0.42 ? 0.972 + (yNorm / 0.42) * 0.028 : 1.0;
    vx *= jawTaper;
    vz *= 0.98 + yNorm * 0.02;
    posAttr.setXYZ(i, vx, vy, vz);
  }
  nonIdx.computeVertexNormals();

  const normAttr = nonIdx.getAttribute('normal');
  const uvAttr = nonIdx.getAttribute('uv');
  const triCount = posAttr.count / 3;

  const skinVerts: number[] = [];
  const skinNorms: number[] = [];
  const skinUvs: number[] = [];

  const faceVerts: number[] = [];
  const faceNorms: number[] = [];
  const faceUvs: number[] = [];

  const uvSpanW = w * 0.82;
  const uvSpanH = h * 0.82;

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const nz = (normAttr.getZ(i0) + normAttr.getZ(i1) + normAttr.getZ(i2)) / 3;
    const az = (posAttr.getZ(i0) + posAttr.getZ(i1) + posAttr.getZ(i2)) / 3;
    const isFrontFace = nz > 0.56 && az > d * 0.28;

    for (let k = 0; k < 3; k++) {
      const idx = i0 + k;
      const vx = posAttr.getX(idx);
      const vy = posAttr.getY(idx);
      const vz = posAttr.getZ(idx);
      const nx = normAttr.getX(idx);
      const ny = normAttr.getY(idx);
      const nzk = normAttr.getZ(idx);

      if (isFrontFace) {
        faceVerts.push(vx, vy, vz);
        faceNorms.push(nx, ny, nzk);
        const u = THREE.MathUtils.clamp(vx / uvSpanW + 0.5, 0.005, 0.995);
        const v = THREE.MathUtils.clamp(vy / uvSpanH + 0.5, 0.005, 0.995);
        faceUvs.push(u, v);
      } else {
        skinVerts.push(vx, vy, vz);
        skinNorms.push(nx, ny, nzk);
        skinUvs.push(uvAttr.getX(idx), uvAttr.getY(idx));
      }
    }
  }

  nonIdx.dispose();

  const mergedPos = new Float32Array(skinVerts.length + faceVerts.length);
  mergedPos.set(skinVerts, 0);
  mergedPos.set(faceVerts, skinVerts.length);

  const mergedNorm = new Float32Array(skinNorms.length + faceNorms.length);
  mergedNorm.set(skinNorms, 0);
  mergedNorm.set(faceNorms, skinNorms.length);

  const mergedUv = new Float32Array(skinUvs.length + faceUvs.length);
  mergedUv.set(skinUvs, 0);
  mergedUv.set(faceUvs, skinUvs.length);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));

  const skinCount = skinVerts.length / 3;
  const faceCount = faceVerts.length / 3;
  geo.addGroup(0, skinCount, 0);
  geo.addGroup(skinCount, faceCount, 1);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Custom lofted anime hair-ribbon geometry with a crisp faceted diamond cross-section,
 * natural root-to-tip Bezier curvature, sharp tapered point, and strand-aligned UVs.
 * Reproduces the exact sculpted faceted hair locks in image_73ef56b3.png (zero crude cones!).
 * Pivot sits cleanly at the lock root (0, 0, 0) and extends downward (-Y) by `length`.
 */
function createHairRibbonGeometry(opts: {
  width: number;
  length: number;
  thickness: number;
  curveX?: number;
  curveZ?: number;
  bulge?: number;
  segments?: number;
}): THREE.BufferGeometry {
  const segs = opts.segments ?? 5;
  const curveX = opts.curveX ?? 0;
  const curveZ = opts.curveZ ?? 0.025;
  const bulge = opts.bulge ?? 1.08;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 4-point diamond ring (front ridge, right edge, back ridge, left edge) per slice
  // gives clean sculpted two-plane light catches down the center of every hair lock!
  const ringVerts = 4;

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const y = -t * opts.length;

    // Width swells gently past the root, then tapers cleanly to a sharp blade tip
    const wProfile =
      t === 1
        ? 0.015
        : t < 0.25
          ? THREE.MathUtils.lerp(0.84, bulge, t / 0.25)
          : bulge * Math.pow(1 - (t - 0.25) / 0.75, 0.85);
    const thProfile = t === 1 ? 0.015 : Math.pow(1 - t, 0.75);

    const hw = opts.width * 0.5 * wProfile;
    const ht = opts.thickness * 0.5 * thProfile;

    // Smooth quadratic curve hugging head / flicking out at tip
    const cx = curveX * t * t;
    const cz = curveZ * Math.sin(t * Math.PI * 0.85) + curveZ * 0.35 * t * t;

    // 4 vertices around cross-section
    const ring: Array<[number, number, number, number]> = [
      [cx, y, cz + ht, 0.5], // 0: front crisp ridge
      [cx + hw, y, cz - ht * 0.15, 1.0], // 1: right edge
      [cx, y, cz - ht * 0.85, 0.5], // 2: back spine
      [cx - hw, y, cz - ht * 0.15, 0.0], // 3: left edge
    ];

    for (const [px, py, pz, u] of ring) {
      positions.push(px, py, pz);
      uvs.push(u, 1 - t);
    }
  }

  // Stitch side quads cleanly
  for (let s = 0; s < segs; s++) {
    const r0 = s * ringVerts;
    const r1 = (s + 1) * ringVerts;
    for (let k = 0; k < ringVerts; k++) {
      const kn = (k + 1) % ringVerts;
      const a = r0 + k;
      const b = r0 + kn;
      const c = r1 + kn;
      const d = r1 + k;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Cap root end cleanly
  indices.push(0, 1, 2, 0, 2, 3);

  const indexedGeo = new THREE.BufferGeometry();
  indexedGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  indexedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  indexedGeo.setIndex(indices);

  // Convert to non-indexed so flat faceted planes catch crisp Blender-style rim lighting
  // exactly like the sculpted hair facets in image_73ef56b3.png!
  const faceted = indexedGeo.toNonIndexed();
  indexedGeo.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

function createHairLockMesh(
  opts: Parameters<typeof createHairRibbonGeometry>[0],
  mat: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(createHairRibbonGeometry(opts), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Evaluates a point on the sculpted open-front waxed-cotton parka hood in head-center space.
 * - u in [0, 1]: sweeps right collar (-X) -> right temple -> top crown (+Y) -> left temple -> left collar (+X)
 * - v in [0, 1]: sweeps front brim opening (+Z) -> back crown & closed center-back seam (-Z)
 * - inset: 0 for outer shell, >0 for recessed dark inner lining (guarantees clean cloth thickness)
 */
export function sampleWearableHoodPoint(u: number, v: number, inset = 0): THREE.Vector3 {
  const s = u * 2 - 1; // -1 (right bottom) .. 0 (top center) .. +1 (left bottom)
  const absS = Math.abs(s);
  const signS = s < 0 ? -1 : 1;

  // Tailored rounded-box squircle arch (p = 3.35) giving >= 2.2cm clearance at every R6 head corner
  // while flaring cleanly down the cheeks outside the orange knit muffler (|x| <= 0.208m)
  let px: number;
  let py: number;
  if (absS <= 0.62) {
    const archAngle = (absS / 0.62) * (Math.PI * 0.5);
    const rawX = signS * Math.sin(archAngle);
    const rawY = Math.cos(archAngle);
    const superR = Math.pow(
      Math.pow(Math.abs(rawX), 3.35) + Math.pow(Math.abs(rawY), 3.35),
      -1 / 3.35,
    );
    const profileBoost = 0.26 + 0.74 * superR;
    px = rawX * profileBoost;
    py = rawY * profileBoost;
  } else {
    const dropT = (absS - 0.62) / 0.38; // 0 at mid-cheek -> 1 at lower collar
    px = signS * (1.0 - dropT * 0.025);
    py = -dropT * 0.94;
  }

  // Gentle mid-hood cloth billow & smooth rear dome closure onto center-back vertical seam (x = 0)
  const billow = Math.sin(Math.min(1, v * 1.18) * Math.PI) * 0.016;
  const backT = Math.max(0, (v - 0.6) / 0.4);
  const widthClose = Math.pow(Math.max(0, 1 - backT * backT), 0.55);
  const clothRipple = Math.sin(v * Math.PI * 2.4 + absS * 1.4) * 0.0032 * (1 - backT);

  const halfW = Math.max(0, (0.262 + billow + clothRipple - inset) * widthClose);
  const halfHTop = 0.244 + billow * 0.65 - inset - Math.pow(v, 2.2) * 0.02;
  const halfHBottom = 0.262 - inset * 0.4;
  const centerY = 0.022 - v * 0.012;

  const x = px * halfW;
  const y = centerY + (py >= 0 ? py * halfHTop : py * halfHBottom);

  // Front opening projects cleanly over the forehead/bangs (+0.234) and sweeps back along the cheeks (+0.138)
  const zFront = 0.234 - Math.pow(absS, 1.35) * 0.096;
  // Classic relaxed expedition parka back silhouette clearing the head & backpack cleanly
  const zBack = -0.288 + Math.pow(absS, 1.45) * 0.044 + inset * 0.85;
  const z = THREE.MathUtils.lerp(zFront, zBack, Math.pow(v, 0.94));

  return new THREE.Vector3(x, y, z);
}

/**
 * Builds a smooth watertight parametric cloth shell for either the outer parka hood
 * (invert = false, outward normals) or recessed dark inner lining (invert = true, inward normals).
 */
function buildWearableHoodShellGeometry(
  inset: number,
  invert: boolean,
  uSegs = 32,
  vSegs = 22,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= vSegs; j++) {
    const v = j / vSegs;
    for (let i = 0; i <= uSegs; i++) {
      const u = i / uSegs;
      const p = sampleWearableHoodPoint(u, v, inset);
      positions.push(p.x, p.y, p.z);
      uvs.push(u * 1.5, v * 1.15);
    }
  }

  const stride = uSegs + 1;
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      if (invert) {
        indices.push(a, d, b, a, c, d);
      } else {
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds the exact Blueprint 1 + Close-Up Reference R6 Expedition Traveler with:
 * - Realistic calm anime-blocky face (off-white sclera, dark upper lids, crisp brows, subtle skin grain)
 * - Sculpted faceted curved hair ribbons matching image_73ef56b3.png (signature center bang, ahoge, side tufts)
 * - Thin-shell articulated parka skirts (Rule #14: zero knee/thigh clipping when walking or riding)
 * - 2-segment articulated muffler tails + reactive hair locks (Rule #15: natural wind & stride flow)
 * - Multi-channel Sobel-normal PBR fabrics, knit wool, combed hair, distressed leather, and exposed material slots
 */
export function buildExpeditionTraveler(maxAnisotropy = 8): R6RigInstance {
  // 1. Waxed Heavy Cotton Parka (MeshPhysicalMaterial with fabric sheen + Sobel normal)
  const parkaPbr = createWeatheredFabricSet({
    baseHex: '#52737c',
    midHex: '#426069',
    darkHex: '#2f474f',
    highlightHex: '#70939c',
    seed: 101,
    anisotropy: maxAnisotropy,
    repeat: 1.6,
    normalStrength: 2.3,
    waxed: true,
  });
  const parkaMat = new THREE.MeshPhysicalMaterial({
    map: parkaPbr.map,
    normalMap: parkaPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: parkaPbr.roughnessMap,
    roughness: 0.9,
    metalness: 0.02,
    sheen: 0.14,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color(0x6d8e98),
  });

  const parkaTrimMat = new THREE.MeshPhysicalMaterial({
    color: 0x3b565e,
    normalMap: parkaPbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.88,
    metalness: 0.02,
    sheen: 0.1,
    sheenRoughness: 0.88,
    sheenColor: new THREE.Color(0x5b7c86),
  });

  // 2. Dark Umber Inner Tunic
  const tunicPbr = createWeatheredFabricSet({
    baseHex: '#433831',
    midHex: '#352c26',
    darkHex: '#241d19',
    highlightHex: '#5a4c42',
    seed: 104,
    anisotropy: maxAnisotropy,
    repeat: 1.8,
  });
  const tunicMat = new THREE.MeshStandardMaterial({
    map: tunicPbr.map,
    normalMap: tunicPbr.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: tunicPbr.roughnessMap,
    roughness: 0.94,
    metalness: 0.0,
  });

  // 3. Heavy Charcoal Twill Trousers
  const pantsPbr = createWeatheredFabricSet({
    baseHex: '#2c3037',
    midHex: '#22262c',
    darkHex: '#181b20',
    highlightHex: '#3e444e',
    seed: 108,
    anisotropy: maxAnisotropy,
    repeat: 1.6,
    normalStrength: 2.1,
  });
  const pantsMat = new THREE.MeshPhysicalMaterial({
    map: pantsPbr.map,
    normalMap: pantsPbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: pantsPbr.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
    sheen: 0.22,
    sheenRoughness: 0.84,
    sheenColor: new THREE.Color(0x525a66),
  });

  // 4. Chunky Fisherman-Rib Knitted Wool Rust Scarf (strong 3D yarn normal + soft wool sheen)
  const scarfPbr = createKnitWoolSet(115, maxAnisotropy);
  const scarfMat = new THREE.MeshPhysicalMaterial({
    map: scarfPbr.map,
    normalMap: scarfPbr.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: scarfPbr.roughnessMap,
    roughness: 0.96,
    metalness: 0.0,
    sheen: 0.22,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0xd87a56),
  });

  // 5. Coarse Expedition Canvas Backpack
  const canvasPbr = createWeatheredFabricSet({
    baseHex: '#ab9677',
    midHex: '#927e60',
    darkHex: '#716046',
    highlightHex: '#c7b596',
    seed: 121,
    anisotropy: maxAnisotropy,
    repeat: 1.5,
    normalStrength: 2.6,
  });
  const canvasMat = new THREE.MeshPhysicalMaterial({
    map: canvasPbr.map,
    normalMap: canvasPbr.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: canvasPbr.roughnessMap,
    roughness: 0.94,
    metalness: 0.02,
    sheen: 0.25,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0xd5c5a8),
  });

  const bedrollPbr = createWeatheredFabricSet({
    baseHex: '#bfb398',
    midHex: '#a5987e',
    darkHex: '#827660',
    highlightHex: '#d7ccb4',
    seed: 129,
    anisotropy: maxAnisotropy,
    repeat: 1.6,
  });
  const bedrollMat = new THREE.MeshStandardMaterial({
    map: bedrollPbr.map,
    normalMap: bedrollPbr.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: bedrollPbr.roughnessMap,
    roughness: 0.95,
    metalness: 0.0,
  });
  const bedrollEndMat = new THREE.MeshStandardMaterial({
    map: createBedrollSpiralTexture(maxAnisotropy),
    roughness: 0.92,
    metalness: 0.0,
  });

  // 6. Distressed Full-Grain Leather (Straps & Hiking Boots)
  const leatherPbr = createDistressedLeatherSet('#66452f', '#442b1b', '#8d6447', 137, maxAnisotropy);
  const leatherMat = new THREE.MeshStandardMaterial({
    map: leatherPbr.map,
    normalMap: leatherPbr.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: leatherPbr.roughnessMap,
    roughness: 0.85,
    metalness: 0.05,
  });

  const bootPbr = createDistressedLeatherSet('#573927', '#362115', '#7b553d', 142, maxAnisotropy);
  const bootMat = new THREE.MeshStandardMaterial({
    map: bootPbr.map,
    normalMap: bootPbr.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: bootPbr.roughnessMap,
    roughness: 0.82,
    metalness: 0.05,
  });

  const bootSoleMat = new THREE.MeshStandardMaterial({
    color: 0x261f1c,
    roughness: 0.9,
    metalness: 0.02,
  });

  // 7. Patinated Aged Brass Buckles
  const brassPbr = createMetalPbrSet({
    baseHex: '#c59d49',
    darkHex: '#7d5f24',
    lightHex: '#e6c97a',
    style: 'brass',
    seed: 149,
    anisotropy: maxAnisotropy,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    map: brassPbr.map,
    normalMap: brassPbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: brassPbr.roughnessMap,
    metalness: 0.66,
    roughness: 0.94,
  });

  // 8. Realistic Soft Matte Skin matched identically to faceMat border (#e8c5a2) for zero UV seam
  const skinNormal = createSkinMicroNormalTexture(207, maxAnisotropy);
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe8c5a2,
    normalMap: skinNormal,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughness: 0.64,
    metalness: 0.0,
  });

  const face = createTravelerFaceController(maxAnisotropy);
  const faceMat = new THREE.MeshStandardMaterial({
    map: face.texture,
    normalMap: skinNormal,
    normalScale: new THREE.Vector2(0.14, 0.14),
    roughness: 0.64,
    metalness: 0.0,
  });

  // 9. Combed Faceted Dark Hair (rich dark charcoal-espresso tones matching image_73ef56b3.png)
  const hairPbr = createCombedHairSet(155, maxAnisotropy);
  const hairMat = new THREE.MeshPhysicalMaterial({
    map: hairPbr.map,
    normalMap: hairPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: hairPbr.roughnessMap,
    color: 0xc2b8b0,
    roughness: 0.68,
    metalness: 0.02,
    sheen: 0.08,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0x5c5048),
  });
  const hairCrownMat = new THREE.MeshPhysicalMaterial({
    map: hairPbr.map,
    normalMap: hairPbr.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: hairPbr.roughnessMap,
    color: 0xd0c6be,
    roughness: 0.64,
    metalness: 0.03,
    sheen: 0.1,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(0x6b5d53),
  });

  // --- BlockRig R6 Motor6D Joint Hierarchy ---
  const root = new THREE.Group();
  root.name = 'R6_ExpeditionTraveler';

  const pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, R6_DIMENSIONS.hipY, 0);
  root.add(pelvis);

  const torso = new THREE.Group();
  torso.name = 'Torso';
  pelvis.add(torso);

  const neck = new THREE.Group();
  neck.name = 'Neck';
  neck.position.set(0, R6_DIMENSIONS.neckY, 0);
  torso.add(neck);

  const head = new THREE.Group();
  head.name = 'Head';
  neck.add(head);

  const leftShoulder = new THREE.Group();
  leftShoulder.name = 'LeftShoulder';
  leftShoulder.position.set(R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);
  torso.add(leftShoulder);

  const leftArm = new THREE.Group();
  leftArm.name = 'LeftArm';
  leftShoulder.add(leftArm);

  const leftElbow = new THREE.Group();
  leftElbow.name = 'LeftElbow';
  leftElbow.position.set(0, -0.22, 0);
  leftArm.add(leftElbow);

  const leftWrist = new THREE.Group();
  leftWrist.name = 'LeftWrist';
  leftWrist.position.set(0, -0.24, 0);
  leftElbow.add(leftWrist);

  const rightShoulder = new THREE.Group();
  rightShoulder.name = 'RightShoulder';
  rightShoulder.position.set(-R6_DIMENSIONS.shoulderOffsetX, R6_DIMENSIONS.shoulderY, 0);
  torso.add(rightShoulder);

  const rightArm = new THREE.Group();
  rightArm.name = 'RightArm';
  rightShoulder.add(rightArm);

  const rightElbow = new THREE.Group();
  rightElbow.name = 'RightElbow';
  rightElbow.position.set(0, -0.22, 0);
  rightArm.add(rightElbow);

  const rightWrist = new THREE.Group();
  rightWrist.name = 'RightWrist';
  rightWrist.position.set(0, -0.24, 0);
  rightElbow.add(rightWrist);

  const leftHip = new THREE.Group();
  leftHip.name = 'LeftHip';
  leftHip.position.set(R6_DIMENSIONS.hipOffsetX, 0, 0);
  pelvis.add(leftHip);

  const leftLeg = new THREE.Group();
  leftLeg.name = 'LeftLeg';
  leftHip.add(leftLeg);

  const leftKnee = new THREE.Group();
  leftKnee.name = 'LeftKnee';
  leftKnee.position.set(0, -0.28, 0);
  leftLeg.add(leftKnee);

  const rightHip = new THREE.Group();
  rightHip.name = 'RightHip';
  rightHip.position.set(-R6_DIMENSIONS.hipOffsetX, 0, 0);
  pelvis.add(rightHip);

  const rightLeg = new THREE.Group();
  rightLeg.name = 'RightLeg';
  rightHip.add(rightLeg);

  const rightKnee = new THREE.Group();
  rightKnee.name = 'RightKnee';
  rightKnee.position.set(0, -0.28, 0);
  rightLeg.add(rightKnee);

  // Trouser saddle bridge shown during Ride mode so outward-straddling hips connect seamlessly over the seat
  const pelvisBridge = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.135, 0.23, 3, 0.025), pantsMat);
  pelvisBridge.name = 'PelvisSaddleBridge';
  pelvisBridge.position.set(0, -0.02, 0);
  pelvisBridge.castShadow = true;
  pelvisBridge.receiveShadow = true;
  pelvisBridge.visible = false;
  pelvis.add(pelvisBridge);

  // =========================================================
  // 1. ENLARGED HEAD & BLUEPRINT-EXACT FACETED ANIME HAIR (image_2e371dc9.png)
  // =========================================================
  // Bigger, expressive softly beveled R6 head matching the close-up proportions cleanly inside the hood collar
  const headGeo = buildBeveledHeadGeometry(0.394, 0.376, 0.36, 0.05);
  const headMesh = new THREE.Mesh(headGeo, [skinMat, faceMat]);
  headMesh.name = 'HeadMesh';
  headMesh.position.set(0, 0.214, 0.008);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  head.add(headMesh);

  const hairGroup = new THREE.Group();
  hairGroup.name = 'SculptedCombedHair';
  hairGroup.position.set(0, 0.214, 0.008);
  head.add(hairGroup);

  // Every single hair piece stays 100% visible (ZERO baldness!) and physically lays flat under the hood!
  const backLockEntries: Array<{
    mesh: THREE.Mesh;
    x: number;
    y: number;
    z: number;
    rx: number;
    rz: number;
  }> = [];
  const sideWallEntries: Array<{ mesh: THREE.Mesh; side: 1 | -1 }> = [];
  const sideFlareEntries: Array<{
    mesh: THREE.Mesh;
    side: 1 | -1;
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
  }> = [];

  // Sculpted faceted dome crown hugging the enlarged rounded R6 head
  const crownGeo = new THREE.IcosahedronGeometry(0.256, 1);
  crownGeo.scale(1.04, 0.56, 0.92);
  const crownFaceted = crownGeo.toNonIndexed();
  crownGeo.dispose();
  crownFaceted.computeVertexNormals();
  const crownDome = new THREE.Mesh(crownFaceted, hairCrownMat);
  crownDome.position.set(0, 0.182, -0.024);
  crownDome.castShadow = true;
  crownDome.receiveShadow = true;
  hairGroup.add(crownDome);

  // Upper-front crown fullness cap so sculpted bangs spring seamlessly from crown
  const frontCap = new THREE.Mesh(new RoundedBoxGeometry(0.404, 0.104, 0.232, 2, 0.045), hairCrownMat);
  frontCap.position.set(0, 0.186, 0.042);
  frontCap.rotation.x = 0.08;
  frontCap.castShadow = true;
  hairGroup.add(frontCap);

  // Back of head layered hair shell (kept cleanly above the back parka hood opening — zero hair/hood clipping!)
  const backHairWall = new THREE.Mesh(new RoundedBoxGeometry(0.425, 0.265, 0.128, 2, 0.045), hairMat);
  backHairWall.position.set(0, 0.05, -0.156);
  backHairWall.castShadow = true;
  hairGroup.add(backHairWall);

  // Back layered sculpted hair ribbons terminating cleanly above the draped teal hood collar
  const backLocks: Array<[number, number, number, number, number, number, number]> = [
    [-0.156, 0.158, -0.186, 0.135, 0.232, -0.16, 0.18],
    [-0.054, 0.178, -0.204, 0.145, 0.246, -0.15, 0.06],
    [0.054, 0.178, -0.204, 0.145, 0.246, -0.15, -0.06],
    [0.156, 0.158, -0.186, 0.135, 0.232, -0.16, -0.18],
    [-0.112, 0.036, -0.194, 0.122, 0.148, -0.24, 0.2],
    [0.0, 0.032, -0.204, 0.132, 0.152, -0.26, 0.0],
    [0.112, 0.036, -0.194, 0.122, 0.148, -0.24, -0.2],
  ];
  for (const [x, y, z, w, len, rx, rz] of backLocks) {
    const lock = createHairLockMesh(
      { width: w, length: len, thickness: 0.068, curveZ: -0.03 },
      hairMat,
    );
    lock.position.set(x, y, z);
    lock.rotation.set(rx, 0, rz);
    hairGroup.add(lock);
    backLockEntries.push({ mesh: lock, x, y, z, rx, rz });
  }

  // --- Articulated Hair Pivot 1: Signature Crown Ahoge Cowlick ---
  const hairAhoge = new THREE.Group();
  hairAhoge.name = 'HairAhogePivot';
  hairAhoge.position.set(0.016, 0.295, -0.008);
  hairGroup.add(hairAhoge);

  const ahogeLock = createHairLockMesh(
    { width: 0.068, length: 0.142, thickness: 0.032, curveX: 0.052, curveZ: 0.022, bulge: 0.96 },
    hairCrownMat,
  );
  ahogeLock.rotation.set(0.16, 0, Math.PI + 0.44);
  hairAhoge.add(ahogeLock);

  const crownBackSweep = createHairLockMesh(
    { width: 0.115, length: 0.162, thickness: 0.054, curveX: 0.044, curveZ: -0.032 },
    hairCrownMat,
  );
  crownBackSweep.position.set(-0.048, -0.022, -0.022);
  crownBackSweep.rotation.set(-0.58, 0, 0.85);
  hairAhoge.add(crownBackSweep);

  // --- Articulated Hair Pivot 2: Front Bangs (split-center diamond bang + clean brow peeks!) ---
  const hairBangs = new THREE.Group();
  hairBangs.name = 'HairBangsPivot';
  hairBangs.position.set(0, 0.214, 0.164);
  hairGroup.add(hairBangs);

  // Signature central faceted bang dropping cleanly between both eyes
  const centerMainBang = createHairLockMesh(
    { width: 0.114, length: 0.202, thickness: 0.056, curveX: -0.02, curveZ: 0.042, bulge: 1.15 },
    hairCrownMat,
  );
  centerMainBang.position.set(0.006, 0.018, 0.014);
  centerMainBang.rotation.set(-0.06, 0, -0.04);
  hairBangs.add(centerMainBang);

  // Secondary shorter split lock tucking cleanly above inner-right eyebrow
  const centerSubRight = createHairLockMesh(
    { width: 0.09, length: 0.142, thickness: 0.048, curveX: 0.03, curveZ: 0.036, bulge: 1.06 },
    hairMat,
  );
  centerSubRight.position.set(0.072, 0.012, 0.01);
  centerSubRight.rotation.set(-0.06, 0, 0.3);
  hairBangs.add(centerSubRight);

  // Left-of-center diagonal lock creating the iconic forehead peek above viewer's left brow
  const leftTempleBang = createHairLockMesh(
    { width: 0.106, length: 0.152, thickness: 0.052, curveX: -0.04, curveZ: 0.036, bulge: 1.08 },
    hairMat,
  );
  leftTempleBang.position.set(-0.064, 0.016, 0.01);
  leftTempleBang.rotation.set(-0.07, 0, -0.34);
  hairBangs.add(leftTempleBang);

  // Outer-left temple drape framing the outer corner of viewer's left eyebrow cleanly
  const outerLeftForehead = createHairLockMesh(
    { width: 0.108, length: 0.208, thickness: 0.052, curveX: -0.036, curveZ: 0.03 },
    hairMat,
  );
  outerLeftForehead.position.set(-0.136, -0.002, -0.006);
  outerLeftForehead.rotation.set(-0.06, 0.2, -0.32);
  hairBangs.add(outerLeftForehead);

  // Outer-right temple drape framing the outer corner of viewer's right eyebrow cleanly
  const outerRightForehead = createHairLockMesh(
    { width: 0.112, length: 0.212, thickness: 0.054, curveX: 0.036, curveZ: 0.03 },
    hairMat,
  );
  outerRightForehead.position.set(0.138, 0.0, -0.006);
  outerRightForehead.rotation.set(-0.06, -0.2, 0.3);
  hairBangs.add(outerRightForehead);

  // --- Articulated Hair Pivots 3 & 4: Side Cheek Locks & Signature Outward Anime Side Tufts ---
  const hairSideLeft = new THREE.Group();
  hairSideLeft.name = 'HairSideLeftPivot';
  hairSideLeft.position.set(0.194, 0.148, 0.008);
  hairGroup.add(hairSideLeft);

  const hairSideRight = new THREE.Group();
  hairSideRight.name = 'HairSideRightPivot';
  hairSideRight.position.set(-0.194, 0.148, 0.008);
  hairGroup.add(hairSideRight);

  const cheekLocks: Array<{ mesh: THREE.Mesh; side: 1 | -1 }> = [];

  const buildSideHairCluster = (pivot: THREE.Group, side: 1 | -1) => {
    // Temple side wall seamlessly sealing head edge (lays snug against temple under hood — never bald!)
    const sideWall = new THREE.Mesh(new RoundedBoxGeometry(0.078, 0.24, 0.288, 2, 0.028), hairMat);
    sideWall.position.set(side * -0.004, -0.075, -0.05);
    sideWall.castShadow = true;
    pivot.add(sideWall);
    sideWallEntries.push({ mesh: sideWall, side });

    // Sharp cheek-framing sideburn ribbon hugging tightly down past eye level to jawline
    const cheekLock = createHairLockMesh(
      { width: 0.09, length: 0.268, thickness: 0.048, curveX: side * -0.018, curveZ: 0.028 },
      hairMat,
    );
    cheekLock.position.set(side * 0.002, 0.022, 0.112);
    cheekLock.rotation.set(0.04, side * -0.16, side * -0.04);
    pivot.add(cheekLock);
    cheekLocks.push({ mesh: cheekLock, side });

    // Upper outward-flaring angular ear-tuft (folds smoothly flat down along cheek under hood!)
    const upperFlare = createHairLockMesh(
      { width: 0.106, length: 0.184, thickness: 0.058, curveX: side * 0.036, curveZ: 0.016 },
      hairCrownMat,
    );
    upperFlare.position.set(side * -0.008, 0.068, 0.006);
    upperFlare.rotation.set(-0.08, side * 0.12, side * 0.88);
    pivot.add(upperFlare);
    sideFlareEntries.push({
      mesh: upperFlare,
      side,
      x: side * -0.008,
      y: 0.068,
      z: 0.006,
      rx: -0.08,
      ry: side * 0.12,
      rz: side * 0.88,
    });

    // Mid outward-swept faceted tuft (folds flat down against side of head under hood)
    const midFlare = createHairLockMesh(
      { width: 0.112, length: 0.198, thickness: 0.058, curveX: side * 0.04, curveZ: 0.012 },
      hairMat,
    );
    midFlare.position.set(side * 0.002, 0.01, -0.018);
    midFlare.rotation.set(-0.1, side * 0.08, side * 0.62);
    pivot.add(midFlare);
    sideFlareEntries.push({
      mesh: midFlare,
      side,
      x: side * 0.002,
      y: 0.01,
      z: -0.018,
      rx: -0.1,
      ry: side * 0.08,
      rz: side * 0.62,
    });

    // Lower swept cheek-ear spike pointing outward-down (folds smoothly down under hood)
    const lowerFlare = createHairLockMesh(
      { width: 0.096, length: 0.176, thickness: 0.05, curveX: side * 0.032, curveZ: -0.01 },
      hairMat,
    );
    lowerFlare.position.set(side * 0.006, -0.05, -0.024);
    lowerFlare.rotation.set(-0.12, side * 0.05, side * 0.44);
    pivot.add(lowerFlare);
    sideFlareEntries.push({
      mesh: lowerFlare,
      side,
      x: side * 0.006,
      y: -0.05,
      z: -0.024,
      rx: -0.12,
      ry: side * 0.05,
      rz: side * 0.44,
    });
  };
  buildSideHairCluster(hairSideLeft, 1);
  buildSideHairCluster(hairSideRight, -1);

  // =========================================================
  // WEARABLE PARKA HOOD-UP HEAD SHELL (Nape-hinged inside `head` for smooth unfold & head tracking!)
  // =========================================================
  const hoodUpPivot = new THREE.Group();
  hoodUpPivot.name = 'WearableParkaHoodHinge';
  hoodUpPivot.position.set(0, 0.02, -0.16);
  hoodUpPivot.visible = false;
  head.add(hoodUpPivot);

  const hoodUpHeadGroup = new THREE.Group();
  hoodUpHeadGroup.name = 'WearableParkaHoodUpShell';
  hoodUpHeadGroup.position.set(0, 0.194, 0.168); // Combined offset === (0, 0.214, 0.008) exact head center!
  hoodUpPivot.add(hoodUpHeadGroup);

  // Outer waxed-cotton hood dome (uses parkaMat so custom Poly Haven fabrics skin it automatically!)
  const hoodUpOuterShell = new THREE.Mesh(
    buildWearableHoodShellGeometry(0, false, 34, 24),
    parkaMat,
  );
  hoodUpOuterShell.name = 'HoodUpOuterShell';
  hoodUpOuterShell.castShadow = true;
  hoodUpOuterShell.receiveShadow = true;
  hoodUpHeadGroup.add(hoodUpOuterShell);

  // Recessed dark-teal inner hood lining (inward-facing normals for authentic shadowed hood depth!)
  const hoodUpInnerLining = new THREE.Mesh(
    buildWearableHoodShellGeometry(0.013, true, 30, 20),
    parkaTrimMat,
  );
  hoodUpInnerLining.name = 'HoodUpInnerLining';
  hoodUpInnerLining.receiveShadow = true;
  hoodUpHeadGroup.add(hoodUpInnerLining);

  // Thick rolled waxed-cotton front opening arch bridging outer & inner hood shells cleanly
  const hoodFrontRimPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 28; i++) {
    hoodFrontRimPts.push(sampleWearableHoodPoint(i / 28, 0.0, 0.006));
  }
  const hoodFrontRim = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoodFrontRimPts), 44, 0.021, 14, false),
    parkaMat,
  );
  hoodFrontRim.name = 'HoodUpFrontRolledRim';
  hoodFrontRim.castShadow = true;
  hoodFrontRim.receiveShadow = true;
  hoodUpHeadGroup.add(hoodFrontRim);

  // Subtle dark trim piping tucked right inside the front brow visor edge
  const hoodBrowPipingPts: THREE.Vector3[] = [];
  for (let i = 3; i <= 25; i++) {
    const p = sampleWearableHoodPoint(i / 28, 0.03, 0.012);
    hoodBrowPipingPts.push(p);
  }
  const hoodBrowPiping = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoodBrowPipingPts), 32, 0.01, 10, false),
    parkaTrimMat,
  );
  hoodBrowPiping.name = 'HoodUpInnerPiping';
  hoodUpHeadGroup.add(hoodBrowPiping);

  // Raised tailored center-top-to-back parka hood stitch ridge
  const hoodCenterSeamPts: THREE.Vector3[] = [];
  for (let j = 0; j <= 16; j++) {
    hoodCenterSeamPts.push(sampleWearableHoodPoint(0.5, j / 16, -0.004));
  }
  for (let k = 1; k <= 10; k++) {
    hoodCenterSeamPts.push(sampleWearableHoodPoint(0.5 + (k / 10) * 0.48, 1.0, -0.004));
  }
  const hoodUpCenterSeam = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoodCenterSeamPts), 36, 0.0075, 8, false),
    parkaTrimMat,
  );
  hoodUpCenterSeam.name = 'HoodUpCenterSeam';
  hoodUpHeadGroup.add(hoodUpCenterSeam);

  // =========================================================
  // 2. TORSO, HOODED TEAL PARKA, THIN-SHELL REACTIVE SKIRTS & KNIT SCARF
  // =========================================================
  const innerTunic = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.55, 0.255, 2, 0.02), tunicMat);
  innerTunic.position.set(0, 0.295, -0.005);
  innerTunic.castShadow = true;
  innerTunic.receiveShadow = true;
  torso.add(innerTunic);

  const parkaBack = new THREE.Mesh(new RoundedBoxGeometry(0.51, 0.56, 0.185, 3, 0.025), parkaMat);
  parkaBack.position.set(0, 0.30, -0.068);
  parkaBack.castShadow = true;
  parkaBack.receiveShadow = true;
  torso.add(parkaBack);

  for (const side of [-1, 1]) {
    const frontPanel = new THREE.Mesh(new RoundedBoxGeometry(0.21, 0.56, 0.155, 3, 0.022), parkaMat);
    frontPanel.position.set(side * 0.152, 0.30, 0.072);
    frontPanel.castShadow = true;
    frontPanel.receiveShadow = true;
    torso.add(frontPanel);

    const lapel = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.545, 0.024, 2, 0.006), parkaTrimMat);
    lapel.position.set(side * 0.052, 0.295, 0.145);
    torso.add(lapel);
  }

  // Rule #14: Articulated THIN-SHELL parka skirts positioned cleanly OUTSIDE the legs (z = ±0.145, x = ±0.262)
  // so legs NEVER penetrate or clip through the coat during walking or riding!
  const leftSkirt = new THREE.Group();
  leftSkirt.name = 'LeftParkaSkirtPivot';
  leftSkirt.position.set(0.156, 0.03, 0.142);
  torso.add(leftSkirt);

  const rightSkirt = new THREE.Group();
  rightSkirt.name = 'RightParkaSkirtPivot';
  rightSkirt.position.set(-0.156, 0.03, 0.142);
  torso.add(rightSkirt);

  const buildFrontSkirtShell = (parent: THREE.Group, side: 1 | -1) => {
    // Thin outer cloth shell (depth 0.044m) whose inner surface sits cleanly outside the trouser front (z +0.118)
    const panel = new THREE.Mesh(new RoundedBoxGeometry(0.232, 0.235, 0.044, 3, 0.014), parkaMat);
    panel.position.set(0, -0.112, 0);
    panel.castShadow = true;
    panel.receiveShadow = true;
    parent.add(panel);

    const hemTrim = new THREE.Mesh(new RoundedBoxGeometry(0.236, 0.02, 0.048, 2, 0.006), parkaTrimMat);
    hemTrim.position.set(0, -0.222, 0);
    parent.add(hemTrim);

    const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.092, 0.072, 0.02, 2, 0.008), parkaTrimMat);
    pocket.position.set(side * 0.016, -0.088, 0.024);
    parent.add(pocket);
  };
  buildFrontSkirtShell(leftSkirt, 1);
  buildFrontSkirtShell(rightSkirt, -1);

  const backSkirt = new THREE.Group();
  backSkirt.name = 'BackParkaSkirtPivot';
  backSkirt.position.set(0, 0.03, -0.146);
  torso.add(backSkirt);

  const backSkirtShell = new THREE.Mesh(new RoundedBoxGeometry(0.538, 0.238, 0.046, 3, 0.015), parkaMat);
  backSkirtShell.position.set(0, -0.114, 0);
  backSkirtShell.castShadow = true;
  backSkirtShell.receiveShadow = true;
  backSkirt.add(backSkirtShell);

  // Outer side skirt shells sealing the coat silhouette cleanly on left & right hips
  const leftSideSkirt = new THREE.Group();
  leftSideSkirt.name = 'LeftSideSkirtPivot';
  leftSideSkirt.position.set(0.262, 0.03, 0.0);
  torso.add(leftSideSkirt);

  const rightSideSkirt = new THREE.Group();
  rightSideSkirt.name = 'RightSideSkirtPivot';
  rightSideSkirt.position.set(-0.262, 0.03, 0.0);
  torso.add(rightSideSkirt);

  for (const sidePivot of [leftSideSkirt, rightSideSkirt]) {
    const sideShell = new THREE.Mesh(new RoundedBoxGeometry(0.038, 0.23, 0.285, 3, 0.014), parkaMat);
    sideShell.position.set(0, -0.11, -0.002);
    sideShell.castShadow = true;
    sideShell.receiveShadow = true;
    sidePivot.add(sideShell);
  }

  // =========================================================
  // SCULPTED DRAPED TEAL BACK PARKA HOOD (OUTER CAVITY — ZERO SCARF OVERLAP!)
  // Wraps cleanly around left jaw -> back cowl -> right jaw with inner clearance >= 0.228m,
  // while the orange knit muffler runs cleanly INSIDE (outer radius <= 0.210m)!
  // =========================================================
  const hoodGroup = new THREE.Group();
  hoodGroup.name = 'SculptedParkaBackHood';
  torso.add(hoodGroup);

  // 1. Continuous U-shaped rolled teal hood lip rising gently beside left & right cheeks (open in front!)
  const hoodRimCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.228, 0.575, 0.118),
    new THREE.Vector3(0.268, 0.624, 0.028),
    new THREE.Vector3(0.264, 0.648, -0.095),
    new THREE.Vector3(0.165, 0.642, -0.205),
    new THREE.Vector3(0.0, 0.634, -0.236),
    new THREE.Vector3(-0.165, 0.642, -0.205),
    new THREE.Vector3(-0.264, 0.648, -0.095),
    new THREE.Vector3(-0.268, 0.624, 0.028),
    new THREE.Vector3(-0.228, 0.575, 0.118),
  ]);
  const hoodOuterRim = new THREE.Mesh(
    new THREE.TubeGeometry(hoodRimCurve, 44, 0.042, 16, false),
    parkaMat,
  );
  hoodOuterRim.castShadow = true;
  hoodOuterRim.receiveShadow = true;
  hoodGroup.add(hoodOuterRim);

  // Soft dark-teal inner hood lining recessed along the inner edge of the open collar
  const hoodLiningCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.214, 0.585, 0.088),
    new THREE.Vector3(0.244, 0.616, -0.008),
    new THREE.Vector3(0.232, 0.628, -0.118),
    new THREE.Vector3(0.135, 0.622, -0.198),
    new THREE.Vector3(0.0, 0.616, -0.218),
    new THREE.Vector3(-0.135, 0.622, -0.198),
    new THREE.Vector3(-0.232, 0.628, -0.118),
    new THREE.Vector3(-0.244, 0.616, -0.008),
    new THREE.Vector3(-0.214, 0.585, 0.088),
  ]);
  const hoodInnerLining = new THREE.Mesh(
    new THREE.TubeGeometry(hoodLiningCurve, 36, 0.026, 12, false),
    parkaTrimMat,
  );
  hoodGroup.add(hoodInnerLining);

  // 2. Sculpted folded back hood cowl draping cleanly over the upper back right above the backpack
  const hoodCowlFoldCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.238, 0.582, -0.085),
    new THREE.Vector3(0.195, 0.606, -0.225),
    new THREE.Vector3(0.085, 0.614, -0.285),
    new THREE.Vector3(0.0, 0.612, -0.302),
    new THREE.Vector3(-0.085, 0.614, -0.285),
    new THREE.Vector3(-0.195, 0.606, -0.225),
    new THREE.Vector3(-0.238, 0.582, -0.085),
  ]);
  const hoodCowlFold = new THREE.Mesh(
    new THREE.TubeGeometry(hoodCowlFoldCurve, 36, 0.048, 14, false),
    parkaMat,
  );
  hoodCowlFold.scale.set(1.0, 0.82, 1.0);
  hoodCowlFold.position.y = 0.105;
  hoodCowlFold.castShadow = true;
  hoodCowlFold.receiveShadow = true;
  hoodGroup.add(hoodCowlFold);

  // Lower draped back hood body resting gracefully right above the backpack top flap (zero backpack clipping!)
  const hoodBackPouch = new THREE.Mesh(
    new RoundedBoxGeometry(0.435, 0.088, 0.175, 4, 0.038),
    parkaMat,
  );
  hoodBackPouch.position.set(0, 0.598, -0.218);
  hoodBackPouch.rotation.x = -0.15;
  hoodBackPouch.castShadow = true;
  hoodBackPouch.receiveShadow = true;
  hoodGroup.add(hoodBackPouch);

  // Crisp raised center-back hood stitch ridge
  const hoodCenterSeam = new THREE.Mesh(
    new RoundedBoxGeometry(0.024, 0.084, 0.165, 2, 0.008),
    parkaTrimMat,
  );
  hoodCenterSeam.position.set(0, 0.604, -0.226);
  hoodCenterSeam.rotation.x = -0.15;
  hoodGroup.add(hoodCenterSeam);

  // Lower collar base sealing hood seamlessly onto shoulder yoke (enclosing scarf underside completely)
  const hoodBaseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.228, 0.556, 0.075),
    new THREE.Vector3(0.258, 0.568, -0.045),
    new THREE.Vector3(0.212, 0.57, -0.188),
    new THREE.Vector3(0.0, 0.568, -0.228),
    new THREE.Vector3(-0.212, 0.57, -0.188),
    new THREE.Vector3(-0.258, 0.568, -0.045),
    new THREE.Vector3(-0.228, 0.556, 0.075),
  ]);
  const hoodBaseCollar = new THREE.Mesh(
    new THREE.TubeGeometry(hoodBaseCurve, 32, 0.04, 12, false),
    parkaMat,
  );
  hoodBaseCollar.castShadow = true;
  hoodGroup.add(hoodBaseCollar);

  // =========================================================
  // WEARABLE HOOD-UP NECK & SHOULDER GUSSET (on `torso`, visible ONLY when hoodUp = true)
  // Bridges the hood base smoothly onto the parka shoulders OUTSIDE the orange muffler (zero overlap!)
  // =========================================================
  const hoodUpNeckCollar = new THREE.Group();
  hoodUpNeckCollar.name = 'WearableHoodNeckGusset';
  hoodUpNeckCollar.visible = false;
  torso.add(hoodUpNeckCollar);

  // Flared outer teal shoulder-neck collar wrapping behind & beside the orange muffler (|x| >= 0.232m)
  const hoodUpCollarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.228, 0.568, 0.128),
    new THREE.Vector3(0.256, 0.586, 0.015),
    new THREE.Vector3(0.246, 0.594, -0.115),
    new THREE.Vector3(0.145, 0.592, -0.218),
    new THREE.Vector3(0.0, 0.59, -0.242),
    new THREE.Vector3(-0.145, 0.592, -0.218),
    new THREE.Vector3(-0.246, 0.594, -0.115),
    new THREE.Vector3(-0.256, 0.586, 0.015),
    new THREE.Vector3(-0.228, 0.568, 0.128),
  ]);
  const hoodUpCollarBase = new THREE.Mesh(
    new THREE.TubeGeometry(hoodUpCollarCurve, 40, 0.042, 14, false),
    parkaMat,
  );
  hoodUpCollarBase.castShadow = true;
  hoodUpCollarBase.receiveShadow = true;
  hoodUpNeckCollar.add(hoodUpCollarBase);

  // Soft back-nape cloth bridge sealing the neck gap cleanly even during ±45° head turns or Ride lean
  const hoodUpNapeBridge = new THREE.Mesh(
    new RoundedBoxGeometry(0.415, 0.135, 0.115, 3, 0.036),
    parkaMat,
  );
  hoodUpNapeBridge.position.set(0, 0.618, -0.205);
  hoodUpNapeBridge.castShadow = true;
  hoodUpNapeBridge.receiveShadow = true;
  hoodUpNeckCollar.add(hoodUpNapeBridge);

  // Waxed-cotton parka hood drawstrings + aged brass aglets draping neatly outside the scarf tails
  for (const side of [-1, 1]) {
    const cordCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.212, 0.588, 0.148),
      new THREE.Vector3(side * 0.174, 0.535, 0.188),
      new THREE.Vector3(side * 0.162, 0.452, 0.194),
      new THREE.Vector3(side * 0.158, 0.388, 0.184),
    ]);
    const cord = new THREE.Mesh(
      new THREE.TubeGeometry(cordCurve, 16, 0.0055, 8, false),
      parkaTrimMat,
    );
    cord.castShadow = true;
    hoodUpNeckCollar.add(cord);

    const aglet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.007, 0.0065, 0.022, 8),
      brassMat,
    );
    aglet.position.set(side * 0.158, 0.376, 0.183);
    hoodUpNeckCollar.add(aglet);
  }

  // Front backpack leather shoulder straps + brass buckles
  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(new RoundedBoxGeometry(0.056, 0.45, 0.026, 2, 0.008), leatherMat);
    strap.position.set(side * 0.195, 0.34, 0.155);
    strap.castShadow = true;
    torso.add(strap);

    const strapTop = new THREE.Mesh(new RoundedBoxGeometry(0.058, 0.032, 0.31, 2, 0.008), leatherMat);
    strapTop.position.set(side * 0.195, 0.578, 0.0);
    torso.add(strapTop);

    const buckle = new THREE.Mesh(new RoundedBoxGeometry(0.064, 0.042, 0.032, 2, 0.005), brassMat);
    buckle.position.set(side * 0.195, 0.24, 0.158);
    torso.add(buckle);
  }

  // --- Chunky Knit Rust-Orange Muffler Tucked STRICTLY INSIDE the Hood Collar (ZERO overlap!) ---
  const scarfGroup = new THREE.Group();
  scarfGroup.name = 'RustKnitScarf';
  torso.add(scarfGroup);

  // Upper plush chin-hugging fold: full in front (+Z), smoothly tucked inside hood cavity on sides & back!
  const scarfUpperLoop = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0.0, 0.606, 0.192),
      new THREE.Vector3(0.145, 0.614, 0.145),
      new THREE.Vector3(0.172, 0.616, 0.022),
      new THREE.Vector3(0.14, 0.608, -0.105),
      new THREE.Vector3(0.0, 0.602, -0.146),
      new THREE.Vector3(-0.14, 0.608, -0.105),
      new THREE.Vector3(-0.172, 0.616, 0.022),
      new THREE.Vector3(-0.145, 0.614, 0.145),
    ],
    true,
  );
  const scarfRingUpper = new THREE.Mesh(
    new THREE.TubeGeometry(scarfUpperLoop, 44, 0.036, 14, true),
    scarfMat,
  );
  scarfRingUpper.castShadow = true;
  scarfRingUpper.receiveShadow = true;
  scarfGroup.add(scarfRingUpper);

  // Lower draped wool fold dipping gently in a warm front V and routing cleanly inside the teal hood!
  const scarfLowerLoop = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0.0, 0.554, 0.198),
      new THREE.Vector3(0.145, 0.57, 0.148),
      new THREE.Vector3(0.17, 0.584, 0.024),
      new THREE.Vector3(0.136, 0.585, -0.096),
      new THREE.Vector3(0.0, 0.582, -0.134),
      new THREE.Vector3(-0.136, 0.585, -0.096),
      new THREE.Vector3(-0.17, 0.584, 0.024),
      new THREE.Vector3(-0.145, 0.57, 0.148),
    ],
    true,
  );
  const scarfRingLower = new THREE.Mesh(
    new THREE.TubeGeometry(scarfLowerLoop, 44, 0.04, 14, true),
    scarfMat,
  );
  scarfRingLower.castShadow = true;
  scarfRingLower.receiveShadow = true;
  scarfGroup.add(scarfRingLower);

  const scarfKnot = new THREE.Mesh(new RoundedBoxGeometry(0.165, 0.092, 0.084, 3, 0.03), scarfMat);
  scarfKnot.position.set(0.01, 0.536, 0.184);
  scarfKnot.rotation.z = -0.1;
  scarfKnot.castShadow = true;
  scarfGroup.add(scarfKnot);

  // Rule #15: Articulated 2-segment muffler cloth chains (Left & Right tails swing naturally!)
  const buildArticulatedScarfTail = (
    namePrefix: string,
    xPos: number,
    upperLen: number,
    lowerLen: number,
  ): { upper: THREE.Group; lower: THREE.Group } => {
    const upper = new THREE.Group();
    upper.name = `${namePrefix}Upper`;
    upper.position.set(xPos, 0.515, 0.184);
    scarfGroup.add(upper);

    const upperMesh = new THREE.Mesh(
      new RoundedBoxGeometry(0.105, upperLen + 0.02, 0.034, 3, 0.012),
      scarfMat,
    );
    upperMesh.position.y = -upperLen * 0.5;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    upper.add(upperMesh);

    const lower = new THREE.Group();
    lower.name = `${namePrefix}Lower`;
    lower.position.set(0, -upperLen, 0);
    upper.add(lower);

    const lowerMesh = new THREE.Mesh(
      new RoundedBoxGeometry(0.104, lowerLen + 0.016, 0.032, 3, 0.012),
      scarfMat,
    );
    lowerMesh.position.y = -lowerLen * 0.5;
    lowerMesh.castShadow = true;
    lowerMesh.receiveShadow = true;
    lower.add(lowerMesh);

    // 5 tasseled knit fringes hanging from lower cloth tip
    for (let f = 0; f < 5; f++) {
      const fx = -0.04 + f * 0.02;
      const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0045, 0.056, 6), scarfMat);
      tassel.position.set(fx, -lowerLen - 0.024, 0);
      lower.add(tassel);
    }

    return { upper, lower };
  };

  const leftTail = buildArticulatedScarfTail('ScarfLeft', -0.095, 0.145, 0.13);
  const rightTail = buildArticulatedScarfTail('ScarfRight', 0.088, 0.165, 0.155);

  // =========================================================
  // 3. BLOCKY R6 ARMS WITH ARTICULATED ELBOW & WRIST RIG JOINTS
  // Classic seamless R6 silhouette when straight; clean natural bending with zero joint gaps!
  // =========================================================
  const buildArmAssembly = (
    upperParent: THREE.Group,
    elbowParent: THREE.Group,
    wristParent: THREE.Group,
    side: 1 | -1,
  ) => {
    // Upper sleeve (spans y = +0.05 down to -0.255, generously overlapping elbow ball at y = -0.22)
    const upperSleeve = new THREE.Mesh(
      new RoundedBoxGeometry(0.206, 0.305, 0.22, 3, 0.03),
      parkaMat,
    );
    upperSleeve.position.set(0, -0.1025, 0);
    upperSleeve.castShadow = true;
    upperSleeve.receiveShadow = true;
    upperParent.add(upperSleeve);

    // Lower forearm sleeve (on elbowPivot at y = -0.22; overlaps upper elbow cleanly when bent up to 130°)
    const lowerSleeve = new THREE.Mesh(
      new RoundedBoxGeometry(0.201, 0.25, 0.215, 3, 0.03),
      parkaMat,
    );
    lowerSleeve.position.set(0, -0.08, 0);
    lowerSleeve.castShadow = true;
    lowerSleeve.receiveShadow = true;
    elbowParent.add(lowerSleeve);

    const cuff = new THREE.Mesh(new RoundedBoxGeometry(0.222, 0.095, 0.236, 3, 0.018), parkaMat);
    cuff.position.set(0, -0.195, 0);
    cuff.castShadow = true;
    cuff.receiveShadow = true;
    elbowParent.add(cuff);

    const cuffTrim = new THREE.Mesh(new RoundedBoxGeometry(0.212, 0.02, 0.226, 2, 0.005), parkaTrimMat);
    cuffTrim.position.set(0, -0.24, 0);
    elbowParent.add(cuffTrim);

    // Articulated blocky R6 hand on wristPivot (y = -0.24 inside elbow === -0.46 total!)
    const hand = new THREE.Mesh(new RoundedBoxGeometry(0.176, 0.115, 0.184, 3, 0.022), skinMat);
    hand.position.set(side * -0.004, -0.048, 0);
    hand.castShadow = true;
    hand.receiveShadow = true;
    wristParent.add(hand);

    // Subtle sculpted inner thumb pad so one-handed hood grabs & grips read naturally up close
    const thumb = new THREE.Mesh(new RoundedBoxGeometry(0.048, 0.068, 0.056, 2, 0.014), skinMat);
    thumb.position.set(side * -0.084, -0.036, 0.052);
    thumb.rotation.set(-0.18, 0, side * -0.22);
    thumb.castShadow = true;
    wristParent.add(thumb);
  };
  buildArmAssembly(leftArm, leftElbow, leftWrist, 1);
  buildArmAssembly(rightArm, rightElbow, rightWrist, -1);

  // =========================================================
  // 4. BLOCKY R6 LEGS (ARTICULATED KNEE FOR RIDING) & LEATHER HIKING BOOTS
  // =========================================================
  const buildLegAssembly = (thighParent: THREE.Group, kneeParent: THREE.Group) => {
    // Upper thigh trouser segment (y = 0..-0.29)
    const upperTrouser = new THREE.Mesh(new RoundedBoxGeometry(0.228, 0.305, 0.235, 3, 0.022), pantsMat);
    upperTrouser.position.set(0, -0.145, 0);
    upperTrouser.castShadow = true;
    upperTrouser.receiveShadow = true;
    thighParent.add(upperTrouser);

    // Lower shin trouser segment overlapping knee cleanly (local on kneePivot at y = -0.28)
    const lowerTrouser = new THREE.Mesh(new RoundedBoxGeometry(0.224, 0.185, 0.23, 3, 0.022), pantsMat);
    lowerTrouser.position.set(0, -0.068, 0);
    lowerTrouser.castShadow = true;
    lowerTrouser.receiveShadow = true;
    kneeParent.add(lowerTrouser);

    // Hiking boot shaft, collar, toe box, sole & laces (shifted +0.28 into kneeParent space)
    const bootShaft = new THREE.Mesh(new RoundedBoxGeometry(0.242, 0.195, 0.258, 3, 0.022), bootMat);
    bootShaft.position.set(0, -0.24, 0.008);
    bootShaft.castShadow = true;
    bootShaft.receiveShadow = true;
    kneeParent.add(bootShaft);

    const bootCollar = new THREE.Mesh(new RoundedBoxGeometry(0.252, 0.042, 0.268, 2, 0.012), leatherMat);
    bootCollar.position.set(0, -0.155, 0.008);
    kneeParent.add(bootCollar);

    const toeBox = new THREE.Mesh(new RoundedBoxGeometry(0.234, 0.105, 0.105, 3, 0.024), bootMat);
    toeBox.position.set(0, -0.282, 0.132);
    toeBox.castShadow = true;
    kneeParent.add(toeBox);

    const sole = new THREE.Mesh(new RoundedBoxGeometry(0.254, 0.046, 0.335, 2, 0.01), bootSoleMat);
    sole.position.set(0, -0.357, 0.036);
    sole.castShadow = true;
    sole.receiveShadow = true;
    kneeParent.add(sole);

    const tongue = new THREE.Mesh(new RoundedBoxGeometry(0.105, 0.115, 0.02, 2, 0.006), leatherMat);
    tongue.position.set(0, -0.215, 0.138);
    kneeParent.add(tongue);

    for (let l = 0; l < 3; l++) {
      const ly = -0.18 - l * 0.032;
      const laceA = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.01, 0.012), bootSoleMat);
      laceA.position.set(0, ly, 0.148);
      laceA.rotation.z = 0.22;
      kneeParent.add(laceA);

      const laceB = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.01, 0.012), bootSoleMat);
      laceB.position.set(0, ly, 0.149);
      laceB.rotation.z = -0.22;
      kneeParent.add(laceB);

      for (const es of [-1, 1]) {
        const eyelet = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.012, 8), brassMat);
        eyelet.rotation.x = Math.PI / 2;
        eyelet.position.set(es * 0.048, ly, 0.145);
        kneeParent.add(eyelet);
      }
    }
  };
  buildLegAssembly(leftLeg, leftKnee);
  buildLegAssembly(rightLeg, rightKnee);

  // =========================================================
  // 5. EXPEDITION BACKPACK, SPIRAL BEDROLL & HANGING BRASS LANTERN
  // =========================================================
  const backpack = new THREE.Group();
  backpack.name = 'ExpeditionBackpack';
  backpack.position.set(0, 0.285, -0.255);
  torso.add(backpack);

  const packBody = new THREE.Mesh(new RoundedBoxGeometry(0.41, 0.455, 0.22, 3, 0.034), canvasMat);
  packBody.castShadow = true;
  packBody.receiveShadow = true;
  backpack.add(packBody);

  const topFlap = new THREE.Mesh(new RoundedBoxGeometry(0.425, 0.165, 0.238, 3, 0.03), canvasMat);
  topFlap.position.set(0, 0.165, -0.012);
  topFlap.castShadow = true;
  backpack.add(topFlap);

  const rearPouch = new THREE.Mesh(new RoundedBoxGeometry(0.275, 0.175, 0.08, 3, 0.02), canvasMat);
  rearPouch.position.set(0, -0.105, -0.135);
  rearPouch.castShadow = true;
  backpack.add(rearPouch);

  const rearPouchFlap = new THREE.Mesh(new RoundedBoxGeometry(0.285, 0.068, 0.09, 3, 0.016), canvasMat);
  rearPouchFlap.position.set(0, -0.042, -0.142);
  backpack.add(rearPouchFlap);

  for (const side of [-1, 1]) {
    const sidePocket = new THREE.Mesh(new RoundedBoxGeometry(0.072, 0.185, 0.145, 3, 0.02), canvasMat);
    sidePocket.position.set(side * 0.225, -0.085, -0.01);
    sidePocket.castShadow = true;
    backpack.add(sidePocket);

    const sidePocketFlap = new THREE.Mesh(new RoundedBoxGeometry(0.078, 0.048, 0.155, 2, 0.012), canvasMat);
    sidePocketFlap.position.set(side * 0.228, 0.0, -0.01);
    backpack.add(sidePocketFlap);
  }

  for (const side of [-1, 1]) {
    const sx = side * 0.105;
    const strapBack = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.44, 0.018, 2, 0.005), leatherMat);
    strapBack.position.set(sx, 0.015, -0.134);
    backpack.add(strapBack);

    const strapTop = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.02, 0.24, 2, 0.005), leatherMat);
    strapTop.position.set(sx, 0.252, -0.015);
    backpack.add(strapTop);

    const strapLower = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.17, 0.018, 2, 0.005), leatherMat);
    strapLower.position.set(sx, -0.105, -0.18);
    backpack.add(strapLower);

    const buckleUpper = new THREE.Mesh(new RoundedBoxGeometry(0.052, 0.044, 0.026, 2, 0.005), brassMat);
    buckleUpper.position.set(sx, 0.055, -0.142);
    backpack.add(buckleUpper);

    const buckleLower = new THREE.Mesh(new RoundedBoxGeometry(0.048, 0.036, 0.024, 2, 0.005), brassMat);
    buckleLower.position.set(sx, -0.078, -0.185);
    backpack.add(buckleLower);
  }

  const bedrollGroup = new THREE.Group();
  bedrollGroup.name = 'BackpackBedroll';
  bedrollGroup.position.set(0, -0.325, -0.015);
  backpack.add(bedrollGroup);

  const bedrollCyl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.094, 0.094, 0.56, 20),
    [bedrollMat, bedrollEndMat, bedrollEndMat],
  );
  bedrollCyl.rotation.z = Math.PI / 2;
  bedrollCyl.castShadow = true;
  bedrollCyl.receiveShadow = true;
  bedrollGroup.add(bedrollCyl);

  for (const side of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.096, 0.013, 8, 24), leatherMat);
    ring.rotation.y = Math.PI / 2;
    ring.position.set(side * 0.13, 0, 0);
    bedrollGroup.add(ring);

    const bedBuckle = new THREE.Mesh(new RoundedBoxGeometry(0.034, 0.038, 0.022, 2, 0.004), brassMat);
    bedBuckle.position.set(side * 0.13, 0, -0.102);
    bedrollGroup.add(bedBuckle);
  }

  // Empty pivot preserved cleanly in rig contract (back hurricane lantern removed per user request)
  const lanternPivot = new THREE.Group();
  lanternPivot.name = 'BackpackAccessoryPivot';
  lanternPivot.position.set(-0.275, 0.075, -0.02);
  backpack.add(lanternPivot);

  const contactShadow = createContactShadowPlane(0.46, 0.42, 0.42);
  root.add(contactShadow);

  const joints: R6Joints = {
    root,
    pelvis,
    torso,
    neck,
    head,
    leftShoulder,
    leftArm,
    leftElbow,
    leftWrist,
    rightShoulder,
    rightArm,
    rightElbow,
    rightWrist,
    leftHip,
    leftLeg,
    leftKnee,
    rightHip,
    rightLeg,
    rightKnee,
    pelvisBridge,
    leftSkirt,
    rightSkirt,
    backSkirt,
    leftSideSkirt,
    rightSideSkirt,
    scarfLeftUpper: leftTail.upper,
    scarfLeftLower: leftTail.lower,
    scarfRightUpper: rightTail.upper,
    scarfRightLower: rightTail.lower,
    hairAhoge,
    hairBangs,
    hairSideLeft,
    hairSideRight,
    backpack,
    lanternPivot,
  };

  const jointHelpers = buildJointDebugHelpers(joints);
  root.add(jointHelpers);

  contactShadow.visible = false;
  placeOnFloor(root, 0);
  contactShadow.visible = true;
  contactShadow.position.y = 0.002;

  const setShowJoints = (visible: boolean) => {
    jointHelpers.visible = visible;
    for (const key of Object.keys(jointHelpers.userData)) {
      const marker = jointHelpers.userData[key];
      if (marker instanceof THREE.Object3D) {
        marker.visible = visible;
      }
    }
  };
  setShowJoints(false);

  /**
   * Drives the continuous hood put-on / open-off cloth animation (progress: 0 = down, 1 = up).
   * ZERO BALDNESS: Every single hair mesh stays 100% visible and physically lays flat against
   * the scalp, temples, and cheeks as the parka hood sweeps over the head — then springs cleanly
   * back out into his full silhouette when the hood opens off!
   */
  const setHoodTransition = (progress: number, _dir: HoodAnimDir = 'idle') => {
    const lay = computeHairLayState(progress);

    // 1. Nape-hinged hood shell smoothly unfolds from behind the head UP & OVER the brow
    hoodUpPivot.visible = lay.clothUp > 0.015;
    hoodUpPivot.rotation.x = THREE.MathUtils.lerp(-1.28, 0.0, lay.clothUp);
    hoodUpPivot.scale.set(
      THREE.MathUtils.lerp(0.94, 1.0, lay.clothUp),
      THREE.MathUtils.lerp(0.46, 1.0, Math.pow(lay.clothUp, 0.72)),
      THREE.MathUtils.lerp(0.44, 1.0, Math.pow(lay.clothUp, 0.78)),
    );

    // 2. Draped back hood folds smoothly away as the wearable hood pulls up
    hoodGroup.visible = lay.downHoodAmount > 0.015;
    hoodGroup.scale.set(
      1,
      THREE.MathUtils.lerp(0.56, 1.0, lay.downHoodAmount),
      THREE.MathUtils.lerp(0.62, 1.0, lay.downHoodAmount),
    );

    // 3. Flared shoulder-neck gusset + drawstrings bridge the raised hood base cleanly outside the scarf
    hoodUpNeckCollar.visible = lay.neckGussetAmount > 0.015;
    hoodUpNeckCollar.scale.set(
      1,
      THREE.MathUtils.lerp(0.55, 1.0, lay.neckGussetAmount),
      THREE.MathUtils.lerp(0.62, 1.0, lay.neckGussetAmount),
    );

    // 4. Crown dome, hairline cap & cowlick LAY FLAT snugly on top of the scalp (NEVER hidden, ZERO bare corners!)
    crownDome.visible = true;
    crownDome.position.set(
      0,
      THREE.MathUtils.lerp(0.182, 0.146, lay.crownLay),
      THREE.MathUtils.lerp(-0.024, -0.012, lay.crownLay),
    );
    crownDome.scale.set(
      THREE.MathUtils.lerp(1.0, 0.88, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.54, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.88, lay.crownLay),
    );

    frontCap.visible = true;
    frontCap.position.set(
      0,
      THREE.MathUtils.lerp(0.186, 0.168, lay.crownLay),
      THREE.MathUtils.lerp(0.042, 0.078, lay.crownLay),
    );
    frontCap.scale.set(
      THREE.MathUtils.lerp(1.0, 1.03, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.76, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.96, lay.crownLay),
    );

    hairAhoge.visible = true;
    hairAhoge.position.set(
      0.016,
      THREE.MathUtils.lerp(0.295, 0.202, lay.crownLay),
      THREE.MathUtils.lerp(-0.008, -0.016, lay.crownLay),
    );
    ahogeLock.rotation.set(
      THREE.MathUtils.lerp(0.16, -1.48, lay.crownLay),
      0,
      THREE.MathUtils.lerp(Math.PI + 0.44, Math.PI + 0.1, lay.crownLay),
    );
    ahogeLock.scale.set(
      THREE.MathUtils.lerp(1.0, 0.9, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.76, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.58, lay.crownLay),
    );
    crownBackSweep.position.set(
      THREE.MathUtils.lerp(-0.048, -0.042, lay.crownLay),
      THREE.MathUtils.lerp(-0.022, -0.012, lay.crownLay),
      THREE.MathUtils.lerp(-0.022, -0.036, lay.crownLay),
    );
    crownBackSweep.rotation.set(
      THREE.MathUtils.lerp(-0.58, -0.18, lay.crownLay),
      0,
      THREE.MathUtils.lerp(0.85, 0.18, lay.crownLay),
    );
    crownBackSweep.scale.set(
      THREE.MathUtils.lerp(1.0, 0.88, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.76, lay.crownLay),
      THREE.MathUtils.lerp(1.0, 0.55, lay.crownLay),
    );

    // 5. Back hair wall & all 7 back ribbons lay flush against the back of the head (zero rear clipping)
    backHairWall.visible = true;
    backHairWall.position.set(
      0,
      THREE.MathUtils.lerp(0.05, 0.042, lay.backLay),
      THREE.MathUtils.lerp(-0.156, -0.148, lay.backLay),
    );
    backHairWall.scale.set(
      THREE.MathUtils.lerp(1.0, 0.94, lay.backLay),
      THREE.MathUtils.lerp(1.0, 0.94, lay.backLay),
      THREE.MathUtils.lerp(1.0, 0.72, lay.backLay),
    );
    for (const entry of backLockEntries) {
      entry.mesh.visible = true;
      entry.mesh.position.set(
        THREE.MathUtils.lerp(entry.x, entry.x * 0.88, lay.backLay),
        THREE.MathUtils.lerp(entry.y, entry.y - 0.018, lay.backLay),
        THREE.MathUtils.lerp(entry.z, entry.z + 0.024, lay.backLay),
      );
      entry.mesh.rotation.set(
        THREE.MathUtils.lerp(entry.rx, 0.06, lay.backLay),
        0,
        THREE.MathUtils.lerp(entry.rz, entry.rz * 0.22, lay.backLay),
      );
      entry.mesh.scale.set(
        THREE.MathUtils.lerp(1.0, 0.9, lay.backLay),
        THREE.MathUtils.lerp(1.0, 0.9, lay.backLay),
        THREE.MathUtils.lerp(1.0, 0.48, lay.backLay),
      );
    }

    // 6. Side temple walls & anime outward tufts FOLD DOWN FLAT along cheeks & temples (never bald!)
    for (const { mesh, side } of sideWallEntries) {
      mesh.visible = true;
      mesh.position.set(
        THREE.MathUtils.lerp(side * -0.004, side * -0.002, lay.sideLay),
        THREE.MathUtils.lerp(-0.075, -0.062, lay.sideLay),
        THREE.MathUtils.lerp(-0.05, -0.022, lay.sideLay),
      );
      mesh.scale.set(
        THREE.MathUtils.lerp(1.0, 0.72, lay.sideLay),
        THREE.MathUtils.lerp(1.0, 0.98, lay.sideLay),
        THREE.MathUtils.lerp(1.0, 0.94, lay.sideLay),
      );
    }
    for (const entry of sideFlareEntries) {
      entry.mesh.visible = true;
      entry.mesh.position.set(
        THREE.MathUtils.lerp(entry.x, entry.side * 0.004, lay.sideLay),
        THREE.MathUtils.lerp(entry.y, entry.y - 0.022, lay.sideLay),
        THREE.MathUtils.lerp(entry.z, entry.z - 0.006, lay.sideLay),
      );
      entry.mesh.rotation.set(
        THREE.MathUtils.lerp(entry.rx, entry.rx * 0.3, lay.sideLay),
        THREE.MathUtils.lerp(entry.ry, entry.ry * 0.3, lay.sideLay),
        THREE.MathUtils.lerp(entry.rz, entry.side * -0.04, lay.sideLay),
      );
      entry.mesh.scale.set(
        THREE.MathUtils.lerp(1.0, 0.78, lay.sideLay),
        THREE.MathUtils.lerp(1.0, 0.88, lay.sideLay),
        THREE.MathUtils.lerp(1.0, 0.52, lay.sideLay),
      );
    }

    // 7. Front bangs & cheek sideburns stay full across temples and gently lay flatter under the hood visor
    hairBangs.visible = true;
    hairBangs.position.set(
      0,
      THREE.MathUtils.lerp(0.214, 0.204, lay.frontLay),
      THREE.MathUtils.lerp(0.164, 0.168, lay.frontLay),
    );
    hairBangs.scale.set(
      THREE.MathUtils.lerp(1.0, 0.99, lay.frontLay),
      THREE.MathUtils.lerp(1.0, 0.94, lay.frontLay),
      THREE.MathUtils.lerp(1.0, 0.78, lay.frontLay),
    );
    outerLeftForehead.position.set(
      THREE.MathUtils.lerp(-0.136, -0.142, lay.frontLay),
      THREE.MathUtils.lerp(-0.002, -0.004, lay.frontLay),
      -0.004,
    );
    outerLeftForehead.rotation.set(
      -0.06,
      THREE.MathUtils.lerp(0.2, 0.1, lay.frontLay),
      THREE.MathUtils.lerp(-0.32, -0.14, lay.frontLay),
    );
    outerRightForehead.position.set(
      THREE.MathUtils.lerp(0.138, 0.142, lay.frontLay),
      THREE.MathUtils.lerp(0.0, -0.004, lay.frontLay),
      -0.004,
    );
    outerRightForehead.rotation.set(
      -0.06,
      THREE.MathUtils.lerp(-0.2, -0.1, lay.frontLay),
      THREE.MathUtils.lerp(0.3, 0.14, lay.frontLay),
    );

    for (const { mesh, side } of cheekLocks) {
      mesh.visible = true;
      mesh.position.set(
        THREE.MathUtils.lerp(side * 0.002, side * 0.004, lay.frontLay),
        THREE.MathUtils.lerp(0.022, 0.016, lay.frontLay),
        THREE.MathUtils.lerp(0.112, 0.118, lay.frontLay),
      );
      mesh.rotation.set(
        THREE.MathUtils.lerp(0.04, 0.05, lay.frontLay),
        THREE.MathUtils.lerp(side * -0.16, side * -0.14, lay.frontLay),
        THREE.MathUtils.lerp(side * -0.04, side * -0.06, lay.frontLay),
      );
      mesh.scale.set(
        THREE.MathUtils.lerp(1.0, 0.92, lay.frontLay),
        THREE.MathUtils.lerp(1.0, 0.95, lay.frontLay),
        THREE.MathUtils.lerp(1.0, 0.82, lay.frontLay),
      );
    }
  };

  const setHoodUp = (up: boolean) => {
    setHoodTransition(up ? 1 : 0, 'idle');
  };
  setHoodUp(false);

  return {
    joints,
    face,
    contactShadow,
    jointHelpers,
    materialSlots: {
      parka: [parkaMat, parkaTrimMat],
      scarf: [scarfMat],
      hair: [hairMat, hairCrownMat],
      trousers: [pantsMat],
      canvas: [canvasMat, bedrollMat],
      leather: [leatherMat, bootMat],
    },
    applyPose: (inputs: R6PoseInputs) => {
      evaluateR6Pose(joints, face, inputs);
    },
    setHoodUp,
    setHoodTransition,
    setLanternGlow: () => {
      // Back hurricane lantern removed from Traveler; motorcycle lamps still respond to slider
    },
    setShowJoints,
  };
}
