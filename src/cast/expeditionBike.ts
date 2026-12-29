import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MaterialSlotId } from '../types/studio';
import {
  createBedrollSpiralTexture,
  createContactShadowPlane,
  createDistressedLeatherSet,
  createMetalPbrSet,
  createScramblerTankTexture,
  createTireRubberSet,
  createWeatheredFabricSet,
} from '../engine/materials';
import { buildBrassLantern } from './brassLantern';
import { placeOnFloor } from '../engine/spatialLock';

export const BIKE_SCALE = 1.15;
export const BASE_WHEEL_RADIUS = 0.335;
export const SCALED_WHEEL_RADIUS = BASE_WHEEL_RADIUS * BIKE_SCALE;

export interface ExpeditionBikeRig {
  root: THREE.Group;
  steerGroup: THREE.Group;
  frontWheel: THREE.Group;
  rearWheel: THREE.Group;
  rearLanternPivot: THREE.Group;
  kickstandPivot: THREE.Group;
  seatAnchor: THREE.Object3D;
  leftGripAnchor: THREE.Object3D;
  rightGripAnchor: THREE.Object3D;
  bikeColliders: THREE.Object3D[];
  materialSlots: Partial<Record<MaterialSlotId, Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>>>;
  setSteering: (rad: number) => void;
  setWheelRotation: (rad: number) => void;
  setParkedMode: (parked: boolean) => void;
  setLeftFootpegFolded: (folded: boolean) => void;
  setLanternGlow: (intensity: number) => void;
  updateMotion: (
    timeSec: number,
    animate: boolean,
    rolling: boolean,
    steerRad: number,
    wheelSpeedRadPerSec?: number,
  ) => void;
}

/**
 * Procedural perforated brushed stainless heat-shield texture for the scrambler mufflers.
 */
function createPerforatedShieldTexture(anisotropy = 8): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#cfd5db');
  grad.addColorStop(0.5, '#a3aab2');
  grad.addColorStop(1, '#787f87');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Fine brushed grain
  for (let y = 0; y < h; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(0, y, w, 1);
  }

  // Crisp rows of circular heat-shield vent holes matching Blueprint 2
  for (let row = 0; row < 3; row++) {
    const y = 56 + row * 68;
    for (let col = 0; col < 9; col++) {
      const x = 44 + col * 52 + (row % 2 === 1 ? 24 : 0);
      ctx.fillStyle = '#14171c';
      ctx.beginPath();
      ctx.arc(x, y, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Chunky knobby off-road motorcycle wheel with instanced tread lugs, multi-spoke gunmetal rim,
 * slotted brake disc rotor, caliper, and vulcanized rubber PBR textures.
 */
function buildKnobbyWheel(opts: {
  outerRadius: number;
  tireWidth: number;
  rubberMat: THREE.Material;
  rimMat: THREE.Material;
  discMat: THREE.Material;
  name: string;
}): THREE.Group {
  const group = new THREE.Group();
  group.name = opts.name;

  const tubeRadius = opts.tireWidth * 0.52;
  const majorRadius = opts.outerRadius - tubeRadius * 0.92;

  const carcass = new THREE.Mesh(new THREE.TorusGeometry(majorRadius, tubeRadius, 16, 38), opts.rubberMat);
  carcass.rotation.y = Math.PI / 2;
  carcass.castShadow = true;
  carcass.receiveShadow = true;
  group.add(carcass);

  // Instanced blocky knobby off-road tread lugs
  const lugCountPerRing = 26;
  const totalLugs = lugCountPerRing * 3;
  const lugGeo = new RoundedBoxGeometry(opts.tireWidth * 0.34, 0.026, 0.044, 1, 0.004);
  const lugInst = new THREE.InstancedMesh(lugGeo, opts.rubberMat, totalLugs);
  lugInst.castShadow = true;
  lugInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  let idx = 0;
  const lugRad = opts.outerRadius - 0.006;

  for (let i = 0; i < lugCountPerRing; i++) {
    const a = (i / lugCountPerRing) * Math.PI * 2;
    dummy.position.set(0, Math.sin(a) * lugRad, Math.cos(a) * lugRad);
    dummy.rotation.set(-a + Math.PI / 2, 0, 0);
    dummy.scale.set(1.15, 1, 1);
    dummy.updateMatrix();
    lugInst.setMatrixAt(idx++, dummy.matrix);

    const sa = a + Math.PI / lugCountPerRing;
    for (const side of [-1, 1]) {
      dummy.position.set(
        side * opts.tireWidth * 0.35,
        Math.sin(sa) * (lugRad - 0.008),
        Math.cos(sa) * (lugRad - 0.008),
      );
      dummy.rotation.set(-sa + Math.PI / 2, 0, side * 0.34);
      dummy.scale.set(0.88, 0.95, 0.9);
      dummy.updateMatrix();
      lugInst.setMatrixAt(idx++, dummy.matrix);
    }
  }
  lugInst.instanceMatrix.needsUpdate = true;
  lugInst.computeBoundingSphere();
  group.add(lugInst);

  // Gunmetal rim ring
  const rimRadius = majorRadius - tubeRadius * 0.72;
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(rimRadius, 0.017, 10, 30), opts.rimMat);
  rimRing.rotation.y = Math.PI / 2;
  group.add(rimRing);

  // Center axle hub
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.052, 0.052, opts.tireWidth * 0.94, 18),
    opts.rimMat,
  );
  hub.rotation.z = Math.PI / 2;
  group.add(hub);

  // 16 radial wire/cast spokes per side
  const spokeCount = 16;
  const spokeLen = rimRadius - 0.04;
  const spokeGeo = new THREE.CylinderGeometry(0.0045, 0.0045, spokeLen, 6);
  const spokes = new THREE.InstancedMesh(spokeGeo, opts.rimMat, spokeCount * 2);
  let sIdx = 0;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    const midR = 0.04 + spokeLen * 0.5;
    for (const side of [-1, 1]) {
      dummy.position.set(side * 0.018, Math.sin(a) * midR, Math.cos(a) * midR);
      dummy.rotation.set(a - Math.PI / 2, 0, side * 0.08);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spokes.setMatrixAt(sIdx++, dummy.matrix);
    }
  }
  spokes.instanceMatrix.needsUpdate = true;
  spokes.computeBoundingSphere();
  group.add(spokes);

  // Slotted steel brake disc rotor
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.008, 24), opts.discMat);
  disc.rotation.z = Math.PI / 2;
  disc.position.x = opts.tireWidth * 0.44;
  group.add(disc);

  return group;
}

