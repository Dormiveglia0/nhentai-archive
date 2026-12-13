import { ArrowRight, ArrowUpRight, BookOpen, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LibraryWork } from "../../../lib/api";
import { ease, usePointerKinetic, usePrefersReducedMotion } from "../../../lib/motion";
import { workCoverHref, workTitle } from "../../../lib/format";
import { pageHref } from "../../../lib/navigation";
import { StartCollection } from "./StartCollection";
import "./HomeHero.css";

export function HomeHero({ works = [], blurCovers = true, loading = false }: {
  works?: LibraryWork[];
  blurCovers?: boolean;
  loading?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const heroTilt = usePointerKinetic<HTMLAnchorElement>({ maxTilt: 6 });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [direction, setDirection] = useState(1);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [failedCovers, setFailedCovers] = useState<number[]>([]);
  const swiped = useRef(false);
  const restoreFocus = useRef(false);

  const index = Math.max(0, works.findIndex((work) => work.id === selectedId));
  const featured = works[index];
  const progress = Math.min(100, Math.max(0, featured?.progress_percent ?? 0));
  const readHref = featured ? pageHref({ name: "reader", workId: featured.id }) : "#library";

  useLayoutEffect(() => {
    if (!restoreFocus.current || !featured) return;
    restoreFocus.current = false;
    stage.current?.querySelector<HTMLElement>(`[data-work-id="${featured.id}"] .folio-home-cover`)?.focus({ preventScroll: true });
  }, [featured]);

  function selectWork(targetId: number, step: number) {
    restoreFocus.current = true;
    setDirection(step);
    setSelectedId(targetId);
  }

  function change(step: number) {
    if (works.length < 2) return;
    setDirection(step);
    setSelectedId(works[(index + step + works.length) % works.length].id);
  }

  useEffect(() => {
    if (works.length < 2 || reduced || paused || interacting) return;
    const timer = window.setInterval(() => {
      const current = stage.current?.closest(".folio-home-current");
      if (
        document.hidden ||
        stage.current?.closest("[inert]") ||
        current?.contains(document.activeElement) ||
        current?.matches(":hover")
      ) {
        return;
      }
      const bounds = stage.current?.getBoundingClientRect();
      if (!bounds || Math.min(bounds.bottom, innerHeight) - Math.max(bounds.top, 0) < bounds.height * 0.6) return;
      setDirection(1);
      setSelectedId((value) => works[(Math.max(0, works.findIndex((work) => work.id === value)) + 1) % works.length].id);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [works, reduced, paused, interacting]);

  if (!featured && !loading) return <StartCollection />;

  return (
    <section className="folio-home" aria-label="阅读与最近作品" aria-busy={loading}>
      <div className="folio-home-hero">
        {featured ? (
          <section className="folio-home-current" aria-label="阅读作品轮播">
            <div className="atelier-hero-eyebrow">
              <span className="edition-line">
                <i aria-hidden="true" />
                {featured.completed ? "近期已读" : progress > 0 ? "正在阅读" : "最近收录"}
              </span>
              <a className="atelier-hero-history-link" href="#history">
                阅读历史
                <ArrowUpRight size={14} />
              </a>
            </div>

            <m.div
              ref={stage}
              className="folio-home-carousel"
              onKeyDown={(event) => {
                if (works.length < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                restoreFocus.current = true;
                change(event.key === "ArrowLeft" ? -1 : 1);
              }}
              onHoverStart={() => setInteracting(true)}
              onHoverEnd={() => setInteracting(false)}
              onFocusCapture={() => setInteracting(true)}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false);
              }}
              onPointerDown={() => {
                swiped.current = false;
              }}
              onPointerCancel={() => {
                swiped.current = false;
                setInteracting(false);
              }}
              onPanStart={() => {
                swiped.current = false;
                setInteracting(true);
              }}
              onPanEnd={(_, info) => {
                if (works.length > 1 && Math.abs(info.offset.x) > 45) {
                  swiped.current = true;
                  change(info.offset.x < 0 ? 1 : -1);
                }
                setInteracting(false);
              }}
              onClickCapture={(event) => {
                if (
                  swiped.current &&
                  event.detail !== 0 &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.shiftKey &&
                  !event.altKey
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  swiped.current = false;
                }
              }}
            >
              {works.map((work, position) => {
                if (work.id === featured.id) return null;
                const offset = (position - index + works.length) % works.length;
                const step = offset > works.length / 2 ? offset - works.length : offset;
                return (
                  <button
                    type="button"
                    key={work.id}
                    className="shelf-volume"
                    data-side={step < 0 ? "left" : "right"}
                    style={{ "--step": step, "--distance": Math.abs(step) } as CSSProperties}
                    title={workTitle(work)}
                    aria-label={`切换到第 ${position + 1} 部：${workTitle(work)}`}
                    onClick={() => selectWork(work.id, step > 0 ? 1 : -1)}
                  >
                    {work.cover_path && !failedCovers.includes(work.id)
                      ? <img src={workCoverHref(work, 768)} alt="" className={blurCovers ? "is-private" : ""} draggable={false}
                          onError={() => setFailedCovers(ids => [...ids, work.id])} />
                      : <BookOpen size={20} />}
                    <span>{String(position + 1).padStart(2, "0")}</span>
                  </button>
                );
              })}
              <AnimatePresence initial={false} custom={direction} mode="popLayout">
                <m.article
                  key={featured.id}
                  custom={direction}
                  className="folio-home-book folio-home-featured"
                  data-work-id={featured.id}
                  variants={{
                    enter: (step: number) => ({
                      opacity: 0,
                      x: step * 26,
                      scale: 0.975,
                    }),
                    visible: { opacity: 1, x: 0, scale: 1 },
                    leave: (step: number) => ({
                      opacity: 0,
                      x: step * -40,
                      scale: 0.975,
                    }),
                  }}
                  initial={reduced || document.documentElement.dataset.folioSlide ? false : "enter"}
                  animate="visible"
                  exit="leave"
                  transition={reduced ? { duration: 0 } : { duration: 0.30, ease: ease.standard }}
                >
                  <div className="folio-home-cover-slot">
                    <a
                      ref={heroTilt.ref}
                      onPointerMove={heroTilt.onPointerMove}
                      onPointerLeave={heroTilt.onPointerLeave}
                      className="folio-home-cover atelier-kinetic atelier-kinetic-tilt atelier-spotlight"
                      href={readHref}
                      aria-label={"阅读 " + workTitle(featured)}
                      aria-keyshortcuts="ArrowLeft ArrowRight"
                    >
                      {featured.cover_path && !failedCovers.includes(featured.id) ? (
                        <img
                          src={workCoverHref(featured, 768)}
                          alt="作品封面"
                          className={blurCovers ? "is-private" : ""}
                          decoding="async"
                          draggable={false}
                          onLoad={(event) => {
                            const cover = event.currentTarget;
                            cover.dataset.orientation = cover.naturalWidth > cover.naturalHeight ? "landscape" : "portrait";
                            cover.style.setProperty("--cover-ratio", String(cover.naturalWidth / cover.naturalHeight));
                            cover.dataset.ready = "true";
                          }}
                          onError={() => setFailedCovers((value) => [...value, featured.id])}
                        />
                      ) : (
                        <span className="folio-home-cover-empty">
                          {failedCovers.includes(featured.id) ? "封面读取失败" : "暂无封面"}
                        </span>
                      )}
                    </a>
                    {failedCovers.includes(featured.id) ? (
                      <button
                        className="folio-home-cover-retry"
                        type="button"
                        onClick={() => setFailedCovers((value) => value.filter((id) => id !== featured.id))}
                      >
                        重新加载封面
                      </button>
                    ) : null}
                  </div>
                </m.article>
              </AnimatePresence>
            </m.div>

            <div className="folio-home-featured-copy">
              <AnimatePresence mode="wait" initial={false}>
                <m.div
                  key={featured.id}
                  initial={reduced ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduced ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.14, ease: ease.standard }}
                >
                  <a className="folio-home-book-title" href={readHref} title={workTitle(featured)}>
                    {workTitle(featured)}
                  </a>
                </m.div>
              </AnimatePresence>

              <div className="folio-home-reading-progress">
                <span>
                  {featured.completed
                    ? "已读完"
                    : progress > 0
                      ? "第 " + (featured.reader_page_index || 1) + " 页 · " + Math.round(progress) + "%"
                      : "尚未阅读"}
                </span>
                <span>{featured.page_count} 页</span>
                <svg
                  viewBox="0 0 100 3"
                  preserveAspectRatio="none"
                  fill="none"
                  role="progressbar"
                  aria-label="阅读进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(progress)}
                >
                  <path className="folio-home-progress-track" d="M0 1.5H100" />
                  <m.path
                    d="M0 1.5H100"
                    pathLength="1"
                    initial={false}
                    animate={{ pathLength: progress / 100 }}
                    transition={{ duration: reduced ? 0 : 0.35, ease: ease.standard }}
                  />
                </svg>
              </div>
            </div>

            <nav className="folio-home-carousel-controls" aria-label="作品轮播控制">
              <a className="atelier-hero-read-cta atelier-sheen" href={readHref}>
                <BookOpen size={15} />
                <span>{progress > 0 && !featured.completed ? "继续阅读" : "立即阅读"}</span>
                <ArrowRight size={14} />
              </a>

              <div className="atelier-hero-nav-group">
                <button type="button" aria-label="上一部作品" disabled={works.length < 2} onClick={() => change(-1)}>
                  <ChevronLeft size={17} />
                </button>
                <span aria-live={paused || interacting || reduced ? "polite" : "off"}>
                  {(index % works.length) + 1} / {works.length}
                </span>
                <button type="button" aria-label="下一部作品" disabled={works.length < 2} onClick={() => change(1)}>
                  <ChevronRight size={17} />
                </button>
                {!reduced && works.length > 1 ? (
                  <button
                    type="button"
                    aria-label={paused ? "播放轮播" : "暂停轮播"}
                    onClick={() => setPaused((value) => !value)}
                  >
                    {paused ? <Play size={14} /> : <Pause size={14} />}
                  </button>
                ) : null}
              </div>
            </nav>

          </section>
        ) : (
          <section className="folio-home-current" aria-label="正在读取阅读作品">
            <div className="folio-home-cover-slot" role="status">
              <BookOpen size={40} strokeWidth={1.2} />
              <span>正在读取作品…</span>
            </div>
            <div className="folio-home-featured-copy" aria-hidden="true">
              <span className="folio-home-book-title" />
              <div className="folio-home-reading-progress" />
            </div>
            <div className="folio-home-carousel-placeholder" aria-hidden="true" />
          </section>
        )}
      </div>
    </section>
  );
}
