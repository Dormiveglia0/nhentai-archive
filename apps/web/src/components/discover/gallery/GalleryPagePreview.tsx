import { Expand, Images } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useState } from "react";

import { type GalleryDetail } from "../../../lib/api";
import { Stagger, StaggerItem } from "../../../lib/motion";
import { GalleryLightbox } from "./GalleryLightbox";
import { INITIAL_PREVIEW_COUNT, type PreviewPageItem } from "./galleryDetailModel";
import "./GalleryPagePreview.css";

export function GalleryPagePreview({ detail, blurCovers }: { detail: GalleryDetail; blurCovers: boolean }) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_PREVIEW_COUNT);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  useEffect(() => {
    setVisibleCount(INITIAL_PREVIEW_COUNT);
    setActiveIndex(null);
  }, [detail.gallery_id]);
  const pages = useMemo<PreviewPageItem[]>(() => (detail.pages ?? []).filter(page => Boolean(page.url)).map((page, index) => ({
    key: `remote-${page.index ?? index + 1}`,
    pageIndex: page.index ?? index + 1,
    src: page.url!,
    thumbSrc: page.thumb_url,
    width: page.width ?? undefined,
    height: page.height ?? undefined,
    source: "remote",
  })), [detail.pages]);

  const visiblePages = pages.slice(0, visibleCount);
  const hasMore = visiblePages.length < pages.length;

  return (
    <section className="folio-gallery-preview">
      <header className="folio-gallery-section-head">
        <div><Images size={18} /><h2>页面预览</h2></div>
        <small>{pages.length ? `${visiblePages.length} / ${pages.length} 页` : `${detail.page_count || 0} 页`}</small>
      </header>

      {!pages.length ? <div className="folio-gallery-preview-state">此作品没有可预览的页面。</div> : null}

      {pages.length ? (
        <>
          <m.div layout className={`folio-gallery-preview-frame${hasMore ? " is-collapsed" : ""}`}>
            <Stagger className="folio-gallery-preview-grid">
              {visiblePages.map((page, index) => (
                <StaggerItem key={page.key} className="folio-gallery-preview-cell">
                  <button type="button" onClick={() => setActiveIndex(index)}>
                    <img className={blurCovers ? "is-blurred" : ""} src={page.thumbSrc || page.src} alt={`第 ${page.pageIndex} 页`} loading={index < 6 ? "eager" : "lazy"} />
                    <span>#{String(page.pageIndex).padStart(3, "0")}</span>
                    <Expand size={15} />
                  </button>
                </StaggerItem>
              ))}
            </Stagger>
          </m.div>
          {hasMore ? (
            <div className="folio-gallery-preview-actions">
              <button type="button" onClick={() => setVisibleCount((count) => Math.min(count + INITIAL_PREVIEW_COUNT, pages.length))}>再显示 {Math.min(INITIAL_PREVIEW_COUNT, pages.length - visiblePages.length)} 页</button>
              <button type="button" onClick={() => setVisibleCount(pages.length)}>显示全部</button>
            </div>
          ) : null}
        </>
      ) : null}

      <AnimatePresence>
        {activeIndex !== null ? (
          <GalleryLightbox
            key="gallery-lightbox"
            pages={pages}
            activeIndex={activeIndex}
            blurCovers={blurCovers}
            onClose={() => setActiveIndex(null)}
            onSelect={setActiveIndex}
          />
        ) : null}
      </AnimatePresence>
    </section>
  );
}
