import { useRef, type ReactNode } from "react";

import type { Direction, Fit, Mode, ReaderPageItem } from "./readerHelpers";
import { SinglePageView } from "./SinglePageView";
import { WebtoonView } from "./WebtoonView";

type ReaderViewportProps = {
  pages: ReaderPageItem[];
  pageIndex: number;
  mode: Mode;
  direction: Direction;
  fit: Fit;
  zoom: number;
  spread: boolean;
  layoutKey: string;
  isRemote: boolean;
  loading: boolean;
  loadingControls?: ReactNode;
  onFlip: (delta: number) => void;
  onReachPage: (pageIndex: number) => void;
  onToggleChrome: () => void;
  onPrepareRetry: () => Promise<boolean>;
  onReadScroll: () => void;
};

export function ReaderViewport({
  pages,
  pageIndex,
  mode,
  direction,
  fit,
  zoom,
  spread,
  layoutKey,
  isRemote,
  loading,
  loadingControls,
  onFlip,
  onReachPage,
  onToggleChrome,
  onPrepareRetry,
  onReadScroll,
}: ReaderViewportProps) {
  const touchY = useRef<number | null>(null);
  const scrollbarDrag = useRef(false);
  const scrollTop = useRef(0);
  const emptyHint = isRemote ? "远端详情未返回可阅读页面 URL。" : "此作品没有可读取页面。";
  const pairIndex = Math.floor((pageIndex - 1) / 2) * 2;
  const current = spread ? pages[pairIndex] ?? null : pages.find((page) => page.pageIndex === pageIndex) ?? pages[0] ?? null;

  return (
    <div className="reader-viewport"
      onWheel={event => { if (event.deltaY > 0) onReadScroll(); }}
      onTouchStart={event => { touchY.current = event.touches[0]?.clientY ?? null; }}
      onTouchMove={event => {
        const next = event.touches[0]?.clientY ?? null;
        if (next != null && touchY.current != null && next < touchY.current) onReadScroll();
        touchY.current = next;
      }}
      onTouchEnd={() => { touchY.current = null; }}
      onPointerDown={event => { scrollbarDrag.current = event.target === event.currentTarget; }}
      onPointerUp={() => { scrollbarDrag.current = false; }}
      onPointerLeave={() => { scrollbarDrag.current = false; }}
      onScroll={event => {
        const next = event.currentTarget.scrollTop;
        if (scrollbarDrag.current && next > scrollTop.current) onReadScroll();
        scrollTop.current = next;
      }}>
      {loading && pages.length === 0 ? (
        <div className="reader-loading" role="status"><svg viewBox="0 0 100 120" aria-hidden="true"><path d="M18 18V108H82V32L68 18ZM68 18V32H82M10 10H70M26 26V116H90" /><path className="reader-loading-trace" d="M18 108V18H68L82 32V108H18" pathLength="1" /><path d="M32 52H68M32 64H68M32 76H56" /></svg><p>正在读取页面…</p>{loadingControls}</div>
      ) : mode === "webtoon" ? (
        <WebtoonView
          pages={pages}
          pageIndex={pageIndex}
          fit={fit}
          zoom={zoom}
          layoutKey={layoutKey}
          onReachPage={onReachPage}
          onToggleChrome={onToggleChrome}
          onRetry={onPrepareRetry}
          emptyHint={emptyHint}
        />
      ) : (
        <SinglePageView
          page={current}
          secondPage={spread ? pages[pairIndex + 1] : undefined}
          fit={fit}
          zoom={zoom}
          direction={direction}
          onFlip={onFlip}
          onToggleChrome={onToggleChrome}
          onRetry={onPrepareRetry}
          emptyHint={emptyHint}
        />
      )}
      {pages.length > 0 && loadingControls ? <div className="reader-preparation-overlay">{loadingControls}</div> : null}
    </div>
  );
}
