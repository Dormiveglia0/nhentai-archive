import { BookOpen, Download, ExternalLink, LoaderCircle, PenTool } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";

import type { GalleryDetail } from "../../../lib/api";
import { duration, ease, usePointerKinetic, usePrefersReducedMotion } from "../../../lib/motion";
import { pageHref } from "../../../lib/navigation";
import { AmbientCover } from "../../folio/ui/AmbientCover";
import { WorkDeleteAction } from "../../folio/ui/WorkDeleteAction";
import { formatUploadDate } from "./galleryDetailModel";
import "./GalleryHero.css";
import { RemoteReplaceAction } from "../../library/RemoteReplaceAction";

function useCoverSource(detail: GalleryDetail) {
  const coverSources = useMemo(() => Array.from(new Set([
    detail.imported && detail.work_id ? `/api/works/${detail.work_id}/cover` : null,
    detail.thumbnail?.url,
    detail.cover?.url,
  ].filter((value): value is string => Boolean(value)))), [detail.cover?.url, detail.imported, detail.thumbnail?.url, detail.work_id]);
  const [sourceIndex, setSourceIndex] = useState(0);

  useEffect(() => setSourceIndex(0), [coverSources, detail.gallery_id]);

  return {
    src: coverSources[sourceIndex],
    onError: () => setSourceIndex((index) => Math.min(index + 1, coverSources.length)),
  };
}