/**
 * Caged round headlight with protective metal grid guard & warm emissive lens.
 */
function buildCagedHeadlight(
  radius: number,
  housingMat: THREE.Material,
  cageMat: THREE.Material,
  lensMat: THREE.Material,
): THREE.Group {
  const lamp = new THREE.Group();

  const bucket = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.96, radius * 0.72, radius * 1.1, 20),
    housingMat,
  );
  bucket.rotation.x = Math.PI / 2;
  bucket.position.z = -radius * 0.48;
  bucket.castShadow = true;
  lamp.add(bucket);

  const bezel = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.13, 10, 24), cageMat);
  bezel.position.z = 0.008;
  lamp.add(bezel);

  const lens = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.92, radius * 0.92, 0.02, 22), lensMat);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = 0.006;
  lamp.add(lens);

  const barThickness = Math.max(0.0038, radius * 0.055);
  for (const offset of [-0.46, 0, 0.46]) {
    const chord = Math.sqrt(Math.max(0.15, 1 - offset * offset)) * radius * 1.92;
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(barThickness, chord, barThickness), cageMat);
    vBar.position.set(offset * radius, 0, 0.022);
    lamp.add(vBar);

    const hBar = new THREE.Mesh(new THREE.BoxGeometry(chord, barThickness, barThickness), cageMat);
    hBar.position.set(0, offset * radius, 0.022);
    lamp.add(hBar);
  }

  return lamp;
}

/**
 * Builds the exact Blueprint 2 Vintage Expedition Scrambler Motorcycle with:
 * - Analytical front-axle raked fork alignment (Rule #10: zero front-tire float!)
 * - Properly oriented top-arch curved front & rear fenders with DoubleSide & stays (Rule #11)
 * - Ultra-realistic PBR materials: clearcoat weathered cream enamel tank, sand-cast finned engine,
 *   brushed steel exhausts & tin mug, vulcanized rubber tires, distressed leather saddle,
 *   coarse khaki canvas panniers, aged brass rear lantern, and live Poly Haven material slots!
 */
