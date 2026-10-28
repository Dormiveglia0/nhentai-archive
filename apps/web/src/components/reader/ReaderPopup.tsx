import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { FadeInOut } from "../../lib/motion";
import "./ReaderPanels.css";

export function ReaderPopup({ panel, className, onSwitch, onClose, children }: {
  panel: "info" | "settings"; className: string; onSwitch: (panel: "info" | "settings") => void; onClose: () => void; children: ReactNode;
}) {
  const title = panel === "info" ? "作品信息" : "阅读设置";
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => closeButton.current?.focus({ preventScroll: true }));
    const outside = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".reader-panel, .reader-toolbar, .reader-scrubber")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("click", outside, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("click", outside, true);
      // A delayed focus return must not reveal controls after a reading gesture.
      if (previous?.isConnected && previous.closest(".reader-shell")?.classList.contains("is-chrome-visible") && (!document.activeElement || document.activeElement === document.body || closeButton.current?.closest(".reader-panel")?.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [onClose]);

  return <FadeInOut y={4} className={`reader-chrome reader-panel ${className}`} role="dialog" aria-label={title}>
    <header className="reader-panel-head">
      <div className="reader-panel-switch" role="group" aria-label="阅读面板">
        <button type="button" aria-label="切换到信息" aria-pressed={panel === "info"} onClick={() => onSwitch("info")}>信息</button>
        <button type="button" aria-label="切换到设置" aria-pressed={panel === "settings"} onClick={() => onSwitch("settings")}>设置</button>
      </div>
      <button ref={closeButton} type="button" onClick={onClose} aria-label={`关闭${title}`}><X size={17} /></button>
    </header>
    {children}
  </FadeInOut>;
}
