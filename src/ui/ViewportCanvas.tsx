import { useEffect, useRef } from 'react';
import { StudioEngine } from '../engine/StudioEngine';
import { StudioState } from '../types/studio';

interface ViewportCanvasProps {
  state: StudioState;
  onEngineReady: (engine: StudioEngine | null) => void;
}

/**
 * Isolated WebGL canvas host.
 * Mounts StudioEngine exactly once so React HUD state changes never tear down the GPU context.
 */
export function ViewportCanvas({ state, onEngineReady }: ViewportCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<StudioEngine | null>(null);
  const initialStateRef = useRef<StudioState>(state);
  const onReadyRef = useRef(onEngineReady);
  onReadyRef.current = onEngineReady;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new StudioEngine(container, initialStateRef.current);
    engineRef.current = engine;
    onReadyRef.current(engine);

    return () => {
      onReadyRef.current(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.updateState(state);
  }, [state]);

  return (
    <div
      ref={mountRef}
      className="relative w-full h-full overflow-hidden bg-[#2c445c]"
      aria-label="3D BlockRig Blueprint Viewport"
    />
  );
}
