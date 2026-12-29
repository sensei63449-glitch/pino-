export type FocusTarget = 'both' | 'traveler' | 'bike';

export type PoseMode = 'stand' | 'walk' | 'walkBike' | 'ride';

export type CameraViewId = 'hero' | 'front' | 'left' | 'back' | 'right' | 'top';

export type BackdropMode = 'blueprint' | 'studio' | 'gaslamp' | 'golden';

export type ReferenceSheetId = 'traveler' | 'bike';

export type ExportScope = 'both' | 'traveler' | 'bike';

export type MaterialSlotId =
  | 'parka'
  | 'scarf'
  | 'hair'
  | 'trousers'
  | 'canvas'
  | 'leather'
  | 'bikePaint'
  | 'bikeMetal'
  | 'tireRubber';

export interface RigControlsState {
  headYawDeg: number; // -45..45
  headPitchDeg: number; // -25..25
  steerDeg: number; // -30..30
  walkSpeed: number; // 0.4..1.8
  lanternGlow: number; // 0..2.0
  hoodUp: boolean;
  turntable: boolean;
  showJoints: boolean;
  animateMotion: boolean;
}

export interface TextureSlotControlState {
  selectedSlot: MaterialSlotId;
  uvRepeat: number;
  normalStrength: number;
  keepColorTint: boolean;
  customSlots: Partial<Record<MaterialSlotId, string>>;
  hdriName: string | null;
  showHdriBg: boolean;
}

export interface StudioState {
  focusTarget: FocusTarget;
  poseMode: PoseMode;
  cameraView: CameraViewId;
  backdropMode: BackdropMode;
  showReference: boolean;
  referenceSheet: ReferenceSheetId;
  rig: RigControlsState;
  textures: TextureSlotControlState;
}

export interface ToastMessage {
  id: number;
  title: string;
  detail: string;
  tone: 'info' | 'success' | 'error';
}

export interface PolyHavenSlotMeta {
  id: MaterialSlotId;
  label: string;
  subject: 'Traveler' | 'Scrambler' | 'Shared';
  suggestedPack: string;
  sourceUrl: string;
}

export const MATERIAL_SLOT_CATALOG: PolyHavenSlotMeta[] = [
  {
    id: 'parka',
    label: 'Parka Coat',
    subject: 'Traveler',
    suggestedPack: 'Poly Haven: Denim / Heavy Cotton Canvas',
    sourceUrl: 'https://polyhaven.com/textures/fabric',
  },
  {
    id: 'scarf',
    label: 'Knit Scarf',
    subject: 'Traveler',
    suggestedPack: 'Poly Haven: Knitted Wool / Ribbed Fabric',
    sourceUrl: 'https://polyhaven.com/textures/fabric',
  },
  {
    id: 'hair',
    label: 'Hair Strands',
    subject: 'Traveler',
    suggestedPack: 'ambientCG: Fabric / Anisotropic Fiber',
    sourceUrl: 'https://ambientcg.com/list?type=Material&q=fabric',
  },
  {
    id: 'trousers',
    label: 'Trousers',
    subject: 'Traveler',
    suggestedPack: 'Poly Haven: Rough Linen / Wool Suit',
    sourceUrl: 'https://polyhaven.com/textures/fabric',
  },
  {
    id: 'canvas',
    label: 'Pack & Panniers',
    subject: 'Shared',
    suggestedPack: 'Poly Haven: Coarse Canvas / Burlap',
    sourceUrl: 'https://polyhaven.com/textures/fabric',
  },
  {
    id: 'leather',
    label: 'Leather & Boots',
    subject: 'Shared',
    suggestedPack: 'Poly Haven: Brown Leather / Worn Saddle',
    sourceUrl: 'https://polyhaven.com/textures/leather',
  },
  {
    id: 'bikePaint',
    label: 'Tank & Fairing',
    subject: 'Scrambler',
    suggestedPack: 'Poly Haven: Painted Metal / Chipped Enamel',
    sourceUrl: 'https://polyhaven.com/textures/metal',
  },
  {
    id: 'bikeMetal',
    label: 'Engine & Exhaust',
    subject: 'Scrambler',
    suggestedPack: 'Poly Haven: Cast Iron / Brushed Steel',
    sourceUrl: 'https://polyhaven.com/textures/metal',
  },
  {
    id: 'tireRubber',
    label: 'Knobby Tires',
    subject: 'Scrambler',
    suggestedPack: 'ambientCG: Rubber / Worn Tread',
    sourceUrl: 'https://ambientcg.com/list?type=Material&q=rubber',
  },
];

export const BLUEPRINT_ASSETS: Record<ReferenceSheetId, { label: string; src: string; scaleNote: string }> = {
  traveler: {
    label: 'R6 Expedition Traveler',
    src: '/assets/aistudio/cce35cf0-aefd-43ee-a527-eddfe45596f8_67a5b533.webp',
    scaleNote: '1.72m Standing · 6-Part BlockRig R6',
  },
  bike: {
    label: 'Vintage Expedition Scrambler',
    src: '/assets/aistudio/3edd66ae-21c0-4866-a501-0416489e4fdb_dd02e5cf.webp',
    scaleNote: '2.15m Length · Articulated Chassis',
  },
};

export const DEFAULT_STUDIO_STATE: StudioState = {
  focusTarget: 'both',
  poseMode: 'stand',
  cameraView: 'hero',
  backdropMode: 'blueprint',
  showReference: false,
  referenceSheet: 'traveler',
  rig: {
    headYawDeg: 0,
    headPitchDeg: 0,
    steerDeg: 0,
    walkSpeed: 1.0,
    lanternGlow: 1.2,
    hoodUp: false,
    turntable: false,
    showJoints: false,
    animateMotion: true,
  },
  textures: {
    selectedSlot: 'parka',
    uvRepeat: 1.5,
    normalStrength: 1.15,
    keepColorTint: true,
    customSlots: {},
    hdriName: null,
    showHdriBg: false,
  },
};
