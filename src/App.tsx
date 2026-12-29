import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioEngine } from './engine/StudioEngine';
import {
  BackdropMode,
  CameraViewId,
  DEFAULT_STUDIO_STATE,
  ExportScope,
  FocusTarget,
  MaterialSlotId,
  PoseMode,
  ReferenceSheetId,
  RigControlsState,
  StudioState,
  TextureSlotControlState,
  ToastMessage,
} from './types/studio';
import { ViewportCanvas } from './ui/ViewportCanvas';
import { ControlDock } from './ui/ControlDock';
import { BlueprintReferencePane } from './ui/BlueprintReferencePane';

export default function App() {
  const [state, setState] = useState<StudioState>(DEFAULT_STUDIO_STATE);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const engineRef = useRef<StudioEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((title: string, detail: string, tone: ToastMessage['tone'] = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), title, detail, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3800);
  }, []);

  const handleEngineReady = useCallback((engine: StudioEngine | null) => {
    engineRef.current = engine;
  }, []);

  const handleChangeFocus = useCallback((focusTarget: FocusTarget) => {
    setState((prev) => ({
      ...prev,
      focusTarget,
      referenceSheet:
        focusTarget === 'traveler'
          ? 'traveler'
          : focusTarget === 'bike'
            ? 'bike'
            : prev.referenceSheet,
    }));
  }, []);

  const handleChangePose = useCallback((poseMode: PoseMode) => {
    setState((prev) => ({ ...prev, poseMode }));
  }, []);

  const handleChangeCameraView = useCallback((cameraView: CameraViewId) => {
    setState((prev) => ({
      ...prev,
      cameraView,
      rig: {
        ...prev.rig,
        turntable: cameraView === 'hero' ? prev.rig.turntable : false,
      },
    }));
  }, []);

  const handleChangeBackdrop = useCallback((backdropMode: BackdropMode) => {
    setState((prev) => ({ ...prev, backdropMode }));
  }, []);

  const handleToggleReference = useCallback(() => {
    setState((prev) => ({ ...prev, showReference: !prev.showReference }));
  }, []);

  const handleSelectReferenceSheet = useCallback((referenceSheet: ReferenceSheetId) => {
    setState((prev) => ({
      ...prev,
      referenceSheet,
      focusTarget:
        prev.poseMode === 'ride' || prev.poseMode === 'walkBike' ? prev.focusTarget : referenceSheet,
    }));
  }, []);

  const handleUpdateRig = useCallback((patch: Partial<RigControlsState>) => {
    setState((prev) => ({
      ...prev,
      rig: { ...prev.rig, ...patch },
    }));
  }, []);

  const handleUpdateTextures = useCallback((patch: Partial<TextureSlotControlState>) => {
    setState((prev) => ({
      ...prev,
      textures: { ...prev.textures, ...patch },
    }));
  }, []);

  const handleDropPbrFiles = useCallback(
    async (slotId: MaterialSlotId, files: File[]) => {
      if (!engineRef.current) return;
      try {
        const res = await engineRef.current.applyPbrFilesToSlot(slotId, files);
        setState((prev) => ({
          ...prev,
          textures: {
            ...prev.textures,
            customSlots: {
              ...prev.textures.customSlots,
              [slotId]: `${res.matchedFiles.length} PBR map${res.matchedFiles.length > 1 ? 's' : ''} active`,
            },
          },
        }));
        showToast('PBR Texture Set Applied', res.matchedFiles.join(' · '), 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to apply texture files.';
        showToast('Texture Load Failed', msg, 'error');
      }
    },
    [showToast],
  );

  const handleResetSlot = useCallback(
    (slotId: MaterialSlotId) => {
      engineRef.current?.resetMaterialSlot(slotId);
      setState((prev) => {
        const nextCustom = { ...prev.textures.customSlots };
        delete nextCustom[slotId];
        return {
          ...prev,
          textures: { ...prev.textures, customSlots: nextCustom },
        };
      });
      showToast('Material Restored', 'Restored built-in high-res studio PBR set.', 'info');
    },
    [showToast],
  );

  const handleDropHdriFile = useCallback(
    async (file: File) => {
      if (!engineRef.current) return;
      try {
        const name = await engineRef.current.applyHdriFile(file);
        setState((prev) => ({
          ...prev,
          textures: { ...prev.textures, hdriName: name },
        }));
        showToast('HDRI Environment Loaded', `${name} active for photorealistic reflections.`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load .hdr file.';
        showToast('HDRI Load Failed', msg, 'error');
      }
    },
    [showToast],
  );

  const handleClearHdri = useCallback(() => {
    engineRef.current?.clearCustomHdri();
    setState((prev) => ({
      ...prev,
      textures: { ...prev.textures, hdriName: null, showHdriBg: false },
    }));
    showToast('HDRI Cleared', 'Returned to built-in RoomEnvironment studio reflections.', 'info');
  }, [showToast]);

  const handleResetCamera = useCallback(() => {
    engineRef.current?.resetCamera();
  }, []);

  const handleExportGlb = useCallback(
    async (scope: ExportScope) => {
      if (!engineRef.current || isExporting) return;
      setIsExporting(true);
      try {
        const res = await engineRef.current.exportGlb(scope);
        const kb = Math.max(1, Math.round(res.bytes / 1024));
        showToast(
          'Blender GLB Exported',
          `${res.filename} (${kb.toLocaleString()} KB · helpers stripped)`,
          'success',
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to export GLB.';
        showToast('Export Failed', message, 'error');
      } finally {
        setIsExporting(false);
      }
    },
    [isExporting, showToast],
  );

  const handleSaveSnapshot = useCallback(async () => {
    if (!engineRef.current) return;
    try {
      await engineRef.current.saveSnapshot();
      showToast('Snapshot Saved', 'PNG blueprint capture downloaded cleanly.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to capture PNG.';
      showToast('Capture Failed', message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'h') setDockCollapsed((v) => !v);
      else if (key === 'r') handleToggleReference();
      else if (key === 'u') setState((prev) => ({ ...prev, rig: { ...prev.rig, hoodUp: !prev.rig.hoodUp } }));
      else if (key === '1') handleChangeCameraView('hero');
      else if (key === '2') handleChangeCameraView('front');
      else if (key === '3') handleChangeCameraView('left');
      else if (key === '4') handleChangeCameraView('back');
      else if (key === '5') handleChangeCameraView('right');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleChangeCameraView, handleToggleReference]);

  const activeModeLabel =
    state.cameraView === 'hero'
      ? 'Perspective 34mm'
      : `Orthographic · ${state.cameraView.charAt(0).toUpperCase()}${state.cameraView.slice(1)}`;

  const poseLabel =
    state.poseMode === 'walkBike'
      ? 'Walk Bike Pose'
      : `${state.poseMode.charAt(0).toUpperCase()}${state.poseMode.slice(1)} Pose`;

  return (
    <main className="flex w-screen h-screen overflow-hidden bg-[#1b2b3b] text-slate-100">
      <section className="relative flex-1 min-w-0 h-full overflow-hidden">
        <ViewportCanvas state={state} onEngineReady={handleEngineReady} />

        <header className="pointer-events-none absolute top-4 left-5 z-10 flex flex-col gap-0.5">
          <h1 className="text-base font-semibold tracking-tight text-slate-100 drop-shadow-sm">
            BlockRig Blueprint Studio
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-300/90 font-mono tabular-nums">
            <span>1.72m R6 Scale</span>
            <span aria-hidden="true">/</span>
            <span>{activeModeLabel}</span>
            <span aria-hidden="true">/</span>
            <span>{poseLabel}</span>
            {state.textures.hdriName && (
              <>
                <span aria-hidden="true">/</span>
                <span>HDRI Active</span>
              </>
            )}
          </div>
        </header>

        {toast && (
          <div
            role="status"
            className={`absolute top-4 right-5 z-30 max-w-xs px-3.5 py-2.5 rounded-lg border shadow-xl text-xs ${
              toast.tone === 'error'
                ? 'bg-[#2a1418] border-rose-400/35 text-rose-100'
                : toast.tone === 'success'
                  ? 'bg-[#10221d] border-emerald-400/35 text-emerald-100'
                  : 'bg-[#0f1722] border-sky-200/20 text-slate-100'
            }`}
          >
            <div className="font-semibold">{toast.title}</div>
            <div className="text-slate-300 mt-0.5">{toast.detail}</div>
          </div>
        )}

        <ControlDock
          state={state}
          collapsed={dockCollapsed}
          isExporting={isExporting}
          onToggleCollapse={() => setDockCollapsed((v) => !v)}
          onChangeFocus={handleChangeFocus}
          onChangePose={handleChangePose}
          onChangeCameraView={handleChangeCameraView}
          onChangeBackdrop={handleChangeBackdrop}
          onToggleReference={handleToggleReference}
          onUpdateRig={handleUpdateRig}
          onUpdateTextures={handleUpdateTextures}
          onDropPbrFiles={handleDropPbrFiles}
          onResetSlot={handleResetSlot}
          onDropHdriFile={handleDropHdriFile}
          onClearHdri={handleClearHdri}
          onResetCamera={handleResetCamera}
          onExportGlb={handleExportGlb}
          onSaveSnapshot={handleSaveSnapshot}
        />
      </section>

      {state.showReference && (
        <BlueprintReferencePane
          activeSheet={state.referenceSheet}
          activeView={state.cameraView}
          onSelectSheet={handleSelectReferenceSheet}
          onSelectCameraView={handleChangeCameraView}
          onClose={handleToggleReference}
        />
      )}
    </main>
  );
}