export function GalleryHero({
  detail,
  title,
  blurCovers,
  importing,
  queued,
  readHref,
  onEnqueue,
  onDeleted,
}: {
  detail: GalleryDetail;
  title: string;
  blurCovers: boolean;
  importing: boolean;
  queued: boolean;
  readHref: string;
  onEnqueue: () => void;
  onDeleted: () => void;
}) {
  const isEh = detail.remote === "ehentai";
  const reduceMotion = usePrefersReducedMotion();
  const coverTilt = usePointerKinetic<HTMLDivElement>({ maxTilt: 7 });
  const { src, onError } = useCoverSource(detail);
  const coverSize = detail.cover?.width && detail.cover.height ? detail.cover : detail.thumbnail;
  const knownRatio = coverSize?.width && coverSize.height ? coverSize.width / coverSize.height : null;
  const [measuredRatio, setMeasuredRatio] = useState<{ src: string; ratio: number } | null>(null);
  const rawRatio = knownRatio ?? (measuredRatio?.src === src ? measuredRatio.ratio : 3 / 4);
  const coverRatio = Math.max(0.62, Math.min(1.65, rawRatio));

  return (
    <section className={`folio-gallery-hero${blurCovers ? " is-private" : ""}`}>
      {src ? <div className="folio-gallery-hero-image" style={{ backgroundImage: `url("${src}")` }} aria-hidden="true" /> : null}
      <div className="folio-gallery-hero-paper" aria-hidden="true"><i /><i /><i /></div>
      <div className="folio-gallery-hero-stage">
        <m.div
          className="folio-gallery-cover-stage"
          style={{ "--gallery-cover-ratio": coverRatio } as CSSProperties}
          initial={reduceMotion || document.documentElement.dataset.folioSlide ? false : { opacity: 0, x: -26, rotate: -1.4 }}
          animate={{ opacity: 1, x: 0, rotate: 0 }}
          transition={{ duration: duration.slow, ease: ease.standard }}
        >
          <div
            ref={coverTilt.ref}
            onPointerMove={coverTilt.onPointerMove}
            onPointerLeave={coverTilt.onPointerLeave}
            className="folio-gallery-cover-slot folio-mat atelier-kinetic atelier-kinetic-tilt atelier-spotlight"
          >
            <div className="folio-mat-window folio-gallery-cover-window">
              {src ? (
                <AmbientCover
                  className="folio-gallery-cover-artwork"
                  src={src}
                  alt="作品封面"
                  privateBlur={blurCovers}
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth > 0 && naturalHeight > 0 && !knownRatio) {
                      setMeasuredRatio({ src, ratio: naturalWidth / naturalHeight });
                    }
                  }}
                  onError={onError}
                />
              ) : (
                <span className="folio-gallery-cover-empty">暂无封面</span>
              )}
            </div>
            <div className="folio-mat-footer folio-gallery-cover-mat-foot" aria-hidden="true">
              <span className="folio-gallery-cover-folio">
                {isEh ? `EH · ${detail.gallery_id}` : `NH · ${detail.gallery_id}`}
              </span>
              <span className="folio-mat-seal">
                {detail.imported ? "藏" : (isEh ? "EH" : "NH")}
              </span>
            </div>
          </div>
        </m.div>

        <m.div
          className="folio-gallery-hero-copy"
          initial={reduceMotion || document.documentElement.dataset.folioSlide ? false : { opacity: 0, x: 28 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: duration.slow, ease: ease.standard, delay: reduceMotion ? 0 : 0.08 }}
        >
          <div className="folio-gallery-kicker">
            <span>{isEh ? (detail.category_display || "E-Hentai 档案") : detail.imported ? "本地作品" : "远端档案"}</span>
            <i />
            <small>{isEh ? `EH ${detail.gallery_id}` : `Gallery ${detail.gallery_id}`}</small>
          </div>
          <h1 title={title}>{title}</h1>
          {detail.title.english && detail.title.english !== title ? <p>{detail.title.english}</p> : null}

          <dl className="folio-gallery-facts" aria-label="作品奥付信息">
            <div><dt>编号</dt><dd>{detail.gallery_id}</dd></div>
            <div><dt>页数</dt><dd>{detail.page_count.toLocaleString()}<small> 页</small></dd></div>
            {isEh ? (
              <div>
                <dt>评分</dt>
                <dd>
                  {(detail.rating ?? 0).toFixed(2)}
                  {detail.favorites ? <small> · {detail.favorites.toLocaleString()} 收藏</small> : null}
                </dd>
              </div>
            ) : (
              <div><dt>收藏</dt><dd>{detail.favorites.toLocaleString()}</dd></div>
            )}
            <div><dt>上传</dt><dd>{formatUploadDate(detail.upload_date)}</dd></div>
          </dl>

          <div className="folio-gallery-actions">
            <div className="folio-gallery-read-actions">
              <a className="is-primary atelier-sheen" href={readHref}>
                <BookOpen size={17} />
                <span>{detail.imported ? "阅读本地" : "在线阅读"}</span>
              </a>
              {isEh ? (
                <>
                  {detail.imported && detail.work_id ? (
                    <a href={pageHref({ name: "readerRemote", galleryId: detail.gallery_id, remote: "ehentai", token: detail.remote_token })}>
                      <BookOpen size={16} />阅读远端
                    </a>
                  ) : (
                    <button type="button" onClick={onEnqueue} disabled={importing || queued} aria-busy={importing}>
                      {importing ? <LoaderCircle className="folio-gallery-spinner" size={16} /> : <Download size={16} />}
                      <span>{queued ? "已加入队列" : importing ? "正在加入" : "下载入库"}</span>
                    </button>
                  )}
                  {detail.external_url ? (
                    <a href={detail.external_url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink size={16} />
                      <span>在原站打开</span>
                    </a>
                  ) : null}
                </>
              ) : detail.imported && detail.work_id ? (
                <a href={pageHref({ name: "readerRemote", galleryId: detail.gallery_id })}>
                  <BookOpen size={16} />阅读远端
                </a>
              ) : (
                <button type="button" onClick={onEnqueue} disabled={importing || queued} aria-busy={importing}>
                  {importing ? <LoaderCircle className="folio-gallery-spinner" size={16} /> : <Download size={16} />}
                  <span>{queued ? "已加入队列" : importing ? "正在加入" : "加入导入队列"}</span>
                </button>
              )}
            </div>
            {detail.imported && detail.work_id ? (
              <div className="folio-gallery-manage-actions">
                <a href={pageHref({ name: "governance", workId: detail.work_id })}>
                  <PenTool size={16} />
                  <span>编辑信息</span>
                </a>
                {!isEh ? <RemoteReplaceAction workId={detail.work_id} /> : null}
                <WorkDeleteAction workId={detail.work_id} title={title} onDeleted={onDeleted} />
              </div>
            ) : null}
          </div>
        </m.div>
      </div>
    </section>
  );
}
