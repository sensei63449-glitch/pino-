import { useState } from 'react';
import { X, ZoomIn, ZoomOut, Compass } from 'lucide-react';
import { BLUEPRINT_ASSETS, CameraViewId, ReferenceSheetId } from '../types/studio';

interface BlueprintReferencePaneProps {
  activeSheet: ReferenceSheetId;
  activeView: CameraViewId;
  onSelectSheet: (sheet: ReferenceSheetId) => void;
  onSelectCameraView: (view: CameraViewId) => void;
  onClose: () => void;
}

export function BlueprintReferencePane({
  activeSheet,
  activeView,
  onSelectSheet,
  onSelectCameraView,
  onClose,
}: BlueprintReferencePaneProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [imgError, setImgError] = useState<Record<string, boolean>>({});
  const asset = BLUEPRINT_ASSETS[activeSheet];

  const handleCycleZoom = () => {
    setZoom((prev) => (prev === 1 ? 1.55 : prev === 1.55 ? 2.1 : 1));
  };

  return (
    <aside
      className="h-full w-[42vw] min-w-[340px] max-w-[640px] shrink-0 flex flex-col bg-[#111c29] border-l border-sky-200/15"
      aria-label="Blueprint Reference Comparison"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-sky-200/12">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 truncate">Blueprint Reference</h2>
          <p className="text-xs text-slate-400 truncate">{asset.scaleNote}</p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCycleZoom}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-[#1a293b] hover:bg-[#23374f] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Cycle blueprint zoom"
          >
            {zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
            <span className="font-mono tabular-nums">{zoom.toFixed(1)}x</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#1a293b] rounded-md transition-colors cursor-pointer"
            aria-label="Close Blueprint Reference"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sheet switcher segmented control */}
      <div className="px-4 py-2.5 border-b border-sky-200/10 flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#0b131d] rounded-lg">
          <button
            type="button"
            onClick={() => onSelectSheet('traveler')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeSheet === 'traveler'
                ? 'bg-[#d97736] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Traveler Sheet
          </button>
          <button
            type="button"
            onClick={() => onSelectSheet('bike')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeSheet === 'bike'
                ? 'bg-[#d97736] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Scrambler Sheet
          </button>
        </div>

        <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
          1:1 Ortho Match
        </span>
      </div>

      {/* Scrollable / Zoomable Reference Blueprint Canvas */}
      <div className="flex-1 overflow-auto bg-[#23394f] flex items-center justify-center p-4">
        {imgError[activeSheet] ? (
          <div className="text-center px-6 py-8 border border-sky-200/20 rounded-lg bg-[#162434]">
            <p className="text-sm font-medium text-slate-200">{asset.label}</p>
            <p className="text-xs text-slate-400 mt-1">Reference blueprint image unavailable.</p>
          </div>
        ) : (
          <div
            className="transition-transform duration-200 origin-center"
            style={{ transform: `scale(${zoom})` }}
          >
            <img
              src={asset.src}
              alt={`${asset.label} orthographic 4-view blueprint sheet`}
              referrerPolicy="no-referrer"
              onError={() => setImgError((prev) => ({ ...prev, [activeSheet]: true }))}
              className="max-w-full max-h-[calc(100vh-220px)] object-contain rounded border border-sky-200/20 shadow-lg"
            />
          </div>
        )}
      </div>

      {/* Quick synchronized orthographic elevation buttons */}
      <div className="px-4 py-3 border-t border-sky-200/12 bg-[#0e1722] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
          <Compass className="w-3.5 h-3.5 text-[#d97736]" />
          <span>Sync 3D Ortho</span>
        </div>
        <div className="flex items-center gap-1">
          {(['front', 'left', 'back', 'right'] as CameraViewId[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => onSelectCameraView(v)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === v
                  ? 'bg-sky-400/20 text-sky-200 border border-sky-300/35'
                  : 'bg-[#172434] text-slate-300 hover:text-white border border-transparent'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
