import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";

import { ReaderImage } from "./ReaderImage";
import type { Fit, ReaderPageItem } from "./readerHelpers";

type WebtoonViewProps = {
  pages: ReaderPageItem[];
  pageIndex: number;
  fit: Fit;
  zoom: number;
  layoutKey?: string;
  onReachPage: (pageIndex: number) => void;
  onToggleChrome: () => void;
  onRetry: () => Promise<boolean>;
  emptyHint: string;
};

export function WebtoonView({ pages, pageIndex, fit, zoom, layoutKey = fit, onReachPage, onToggleChrome, onRetry, emptyHint }: WebtoonViewProps) {
  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  // -1 哨兵:确保进入 webtoon 时下方“外部跳页”effect 至少滚动一次到当前页,
  // 否则初值等于 pageIndex 会被提前 return,列表停在顶部并把进度回写成第 1 页。
  const lastReported = useRef<number>(-1);
  const restoringPage = useRef<number | "zoom" | null>(pageIndex);
  const strip = useRef<HTMLDivElement>(null);
  const previousLayout = useRef(layoutKey);
  // ponytail: unknown sizes reserve the first known page; per-page metadata supplies exact sizes when available.
  const fallbackSize = pages.find(page => page.width && page.height) ?? { width: 867, height: 1226 };

  // 观测视口中部的页面，回写当前页
  useEffect(() => {
    if (pages.length === 0) return;
    const root = itemRefs.current.values().next().value?.closest<HTMLElement>(".reader-viewport") ?? null;
    const stopRestoring = () => { restoringPage.current = null; };
    const pointerScroll = (event: PointerEvent) => { if (event.target === root) stopRestoring(); };
    const keyboardScroll = (event: KeyboardEvent) => {
      if (!["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) return;
      if (!(event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable='true']"))) stopRestoring();
    };
    root?.addEventListener("wheel", stopRestoring, { passive: true });
    root?.addEventListener("touchmove", stopRestoring, { passive: true });
    root?.addEventListener("pointerdown", pointerScroll);
    window.addEventListener("keydown", keyboardScroll);
    const observer = new IntersectionObserver(
      (entries) => {
        // Layout changes during restoration are not reading progress; user scrolling releases the anchor.
        if (restoringPage.current !== null) return;
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!visible) return;
        const idx = Number((visible.target as HTMLElement).dataset.pageIndex);
        if (idx && idx !== lastReported.current) {
          lastReported.current = idx;
          onReachPage(idx);
        }
      },
      { root, threshold: 0, rootMargin: "-45% 0px -45% 0px" }
    );
    observerRef.current = observer;
    itemRefs.current.forEach((node) => observer.observe(node));
    return () => {
      observer.disconnect(); observerRef.current = null;
      root?.removeEventListener("wheel", stopRestoring);
      root?.removeEventListener("touchmove", stopRestoring);
      root?.removeEventListener("pointerdown", pointerScroll);
      window.removeEventListener("keydown", keyboardScroll);
    };
  }, [pages, onReachPage]);

  // 外部跳页（缩略图/键盘）→ 滚动到目标
  useLayoutEffect(() => {
    const layoutChanged = layoutKey !== previousLayout.current;
    previousLayout.current = layoutKey;
    if (pageIndex === lastReported.current && !layoutChanged) return;
    const target = itemRefs.current.get(pageIndex);
    if (target) {
      restoringPage.current = pageIndex;
      lastReported.current = pageIndex;
      target.scrollIntoView({ block: "start", behavior: "auto" });
    }
  }, [pageIndex, layoutKey]);

  // Measure before changing layout so the same point stays under the viewport center.
  useLayoutEffect(() => {
    const list = strip.current;
    const viewport = list?.parentElement;
    const target = itemRefs.current.get(pageIndex);
    if (!list || !viewport || !target || Number(list.style.getPropertyValue("--reader-zoom") || 1) === zoom) return;
    const before = target.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    const x = bounds.left + viewport.clientWidth / 2;
    const y = bounds.top + viewport.clientHeight / 2;
    restoringPage.current = "zoom";
    list.style.setProperty("--reader-zoom", String(zoom));
    const after = target.getBoundingClientRect();
    if (before.width && before.height) {
      viewport.scrollBy({
        left: after.left + (x - before.left) * after.width / before.width - x,
        top: after.top + (y - before.top) * after.height / before.height - y,
        behavior: "instant",
      });
    }
  }, [zoom, pageIndex, pages]);

  if (pages.length === 0) {
    return <p className="reader-empty">{emptyHint}</p>;
  }

  return (
    <div ref={strip} className="reader-webtoon" onClick={onToggleChrome}>
      {pages.map((page) => (
        <ReaderImage
          key={page.key}
          ref={(node) => {
            const previous = itemRefs.current.get(page.pageIndex);
            if (previous) observerRef.current?.unobserve(previous);
            if (node) {
              itemRefs.current.set(page.pageIndex, node);
              // At the end of the list, the initial scroll can be clamped before the image has its real height.
              if (restoringPage.current === page.pageIndex && !node.matches(".reader-image-loading, .reader-image-pending, .reader-img-error")) {
                node.scrollIntoView({ block: "start", behavior: "auto" });
              }
              observerRef.current?.observe(node);
            }
            else itemRefs.current.delete(page.pageIndex);
          }}
          pageIndex={page.pageIndex}
          className={`reader-webtoon-img fit-${fit}`}
          style={{ "--reader-page-width": `${page.width || fallbackSize.width}px`, "--reader-page-height": `${page.height || fallbackSize.height}px` } as CSSProperties}
          src={page.src}
          alternateSrc={page.alternateSrc}
          width={page.width}
          height={page.height}
          alt={`第 ${page.pageIndex} 页`}
          loading={page.pageIndex >= pageIndex - 1 && page.pageIndex <= pageIndex + (page.deferUntilVisible ? 2 : 4) ? "eager" : "lazy"}
          deferUntilVisible={page.deferUntilVisible}
          onRetry={onRetry}
        />
      ))}
    </div>
  );
}
