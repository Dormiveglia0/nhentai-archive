import { ArrowUpRight, BookOpen, History } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GallerySummary, type LibraryWork } from "../../lib/api";
import { usePointerKinetic } from "../../lib/motion";
import { pageFromLocation, pageHref } from "../../lib/navigation";
import { workCoverHref, workTitle } from "../../lib/format";
import { HomeHero } from "../folio/ui/HomeHero";
import { HomeActivity } from "./HomeActivity";
import "./WorkbenchPage.css";

function LatestWorkCard({ item, blurCovers }: { item: GallerySummary | LibraryWork; blurCovers: boolean }) {
  const kinetic = usePointerKinetic<HTMLAnchorElement>({ maxTilt: 6 });
  const remote = "thumbnail" in item;
  const title = remote ? item.title_japanese || item.pretty_title || item.title : workTitle(item);
  const cover = remote ? item.thumbnail.url : item.cover_path && workCoverHref(item);
  const href = remote
    ? pageHref({ name: "gallery", galleryId: item.gallery_id, returnTo: "#workbench" })
    : pageHref({ name: "reader", workId: item.id });
  return (
    <a
      ref={kinetic.ref}
      onPointerMove={kinetic.onPointerMove}
      onPointerLeave={kinetic.onPointerLeave}
      data-gallery-id={remote ? item.gallery_id : undefined}
      className="folio-home-latest-work atelier-kinetic atelier-kinetic-tilt atelier-spotlight"
      href={href}
    >
      <div className="folio-home-latest-cover">
        {cover ? (
          <img
            src={cover}
            alt="作品封面"
            className={blurCovers ? "is-private" : ""}
            loading="eager"
            decoding="async"
            onLoad={(event) => {
              event.currentTarget.dataset.ready = "true";
            }}
          />
        ) : (
          <BookOpen size={28} />
        )}
      </div>
      <div className="atelier-home-latest-copy">
        <strong title={title}>{title}</strong>
        <span>
          {item.page_count} 页
          <ArrowUpRight size={14} />
        </span>
      </div>
    </a>
  );
}

export function WorkbenchPage({ blurCovers }: { blurCovers: boolean }) {
  const [works, setWorks] = useState<LibraryWork[]>([]);
  const [recentWorks, setRecentWorks] = useState<LibraryWork[]>([]);
  const [latest, setLatest] = useState<GallerySummary[]>([]);
  const [error, setError] = useState("");
  const [remoteError, setRemoteError] = useState("");
  const [loading, setLoading] = useState(true);
  const [remoteLoading, setRemoteLoading] = useState(true);
  const request = useRef(0);
  const remoteRequest = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    setError("");
    setLoading(true);
    const results = await Promise.allSettled([
      api.librarySearch({ per_page: 4, sort: "recent_added" }),
      api.libraryContinueReading(4),
    ]);
    if (current !== request.current) return;
    const recent = results[0].status === "fulfilled" ? results[0].value.result : [];
    const continuing = results[1].status === "fulfilled" ? results[1].value.result : [];
    setRecentWorks(recent);
    setWorks([...new Map([...continuing, ...recent].map((work) => [work.id, work])).values()].slice(0, 6));
    if (results.some((result) => result.status === "rejected")) setError("部分数据加载失败");
    setLoading(false);
  }, []);

  const loadLatest = useCallback(async () => {
    const current = ++remoteRequest.current;
    setRemoteLoading(true);
    try {
      const result = await api.latest(1, 4);
      if (current === remoteRequest.current) {
        setLatest(result.result);
        setRemoteError("");
      }
    } catch (reason) {
      if (current === remoteRequest.current) setRemoteError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (current === remoteRequest.current) setRemoteLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadLatest();
    const refresh = () => {
      if (!document.hidden && pageFromLocation().name === "workbench") {
        void load();
        void loadLatest();
      }
    };
    window.addEventListener("hashchange", refresh);
    window.addEventListener("nh-reader-state-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current += 1;
      remoteRequest.current += 1;
      window.removeEventListener("hashchange", refresh);
      window.removeEventListener("nh-reader-state-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load, loadLatest]);

  const [source, setSource] = useState<"local" | "remote" | null>(null);
  const local = recentWorks.length > 0 && (source === "local" || (!source && !!remoteError && !latest.length));
  const shelf = local ? recentWorks : latest;
  return (
    <div className="folio-workbench-page">
      <HomeHero works={works} blurCovers={blurCovers} loading={loading} />
      <aside className="folio-home-side" aria-label="活动与最新作品">
        <section className="home-ledger">

          <HomeActivity />
          {!works.length && <a href="#history"><History size={17} />阅读历史<ArrowUpRight size={15} /></a>}
        </section>
        {error ? (
          <div className="folio-home-feedback" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : null}
        <section className="folio-home-latest" aria-label={local ? "最近收录" : "最新远端作品"} aria-busy={remoteLoading}>
          <header>
            <div className="shelf-sources" role="group" aria-label="作品来源">
              <button type="button" aria-pressed={!local} onClick={() => {
                setSource("remote");
                if (remoteError) void loadLatest();
              }}>最新作品</button>
              {!!recentWorks.length && <button type="button" aria-pressed={local} onClick={() => setSource("local")}>最近收录</button>}
            </div>
            <a href={local ? "#library" : "#discover"}>{local ? "我的库" : "发现更多"}<ArrowUpRight size={14} /></a>
          </header>
          {remoteError && local && !source && (
            <button type="button" className="retry-latest" disabled={remoteLoading} onClick={() => void loadLatest()}>
              {remoteLoading ? "正在重试…" : "远端暂不可用 · 重试"}
            </button>
          )}
          {remoteError && !local ? (
            <div className="folio-home-feedback" role="alert">
              <span title={remoteError}>暂时无法读取远端作品</span>
              <button type="button" disabled={remoteLoading} onClick={() => void loadLatest()}>
                重新读取
              </button>
            </div>
          ) : null}
          {shelf.length ? (
            <div className="folio-home-latest-grid">
              {shelf.map((item) => (
                <LatestWorkCard key={"thumbnail" in item ? `gallery-${item.gallery_id}` : item.id} item={item} blurCovers={blurCovers} />
              ))}
            </div>
          ) : !remoteError ? (
            <div className="folio-home-latest-pending" role="status">
              {remoteLoading ? "正在读取最新作品…" : "暂无最新作品"}
            </div>
          ) : null}
        </section>
      </aside>
    </div>
  );
}
