import { BookOpen, Check, Download, Library, LoaderCircle, Star } from "lucide-react";

import type { GallerySummary, RemoteTag } from "../../lib/api";
import { usePointerKinetic } from "../../lib/motion";
import { pageHref, tagSearchHref } from "../../lib/navigation";
import { AmbientCover } from "../folio/ui/AmbientCover";
import type { TagFilter } from "./discoverTypes";
import { defaultDisplayTag, TagScroller } from "../folio/ui/TagScroller";

type Props = {
  item: GallerySummary;
  blurCovers: boolean;
  href: string;
  onOpen: () => void;
  onImport: () => void;
  importing?: boolean;
  queued?: boolean;
  onPickTag: (tag: TagFilter) => void;
};

export function DiscoverCard({ item, blurCovers, href, onOpen, onImport, importing = false, queued = false, onPickTag }: Props) {
  const isEh = item.remote === "ehentai";
  const tags = item.tags ?? [];
  const artist = tagName(tags, "artist");
  const group = tagName(tags, "group");
  const author = [artist, group ? "社团 " + group : ""].filter(Boolean).join(" / ") || (item.uploader ? `上传者 ${item.uploader}` : "未知作者");
  const language = languageLabel(tags);
  const category = item.category_display || tagName(tags, "category") || (isEh ? "E-Hentai" : "远端作品");
  const contentTags = tags.filter((tag) => tag.type === "tag" || tag.type === "character");
  const title = item.title_japanese || item.pretty_title || item.title || `Gallery ${item.gallery_id}`;
  const isLandscape = Boolean(item.thumbnail.width && item.thumbnail.height && item.thumbnail.width > item.thumbnail.height);
  const openCurrent = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen();
  };
  const readHref = isEh
    ? pageHref({ name: "readerRemote", galleryId: item.gallery_id, remote: "ehentai", token: item.remote_token })
    : pageHref({ name: "readerRemote", galleryId: item.gallery_id, remote: "nhentai" });

  const kinetic = usePointerKinetic<HTMLAnchorElement>({ maxTilt: 4.5 });

  return (
    <article className="folio-discover-card">
      <a
        ref={kinetic.ref}
        onPointerMove={kinetic.onPointerMove}
        onPointerLeave={kinetic.onPointerLeave}
        href={href}
        className={`folio-discover-cover atelier-kinetic atelier-kinetic-tilt atelier-spotlight${isLandscape ? " is-landscape" : ""}`}
        onClick={openCurrent}
        aria-label={`打开作品详情：${title}`}
      >
        {item.thumbnail.url ? (
          <AmbientCover
            className={`folio-discover-cover-artwork is-fill-portrait${isLandscape ? " is-landscape" : ""}`}
            src={item.thumbnail.url}
            alt=""
            privateBlur={blurCovers}
            loading="lazy"
          />
        ) : (
          <span className="folio-cover-fallback">暂无封面</span>
        )}
        <span className={item.imported || queued ? "folio-discover-status is-imported" : "folio-discover-status"}>
          {item.imported ? "已入库" : queued ? "已入队" : "未入库"}
        </span>
      </a>

      <div className="folio-discover-card-body">
        <div className="folio-discover-card-meta">
          <span title={category}>{category}</span>
          <em title={language}>{language}</em>
        </div>
        <a href={href} className="folio-discover-card-title" title={title} onClick={openCurrent}>{title}</a>
        <p title={author}>{author}</p>
        <small>
          {item.page_count} 页
          {isEh && item.rating ? (
            <> · <span className="folio-discover-card-rating"><Star size={11} />{item.rating.toFixed(2)}</span></>
          ) : null}
          {" · "}{isEh ? `EH ${item.gallery_id}` : `Gallery ${item.gallery_id}`}
        </small>
        <TagScroller
          className="folio-discover-card-tags"
          tags={contentTags}
          hrefForTag={(tag) => tagSearchHref(tag, item.remote)}
          onPickTag={(tag) => onPickTag(tag)}
        />

        <div className="folio-discover-card-actions">
          <a
            className="folio-discover-card-action is-read"
            href={readHref}
            aria-label={`直接阅读：${title}`}
          >
            <BookOpen size={15} />{item.imported ? "远端" : "阅读"}
          </a>
          {item.imported && item.work_id ? (
            <a className="folio-discover-card-action" href={pageHref({ name: "reader", workId: item.work_id })} aria-label={`本地阅读：${title}`}>
              <Library size={15} />本地
            </a>
          ) : (
            <button
              type="button"
              className={`folio-discover-card-action${queued ? " is-queued" : ""}`}
              disabled={importing || queued}
              aria-busy={importing}
              onClick={onImport}
              aria-label={queued ? `已加入队列：${title}` : `加入导入队列：${title}`}
            >
              {importing ? <LoaderCircle size={15} className="spin" /> : queued ? <Check size={15} /> : <Download size={15} />}
              {importing ? "加入中" : queued ? "已入队" : "入库"}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function tagName(tags: RemoteTag[], type: string) {
  const tag = tags.find((item) => item.type === type);
  return tag ? defaultDisplayTag(tag) : "";
}

function languageLabel(tags: RemoteTag[]) {
  const language = tags.find((tag) => tag.type === "language" && !isTranslatedTag(tag));
  return language ? defaultDisplayTag(language) : "日文/原版";
}

function isTranslatedTag(tag: RemoteTag) {
  return `${tag.name ?? ""} ${tag.slug ?? ""}`.toLowerCase().includes("translated");
}
