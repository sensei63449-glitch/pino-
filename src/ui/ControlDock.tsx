import { DragEvent, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  Layers,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Shirt,
  Sliders,
  Sun,
  Upload,
} from 'lucide-react';
import {
  BackdropMode,
  CameraViewId,
  ExportScope,
  FocusTarget,
  MATERIAL_SLOT_CATALOG,
  MaterialSlotId,
  PoseMode,
  RigControlsState,
  StudioState,
  TextureSlotControlState,
} from '../types/studio';

type DockTab = 'views' | 'rig' | 'textures' | 'export';

interface ControlDockProps {
  state: StudioState;
  collapsed: boolean;
  isExporting: boolean;
  onToggleCollapse: () => void;
  onChangeFocus: (focus: FocusTarget) => void;
  onChangePose: (pose: PoseMode) => void;
  onChangeCameraView: (view: CameraViewId) => void;
  onChangeBackdrop: (mode: BackdropMode) => void;
  onToggleReference: () => void;
  onUpdateRig: (patch: Partial<RigControlsState>) => void;
  onUpdateTextures: (patch: Partial<TextureSlotControlState>) => void;
  onDropPbrFiles: (slotId: MaterialSlotId, files: File[]) => void;
  onResetSlot: (slotId: MaterialSlotId) => void;
  onDropHdriFile: (file: File) => void;
  onClearHdri: () => void;
  onResetCamera: () => void;
  onExportGlb: (scope: ExportScope) => void;
  onSaveSnapshot: () => void;
}