export function buildExpeditionScrambler(maxAnisotropy = 8): ExpeditionBikeRig {
  const root = new THREE.Group();
  root.name = 'Vintage_Expedition_Scrambler';

  // --- Photorealistic Multi-Channel PBR Material Palette ---
  const tankPbr = createScramblerTankTexture(201, maxAnisotropy);
  const tankMat = new THREE.MeshStandardMaterial({
    map: tankPbr.map,
    normalMap: tankPbr.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: tankPbr.roughnessMap,
    roughness: 0.96,
    metalness: 0.06,
  });

  const creamPaintMat = new THREE.MeshStandardMaterial({
    color: 0xdfd6c3,
    normalMap: tankPbr.normalMap,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.68,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const rustAccentMat = new THREE.MeshStandardMaterial({
    color: 0xc25835,
    roughness: 0.66,
    metalness: 0.06,
  });

  const jerrycanMat = new THREE.MeshStandardMaterial({
    color: 0xb83c2c,
    normalMap: tankPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.68,
    metalness: 0.12,
  });

  const castMetalPbr = createMetalPbrSet({
    baseHex: '#636972',
    darkHex: '#353a41',
    lightHex: '#8d959f',
    style: 'cast',
    seed: 205,
    anisotropy: maxAnisotropy,
  });

  const brushedMetalPbr = createMetalPbrSet({
    baseHex: '#b2b8bf',
    darkHex: '#767c84',
    lightHex: '#d4dadf',
    style: 'brushed',
    seed: 209,
    anisotropy: maxAnisotropy,
  });

  const frameSteelMat = new THREE.MeshStandardMaterial({
    color: 0x2d323a,
    normalMap: castMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.72,
    metalness: 0.44,
    side: THREE.DoubleSide,
  });

  const engineAlloyMat = new THREE.MeshStandardMaterial({
    map: castMetalPbr.map,
    normalMap: castMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: castMetalPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.58,
  });

  const darkEngineMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    normalMap: castMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: castMetalPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.48,
  });

  const brushedSteelMat = new THREE.MeshStandardMaterial({
    map: brushedMetalPbr.map,
    normalMap: brushedMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: brushedMetalPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.64,
  });

  const perforatedShieldMat = new THREE.MeshStandardMaterial({
    map: createPerforatedShieldTexture(maxAnisotropy),
    normalMap: brushedMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.62,
    metalness: 0.58,
  });

  const tirePbr = createTireRubberSet(211, maxAnisotropy);
  const rubberMat = new THREE.MeshStandardMaterial({
    map: tirePbr.map,
    normalMap: tirePbr.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: tirePbr.roughnessMap,
    roughness: 0.96,
    metalness: 0.02,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x4b5159,
    normalMap: brushedMetalPbr.normalMap,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.66,
    metalness: 0.52,
  });

  const brassPbr = createMetalPbrSet({
    baseHex: '#c29a47',
    darkHex: '#7a5d24',
    lightHex: '#e5c879',
    style: 'brass',
    seed: 213,
    anisotropy: maxAnisotropy,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    map: brassPbr.map,
    normalMap: brassPbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: brassPbr.roughnessMap,
    roughness: 0.94,
    metalness: 0.66,
  });

  const leatherSeatPbr = createDistressedLeatherSet('#7c4c2f', '#512e1a', '#a36b47', 214, maxAnisotropy);
  const seatLeatherMat = new THREE.MeshStandardMaterial({
    map: leatherSeatPbr.map,
    normalMap: leatherSeatPbr.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: leatherSeatPbr.roughnessMap,
    roughness: 0.82,
    metalness: 0.05,
  });

  const strapLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x5c3c27,
    normalMap: leatherSeatPbr.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.72,
    metalness: 0.04,
  });

  const canvasPbr = createWeatheredFabricSet({
    baseHex: '#ab9676',
    midHex: '#927e5f',
    darkHex: '#705f46',
    highlightHex: '#c7b596',
    seed: 223,
    anisotropy: maxAnisotropy,
    repeat: 1.5,
    normalStrength: 2.5,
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
    baseHex: '#bdb093',
    midHex: '#a19376',
    darkHex: '#7e7159',
    highlightHex: '#d3c8ad',
    seed: 229,
    anisotropy: maxAnisotropy,
    repeat: 1.5,
  });
  const bedrollSideMat = new THREE.MeshStandardMaterial({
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

  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0xa49272,
    normalMap: canvasPbr.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.95,
    metalness: 0.0,
  });

  const smokedWindscreenMat = new THREE.MeshStandardMaterial({
    color: 0x202832,
    roughness: 0.3,
    metalness: 0.14,
    transparent: true,
    opacity: 0.74,
  });

  const headlightLensMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d8,
    emissive: new THREE.Color(0xffbe58),
    emissiveIntensity: 2.5,
    roughness: 0.14,
    metalness: 0.05,
  });

  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xc92a2a,
    emissive: new THREE.Color(0xd93829),
    emissiveIntensity: 1.8,
    roughness: 0.22,
    metalness: 0.1,
  });

  const frameLampEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0xffefc2,
    emissive: new THREE.Color(0xffaa38),
    emissiveIntensity: 2.8,
    roughness: 0.16,
    metalness: 0.0,
  });

  // =========================================================
  // EXACT GEOMETRIC CONSTANTS (Rule #10: Front & Rear axles at IDENTICAL y = 0.335m!)
  // =========================================================
  const wheelRadius = 0.335;
  const frontAxleZ = 0.71;
  const rearAxleZ = -0.69;
  const headY = 0.94;
  const headZ = 0.45;
  const rakeRad = 0.39; // 22.3 deg steering head rake

  // Analytical inverse rotation so frontWheelMount world position is EXACTLY (0, wheelRadius, frontAxleZ)
  const dyWorld = wheelRadius - headY; // -0.605
  const dzWorld = frontAxleZ - headZ; // +0.26
  const cosR = Math.cos(rakeRad);
  const sinR = Math.sin(rakeRad);
  const forkAxleLocalY = dyWorld * cosR - dzWorld * sinR; // exact -0.6584m
  const forkAxleLocalZ = dyWorld * sinR + dzWorld * cosR; // exact +0.0105m

  // =========================================================
  // 1. TUBULAR STEEL CRADLE FRAME, SWINGARM & TWIN REAR SHOCKS
  // =========================================================
  const chassis = new THREE.Group();
  chassis.name = 'ChassisAndBody';
  root.add(chassis);

  const addTube = (pts: Array<[number, number, number]>, radius: number, mat: THREE.Material) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, radius, 8, false), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    chassis.add(mesh);
  };

  // Backbone tube
  addTube(
    [
      [0, headY, headZ - 0.01],
      [0, 0.85, 0.16],
      [0, 0.75, -0.22],
      [0, 0.76, -0.84],
    ],
    0.022,
    frameSteelMat,
  );

  let leftFootpegPivot: THREE.Group | null = null;
  const footpegColliders: THREE.Object3D[] = [];

  for (const side of [-1, 1]) {
    addTube(
      [
        [side * 0.055, 0.91, 0.42],
        [side * 0.105, 0.52, 0.32],
        [side * 0.115, 0.29, 0.2],
        [side * 0.115, 0.28, -0.18],
        [side * 0.1, 0.73, -0.22],
      ],
      0.017,
      frameSteelMat,
    );

    addTube(
      [
        [side * 0.105, 0.74, -0.16],
        [side * 0.115, 0.75, -0.58],
        [side * 0.115, 0.77, -0.96],
      ],
      0.015,
      frameSteelMat,
    );

    addTube(
      [
        [side * 0.115, 0.39, -0.24],
        [side * 0.115, 0.74, -0.66],
      ],
      0.013,
      frameSteelMat,
    );

    addTube(
      [
        [side * 0.11, 0.36, -0.24],
        [side * 0.125, wheelRadius, rearAxleZ],
      ],
      0.02,
      frameSteelMat,
    );

    // Twin rear coilover shocks
    const shockGroup = new THREE.Group();
    shockGroup.position.set(side * 0.135, 0.54, -0.58);
    shockGroup.rotation.x = 0.46;
    chassis.add(shockGroup);

    const shockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.39, 10), brushedSteelMat);
    shockGroup.add(shockRod);

    const shockTopCap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.07, 10), frameSteelMat);
    shockTopCap.position.y = 0.15;
    shockGroup.add(shockTopCap);

    const coilPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 48; k++) {
      const u = k / 48;
      const a = u * Math.PI * 2 * 6.5;
      coilPts.push(new THREE.Vector3(Math.cos(a) * 0.024, -0.15 + u * 0.27, Math.sin(a) * 0.024));
    }
    const coilMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts), 54, 0.005, 6, false),
      frameSteelMat,
    );
    shockGroup.add(coilMesh);

    // Mid-mount hinged scrambler footpeg (folds cleanly up when walking alongside the bike!)
    const pegPivot = new THREE.Group();
    pegPivot.name = side > 0 ? 'LeftFootpegPivot' : 'RightFootpegPivot';
    pegPivot.position.set(side * 0.205, 0.35, -0.08);
    chassis.add(pegPivot);

    const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.145, 8), rubberMat);
    peg.rotation.z = Math.PI / 2;
    peg.position.set(side * 0.07, 0, 0);
    peg.name = side > 0 ? 'BikeCollider_LeftFootpeg' : 'BikeCollider_RightFootpeg';
    peg.userData.collider = 'solid';
    peg.userData.allowRideFootContact = true;
    pegPivot.add(peg);
    if (side > 0) {
      leftFootpegPivot = pegPivot;
    }
    footpegColliders.push(peg);
  }

  // Articulated side kickstand (clears y = 0 cleanly so tires carry ground snap!)
  const kickstandPivot = new THREE.Group();
  kickstandPivot.name = 'KickstandPivot';
  kickstandPivot.position.set(0.12, 0.29, -0.15);
  chassis.add(kickstandPivot);

  const standLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.009, 0.31, 8), frameSteelMat);
  standLeg.position.set(0.06, -0.14, -0.04);
  standLeg.rotation.z = 0.38;
  standLeg.rotation.x = -0.25;
  kickstandPivot.add(standLeg);

  const standFoot = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.01, 0.055), frameSteelMat);
  standFoot.position.set(0.112, -0.278, -0.08);
  kickstandPivot.add(standFoot);

  // =========================================================
  // 2. AIR-COOLED FINNED ENGINE, FRAME WORK-LAMP & DUAL EXHAUSTS
  // =========================================================
  const engineGroup = new THREE.Group();
  engineGroup.name = 'EngineAndExhaust';
  chassis.add(engineGroup);

  const bikeColliders: THREE.Object3D[] = [...footpegColliders];
  const registerSolidCollider = (obj: THREE.Object3D, label: string) => {
    obj.name = label;
    obj.userData.collider = 'solid';
    bikeColliders.push(obj);
  };

  const crankcase = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.21, 0.34, 3, 0.03), engineAlloyMat);
  crankcase.position.set(0, 0.39, 0.01);
  crankcase.castShadow = true;
  registerSolidCollider(crankcase, 'BikeCollider_EngineCrankcase');
  engineGroup.add(crankcase);

  for (const side of [-1, 1]) {
    const clutchCover = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.04, 18), engineAlloyMat);
    clutchCover.rotation.z = Math.PI / 2;
    clutchCover.position.set(side * 0.125, 0.38, -0.02);
    registerSolidCollider(clutchCover, side > 0 ? 'BikeCollider_LeftClutch' : 'BikeCollider_RightClutch');
    engineGroup.add(clutchCover);

    const smallCover = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.045, 14), darkEngineMat);
    smallCover.rotation.z = Math.PI / 2;
    smallCover.position.set(side * 0.132, 0.38, -0.02);
    engineGroup.add(smallCover);

    const frontStator = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.038, 16), engineAlloyMat);
    frontStator.rotation.z = Math.PI / 2;
    frontStator.position.set(side * 0.12, 0.395, 0.12);
    engineGroup.add(frontStator);
  }

  const cylinderGroup = new THREE.Group();
  cylinderGroup.position.set(0, 0.56, 0.11);
  cylinderGroup.rotation.x = 0.2;
  engineGroup.add(cylinderGroup);

  const cylCore = new THREE.Mesh(new RoundedBoxGeometry(0.155, 0.23, 0.165, 2, 0.02), darkEngineMat);
  cylCore.castShadow = true;
  registerSolidCollider(cylCore, 'BikeCollider_CylinderBlock');
  cylinderGroup.add(cylCore);

  for (let f = 0; f < 9; f++) {
    const fy = -0.095 + f * 0.0235;
    const finW = f > 6 ? 0.215 : 0.195;
    const fin = new THREE.Mesh(new RoundedBoxGeometry(finW, 0.0085, 0.21, 1, 0.002), darkEngineMat);
    fin.position.y = fy;
    cylinderGroup.add(fin);
  }

  const valveCover = new THREE.Mesh(new RoundedBoxGeometry(0.185, 0.055, 0.195, 2, 0.015), engineAlloyMat);
  valveCover.position.y = 0.135;
  cylinderGroup.add(valveCover);

  const carb = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.13, 12), engineAlloyMat);
  carb.rotation.x = Math.PI / 2;
  carb.position.set(0, 0.55, -0.04);
  engineGroup.add(carb);

  // Tucked Glowing Amber Frame Work-Lamp
  const frameWorkLamp = new THREE.Group();
  frameWorkLamp.position.set(0, 0.625, -0.085);
  engineGroup.add(frameWorkLamp);

  const fLampCap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.025, 12), brassMat);
  fLampCap.position.y = 0.045;
  frameWorkLamp.add(fLampCap);

  const fLampGlobe = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.032, 0.075, 14), frameLampEmissiveMat);
  frameWorkLamp.add(fLampGlobe);

  const fLampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.022, 12), brassMat);
  fLampBase.position.y = -0.045;
  frameWorkLamp.add(fLampBase);

  const engineBayLight = new THREE.PointLight(0xffad42, 0.09, 0.85, 1.4);
  engineBayLight.position.set(0, 0.62, -0.085);
  engineGroup.add(engineBayLight);

  // Dual brushed steel exhaust headers (split into tight upper-drop & lower-runner segments for exact OBB colliders!)
  for (const side of [-1, 1]) {
    const upperHeaderPts = [
      new THREE.Vector3(side * 0.055, 0.6, 0.21),
      new THREE.Vector3(side * 0.125, 0.46, 0.265),
      new THREE.Vector3(side * 0.155, 0.275, 0.185),
    ];
    const upperHeaderMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(upperHeaderPts), 16, 0.021, 10, false),
      brushedSteelMat,
    );
    upperHeaderMesh.castShadow = true;
    registerSolidCollider(
      upperHeaderMesh,
      side > 0 ? 'BikeCollider_LeftExhaustHeader' : 'BikeCollider_RightExhaustHeader',
    );
    engineGroup.add(upperHeaderMesh);

    const lowerHeaderPts = [
      new THREE.Vector3(side * 0.155, 0.275, 0.185),
      new THREE.Vector3(side * 0.175, 0.265, -0.18),
      new THREE.Vector3(side * 0.195, 0.31, -0.45),
    ];
    const lowerHeaderMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lowerHeaderPts), 16, 0.021, 10, false),
      brushedSteelMat,
    );
    lowerHeaderMesh.castShadow = true;
    registerSolidCollider(
      lowerHeaderMesh,
      side > 0 ? 'BikeCollider_LeftExhaustRunner' : 'BikeCollider_RightExhaustRunner',
    );
    engineGroup.add(lowerHeaderMesh);

    const mufflerGroup = new THREE.Group();
    mufflerGroup.position.set(side * 0.205, 0.355, -0.62);
    mufflerGroup.rotation.x = -0.22;
    engineGroup.add(mufflerGroup);

    const mufflerCan = new THREE.Mesh(
      new THREE.CylinderGeometry(0.046, 0.036, 0.44, 18),
      perforatedShieldMat,
    );
    mufflerCan.rotation.x = Math.PI / 2;
    mufflerCan.castShadow = true;
    registerSolidCollider(mufflerCan, side > 0 ? 'BikeCollider_LeftMuffler' : 'BikeCollider_RightMuffler');
    mufflerGroup.add(mufflerCan);

    const mufflerTip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.044, 0.06, 14),
      darkEngineMat,
    );
    mufflerTip.rotation.x = Math.PI / 2;
    mufflerTip.position.z = -0.24;
    mufflerGroup.add(mufflerTip);
  }

  // =========================================================
  // 3. FACETED CREAM FUEL TANK (CLEARCOAT + RUST STRIPE) & SIDE PLATES
  // =========================================================
  const tankGroup = new THREE.Group();
  tankGroup.name = 'CreamFuelTank';
  tankGroup.position.set(0, 0.855, 0.145);
  chassis.add(tankGroup);

  const tankMain = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.225, 0.56, 3, 0.048), tankMat);
  tankMain.rotation.x = -0.06;
  tankMain.castShadow = true;
  tankMain.receiveShadow = true;
  registerSolidCollider(tankMain, 'BikeCollider_FuelTank');
  tankGroup.add(tankMain);

  const tankCrown = new THREE.Mesh(new RoundedBoxGeometry(0.255, 0.075, 0.42, 3, 0.032), creamPaintMat);
  tankCrown.position.set(0, 0.105, 0.03);
  tankCrown.rotation.x = -0.14;
  tankCrown.castShadow = true;
  registerSolidCollider(tankCrown, 'BikeCollider_FuelTankCrown');
  tankGroup.add(tankCrown);

  for (const side of [-1, 1]) {
    const sideStripe = new THREE.Mesh(new RoundedBoxGeometry(0.014, 0.046, 0.49, 1, 0.004), rustAccentMat);
    sideStripe.position.set(side * 0.159, -0.036, -0.005);
    sideStripe.rotation.x = -0.05;
    tankGroup.add(sideStripe);
  }

  const gasCap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.024, 16), brushedSteelMat);
  gasCap.position.set(0, 0.15, 0.075);
  tankGroup.add(gasCap);

  for (const side of [-1, 1]) {
    const sidePlate = new THREE.Mesh(new RoundedBoxGeometry(0.034, 0.175, 0.245, 2, 0.012), creamPaintMat);
    sidePlate.position.set(side * 0.135, 0.645, -0.255);
    sidePlate.rotation.x = 0.08;
    sidePlate.castShadow = true;
    registerSolidCollider(sidePlate, side > 0 ? 'BikeCollider_LeftSidePlate' : 'BikeCollider_RightSidePlate');
    chassis.add(sidePlate);
  }

  // =========================================================
  // 4. DISTRESSED LEATHER BENCH SEAT & EXACT SEAT ANCHOR
  // =========================================================
  const seatGroup = new THREE.Group();
  seatGroup.name = 'LeatherBenchSeat';
  chassis.add(seatGroup);

  const seatBase = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.095, 0.56, 3, 0.032), seatLeatherMat);
  seatBase.position.set(0, 0.775, -0.34);
  seatBase.castShadow = true;
  seatBase.receiveShadow = true;
  registerSolidCollider(seatBase, 'BikeCollider_LeatherSeat');
  seatGroup.add(seatBase);

  for (let r = 0; r < 6; r++) {
    const rib = new THREE.Mesh(new RoundedBoxGeometry(0.255, 0.022, 0.055, 2, 0.008), seatLeatherMat);
    rib.position.set(0, 0.818, -0.14 - r * 0.072);
    seatGroup.add(rib);
  }

  const seatLip = new THREE.Mesh(new RoundedBoxGeometry(0.265, 0.055, 0.11, 2, 0.02), seatLeatherMat);
  seatLip.position.set(0, 0.805, -0.585);
  seatLip.rotation.x = 0.25;
  registerSolidCollider(seatLip, 'BikeCollider_SeatLip');
  seatGroup.add(seatLip);

  // Calibrated BlockRig seatAnchor aligned with handlebar reach & footpegs (Rule #13)
  const seatAnchor = new THREE.Object3D();
  seatAnchor.name = 'RiderSeatAnchor';
  seatAnchor.position.set(0, 0.785, -0.21);
  chassis.add(seatAnchor);

  // =========================================================
  // 5. REAR EXPEDITION RACK, BEDROLL, ROPE, PANNIERS, JERRYCAN, MUG & LANTERN
  // =========================================================
  const luggageGroup = new THREE.Group();
  luggageGroup.name = 'ExpeditionLuggage';
  chassis.add(luggageGroup);

  const rackDeck = new THREE.Mesh(new RoundedBoxGeometry(0.29, 0.024, 0.34, 2, 0.008), frameSteelMat);
  rackDeck.position.set(0, 0.785, -0.82);
  rackDeck.castShadow = true;
  luggageGroup.add(rackDeck);

  const rearBedroll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.095, 0.095, 0.42, 20),
    [bedrollSideMat, bedrollEndMat, bedrollEndMat],
  );
  rearBedroll.rotation.z = Math.PI / 2;
  rearBedroll.position.set(0, 0.885, -0.775);
  rearBedroll.castShadow = true;
  rearBedroll.receiveShadow = true;
  registerSolidCollider(rearBedroll, 'BikeCollider_RearBedroll');
  luggageGroup.add(rearBedroll);

  const ropeBundle = new THREE.Group();
  ropeBundle.position.set(0, 0.84, -0.94);
  luggageGroup.add(ropeBundle);
  for (let c = 0; c < 4; c++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.015, 8, 18), ropeMat);
    coil.rotation.y = Math.PI / 2;
    coil.position.x = -0.055 + c * 0.036;
    coil.castShadow = true;
    ropeBundle.add(coil);
  }

  for (const side of [-1, 1]) {
    const strapLoop = new THREE.Mesh(new THREE.TorusGeometry(0.098, 0.012, 6, 22), strapLeatherMat);
    strapLoop.rotation.y = Math.PI / 2;
    strapLoop.position.set(side * 0.105, 0.885, -0.775);
    luggageGroup.add(strapLoop);

    const rackBuckle = new THREE.Mesh(new RoundedBoxGeometry(0.028, 0.034, 0.02, 2, 0.004), brassMat);
    rackBuckle.position.set(side * 0.105, 0.885, -0.875);
    luggageGroup.add(rackBuckle);
  }

  const buildPannier = (side: 1 | -1) => {
    const bag = new THREE.Group();
    bag.name = side === 1 ? 'LeftCanvasPannier' : 'RightCanvasPannier';
    bag.position.set(side * 0.235, 0.61, -0.74);
    luggageGroup.add(bag);

    const bagBody = new THREE.Mesh(new RoundedBoxGeometry(0.145, 0.245, 0.33, 3, 0.026), canvasMat);
    bagBody.castShadow = true;
    bagBody.receiveShadow = true;
    bag.add(bagBody);

    const bagFlap = new THREE.Mesh(new RoundedBoxGeometry(0.158, 0.075, 0.342, 3, 0.02), canvasMat);
    bagFlap.position.set(side * 0.006, 0.095, 0);
    bagFlap.castShadow = true;
    bag.add(bagFlap);

    for (const zOff of [-0.085, 0.085]) {
      const strap = new THREE.Mesh(new RoundedBoxGeometry(0.016, 0.245, 0.032, 2, 0.004), strapLeatherMat);
      strap.position.set(side * 0.078, 0.0, zOff);
      bag.add(strap);

      const buckle = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.034, 0.038, 2, 0.004), brassMat);
      buckle.position.set(side * 0.082, 0.025, zOff);
      bag.add(buckle);
    }

    return bag;
  };

  const leftPannier = buildPannier(1);
  const rightPannier = buildPannier(-1);
  registerSolidCollider(leftPannier, 'BikeCollider_LeftPannier');
  registerSolidCollider(rightPannier, 'BikeCollider_RightPannier');

  // LEFT PANNIER (+X): Rust-Red Metal Expedition Jerrycan
  const jerrycan = new THREE.Group();
  jerrycan.name = 'RedExpeditionJerrycan';
  jerrycan.position.set(0.095, -0.005, 0.045);
  leftPannier.add(jerrycan);

  const canBody = new THREE.Mesh(new RoundedBoxGeometry(0.075, 0.215, 0.165, 3, 0.016), jerrycanMat);
  canBody.castShadow = true;
  jerrycan.add(canBody);

  for (const angle of [0.58, -0.58]) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.14, 0.018), jerrycanMat);
    rib.position.set(0.036, -0.01, 0);
    rib.rotation.x = angle;
    jerrycan.add(rib);
  }
  const canHandle = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.03, 0.095, 2, 0.006), jerrycanMat);
  canHandle.position.set(0, 0.118, -0.015);
  jerrycan.add(canHandle);

  const canCap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.024, 10), darkEngineMat);
  canCap.position.set(0, 0.115, 0.055);
  canCap.rotation.x = 0.25;
  jerrycan.add(canCap);

  const canStrap = new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.026, 0.18, 2, 0.004), strapLeatherMat);
  canStrap.position.set(-0.004, 0.01, 0);
  jerrycan.add(canStrap);

  // RIGHT PANNIER (-X): Brushed Tin Camping Mug
  const tinMug = new THREE.Group();
  tinMug.name = 'TinCampingMug';
  tinMug.position.set(-0.1, -0.01, 0.01);
  tinMug.rotation.set(0.18, 0.22, 0.32);
  rightPannier.add(tinMug);

  const mugCup = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.041, 0.088, 18), brushedSteelMat);
  mugCup.castShadow = true;
  tinMug.add(mugCup);

  const mugRim = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.005, 8, 18), brushedSteelMat);
  mugRim.rotation.x = Math.PI / 2;
  mugRim.position.y = 0.043;
  tinMug.add(mugRim);

  const mugHandle = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.005, 6, 14, Math.PI), brushedSteelMat);
  mugHandle.position.set(0.042, 0.004, 0);
  mugHandle.rotation.z = -Math.PI / 2;
  tinMug.add(mugHandle);

  // Rear-Right Hanging Glowing Brass Lantern
  const rearLanternPivot = new THREE.Group();
  rearLanternPivot.name = 'BikeRearLanternPivot';
  rearLanternPivot.position.set(-0.185, 0.755, -0.99);
  luggageGroup.add(rearLanternPivot);

  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.005, 6, 12, Math.PI * 1.2), frameSteelMat);
  hook.position.set(0, 0.012, 0);
  rearLanternPivot.add(hook);

  const rearLantern = buildBrassLantern({
    scale: 0.96,
    name: 'ScramblerBrassLantern',
    withPointLight: true,
    anisotropy: maxAnisotropy,
  });
  rearLanternPivot.add(rearLantern.group);

  // Properly Arched Rear Mudguard hugging TOP-BACK of rear knobby tire (Rule #11!)
  const rearFender = new THREE.Mesh(
    new THREE.CylinderGeometry(0.372, 0.372, 0.165, 20, 1, true, Math.PI * 0.44, Math.PI * 0.44),
    frameSteelMat,
  );
  rearFender.rotation.z = Math.PI / 2;
  rearFender.position.set(0, wheelRadius, rearAxleZ);
  rearFender.castShadow = true;
  chassis.add(rearFender);

  const tailLightHousing = new THREE.Mesh(new RoundedBoxGeometry(0.115, 0.052, 0.055, 2, 0.008), frameSteelMat);
  tailLightHousing.position.set(0, 0.72, -0.975);
  chassis.add(tailLightHousing);

  const tailLens = new THREE.Mesh(new RoundedBoxGeometry(0.098, 0.04, 0.022, 2, 0.005), tailLightMat);
  tailLens.position.set(0, 0.72, -1.0);
  chassis.add(tailLens);

  const licensePlate = new THREE.Mesh(new RoundedBoxGeometry(0.145, 0.115, 0.014, 2, 0.005), creamPaintMat);
  licensePlate.position.set(0, 0.615, -0.97);
  licensePlate.rotation.x = 0.18;
  licensePlate.castShadow = true;
  chassis.add(licensePlate);

  // =========================================================
  // 6. ARTICULATED FRONT STEERING ASSEMBLY (EXACT AXLE + TOP-ARCH FENDER!)
  // =========================================================
  const steerPivot = new THREE.Group();
  steerPivot.name = 'SteeringHeadPivot';
  steerPivot.position.set(0, headY, headZ);
  steerPivot.rotation.x = -rakeRad;
  root.add(steerPivot);

  const steerGroup = new THREE.Group();
  steerGroup.name = 'SteerAssembly';
  steerPivot.add(steerGroup);

  for (const cy of [0.02, -0.17]) {
    const clamp = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.032, 0.075, 2, 0.008), frameSteelMat);
    clamp.position.set(0, cy, forkAxleLocalZ);
    steerGroup.add(clamp);
  }

  for (const side of [-1, 1]) {
    const upperFork = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.42, 12), frameSteelMat);
    upperFork.position.set(side * 0.095, -0.15, forkAxleLocalZ);
    upperFork.castShadow = true;
    registerSolidCollider(upperFork, side > 0 ? 'BikeCollider_LeftUpperFork' : 'BikeCollider_RightUpperFork');
    steerGroup.add(upperFork);

    for (let g = 0; g < 7; g++) {
      const bellow = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.009, 6, 14), rubberMat);
      bellow.rotation.x = Math.PI / 2;
      bellow.position.set(side * 0.095, -0.24 - g * 0.021, forkAxleLocalZ);
      steerGroup.add(bellow);
    }

    // Lower slider terminates cleanly right on forkAxleLocalY (-0.6584)
    const lowerFork = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.34, 12), engineAlloyMat);
    lowerFork.position.set(side * 0.095, forkAxleLocalY + 0.165, forkAxleLocalZ);
    lowerFork.castShadow = true;
    registerSolidCollider(lowerFork, side > 0 ? 'BikeCollider_LeftLowerFork' : 'BikeCollider_RightLowerFork');
    steerGroup.add(lowerFork);

    // Machined axle boss cap right at the front wheel hub
    const axleBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.028, 12), engineAlloyMat);
    axleBoss.rotation.z = Math.PI / 2;
    axleBoss.position.set(side * 0.095, forkAxleLocalY, forkAxleLocalZ);
    steerGroup.add(axleBoss);
  }

  // Exact analytical front axle mount (world Y === 0.335m, identical to rear wheel!)
  const frontWheelMount = new THREE.Group();
  frontWheelMount.position.set(0, forkAxleLocalY, forkAxleLocalZ);
  frontWheelMount.rotation.x = rakeRad;
  steerGroup.add(frontWheelMount);

  const frontWheel = buildKnobbyWheel({
    outerRadius: wheelRadius,
    tireWidth: 0.125,
    rubberMat,
    rimMat,
    discMat: brushedSteelMat,
    name: 'FrontKnobbyWheel',
  });
  frontWheelMount.add(frontWheel);

  // Rule #11 FIX: Curved Cream Front Fender centered cleanly over the TOP (+Y) of the front tire!
  // After rotation.z = PI/2, Cylinder theta = PI/2 points to +Y (top), theta = 0 points to +Z (front).
  const frontFender = new THREE.Mesh(
    new THREE.CylinderGeometry(0.378, 0.378, 0.145, 22, 1, true, Math.PI * 0.16, Math.PI * 0.56),
    creamPaintMat,
  );
  frontFender.rotation.z = Math.PI / 2;
  frontFender.castShadow = true;
  frontFender.receiveShadow = true;
  frontWheelMount.add(frontFender);

  // Fender metal mounting bridge struts connecting fender to front fork sliders
  for (const side of [-1, 1]) {
    const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.37, 8), frameSteelMat);
    stay.position.set(side * 0.078, 0.185, 0.02);
    stay.rotation.x = 0.08;
    frontWheelMount.add(stay);
  }

  // Front Headlight Cowl, Smoked Windscreen, Dual Caged Headlights, Tool Roll & Handlebars
  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'CockpitAndHeadlights';
  cockpitGroup.position.set(0, -0.02, 0.09);
  cockpitGroup.rotation.x = rakeRad;
  steerGroup.add(cockpitGroup);

  const cowlBody = new THREE.Mesh(new RoundedBoxGeometry(0.245, 0.21, 0.165, 3, 0.045), creamPaintMat);
  cowlBody.position.set(0, 0.02, 0.02);
  cowlBody.castShadow = true;
  registerSolidCollider(cowlBody, 'BikeCollider_FrontCowl');
  cockpitGroup.add(cowlBody);

  const windscreen = new THREE.Mesh(new RoundedBoxGeometry(0.21, 0.13, 0.022, 3, 0.01), smokedWindscreenMat);
  windscreen.position.set(0, 0.165, 0.005);
  windscreen.rotation.x = -0.36;
  registerSolidCollider(windscreen, 'BikeCollider_Windscreen');
  cockpitGroup.add(windscreen);

  const mainHeadlight = buildCagedHeadlight(0.098, frameSteelMat, frameSteelMat, headlightLensMat);
  mainHeadlight.position.set(0, 0.015, 0.115);
  cockpitGroup.add(mainHeadlight);

  const auxHeadlight = buildCagedHeadlight(0.056, frameSteelMat, frameSteelMat, headlightLensMat);
  auxHeadlight.position.set(-0.145, -0.005, 0.098);
  cockpitGroup.add(auxHeadlight);

  const headlightGlow = new THREE.PointLight(0xffcb78, 0.16, 1.8, 1.4);
  headlightGlow.position.set(0, 0.01, 0.28);
  cockpitGroup.add(headlightGlow);

  const toolRoll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 0.22, 16),
    [canvasMat, bedrollEndMat, bedrollEndMat],
  );
  toolRoll.rotation.z = Math.PI / 2;
  toolRoll.position.set(0, -0.125, 0.085);
  toolRoll.castShadow = true;
  cockpitGroup.add(toolRoll);

  for (const side of [-1, 1]) {
    const trStrap = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.007, 6, 16), strapLeatherMat);
    trStrap.rotation.y = Math.PI / 2;
    trStrap.position.set(side * 0.065, -0.125, 0.085);
    cockpitGroup.add(trStrap);
  }

  const barPts = [
    new THREE.Vector3(-0.365, 0.152, -0.308),
    new THREE.Vector3(-0.22, 0.156, -0.18),
    new THREE.Vector3(-0.08, 0.095, -0.075),
    new THREE.Vector3(0.08, 0.095, -0.075),
    new THREE.Vector3(0.22, 0.156, -0.18),
    new THREE.Vector3(0.365, 0.152, -0.308),
  ];
  const handlebar = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(barPts), 24, 0.013, 8, false),
    frameSteelMat,
  );
  cockpitGroup.add(handlebar);

  const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.36, 8), frameSteelMat);
  crossBar.rotation.z = Math.PI / 2;
  crossBar.position.set(0, 0.142, -0.158);
  cockpitGroup.add(crossBar);

  const leftGripAnchor = new THREE.Object3D();
  leftGripAnchor.name = 'LeftHandlebarGripAnchor';
  const rightGripAnchor = new THREE.Object3D();
  rightGripAnchor.name = 'RightHandlebarGripAnchor';

  for (const side of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.125, 10), rubberMat);
    grip.rotation.z = Math.PI / 2;
    grip.rotation.y = side * -0.44;
    grip.position.set(side * 0.325, 0.152, -0.286);
    cockpitGroup.add(grip);

    const anchor = side === 1 ? leftGripAnchor : rightGripAnchor;
    anchor.position.set(side * 0.325, 0.152, -0.286);
    cockpitGroup.add(anchor);

    const guard = new THREE.Mesh(new RoundedBoxGeometry(0.13, 0.072, 0.036, 2, 0.015), creamPaintMat);
    guard.position.set(side * 0.315, 0.152, -0.213);
    guard.rotation.y = side * -0.44;
    guard.castShadow = true;
    cockpitGroup.add(guard);
  }

  // Round rearview mirror on right stalk
  const mirrorStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.14, 6), frameSteelMat);
  mirrorStalk.position.set(-0.22, 0.22, -0.152);
  mirrorStalk.rotation.z = 0.25;
  cockpitGroup.add(mirrorStalk);

  const mirrorHead = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.016, 16), brassMat);
  mirrorHead.rotation.x = Math.PI / 2;
  mirrorHead.position.set(-0.24, 0.288, -0.15);
  cockpitGroup.add(mirrorHead);

  // Brass wind-vane expedition ornament on left stalk
  const vaneGroup = new THREE.Group();
  vaneGroup.position.set(0.22, 0.246, -0.152);
  cockpitGroup.add(vaneGroup);

  const vaneStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.13, 6), brassMat);
  vaneStalk.position.y = -0.035;
  vaneGroup.add(vaneStalk);

  const vaneRod = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.11, 6), brassMat);
  vaneRod.rotation.z = Math.PI / 2;
  vaneRod.position.y = 0.025;
  vaneGroup.add(vaneRod);

  const vaneFin = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.032, 0.005), brassMat);
  vaneFin.position.set(-0.042, 0.025, 0);
  vaneGroup.add(vaneFin);

  const vaneCone = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.032, 8), brassMat);
  vaneCone.rotation.z = -Math.PI / 2;
  vaneCone.position.set(0.055, 0.025, 0);
  vaneGroup.add(vaneCone);

  // =========================================================
  // 7. REAR KNOBBY WHEEL
  // =========================================================
  const rearWheel = buildKnobbyWheel({
    outerRadius: wheelRadius,
    tireWidth: 0.145,
    rubberMat,
    rimMat,
    discMat: brushedSteelMat,
    name: 'RearKnobbyWheel',
  });
  rearWheel.position.set(0, wheelRadius, rearAxleZ);
  root.add(rearWheel);

  // Soft contact shadow grounded under both tires (excluded from Blender GLB)
  const contactShadow = createContactShadowPlane(0.55, 1.18, 0.44);
  contactShadow.position.set(0, 0.002, 0.0);
  root.add(contactShadow);

  // Scale scrambler cleanly to match the chunky 1.72m blocky R6 Traveler (Rule #20)
  root.scale.setScalar(BIKE_SCALE);

  // Rule #1: Snap flush onto y = 0 (both front & rear tires touch ground identically!)
  contactShadow.visible = false;
  placeOnFloor(root, 0);
  contactShadow.visible = true;
  contactShadow.position.y = 0.002 / BIKE_SCALE;

  const setSteering = (rad: number) => {
    steerGroup.rotation.y = rad;
  };

  const setWheelRotation = (rad: number) => {
    frontWheel.rotation.x = rad;
    rearWheel.rotation.x = rad;
  };

  const setParkedMode = (parked: boolean) => {
    kickstandPivot.rotation.x = parked ? 0 : -1.25;
    kickstandPivot.rotation.z = parked ? 0 : -0.35;
  };
  setParkedMode(true);

  const setLeftFootpegFolded = (folded: boolean) => {
    if (leftFootpegPivot) {
      leftFootpegPivot.rotation.z = folded ? 1.46 : 0;
    }
  };
  setLeftFootpegFolded(false);

  const setLanternGlow = (intensity: number) => {
    rearLantern.light.intensity = intensity * 0.14;
    rearLantern.emissiveMat.emissiveIntensity = 0.4 + intensity * 1.95;
    headlightLensMat.emissiveIntensity = 0.35 + intensity * 1.85;
    frameLampEmissiveMat.emissiveIntensity = 0.35 + intensity * 1.95;
    headlightGlow.intensity = intensity * 0.16;
    engineBayLight.intensity = intensity * 0.09;
  };

  let wheelSpinAccum = 0;
  let lastTime = 0;

  return {
    root,
    steerGroup,
    frontWheel,
    rearWheel,
    rearLanternPivot,
    kickstandPivot,
    seatAnchor,
    leftGripAnchor,
    rightGripAnchor,
    bikeColliders,
    materialSlots: {
      canvas: [canvasMat, bedrollSideMat],
      leather: [seatLeatherMat, strapLeatherMat],
      bikePaint: [tankMat, creamPaintMat],
      bikeMetal: [engineAlloyMat, darkEngineMat, brushedSteelMat, frameSteelMat],
      tireRubber: [rubberMat],
    },
    setSteering,
    setWheelRotation,
    setParkedMode,
    setLeftFootpegFolded,
    setLanternGlow,
    updateMotion: (
      timeSec: number,
      animate: boolean,
      rolling: boolean,
      steerRad: number,
      wheelSpeedRadPerSec = 7.5,
    ) => {
      const dt = Math.max(0, Math.min(0.1, timeSec - lastTime));
      lastTime = timeSec;

      setSteering(steerRad);

      if (animate && rolling) {
        wheelSpinAccum += dt * wheelSpeedRadPerSec;
        setWheelRotation(wheelSpinAccum);
        const speedRatio = THREE.MathUtils.clamp(wheelSpeedRadPerSec / 7.5, 0.2, 1.2);
        rearLanternPivot.rotation.x = -0.24 * speedRatio + Math.sin(timeSec * (4.2 + speedRatio * 4.0)) * (0.035 + 0.02 * speedRatio);
        rearLanternPivot.rotation.z = -steerRad * 0.18 + Math.cos(timeSec * 4.6) * 0.032;
      } else if (animate) {
        rearLanternPivot.rotation.x = Math.cos(timeSec * 1.45) * 0.028;
        rearLanternPivot.rotation.z = Math.sin(timeSec * 1.9) * 0.04;
      } else {
        rearLanternPivot.rotation.set(0, 0, 0);
      }
    },
  };
}
