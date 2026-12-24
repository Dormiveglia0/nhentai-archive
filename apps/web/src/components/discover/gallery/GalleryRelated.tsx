import { ArrowUpRight, Layers3 } from "lucide-react";

import type { GalleryDetail, GallerySummary } from "../../../lib/api";
import { Stagger, StaggerItem } from "../../../lib/motion";
import { pageHref, tagSearchHref } from "../../../lib/navigation";
import { defaultDisplayTag } from "../../folio/ui/TagScroller";
import "./GalleryRelated.css";

export function GalleryRelated({ detail, blurCovers }: { detail: GalleryDetail; blurCovers: boolean }) {
  const related = detail.related.slice(0, 5);
  if (!related.length) return null;

  function galleryHref(item: GallerySummary) {
    return pageHref({
      name: "gallery",
      galleryId: item.gallery_id,
      remote: item.remote,
      token: item.remote_token,
      returnTo: window.location.hash.replace(/^#/, ""),
    });
  }

  return (
    <section className="folio-gallery-related">
      <header className="folio-gallery-section-head">
        <div><Layers3 size={18} /><h2>相关作品</h2></div>
        <small>{related.length} 项</small>
      </header>
      <Stagger className="folio-gallery-related-list">
        {related.map((item) => {
          const relatedTitle = item.title_japanese || item.pretty_title || item.title;
          const contentTags = (item.tags ?? []).filter((tag) => tag.type === "tag" || tag.type === "character").slice(0, 4);
          const href = galleryHref(item);
          return (
            <StaggerItem key={`${item.remote}-${item.gallery_id}`} className="folio-gallery-related-cell">
              <article className="folio-gallery-related-card">
                <a className="folio-gallery-related-media" href={href} aria-label={`打开作品详情：${relatedTitle}`}>
                  {item.thumbnail.url ? (
                    <img className={blurCovers ? "is-blurred" : ""} src={item.thumbnail.url} alt="" loading="lazy" decoding="async" />
                  ) : <span className="folio-gallery-related-empty">暂无封面</span>}
                  <small>{item.imported ? "已入库" : item.remote === "ehentai" ? `EH ${item.gallery_id}` : `ID ${item.gallery_id}`}</small>
                </a>
                <div className="folio-gallery-related-copy">
                  <a href={href}>
                    <strong title={relatedTitle}>{relatedTitle}</strong>
                    <ArrowUpRight size={15} />
                  </a>
                  <small>{item.page_count} 页</small>
                  {contentTags.length ? (
                    <span className="folio-gallery-related-tags">
                      {contentTags.map((tag) => <a key={tag.id} href={tagSearchHref(tag, item.remote)}>{defaultDisplayTag(tag)}</a>)}
                    </span>
                  ) : null}
                </div>
              </article>
            </StaggerItem>
          );
        })}
      </Stagger>
    </section>
  );
}
