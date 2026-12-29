import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MaterialSlotId } from '../types/studio';

export interface LoadedPbrSlotMaps {
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  metalnessMap?: THREE.Texture;
  aoMap?: THREE.Texture;
  armMap?: THREE.Texture;
  matchedFiles: string[];
}

export interface MaterialSlotEntry {
  id: MaterialSlotId;
  label: string;
  target: 'Traveler' | 'Scrambler' | 'Shared';
  polyHavenHint: string;
  materials: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>;
  originalSnapshot: Array<{
    color: number;
    roughness: number;
    metalness: number;
    map: THREE.Texture | null;
    normalMap: THREE.Texture | null;
    roughnessMap: THREE.Texture | null;
    metalnessMap: THREE.Texture | null;
    aoMap: THREE.Texture | null;
    normalScaleX: number;
    normalScaleY: number;
  }>;
  customTextures: THREE.Texture[];
}

export function snapshotSlotMaterials(
  materials: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>,
): MaterialSlotEntry['originalSnapshot'] {
  return materials.map((m) => ({
    color: m.color.getHex(),
    roughness: m.roughness,
    metalness: m.metalness,
    map: m.map,
    normalMap: m.normalMap,
    roughnessMap: m.roughnessMap,
    metalnessMap: m.metalnessMap,
    aoMap: m.aoMap,
    normalScaleX: m.normalScale?.x ?? 1,
    normalScaleY: m.normalScale?.y ?? 1,
  }));
}

/**
 * Loads a local Poly Haven / ambientCG image file safely inside the sandbox via ImageBitmap/Blob URL.
 */