const CAMERA_VIEWS: Array<{ id: CameraViewId; label: string }> = [
  { id: 'hero', label: '3/4 Hero' },
  { id: 'front', label: 'Front' },
  { id: 'left', label: 'Left' },
  { id: 'back', label: 'Back' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
];

const LIGHTING_MOODS: Array<{ id: BackdropMode; label: string }> = [
  { id: 'blueprint', label: 'Grid' },
  { id: 'studio', label: 'Dark' },
  { id: 'gaslamp', label: 'Gaslamp' },
  { id: 'golden', label: 'Golden' },
];

export function ControlDock({
  state,
  collapsed,
  isExporting,
  onToggleCollapse,
  onChangeFocus,
  onChangePose,
  onChangeCameraView,
  onChangeBackdrop,
  onToggleReference,
  onUpdateRig,
  onUpdateTextures,
  onDropPbrFiles,
  onResetSlot,
  onDropHdriFile,
  onClearHdri,
  onResetCamera,
  onExportGlb,
  onSaveSnapshot,
}: ControlDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('views');
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const pbrInputRef = useRef<HTMLInputElement | null>(null);
  const hdrInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSlotMeta =
    MATERIAL_SLOT_CATALOG.find((s) => s.id === state.textures.selectedSlot) ?? MATERIAL_SLOT_CATALOG[0];
  const activeCustomLabel = state.textures.customSlots[state.textures.selectedSlot];

  const handleDropZoneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const hdrFile = files.find((f) => /\.hdr$/i.test(f.name));
    if (hdrFile) {
      onDropHdriFile(hdrFile);
    }
    const pbrFiles = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
    if (pbrFiles.length > 0) {
      onDropPbrFiles(state.textures.selectedSlot, pbrFiles);
    }
  };

  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center w-[min(920px,calc(100%-24px))]">
      {/* Collapsible Cinema / Zen Mode handle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        className="pointer-events-auto mb-1.5 flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-200 bg-[#0f1722]/95 hover:bg-[#172334] border border-sky-200/18 rounded-md shadow-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        title="Toggle control dock (H)"
      >
        {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        <span>{collapsed ? 'Show Controls' : 'Hide Controls'}</span>
      </button>

      {/* Main Dock Container — Solid/Alpha surface (zero backdrop-filter over WebGL) */}
      <div
        className={`pointer-events-auto w-full bg-[#0f1722]/95 border border-sky-200/16 rounded-xl shadow-2xl transition-all duration-200 origin-bottom ${
          collapsed
            ? 'opacity-0 translate-y-6 pointer-events-none h-0 overflow-hidden border-0'
            : 'opacity-100 translate-y-0'
        }`}
      >
        {/* Top Tab Strip + Persistent Pose Quick Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-sky-200/12">
          <div className="flex items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('views')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'views' ? 'bg-[#1c2b3e] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Stage &amp; Views</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('rig')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'rig' ? 'bg-[#1c2b3e] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>BlockRig</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('textures')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'textures' ? 'bg-[#1c2b3e] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Textures &amp; HDRI</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('export')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'export' ? 'bg-[#1c2b3e] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Blender GLB</span>
            </button>
          </div>

          {/* Always-Accessible Pose Mode & Blueprint Reference Toggle */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
              {([
                { id: 'stand', label: 'Stand' },
                { id: 'walk', label: 'Walk' },
                { id: 'walkBike', label: 'Walk Bike' },
                { id: 'ride', label: 'Ride' },
              ] as Array<{ id: PoseMode; label: string }>).map((pose) => (
                <button
                  key={pose.id}
                  type="button"
                  onClick={() => onChangePose(pose.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    state.poseMode === pose.id
                      ? 'bg-[#d97736] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {pose.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onUpdateRig({ hoodUp: !state.rig.hoodUp })}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                state.rig.hoodUp
                  ? 'bg-[#3c6975] text-white border-teal-300/45'
                  : 'bg-[#162231] text-slate-200 border-sky-200/15 hover:bg-[#1e2f44]'
              }`}
              title="Animate putting on or opening the Traveler's parka hood (U)"
            >
              <Shirt className="w-3.5 h-3.5" />
              <span>{state.rig.hoodUp ? 'Open Hood' : 'Wear Hood'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleReference}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                state.showReference
                  ? 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                  : 'bg-[#162231] text-slate-200 border-sky-200/15 hover:bg-[#1e2f44]'
              }`}
              title="Toggle side-by-side blueprint reference sheet (R)"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Blueprint Ref</span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="px-4 py-3">
          {activeTab === 'views' && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Asset Focus */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-400 whitespace-nowrap">Focus</span>
                <div className="flex items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
                  {([
                    { id: 'both', label: 'Paired' },
                    { id: 'traveler', label: 'Traveler' },
                    { id: 'bike', label: 'Scrambler' },
                  ] as Array<{ id: FocusTarget; label: string }>).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onChangeFocus(f.id)}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        state.focusTarget === f.id
                          ? 'bg-[#22354c] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Orthographic & Perspective Camera Views */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-400 whitespace-nowrap">View</span>
                <div className="flex items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
                  {CAMERA_VIEWS.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => onChangeCameraView(cam.id)}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        state.cameraView === cam.id
                          ? 'bg-[#d97736] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {cam.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Blender Lighting Moods & Reset */}
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
                  {LIGHTING_MOODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeBackdrop(m.id)}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        state.backdropMode === m.id
                          ? 'bg-[#2a4562] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onResetCamera}
                  className="p-1.5 text-slate-300 hover:text-white bg-[#162231] hover:bg-[#203247] rounded-md transition-colors cursor-pointer"
                  title="Reset camera angle"
                  aria-label="Reset camera angle"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'rig' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Head Yaw</span>
                    <span className="font-mono tabular-nums text-slate-400">{state.rig.headYawDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={state.rig.headYawDeg}
                    onChange={(e) => onUpdateRig({ headYawDeg: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Head Pitch</span>
                    <span className="font-mono tabular-nums text-slate-400">{state.rig.headPitchDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={state.rig.headPitchDeg}
                    onChange={(e) => onUpdateRig({ headPitchDeg: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Handlebar Steer</span>
                    <span className="font-mono tabular-nums text-slate-400">{state.rig.steerDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={30}
                    step={1}
                    value={state.rig.steerDeg}
                    onChange={(e) => onUpdateRig({ steerDeg: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Lantern Glow</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {Math.round(state.rig.lanternGlow * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={state.rig.lanternGlow}
                    onChange={(e) => onUpdateRig({ lanternGlow: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-sky-200/10">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateRig({ animateMotion: !state.rig.animateMotion })}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      state.rig.animateMotion
                        ? 'bg-[#22354c] text-white'
                        : 'bg-[#15202e] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {state.rig.animateMotion ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{state.rig.animateMotion ? 'Motion Active' : 'Motion Paused'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateRig({ turntable: !state.rig.turntable })}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      state.rig.turntable
                        ? 'bg-[#d97736] text-white'
                        : 'bg-[#15202e] text-slate-300 hover:text-white'
                    }`}
                  >
                    Turntable Spin
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateRig({ hoodUp: !state.rig.hoodUp })}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      state.rig.hoodUp
                        ? 'bg-[#3c6975] text-white'
                        : 'bg-[#15202e] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Shirt className="w-3 h-3" />
                    <span>{state.rig.hoodUp ? 'Open Hood' : 'Wear Hood'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateRig({ showJoints: !state.rig.showJoints })}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      state.rig.showJoints
                        ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                        : 'bg-[#15202e] text-slate-300 hover:text-white border border-transparent'
                    }`}
                  >
                    Show R6 Pivots
                  </button>
                </div>

                {(state.poseMode === 'walk' || state.poseMode === 'walkBike') && (
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <span>Walk Cadence</span>
                    <input
                      type="range"
                      min={0.4}
                      max={1.8}
                      step={0.1}
                      value={state.rig.walkSpeed}
                      onChange={(e) => onUpdateRig({ walkSpeed: Number(e.target.value) })}
                      className="studio-slider w-24"
                    />
                    <span className="font-mono tabular-nums text-slate-400 w-8">
                      {state.rig.walkSpeed.toFixed(1)}x
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onUpdateRig({
                      headYawDeg: 0,
                      headPitchDeg: 0,
                      steerDeg: 0,
                      walkSpeed: 1.0,
                      lanternGlow: 1.2,
                    })
                  }
                  className="text-xs text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
                >
                  Reset Rig
                </button>
              </div>
            </div>
          )}

          {activeTab === 'textures' && (
            <div className="space-y-3">
              {/* Target Material Slot Picker */}
              <div className="flex flex-wrap items-center gap-1 bg-[#0a1018] p-1 rounded-lg">
                {MATERIAL_SLOT_CATALOG.map((slot) => {
                  const hasCustom = Boolean(state.textures.customSlots[slot.id]);
                  const active = state.textures.selectedSlot === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => onUpdateTextures({ selectedSlot: slot.id })}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#d97736] text-white'
                          : hasCustom
                            ? 'bg-[#1a2e42] text-sky-200 hover:text-white'
                            : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>

              {/* Dropzone + Poly Haven / ambientCG Controls */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(true);
                  }}
                  onDragLeave={() => setIsDraggingOver(false)}
                  onDrop={handleDropZoneDrop}
                  className={`md:col-span-6 flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-dashed transition-colors ${
                    isDraggingOver
                      ? 'border-[#d97736] bg-[#d97736]/12'
                      : 'border-sky-200/22 bg-[#0b131e]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">
                      {selectedSlotMeta.label} · {activeCustomLabel ?? 'Built-In Studio PBR (Normal + Rough)'}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5 truncate">
                      <span>Drop Poly Haven / ambientCG maps or .hdr sky</span>
                      <a
                        href={selectedSlotMeta.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-sky-300 hover:text-sky-200 shrink-0"
                      >
                        <span>Browse CC0</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      ref={pbrInputRef}
                      type="file"
                      multiple
                      accept=".png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const list = e.target.files ? Array.from(e.target.files) : [];
                        if (list.length > 0) onDropPbrFiles(state.textures.selectedSlot, list);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => pbrInputRef.current?.click()}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#1b2c40] hover:bg-[#253b55] text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#d97736]" />
                      <span>Load Maps</span>
                    </button>

                    <input
                      ref={hdrInputRef}
                      type="file"
                      accept=".hdr"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onDropHdriFile(file);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => hdrInputRef.current?.click()}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#162231] hover:bg-[#1f3146] text-slate-200 rounded-md border border-sky-200/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      title="Load Poly Haven .hdr sky lighting"
                    >
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                      <span>.HDR</span>
                    </button>
                  </div>
                </div>

                {/* Live PBR Parameter Sliders */}
                <div className="md:col-span-6 flex flex-wrap items-center justify-between gap-3">
                  <label className="flex flex-col gap-1 flex-1 min-w-[100px]">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">UV Tiling</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {state.textures.uvRepeat.toFixed(1)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={6}
                      step={0.1}
                      value={state.textures.uvRepeat}
                      onChange={(e) => onUpdateTextures({ uvRepeat: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1 flex-1 min-w-[100px]">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">Normal Depth</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {state.textures.normalStrength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.4}
                      step={0.05}
                      value={state.textures.normalStrength}
                      onChange={(e) => onUpdateTextures({ normalStrength: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </label>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {state.textures.hdriName && (
                      <button
                        type="button"
                        onClick={() => onUpdateTextures({ showHdriBg: !state.textures.showHdriBg })}
                        className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          state.textures.showHdriBg
                            ? 'bg-amber-500/25 text-amber-200'
                            : 'bg-[#162231] text-slate-300 hover:text-white'
                        }`}
                      >
                        Sky BG
                      </button>
                    )}

                    {activeCustomLabel && (
                      <button
                        type="button"
                        onClick={() => onResetSlot(state.textures.selectedSlot)}
                        className="px-2 py-1 text-xs text-slate-300 hover:text-white bg-[#162231] rounded-md cursor-pointer whitespace-nowrap"
                      >
                        Reset Slot
                      </button>
                    )}

                    {state.textures.hdriName && (
                      <button
                        type="button"
                        onClick={onClearHdri}
                        className="px-2 py-1 text-xs text-slate-300 hover:text-white bg-[#162231] rounded-md cursor-pointer whitespace-nowrap"
                      >
                        Clear HDR
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'export' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => onExportGlb('traveler')}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1a2a3d] hover:bg-[#233850] disabled:opacity-50 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#d97736]" />
                  <span>Export Traveler (.glb)</span>
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => onExportGlb('bike')}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1a2a3d] hover:bg-[#233850] disabled:opacity-50 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#d97736]" />
                  <span>Export Scrambler (.glb)</span>
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => onExportGlb('both')}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#d97736] hover:bg-[#c5672a] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Paired Scene (.glb)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onSaveSnapshot}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#162231] hover:bg-[#1f3146] text-slate-200 rounded-lg border border-sky-200/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Save PNG View</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
