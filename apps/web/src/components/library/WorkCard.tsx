import { BookOpen, Check, Heart } from "lucide-react";

import type { LibraryTag, LibraryWork } from "../../lib/api";
import { usePointerKinetic } from "../../lib/motion";
import { libraryTagHref, navigate, pageHref } from "../../lib/navigation";
import { TagScroller } from "../folio/ui/TagScroller";
import { AmbientCover } from "../folio/ui/AmbientCover";
import type { LibraryView } from "./LibraryToolbar";
import { authorLine, languageLabel, readStatusLabel, workTitle, workCoverHref } from "./libraryHelpers";

type Props = {
  work: LibraryWork;
  view: LibraryView;
  blurCovers: boolean;
  selected: boolean;
  onSelect: () => void;
  onPickTag: (tag: LibraryTag) => void;
  onToggleFavorite: () => void;
  multiSelect?: boolean;
  checked?: boolean;
  onToggle?: () => void;
};

export function WorkCard({
  work,
  view,
  blurCovers,
  selected,
  onSelect,
  onPickTag,
  onToggleFavorite,
  multiSelect = false,
  checked = false,
  onToggle,
}: Props) {
  const status = readStatusLabel(work);
  const title = workTitle(work);
  const progress = work.progress_percent ?? 0;
  const contentTags = (work.tags ?? []).filter((tag) => tag.type === "tag");
  const select = multiSelect ? (onToggle ?? onSelect) : onSelect;
  const readerHref = pageHref({ name: "reader", workId: work.id });
  const selectCurrent = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    select();
  };
  const kinetic = usePointerKinetic<HTMLAnchorElement>({ maxTilt: 4.5, spotlightOnly: view === "list" });
  const className = [
    "folio-library-card",
    view === "list" ? "is-list" : "",
    selected ? "is-selected" : "",
    multiSelect && checked ? "is-batch-selected" : "",
  ].filter(Boolean).join(" ");

  return (
    <article className={className}>
      <a
        ref={kinetic.ref}
        onPointerMove={kinetic.onPointerMove}
        onPointerLeave={kinetic.onPointerLeave}
        href={readerHref}
        className={`folio-library-cover atelier-kinetic atelier-spotlight${view === "list" ? "" : " atelier-kinetic-tilt"}`}
        onClick={selectCurrent}
        onDoubleClick={() => {
          if (!multiSelect) navigate({ name: "reader", workId: work.id });
        }}
        aria-label={multiSelect ? `${checked ? "取消选择" : "选择"}${title}` : `查看${title}的详情`}
      >
        {multiSelect ? (
          <span className={checked ? "folio-library-check is-on" : "folio-library-check"} aria-hidden="true">
            {checked ? <Check size={14} /> : null}
          </span>
        ) : null}
        {work.cover_path ? (
          <AmbientCover className="is-fill-portrait" src={workCoverHref(work)} alt="" privateBlur={blurCovers} loading="lazy" />
        ) : (
          <span className="folio-cover-fallback">暂无封面</span>
        )}
        {work.completed ? <span className="folio-library-read-mark" aria-label="已读"><Check size={13} /></span> : null}
        <span className={`folio-library-status tone-${status.tone}`}>{status.label}</span>
      </a>

      {!multiSelect ? (
        <button
          className={`folio-library-favorite${work.favorite ? " is-active" : ""}`}
          type="button"
          onClick={onToggleFavorite}
          aria-label={work.favorite ? `取消收藏${title}` : `收藏${title}`}
          aria-pressed={work.favorite}
        >
          <Heart size={15} fill={work.favorite ? "currentColor" : "none"} />
        </button>
      ) : null}

      <div className="folio-library-card-body">
        <div className="folio-library-card-meta">
          <span>{work.remote_gallery_id ? "远端绑定" : "本地作品"}</span>
          <em title={languageLabel(work)}>{languageLabel(work)}</em>
        </div>

        <a href={readerHref} className="folio-library-card-title" title={title} onClick={selectCurrent}>
          {title}
        </a>
        <p title={authorLine(work)}>{authorLine(work)}</p>
        <small>{work.page_count} 页{work.remote_gallery_id ? ` · Gallery ${work.remote_gallery_id}` : ""}</small>

        <div
          className="folio-library-progress"
          role="progressbar"
          aria-label="阅读进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <span style={{ width: `${progress}%` }} />
        </div>

        <TagScroller
          className="folio-library-card-tags"
          tags={contentTags as LibraryTag[]}
          hrefForTag={libraryTagHref}
          emptyLabel="暂无内容标签"
          onPickTag={(tag) => onPickTag(tag as LibraryTag)}
        />

        <div className="folio-library-read-actions">
        <a className="folio-library-read-action" href={readerHref} aria-label={progress > 0 && !work.completed ? "继续阅读" : "开始阅读"}>
          <BookOpen size={15} />
          {progress > 0 && !work.completed ? "继续" : "阅读"}
        </a>
        {work.remote_gallery_id ? <a className="folio-library-read-action" href={pageHref({ name: "readerRemote", galleryId: work.remote_gallery_id })}><BookOpen size={15} />远端</a> : null}
        </div>
      </div>
    </article>
  );
}
