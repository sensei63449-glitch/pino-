import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export interface PostPipeline {
  composer: EffectComposer;
  renderPass: RenderPass;
  bloomPass: UnrealBloomPass;
  setCamera: (camera: THREE.Camera) => void;
  setSize: (width: number, height: number) => void;
  setBloomStrength: (strength: number) => void;
  render: () => void;
  dispose: () => void;
}

/**
 * Stencil-enabled HalfFloat MSAA EffectComposer with controlled Blender-grade bloom:
 * threshold 1.12 so ONLY glowing brass lanterns, caged headlights, and the engine work-lamp
 * emit a soft amber halo while R6 skin, fabrics, and cream tank enamel stay razor-sharp.
 */
export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
): PostPipeline {
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: 4,
    stencilBuffer: true,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.18, // restrained photographic lantern halo
    0.35, // tight natural falloff
    1.85, // high threshold so ONLY true emissive lamp cores bloom (never skin, eyes, or cream paint)
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    renderPass,
    bloomPass,
    setCamera: (cam: THREE.Camera) => {
      renderPass.camera = cam;
    },
    setSize: (w: number, h: number) => {
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    },
    setBloomStrength: (strength: number) => {
      bloomPass.strength = strength;
    },
    render: () => {
      composer.render();
    },
    dispose: () => {
      bloomPass.dispose();
      outputPass.dispose();
      renderTarget.dispose();
      composer.dispose();
    },
  };
}
