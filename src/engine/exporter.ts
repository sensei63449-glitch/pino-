import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Clean Blender (.glb) Exporter (Rule #9):
 * Temporarily hides every helper mesh tagged `userData.excludeFromGlbExport === true`
 * (drafting grids, blob contact shadows, joint markers), serializes binary GLB at exact
 * real-world meter scale, and restores original visibility immediately in `finally`.
 */
export async function exportCleanGlb(
  target: THREE.Object3D,
  filename: string,
): Promise<{ bytes: number; filename: string }> {
  const exporter = new GLTFExporter();
  const hiddenRestore: Array<{ obj: THREE.Object3D; prevVisible: boolean }> = [];

  target.traverse((node) => {
    if (node.userData?.excludeFromGlbExport) {
      hiddenRestore.push({ obj: node, prevVisible: node.visible });
      node.visible = false;
    }
  });

  try {
    target.updateMatrixWorld(true);
    const result = await exporter.parseAsync(target, {
      binary: true,
      onlyVisible: true,
    });

    const buffer = result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer;
    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    triggerDownload(blob, filename);
    return { bytes: blob.size, filename };
  } finally {
    for (const entry of hiddenRestore) {
      entry.obj.visible = entry.prevVisible;
    }
  }
}

/**
 * Synchronous PNG viewport capture safe for `preserveDrawingBuffer: false`.
 */
export async function captureViewportPng(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  filename: string,
): Promise<void> {
  renderer.render(scene, camera);
  const blob = await new Promise<Blob | null>((resolve) => {
    renderer.domElement.toBlob((b) => resolve(b), 'image/png');
  });
  if (!blob) {
    throw new Error('Failed to encode PNG from WebGL canvas.');
  }
  triggerDownload(blob, filename);
}
