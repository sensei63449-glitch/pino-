import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BackdropMode,
  CameraViewId,
  ExportScope,
  MATERIAL_SLOT_CATALOG,
  MaterialSlotId,
  StudioState,
} from '../types/studio';
import { createBlueprintGridTexture } from './materials';
import { createPrng } from './prng';
import { disposeObject3D } from './dispose';
import {
  placeOnFloor,
  resolveRiderBikeCollision,
  resolveRiderClothCollision,
  resolveWalkBikeCollision,
  seatOnAnchor,
} from './spatialLock';
import {
  computeWalkBikeKinematics,
  HoodAnimDir,
  R6_DIMENSIONS,
  R6RigInstance,
  RIDE_SEAT_EXTRA,
  WALK_BIKE_STANCE,
} from '../cast/blockrigCore';
import { buildExpeditionTraveler } from '../cast/traveler';
import { buildExpeditionScrambler, ExpeditionBikeRig, SCALED_WHEEL_RADIUS } from '../cast/expeditionBike';
import { captureViewportPng, exportCleanGlb } from './exporter';
import { createPostPipeline, PostPipeline } from './postProcessing';
import {
  applyPbrMapsToSlot,
  loadLocalHdriEnvironment,
  MaterialSlotEntry,
  parseDroppedPbrFiles,
  restoreSlotOriginalPbr,
  snapshotSlotMaterials,
  updateSlotTextureParams,
} from './assetLoader';

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _seatExtra = new THREE.Vector3(RIDE_SEAT_EXTRA.x, RIDE_SEAT_EXTRA.y, RIDE_SEAT_EXTRA.z);
const _gripLeftWorld = new THREE.Vector3();
const _gripRightWorld = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class StudioEngine {
  private container: HTMLElement;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private defaultEnvTex: THREE.Texture;
  private customHdriTex: THREE.Texture | null = null;
  private postPipeline: PostPipeline | null = null;

  private stageGroup: THREE.Group;
  private showcaseGroup: THREE.Group;
  private blueprintGridTex: THREE.CanvasTexture;
  private blueprintFloor: THREE.Mesh;
  private studioFloor: THREE.Mesh;
  private dustInst: THREE.InstancedMesh;
  private dustMat: THREE.MeshBasicMaterial;
  private dustSeeds: Array<{ x: number; y: number; z: number; speed: number; phase: number; scale: number }> = [];
  private dustDummy = new THREE.Object3D();
  private colliderHelpers: THREE.BoxHelper[] = [];
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;

  private traveler: R6RigInstance;
  private bike: ExpeditionBikeRig;
  private slotRegistry: Map<MaterialSlotId, MaterialSlotEntry> = new Map();

  private state: StudioState;
  private frameId = 0;
  private disposed = false;
  private startPerfMs = performance.now();
  private lastPerfMs = performance.now();
  private simTimeSec = 0;
  private orthoHalfHeight = 1.32;
  private hoodProgress = 0;
  private hoodAnimDir: HoodAnimDir = 'idle';
  private hoodAnimPhase = 0;
  private hoodAnimStartMs = 0;
  private hoodAnimStartPhase = 0;
  private readonly hoodAnimDurationSec = 1.08;

  private isTransitioningCam = false;
  private desiredCamPos = new THREE.Vector3(2.85, 1.55, 3.65);
  private desiredTarget = new THREE.Vector3(0, 0.85, 0);

  private resizeObserver: ResizeObserver;
  private contextLostHandler: (e: Event) => void;
  private contextRestoredHandler: () => void;

  constructor(container: HTMLElement, initialState: StudioState) {
    this.container = container;
    this.state = structuredClone(initialState);
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      stencil: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
    };
    this.contextRestoredHandler = () => {
      if (!this.disposed) this.startLoop();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.contextRestoredHandler);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.defaultEnvTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.defaultEnvTex;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    this.scene.background = new THREE.Color(0x2c445c);
    this.scene.fog = new THREE.FogExp2(0x2c445c, 0.046);

    this.perspCamera = new THREE.PerspectiveCamera(34, aspect, 0.08, 120);
    this.perspCamera.position.copy(this.desiredCamPos);

    this.orthoCamera = new THREE.OrthographicCamera(
      -this.orthoHalfHeight * aspect,
      this.orthoHalfHeight * aspect,
      this.orthoHalfHeight,
      -this.orthoHalfHeight,
      0.08,
      120,
    );
    this.orthoCamera.position.copy(this.desiredCamPos);
    this.activeCamera = this.perspCamera;

    this.controls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.075;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 0.75;
    this.controls.maxDistance = 16;
    this.controls.target.copy(this.desiredTarget);
    this.controls.addEventListener('start', () => {
      this.isTransitioningCam = false;
    });

    // Balanced Blender-Grade 3-Point Studio Rig (clean shadows, zero blown highlights)
    this.hemiLight = new THREE.HemisphereLight(0xb8d4f0, 0x2c3e52, 0.62);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff5e8, 1.65);
    this.keyLight.position.set(3.8, 5.6, 4.4);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 18;
    const d = 3.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.radius = 2.5;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xcfe0f5, 0.52);
    this.rimLight.position.set(-4.2, 3.4, -3.8);
    this.scene.add(this.rimLight);

    // Stage Helpers (Rule #9: ALL tagged excludeFromGlbExport = true)
    this.stageGroup = new THREE.Group();
    this.stageGroup.name = 'DraftingStageHelpers';
    this.stageGroup.userData.excludeFromGlbExport = true;
    this.scene.add(this.stageGroup);

    const maxAniso = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
    this.blueprintGridTex = createBlueprintGridTexture(maxAniso);
    const bpFloorMat = new THREE.MeshStandardMaterial({
      map: this.blueprintGridTex,
      roughness: 0.92,
      metalness: 0.04,
    });
    this.blueprintFloor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), bpFloorMat);
    this.blueprintFloor.rotation.x = -Math.PI / 2;
    this.blueprintFloor.receiveShadow = true;
    this.blueprintFloor.userData.excludeFromGlbExport = true;
    this.stageGroup.add(this.blueprintFloor);

    const studioFloorMat = new THREE.MeshStandardMaterial({
      color: 0x1a202c,
      roughness: 0.82,
      metalness: 0.06,
    });
    this.studioFloor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), studioFloorMat);
    this.studioFloor.rotation.x = -Math.PI / 2;
    this.studioFloor.receiveShadow = true;
    this.studioFloor.visible = false;
    this.studioFloor.userData.excludeFromGlbExport = true;
    this.stageGroup.add(this.studioFloor);

    // Seeded atmospheric floating dust motes / lantern embers (Rule #9: excluded from GLB)
    const dustCount = 80;
    const dustGeo = new THREE.IcosahedronGeometry(0.01, 0);
    this.dustMat = new THREE.MeshBasicMaterial({
      color: 0xffd79e,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.dustInst = new THREE.InstancedMesh(dustGeo, this.dustMat, dustCount);
    this.dustInst.name = 'AtmosphericDustMotes';
    this.dustInst.userData.excludeFromGlbExport = true;
    const rand = createPrng(777);
    for (let i = 0; i < dustCount; i++) {
      this.dustSeeds.push({
        x: (rand() - 0.5) * 4.8,
        y: 0.12 + rand() * 2.15,
        z: (rand() - 0.5) * 4.4,
        speed: 0.25 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        scale: 0.45 + rand() * 0.95,
      });
    }
    this.stageGroup.add(this.dustInst);

    this.showcaseGroup = new THREE.Group();
    this.showcaseGroup.name = 'BlockRigHeroShowcase';
    this.scene.add(this.showcaseGroup);

    // Build BOTH Hero Assets with upgraded photorealistic Sobel PBR & solid colliders
    this.traveler = buildExpeditionTraveler(maxAniso);
    this.bike = buildExpeditionScrambler(maxAniso);

    this.showcaseGroup.add(this.traveler.joints.root);
    this.showcaseGroup.add(this.bike.root);

    // Solid collider debug wireframes (shown alongside Joint pivots when Inspect Joints is toggled)
    for (const col of this.bike.bikeColliders) {
      const helper = new THREE.BoxHelper(col, 0x38bdf8);
      helper.visible = false;
      helper.userData.excludeFromGlbExport = true;
      this.stageGroup.add(helper);
      this.colliderHelpers.push(helper);
    }

    this.buildMaterialSlotRegistry();

    // Controlled HalfFloat MSAA Bloom on hardware GPUs (skipped cleanly on software WebGL)
    if (!this.isSoftwareGl) {
      this.postPipeline = createPostPipeline(this.renderer, this.scene, this.activeCamera, width, height);
    }

    this.hoodProgress = this.state.rig.hoodUp ? 1 : 0;
    this.hoodAnimDir = 'idle';
    this.hoodAnimPhase = 0;
    this.traveler.setHoodTransition(this.hoodProgress, 'idle');
    this.applyBackdrop(this.state.backdropMode);
    this.syncArrangementAndVisibility();
    this.applyCameraPreset(this.state.cameraView, true);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.startLoop();
  }

  private buildMaterialSlotRegistry(): void {
    for (const meta of MATERIAL_SLOT_CATALOG) {
      const mats: Array<THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = [
        ...(this.traveler.materialSlots[meta.id] ?? []),
        ...(this.bike.materialSlots[meta.id] ?? []),
      ];
      this.slotRegistry.set(meta.id, {
        id: meta.id,
        label: meta.label,
        target: meta.subject,
        polyHavenHint: meta.suggestedPack,
        materials: mats,
        originalSnapshot: snapshotSlotMaterials(mats),
        customTextures: [],
      });
    }
  }

  public updateState(next: StudioState): void {
    const prev = this.state;
    const focusChanged = prev.focusTarget !== next.focusTarget;
    const poseChanged = prev.poseMode !== next.poseMode;
    const camChanged = prev.cameraView !== next.cameraView;
    const backdropChanged = prev.backdropMode !== next.backdropMode;
    const jointsChanged = prev.rig.showJoints !== next.rig.showJoints;
    const glowChanged = prev.rig.lanternGlow !== next.rig.lanternGlow;
    const hoodChanged = prev.rig.hoodUp !== next.rig.hoodUp;
    const texParamChanged =
      prev.textures.uvRepeat !== next.textures.uvRepeat ||
      prev.textures.normalStrength !== next.textures.normalStrength;
    const hdriBgChanged = prev.textures.showHdriBg !== next.textures.showHdriBg;

    this.state = structuredClone(next);

    if (backdropChanged || hdriBgChanged) {
      this.applyBackdrop(next.backdropMode);
    }
    if (hoodChanged) {
      // Launch smooth real-time wall-clock put-on / open-off animation from current hoodProgress
      this.hoodAnimDir = next.rig.hoodUp ? 'on' : 'off';
      this.hoodAnimStartPhase = next.rig.hoodUp ? this.hoodProgress : 1 - this.hoodProgress;
      this.hoodAnimPhase = this.hoodAnimStartPhase;
      this.hoodAnimStartMs = performance.now();
    }
    if (jointsChanged) {
      this.traveler.setShowJoints(next.rig.showJoints);
      for (const h of this.colliderHelpers) {
        h.visible = next.rig.showJoints;
      }
    }
    if (glowChanged) {
      this.traveler.setLanternGlow(next.rig.lanternGlow);
      this.bike.setLanternGlow(next.rig.lanternGlow);
    }
    if (texParamChanged) {
      const slot = this.slotRegistry.get(next.textures.selectedSlot);
      if (slot) {
        updateSlotTextureParams(slot, next.textures.uvRepeat, next.textures.normalStrength);
      }
    }
    if (focusChanged || poseChanged) {
      this.syncArrangementAndVisibility();
      this.applyCameraPreset(next.cameraView, false);
    } else if (camChanged) {
      this.applyCameraPreset(next.cameraView, false);
    }
  }

  public async applyPbrFilesToSlot(
    slotId: MaterialSlotId,
    files: File[],
  ): Promise<{ matchedFiles: string[] }> {
    const slot = this.slotRegistry.get(slotId);
    if (!slot) throw new Error(`Unknown material slot: ${slotId}`);

    const maxAniso = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
    const loaded = await parseDroppedPbrFiles(files, maxAniso, this.state.textures.uvRepeat);
    if (loaded.matchedFiles.length === 0) {
      throw new Error('No supported .png, .jpg, or .webp texture maps found.');
    }

    applyPbrMapsToSlot(
      slot,
      loaded,
      this.state.textures.normalStrength,
      this.state.textures.keepColorTint,
    );
    return { matchedFiles: loaded.matchedFiles };
  }

  public resetMaterialSlot(slotId: MaterialSlotId): void {
    const slot = this.slotRegistry.get(slotId);
    if (slot) restoreSlotOriginalPbr(slot);
  }

  public async applyHdriFile(file: File): Promise<string> {
    if (!/\.hdr$/i.test(file.name)) {
      throw new Error('Please drop a Poly Haven .hdr equirectangular sky file.');
    }
    const envTex = await loadLocalHdriEnvironment(file, this.renderer);
    if (this.customHdriTex) {
      this.customHdriTex.dispose();
    }
    this.customHdriTex = envTex;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 1.05;
    if (this.state.textures.showHdriBg) {
      this.scene.background = envTex;
      this.scene.backgroundBlurriness = 0.25;
    }
    return file.name;
  }

  public clearCustomHdri(): void {
    if (this.customHdriTex) {
      this.customHdriTex.dispose();
      this.customHdriTex = null;
    }
    this.scene.environment = this.defaultEnvTex;
    this.scene.backgroundBlurriness = 0;
    this.applyBackdrop(this.state.backdropMode);
  }

  public resetCamera(): void {
    this.showcaseGroup.rotation.y = 0;
    this.applyCameraPreset(this.state.cameraView, false);
  }

  public async exportGlb(scope: ExportScope): Promise<{ bytes: number; filename: string }> {
    const prevRotY = this.showcaseGroup.rotation.y;
    const prevTravelerVis = this.traveler.joints.root.visible;
    const prevBikeVis = this.bike.root.visible;

    this.showcaseGroup.rotation.y = 0;
    try {
      if (scope === 'traveler') {
        this.traveler.joints.root.visible = true;
        return await exportCleanGlb(this.traveler.joints.root, 'blockrig_r6_traveler.glb');
      }
      if (scope === 'bike') {
        this.bike.root.visible = true;
        return await exportCleanGlb(this.bike.root, 'vintage_expedition_scrambler.glb');
      }
      this.traveler.joints.root.visible = true;
      this.bike.root.visible = true;
      return await exportCleanGlb(this.showcaseGroup, 'blockrig_traveler_and_scrambler.glb');
    } finally {
      this.showcaseGroup.rotation.y = prevRotY;
      this.traveler.joints.root.visible = prevTravelerVis;
      this.bike.root.visible = prevBikeVis;
    }
  }

  public async saveSnapshot(): Promise<void> {
    const suffix = `${this.state.focusTarget}_${this.state.cameraView}`;
    await captureViewportPng(
      this.renderer,
      this.scene,
      this.activeCamera,
      `blockrig_blueprint_${suffix}.png`,
    );
  }

  private applyBackdrop(mode: BackdropMode): void {
    const isBlueprint = mode === 'blueprint';
    const showHdri = Boolean(this.customHdriTex && this.state.textures.showHdriBg);

    let bgHex = 0x2c445c;
    let fogDensity = 0.046;

    if (mode === 'blueprint') {
      bgHex = 0x2c445c;
      fogDensity = 0.042;
      this.keyLight.color.setHex(0xfff5e8);
      this.keyLight.position.set(3.8, 5.6, 4.4);
      this.keyLight.intensity = 1.65;
      this.hemiLight.color.setHex(0xb8d4f0);
      this.hemiLight.groundColor.setHex(0x2c3e52);
      this.hemiLight.intensity = 0.62;
      this.rimLight.color.setHex(0xcfe0f5);
      this.rimLight.intensity = 0.52;
      this.scene.environmentIntensity = this.customHdriTex ? 0.85 : 0.42;
      this.postPipeline?.setBloomStrength(0.16);
      this.dustMat.color.setHex(0xcbe4ff);
      this.dustMat.opacity = 0.22;
    } else if (mode === 'studio') {
      bgHex = 0x151a24;
      fogDensity = 0.055;
      this.keyLight.color.setHex(0xfff5e6);
      this.keyLight.position.set(3.6, 5.4, 4.2);
      this.keyLight.intensity = 1.55;
      this.hemiLight.color.setHex(0x7c96bd);
      this.hemiLight.groundColor.setHex(0x161b26);
      this.hemiLight.intensity = 0.4;
      this.rimLight.color.setHex(0x9ac0ed);
      this.rimLight.intensity = 0.72;
      this.scene.environmentIntensity = this.customHdriTex ? 0.8 : 0.36;
      this.postPipeline?.setBloomStrength(0.24);
      this.dustMat.color.setHex(0xffe1b0);
      this.dustMat.opacity = 0.36;
    } else if (mode === 'gaslamp') {
      // Blender Misty Gaslamp Town: warm amber practicals + cool deep violet/blue shadows
      bgHex = 0x161829;
      fogDensity = 0.068;
      this.keyLight.color.setHex(0xffc37d);
      this.keyLight.position.set(2.8, 4.4, 3.2);
      this.keyLight.intensity = 1.15;
      this.hemiLight.color.setHex(0x5a6cb2);
      this.hemiLight.groundColor.setHex(0x1e1830);
      this.hemiLight.intensity = 0.48;
      this.rimLight.color.setHex(0x88a4ee);
      this.rimLight.intensity = 0.68;
      this.scene.environmentIntensity = this.customHdriTex ? 0.7 : 0.28;
      this.postPipeline?.setBloomStrength(0.32);
      this.dustMat.color.setHex(0xffb85c);
      this.dustMat.opacity = 0.52;
    } else {
      // Golden Hour Courtyard: low warm sunset key + cool indigo shadows
      bgHex = 0x26293a;
      fogDensity = 0.048;
      this.keyLight.color.setHex(0xffcd8f);
      this.keyLight.position.set(5.4, 2.7, 3.6);
      this.keyLight.intensity = 1.9;
      this.hemiLight.color.setHex(0x95add8);
      this.hemiLight.groundColor.setHex(0x3a2a24);
      this.hemiLight.intensity = 0.5;
      this.rimLight.color.setHex(0xffddb3);
      this.rimLight.intensity = 0.64;
      this.scene.environmentIntensity = this.customHdriTex ? 0.88 : 0.44;
      this.postPipeline?.setBloomStrength(0.22);
      this.dustMat.color.setHex(0xffe3a8);
      this.dustMat.opacity = 0.46;
    }

    if (showHdri && this.customHdriTex) {
      this.scene.background = this.customHdriTex;
      this.scene.backgroundBlurriness = 0.25;
    } else {
      this.scene.background = new THREE.Color(bgHex);
      this.scene.backgroundBlurriness = 0;
    }

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(bgHex);
      this.scene.fog.density = showHdri ? 0 : fogDensity;
    }

    this.blueprintFloor.visible = isBlueprint;
    this.studioFloor.visible = !isBlueprint;
  }

  private syncArrangementAndVisibility(): void {
    const { poseMode, focusTarget } = this.state;

    if (poseMode === 'ride') {
      this.traveler.joints.root.visible = true;
      this.bike.root.visible = true;
      this.bike.root.position.set(0, 0, 0);
      this.bike.root.rotation.set(0, 0, 0);
      this.bike.setParkedMode(false);
      this.bike.setLeftFootpegFolded(false);

      // Rule #12: Hide Traveler's ground contact shadow while mounted on the motorcycle!
      this.traveler.contactShadow.visible = false;

      this.evaluateCurrentMotion();
      return;
    }

    if (poseMode === 'walkBike') {
      // Rule #28: Zero-collision Walk Bike stance alongside left flank with folded left footpeg!
      this.traveler.joints.root.visible = true;
      this.bike.root.visible = true;
      this.bike.setParkedMode(false);
      this.bike.setLeftFootpegFolded(true);
      this.bike.root.position.set(...WALK_BIKE_STANCE.bikePos);
      this.bike.root.rotation.set(0, 0, WALK_BIKE_STANCE.bikeTiltRad);

      this.traveler.joints.root.position.set(...WALK_BIKE_STANCE.travelerPos);
      this.traveler.joints.root.rotation.set(0, 0, 0);
      this.traveler.contactShadow.visible = false;
      placeOnFloor(this.traveler.joints.root, 0);
      this.traveler.contactShadow.visible = true;
      this.traveler.contactShadow.position.y = 0.002;

      this.evaluateCurrentMotion();
      return;
    }

    // Stand or Walk mode
    this.bike.setParkedMode(true);
    this.bike.setLeftFootpegFolded(false);
    this.traveler.joints.root.rotation.set(0, 0, 0);
    this.bike.root.rotation.set(0, 0, 0);

    if (focusTarget === 'traveler') {
      this.traveler.joints.root.visible = true;
      this.bike.root.visible = false;
      this.traveler.joints.root.position.set(0, 0, 0);
    } else if (focusTarget === 'bike') {
      this.traveler.joints.root.visible = false;
      this.bike.root.visible = true;
      this.bike.root.position.set(0, 0, 0);
    } else {
      this.traveler.joints.root.visible = true;
      this.bike.root.visible = true;
      this.traveler.joints.root.position.set(-0.92, 0, 0.06);
      this.bike.root.position.set(0.68, 0, 0);
    }

    if (this.traveler.joints.root.visible) {
      this.traveler.contactShadow.visible = false;
      placeOnFloor(this.traveler.joints.root, 0);
      this.traveler.contactShadow.visible = true;
      this.traveler.contactShadow.position.y = 0.002;
    }
  }

  private applyCameraPreset(view: CameraViewId, immediate: boolean): void {
    const { focusTarget, poseMode } = this.state;
    const isPairedPose = poseMode === 'ride' || poseMode === 'walkBike';
    const isPaired = !isPairedPose && focusTarget === 'both';
    const isBikeOnly = !isPairedPose && focusTarget === 'bike';

    if (poseMode === 'ride') {
      _targetLook.set(0, 0.96, -0.04);
      this.orthoHalfHeight = 1.38;
    } else if (poseMode === 'walkBike') {
      _targetLook.set(0.06, 0.92, 0.1);
      this.orthoHalfHeight = 1.44;
    } else if (isBikeOnly) {
      _targetLook.set(0, 0.72, -0.02);
      this.orthoHalfHeight = 1.18;
    } else if (focusTarget === 'traveler') {
      _targetLook.set(0, 0.86, -0.04);
      this.orthoHalfHeight = 1.06;
    } else {
      _targetLook.set(-0.08, 0.84, 0.0);
      this.orthoHalfHeight = 1.48;
    }

    const isOrtho = view !== 'hero';
    const dist = isPaired ? 4.9 : isBikeOnly ? 3.9 : 3.7;

    if (view === 'hero') {
      if (isPaired) {
        _targetPos.set(2.75, 1.65, 4.15);
      } else if (poseMode === 'walkBike') {
        _targetPos.set(2.75, 1.56, 3.35);
      } else if (isBikeOnly) {
        _targetPos.set(2.75, 1.32, 2.65);
      } else if (poseMode === 'ride') {
        _targetPos.set(2.72, 1.56, 2.92);
      } else {
        _targetPos.set(1.55, 1.22, 2.85);
      }
    } else if (view === 'front') {
      _targetPos.set(_targetLook.x, _targetLook.y, _targetLook.z + dist);
    } else if (view === 'back') {
      _targetPos.set(_targetLook.x, _targetLook.y, _targetLook.z - dist);
    } else if (view === 'left') {
      _targetPos.set(_targetLook.x + dist, _targetLook.y, _targetLook.z);
    } else if (view === 'right') {
      _targetPos.set(_targetLook.x - dist, _targetLook.y, _targetLook.z);
    } else {
      _targetPos.set(_targetLook.x, _targetLook.y + dist, _targetLook.z + 0.01);
    }

    const nextCamera = isOrtho ? this.orthoCamera : this.perspCamera;
    if (this.activeCamera !== nextCamera) {
      this.activeCamera = nextCamera;
      this.controls.object = this.activeCamera;
      this.postPipeline?.setCamera(this.activeCamera);
    }

    if (isOrtho) {
      this.showcaseGroup.rotation.y = 0;
      this.updateOrthoFrustum();
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(_targetPos);
      this.controls.target.copy(_targetLook);
      this.orthoCamera.updateProjectionMatrix();
      this.controls.update();
      this.isTransitioningCam = false;
    } else {
      this.desiredCamPos.copy(_targetPos);
      this.desiredTarget.copy(_targetLook);
      if (immediate) {
        this.perspCamera.position.copy(this.desiredCamPos);
        this.controls.target.copy(this.desiredTarget);
        this.controls.update();
        this.isTransitioningCam = false;
      } else {
        this.isTransitioningCam = true;
      }
    }
  }

  private updateOrthoFrustum(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    const minHalfW =
      this.state.focusTarget === 'bike' ||
      this.state.poseMode === 'ride' ||
      this.state.poseMode === 'walkBike'
        ? 1.56
        : 1.05;
    const halfH = Math.max(this.orthoHalfHeight, minHalfW / Math.max(0.5, aspect));

    this.orthoCamera.left = -halfH * aspect;
    this.orthoCamera.right = halfH * aspect;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();
    this.updateOrthoFrustum();
    this.renderer.setSize(width, height);
    this.postPipeline?.setSize(width, height);
  }

  private evaluateCurrentMotion(): void {
    const { poseMode, rig } = this.state;
    const steerRad = THREE.MathUtils.degToRad(rig.steerDeg);
    const headYawRad = THREE.MathUtils.degToRad(rig.headYawDeg);
    const headPitchRad = THREE.MathUtils.degToRad(rig.headPitchDeg);

    this.traveler.setHoodTransition(this.hoodProgress, this.hoodAnimDir);

    if (poseMode === 'walkBike') {
      const kin = computeWalkBikeKinematics(this.simTimeSec, rig.walkSpeed, SCALED_WHEEL_RADIUS);
      this.bike.updateMotion(
        this.simTimeSec,
        rig.animateMotion,
        true,
        steerRad,
        kin.wheelSpeedRadPerSec,
      );
      // Subtle push-step sway on the leaned scrambler synced to the Traveler's stride
      this.bike.root.rotation.z =
        WALK_BIKE_STANCE.bikeTiltRad +
        (rig.animateMotion ? Math.sin(kin.cycleRad * 2) * WALK_BIKE_STANCE.bikeSwayAmpRad : 0);
      this.bike.root.updateMatrixWorld(true);
      this.bike.leftGripAnchor.getWorldPosition(_gripLeftWorld);
      this.bike.rightGripAnchor.getWorldPosition(_gripRightWorld);

      this.traveler.applyPose({
        mode: poseMode,
        timeSec: this.simTimeSec,
        animateMotion: rig.animateMotion,
        walkSpeed: rig.walkSpeed,
        headYawRad,
        headPitchRad,
        steerRad,
        hoodUp: rig.hoodUp,
        hoodProgress: this.hoodProgress,
        hoodAnimPhase: this.hoodAnimPhase,
        hoodAnimDir: this.hoodAnimDir,
        leftGripWorld: _gripLeftWorld,
        rightGripWorld: _gripRightWorld,
      });
      resolveWalkBikeCollision(this.traveler.joints, this.bike.root, this.bike.bikeColliders, 0.014);
      return;
    }

    if (poseMode === 'ride') {
      this.bike.updateMotion(this.simTimeSec, rig.animateMotion, true, steerRad, 7.5);
      this.bike.root.updateMatrixWorld(true);
      this.traveler.contactShadow.visible = false;
      seatOnAnchor(
        this.traveler.joints.root,
        this.bike.seatAnchor,
        R6_DIMENSIONS.hipY,
        _seatExtra,
      );
      this.bike.leftGripAnchor.getWorldPosition(_gripLeftWorld);
      this.bike.rightGripAnchor.getWorldPosition(_gripRightWorld);

      this.traveler.applyPose({
        mode: 'ride',
        timeSec: this.simTimeSec,
        animateMotion: rig.animateMotion,
        walkSpeed: rig.walkSpeed,
        headYawRad,
        headPitchRad,
        steerRad,
        hoodUp: rig.hoodUp,
        hoodProgress: this.hoodProgress,
        hoodAnimPhase: this.hoodAnimPhase,
        hoodAnimDir: this.hoodAnimDir,
        leftGripWorld: _gripLeftWorld,
        rightGripWorld: _gripRightWorld,
      });
      resolveRiderBikeCollision(
        this.traveler.joints.leftHip,
        this.traveler.joints.rightHip,
        this.bike.root,
        this.bike.bikeColliders,
        0.014,
      );
      resolveRiderClothCollision(
        this.traveler.joints,
        this.bike.root,
        this.bike.bikeColliders,
        0.016,
      );
      return;
    }

    this.bike.updateMotion(
      this.simTimeSec,
      rig.animateMotion,
      false,
      steerRad,
      7.5,
    );

    this.traveler.applyPose({
      mode: poseMode,
      timeSec: this.simTimeSec,
      animateMotion: rig.animateMotion,
      walkSpeed: rig.walkSpeed,
      headYawRad,
      headPitchRad,
      steerRad,
      hoodUp: rig.hoodUp,
      hoodProgress: this.hoodProgress,
      hoodAnimPhase: this.hoodAnimPhase,
      hoodAnimDir: this.hoodAnimDir,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastPerfMs) / 1000));
    this.lastPerfMs = now;
    this.simTimeSec = (now - this.startPerfMs) / 1000;

    if (this.state.rig.turntable) {
      this.showcaseGroup.rotation.y += dt * 0.42;
    }

    if (this.isTransitioningCam && this.activeCamera === this.perspCamera) {
      const alpha = 1 - Math.exp(-7.5 * dt);
      this.perspCamera.position.lerp(this.desiredCamPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);
      if (
        this.perspCamera.position.distanceTo(this.desiredCamPos) < 0.008 &&
        this.controls.target.distanceTo(this.desiredTarget) < 0.008
      ) {
        this.perspCamera.position.copy(this.desiredCamPos);
        this.controls.target.copy(this.desiredTarget);
        this.isTransitioningCam = false;
      }
    }

    // Advance smooth real-time wall-clock hood animation (consistent 1.08s on all GPUs & software WebGL)
    if (this.hoodAnimDir !== 'idle') {
      const elapsedSec = Math.max(0, (now - this.hoodAnimStartMs) / 1000);
      this.hoodAnimPhase = Math.min(1, this.hoodAnimStartPhase + elapsedSec / this.hoodAnimDurationSec);
      this.hoodProgress = this.hoodAnimDir === 'on' ? this.hoodAnimPhase : 1 - this.hoodAnimPhase;
      if (this.hoodAnimPhase >= 1) {
        this.hoodProgress = this.hoodAnimDir === 'on' ? 1 : 0;
        this.hoodAnimDir = 'idle';
        this.hoodAnimPhase = 0;
      }
    }

    this.evaluateCurrentMotion();

    // Distance-locked floor grid scroll during Walk, Walk Bike & Ride motion (zero foot/tire skating!)
    if (
      this.state.rig.animateMotion &&
      (this.state.poseMode === 'walk' ||
        this.state.poseMode === 'walkBike' ||
        this.state.poseMode === 'ride')
    ) {
      const tileMeters = 24 / 22; // PlaneGeometry(24,24) with repeat(22,22)
      const groundSpeedMps =
        this.state.poseMode === 'ride'
          ? SCALED_WHEEL_RADIUS * 7.5 // exact scaled wheelRadius * angularSpeed
          : this.state.poseMode === 'walkBike'
            ? computeWalkBikeKinematics(this.simTimeSec, this.state.rig.walkSpeed, SCALED_WHEEL_RADIUS)
                .groundSpeedMps
            : 1.35 * this.state.rig.walkSpeed;
      this.blueprintGridTex.offset.y = (this.blueprintGridTex.offset.y + (groundSpeedMps * dt) / tileMeters) % 1;
    }

    // Update drifting atmospheric dust motes / warm lantern embers
    const tSec = this.simTimeSec;
    const cruiseDrift = !this.state.rig.animateMotion
      ? 0.0
      : this.state.poseMode === 'ride'
        ? 1.8
        : this.state.poseMode === 'walkBike'
          ? 0.65
          : 0.0;
    for (let i = 0; i < this.dustSeeds.length; i++) {
      const s = this.dustSeeds[i];
      const px = s.x + Math.sin(tSec * s.speed + s.phase) * 0.22;
      const py = s.y + Math.cos(tSec * s.speed * 0.75 + s.phase) * 0.14;
      let pz = s.z + Math.cos(tSec * s.speed * 0.6 + s.phase) * 0.2;
      if (cruiseDrift > 0) {
        pz = ((((pz - tSec * cruiseDrift) + 2.2) % 4.4) + 4.4) % 4.4 - 2.2;
      }
      this.dustDummy.position.set(px, py, pz);
      const pulse = s.scale * (0.75 + Math.sin(tSec * 2.2 + s.phase) * 0.25);
      this.dustDummy.scale.setScalar(pulse);
      this.dustDummy.updateMatrix();
      this.dustInst.setMatrixAt(i, this.dustDummy.matrix);
    }
    this.dustInst.instanceMatrix.needsUpdate = true;

    // Update solid collider debug wireframes when inspecting joints/colliders
    if (this.state.rig.showJoints) {
      for (const h of this.colliderHelpers) {
        h.update();
      }
    }

    this.controls.update();

    if (this.postPipeline && !this.isSoftwareGl) {
      this.postPipeline.render();
    } else {
      this.renderer.render(this.scene, this.activeCamera);
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private startLoop(): void {
    this.lastPerfMs = performance.now();
    this.tick();
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.postPipeline?.dispose();
    this.traveler.face.dispose();
    this.defaultEnvTex.dispose();
    this.customHdriTex?.dispose();
    for (const slot of this.slotRegistry.values()) {
      for (const tex of slot.customTextures) {
        tex.dispose();
      }
    }
    disposeObject3D(this.scene);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
