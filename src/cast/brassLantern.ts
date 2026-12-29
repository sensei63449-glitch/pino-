import * as THREE from 'three';
import { createMetalPbrSet } from '../engine/materials';

export interface BrassLanternRig {
  group: THREE.Group;
  emissiveMat: THREE.MeshStandardMaterial;
  light: THREE.PointLight;
}

/**
 * Photorealistic aged-brass expedition camping lantern matching both blueprints:
 * patinated brass normal & roughness textures, turned fuel reservoir & chimney cap,
 * 4 protective wire struts, warm glowing glass globe & filament flame core,
 * pivoted cleanly at the top hanging bail loop (y = 0).
 */
export function buildBrassLantern(opts?: {
  scale?: number;
  name?: string;
  withPointLight?: boolean;
  anisotropy?: number;
}): BrassLanternRig {
  const scale = opts?.scale ?? 1.0;
  const aniso = opts?.anisotropy ?? 8;
  const group = new THREE.Group();
  group.name = opts?.name ?? 'BrassLantern';

  const brassPbr = createMetalPbrSet({
    baseHex: '#a98c4b',
    darkHex: '#634f26',
    lightHex: '#d8be79',
    style: 'brass',
    seed: 512,
    anisotropy: aniso,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    map: brassPbr.map,
    normalMap: brassPbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: brassPbr.roughnessMap,
    metalness: 0.68,
    roughness: 0.94,
  });

  const darkBrassMat = new THREE.MeshStandardMaterial({
    color: 0x5c4a2a,
    metalness: 0.58,
    roughness: 0.68,
  });

  const emissiveMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: new THREE.Color(0xffb648),
    emissiveIntensity: 2.35,
    roughness: 0.16,
    metalness: 0.0,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffebb8,
    emissive: new THREE.Color(0xffa43c),
    emissiveIntensity: 0.85,
    roughness: 0.15,
    metalness: 0.04,
    transparent: true,
    opacity: 0.76,
  });

  const body = new THREE.Group();
  body.scale.setScalar(scale);
  group.add(body);

  // Top hanging wire bail (pivot at y = 0)
  const bailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.045, -0.055, 0),
    new THREE.Vector3(-0.038, -0.012, 0),
    new THREE.Vector3(0, 0.0, 0),
    new THREE.Vector3(0.038, -0.012, 0),
    new THREE.Vector3(0.045, -0.055, 0),
  ]);
  const bailMesh = new THREE.Mesh(new THREE.TubeGeometry(bailCurve, 18, 0.0045, 6, false), darkBrassMat);
  bailMesh.castShadow = true;
  body.add(bailMesh);

  // Turned brass chimney vent cap
  const capPoints = [
    new THREE.Vector2(0.0, -0.035),
    new THREE.Vector2(0.024, -0.038),
    new THREE.Vector2(0.026, -0.052),
    new THREE.Vector2(0.058, -0.072),
    new THREE.Vector2(0.064, -0.082),
    new THREE.Vector2(0.046, -0.088),
  ];
  const capMesh = new THREE.Mesh(new THREE.LatheGeometry(capPoints, 18), brassMat);
  capMesh.castShadow = true;
  body.add(capMesh);

  // Inner filament flame core (triggers tight UnrealBloomPass golden halo)
  const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.024, 1), emissiveMat);
  coreMesh.scale.set(0.85, 1.38, 0.85);
  coreMesh.position.y = -0.145;
  body.add(coreMesh);

  // Bulged warm lantern glass globe
  const globePoints = [
    new THREE.Vector2(0.04, -0.086),
    new THREE.Vector2(0.056, -0.118),
    new THREE.Vector2(0.06, -0.148),
    new THREE.Vector2(0.052, -0.184),
    new THREE.Vector2(0.04, -0.2),
  ];
  const globeMesh = new THREE.Mesh(new THREE.LatheGeometry(globePoints, 20), glassMat);
  body.add(globeMesh);

  // 4 vertical protective brass cage struts
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const r = 0.062;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.125, 6), darkBrassMat);
    strut.position.set(Math.cos(a) * r, -0.143, Math.sin(a) * r);
    body.add(strut);
  }

  // Mid horizontal guard ring
  const guardRing = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.0035, 6, 18), darkBrassMat);
  guardRing.rotation.x = Math.PI / 2;
  guardRing.position.y = -0.145;
  body.add(guardRing);

  // Turned brass fuel reservoir base
  const basePoints = [
    new THREE.Vector2(0.044, -0.198),
    new THREE.Vector2(0.068, -0.214),
    new THREE.Vector2(0.072, -0.242),
    new THREE.Vector2(0.064, -0.258),
    new THREE.Vector2(0.0, -0.26),
  ];
  const baseMesh = new THREE.Mesh(new THREE.LatheGeometry(basePoints, 18), brassMat);
  baseMesh.castShadow = true;
  body.add(baseMesh);

  // Rule #16: Soft calibrated close-range practical light (zero inverse-square white/orange hotspot!)
  const light = new THREE.PointLight(0xffb454, opts?.withPointLight === false ? 0 : 0.14, 1.35, 1.4);
  light.position.set(0, -0.145 * scale, 0);
  group.add(light);

  return { group, emissiveMat, light };
}