async function loadLocalImageTexture(
  file: File,
  isColor: boolean,
  anisotropy: number,
  repeat: number,
): Promise<THREE.Texture> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode texture: ${file.name}`));
      el.src = url;
    });
    const tex = new THREE.Texture(img);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Auto-detects Poly Haven & ambientCG naming conventions from dropped files:
 * - diff / albedo / color / basecolor -> map (SRGBColorSpace)
 * - nor / normal / nrm -> normalMap (NoColorSpace)
 * - rough / rgh -> roughnessMap (NoColorSpace)
 * - metal / met -> metalnessMap (NoColorSpace)
 * - ao / ambient -> aoMap (NoColorSpace)
 * - arm / orm -> packed AO/Rough/Metal (assigns roughnessMap + metalnessMap + aoMap)
 */
export async function parseDroppedPbrFiles(
  files: File[],
  anisotropy: number,
  repeat: number,
): Promise<LoadedPbrSlotMaps> {
  const result: LoadedPbrSlotMaps = { matchedFiles: [] };
  const imageFiles = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));

  for (const file of imageFiles) {
    const lower = file.name.toLowerCase();
    if (/(^|[_\-.])(arm|orm)([_\-.]|$)/.test(lower)) {
      result.armMap = await loadLocalImageTexture(file, false, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (ARM)`);
    } else if (/(nor|normal|nrm|bump)/i.test(lower)) {
      result.normalMap = await loadLocalImageTexture(file, false, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (Normal)`);
    } else if (/(rough|rgh)/i.test(lower)) {
      result.roughnessMap = await loadLocalImageTexture(file, false, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (Roughness)`);
    } else if (/(metal|met)/i.test(lower)) {
      result.metalnessMap = await loadLocalImageTexture(file, false, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (Metalness)`);
    } else if (/(^|[_\-.])(ao|ambient|occ)([_\-.]|$)/.test(lower)) {
      result.aoMap = await loadLocalImageTexture(file, false, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (AO)`);
    } else if (/(diff|albedo|col|color|base|diffuse)/i.test(lower) || imageFiles.length === 1) {
      result.map = await loadLocalImageTexture(file, true, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (Albedo)`);
    } else if (!result.map) {
      result.map = await loadLocalImageTexture(file, true, anisotropy, repeat);
      result.matchedFiles.push(`${file.name} (Albedo)`);
    }
  }

  return result;
}

/**
 * Applies dropped Poly Haven / ambientCG maps cleanly to all materials in a slot.
 * Strictly obeys Rule #8: ALWAYS sets `material.needsUpdate = true`.
 */
export function applyPbrMapsToSlot(
  slot: MaterialSlotEntry,
  loaded: LoadedPbrSlotMaps,
  normalStrength: number,
  keepTint: boolean,
): void {
  // Dispose any previously uploaded custom textures on this slot
  for (const oldTex of slot.customTextures) {
    oldTex.dispose();
  }
  slot.customTextures = [];

  const added = [
    loaded.map,
    loaded.normalMap,
    loaded.roughnessMap,
    loaded.metalnessMap,
    loaded.aoMap,
    loaded.armMap,
  ].filter((t): t is THREE.Texture => Boolean(t));
  slot.customTextures.push(...added);

  for (const mat of slot.materials) {
    if (loaded.map) {
      mat.map = loaded.map;
      if (!keepTint) {
        mat.color.setHex(0xffffff);
      }
    }
    if (loaded.normalMap) {
      mat.normalMap = loaded.normalMap;
      mat.normalScale.set(normalStrength, normalStrength);
    }
    if (loaded.armMap) {
      mat.roughnessMap = loaded.armMap;
      mat.metalnessMap = loaded.armMap;
      mat.aoMap = loaded.armMap;
      mat.roughness = 1.0;
    } else {
      if (loaded.roughnessMap) {
        mat.roughnessMap = loaded.roughnessMap;
        mat.roughness = 1.0;
      }
      if (loaded.metalnessMap) {
        mat.metalnessMap = loaded.metalnessMap;
        mat.metalness = 1.0;
      }
      if (loaded.aoMap) {
        mat.aoMap = loaded.aoMap;
      }
    }
    mat.needsUpdate = true;
  }
}

export function updateSlotTextureParams(
  slot: MaterialSlotEntry,
  repeat: number,
  normalStrength: number,
): void {
  const seen = new Set<THREE.Texture>();
  for (const mat of slot.materials) {
    mat.normalScale.set(normalStrength, normalStrength);
    for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
      if (tex && !seen.has(tex)) {
        seen.add(tex);
        tex.repeat.set(repeat, repeat);
        tex.needsUpdate = true;
      }
    }
    mat.needsUpdate = true;
  }
}

export function restoreSlotOriginalPbr(slot: MaterialSlotEntry): void {
  for (const oldTex of slot.customTextures) {
    oldTex.dispose();
  }
  slot.customTextures = [];

  slot.materials.forEach((mat, idx) => {
    const snap = slot.originalSnapshot[idx];
    if (!snap) return;
    mat.color.setHex(snap.color);
    mat.roughness = snap.roughness;
    mat.metalness = snap.metalness;
    mat.map = snap.map;
    mat.normalMap = snap.normalMap;
    mat.roughnessMap = snap.roughnessMap;
    mat.metalnessMap = snap.metalnessMap;
    mat.aoMap = snap.aoMap;
    mat.normalScale.set(snap.normalScaleX, snap.normalScaleY);
    mat.needsUpdate = true;
  });
}

/**
 * Loads a local Poly Haven `.hdr` file via Three.js r188 HDRLoader + PMREMGenerator
 * for instant photorealistic Blender-grade environment lighting and reflections.
 */
export async function loadLocalHdriEnvironment(
  file: File,
  renderer: THREE.WebGLRenderer,
): Promise<THREE.Texture> {
  const url = URL.createObjectURL(file);
  const loader = new HDRLoader();
  try {
    const rawTex = await loader.loadAsync(url);
    rawTex.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(rawTex);
    rawTex.dispose();
    pmrem.dispose();
    return envRT.texture;
  } finally {
    URL.revokeObjectURL(url);
  }
}
