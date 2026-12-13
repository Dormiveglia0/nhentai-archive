import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

type PointerTiltOptions = {
  /** Maximum tilt angle in degrees on each axis (default 5.5). */
  maxTilt?: number;
  /** Disable 3D rotation while keeping radial spotlight coordinates. */
  spotlightOnly?: boolean;
};

/**
 * Zero-re-render pointer physics: updates CSS variables (--mx, --my, --rx, --ry, --glare-o)
 * via rAF on the target element for smooth 60/120fps 3D perspective tilt and radial spotlights.
 */
export function usePointerKinetic<T extends HTMLElement>({
  maxTilt = 5.5,
  spotlightOnly = false,
}: PointerTiltOptions = {}) {
  const ref = useRef<T>(null);
  const frameRef = useRef(0);
  const pendingRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => () => window.cancelAnimationFrame(frameRef.current), []);

  const canAnimate = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      if (event.pointerType === "touch" || !canAnimate()) return;
      const node = ref.current;
      if (!node) return;
      pendingRef.current = { x: event.clientX, y: event.clientY };
      if (frameRef.current) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        const point = pendingRef.current;
        const el = ref.current;
        if (!point || !el) return;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = Math.min(1, Math.max(0, (point.x - rect.left) / rect.width));
        const py = Math.min(1, Math.max(0, (point.y - rect.top) / rect.height));
        el.style.setProperty("--mx", `${(px * 100).toFixed(2)}%`);
        el.style.setProperty("--my", `${(py * 100).toFixed(2)}%`);
        el.style.setProperty("--glare-o", "1");
        if (!spotlightOnly) {
          const rx = ((0.5 - py) * maxTilt * 2).toFixed(2);
          const ry = ((px - 0.5) * maxTilt * 2).toFixed(2);
          el.style.setProperty("--rx", `${rx}deg`);
          el.style.setProperty("--ry", `${ry}deg`);
        }
      });
    },
    [maxTilt, spotlightOnly],
  );

  const onPointerLeave = useCallback(() => {
    window.cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    pendingRef.current = null;
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--glare-o", "0");
  }, []);

  return { ref, onPointerMove, onPointerLeave };
}
