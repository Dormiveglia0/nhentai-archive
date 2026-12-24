import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

import { useNativeDialog } from "../../../lib/useNativeDialog";
import type { PreviewPageItem } from "./galleryDetailModel";

export function GalleryLightbox({
  pages,
  activeIndex,
  blurCovers,
  onClose,
  onSelect,
}: {
  pages: PreviewPageItem[];
  activeIndex: number;
  blurCovers: boolean;
  onClose: () => void;
  onSelect: (index: number) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dismiss = useNativeDialog(dialogRef, onClose, true, false);
  const page = pages[activeIndex];
  const [measuredPage, setMeasuredPage] = useState<{ src: string; ratio: number } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handle = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onSelect(Math.max(0, activeIndex - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onSelect(Math.min(pages.length - 1, activeIndex + 1));
      }
    };
    dialog.addEventListener("keydown", handle);
    return () => dialog.removeEventListener("keydown", handle);
  }, [activeIndex, onSelect, pages.length]);

  if (!page) return null;
  const sourceRatio = page.width && page.height
    ? page.width / page.height
    : measuredPage?.src === page.src
      ? measuredPage.ratio
      : null;
  const pageRatio = Math.max(0.42, Math.min(1.9, sourceRatio || 0.72));

  return createPortal(
    <dialog
      ref={dialogRef}
      className="folio-gallery-lightbox"
      aria-label={`第 ${page.pageIndex} 页预览`}
    >
      <div
        className="folio-gallery-lightbox-stage"
        style={{ "--folio-gallery-page-ratio": pageRatio } as CSSProperties}
      >
        <header>
          <span>PAGE {String(page.pageIndex).padStart(3, "0")}</span>
          <small>{activeIndex + 1} / {pages.length}</small>
          <button data-dialog-focus="" type="button" onClick={dismiss} aria-label="关闭预览">
            <X size={18} />
          </button>
        </header>
        <div className="folio-gallery-lightbox-media">
          <img
            className={blurCovers ? "is-blurred" : ""}
            src={page.src}
            alt={`第 ${page.pageIndex} 页`}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) {
                setMeasuredPage({ src: page.src, ratio: naturalWidth / naturalHeight });
              }
            }}
          />
        </div>
        <footer>
          <button type="button" disabled={activeIndex <= 0} onClick={() => onSelect(activeIndex - 1)}>
            <ChevronLeft size={17} />上一页
          </button>
          <span>使用方向键切换 · ESC 关闭</span>
          <button type="button" disabled={activeIndex >= pages.length - 1} onClick={() => onSelect(activeIndex + 1)}>
            下一页<ChevronRight size={17} />
          </button>
        </footer>
      </div>
    </dialog>,
    document.querySelector(".folio") ?? document.body,
  );
}
