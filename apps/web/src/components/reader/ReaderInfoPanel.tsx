import { ArrowUpRight, Check, Download, ExternalLink, Heart, LoaderCircle, Star } from "lucide-react";

import { libraryTagHref, pageHref, tagSearchHref } from "../../lib/navigation";
import { CreatorSubscribeButton, isCreatorTag, useCreatorSubscriptions } from "../subscriptions/CreatorSubscribeButton";
import "./ReaderPanels.css";

type ReaderInfoPanelProps = {
  title: string;
  coverSrc: string | null;
  tags: { id: number | null; key?: string; type: string; namespace?: string; name?: string; slug?: string; display: string }[];
  progressPercent: number;
  pageIndex: number;
  pageCount: number;
  isRemote: boolean;
  isEhentai?: boolean;
  remoteToken?: string | null;
  detailIsEhentai?: boolean;
  detailRemoteToken?: string | null;
  externalUrl?: string | null;
  importing: boolean;
  queued: boolean;
  completed: boolean;
  favorite: boolean;
  workId: number | null;
  galleryId: number | null;
  returnTo: string;
  onMarkCompleted: () => void;
  onToggleFavorite: () => void;
  onImport: () => void;
};

export function ReaderInfoPanel({
  title,
  coverSrc,
  tags,
  progressPercent,
  pageIndex,
  pageCount,
  isRemote,
  isEhentai = false,
  remoteToken,
  detailIsEhentai,
  detailRemoteToken,
  externalUrl,
  importing,
  queued,
  completed,
  favorite,
  workId,
  galleryId,
  returnTo,
  onMarkCompleted,
  onToggleFavorite,
  onImport,
}: ReaderInfoPanelProps) {
  const subscriptions = useCreatorSubscriptions(!isEhentai && tags.some(isCreatorTag), true);
  const tagGroups = READER_TAG_GROUPS.map((group) => ({
    ...group,
    tags: tags.filter((tag) => group.types.includes(tag.type)),
  })).filter((group) => group.tags.length);

  return (
    <>
      <div className="reader-info-meta">
        {coverSrc ? (
          <div className="reader-info-cover">
            <img src={coverSrc} alt="作品封面" draggable={false} />
          </div>
        ) : null}
        <div className="reader-info-summary">
          <h2 title={title}>{title}</h2>
          <div className="reader-info-progress">
            <span><strong>{progressPercent}%</strong><small>{isEhentai ? "E-Hentai 在线阅读" : isRemote ? "远端阅读" : "本地阅读进度"}</small></span>
            <i><span style={{ width: `${progressPercent}%` }} /></i>
            <small className="reader-info-pages">第 {pageIndex} / {pageCount} 页</small>
          </div>
        </div>
        {tagGroups.length ? (
          <div className="reader-info-tag-groups">
            {tagGroups.map((group) => (
              <section key={group.label} className={group.types.includes("tag") ? "reader-info-content-tags" : undefined}>
                <small>{group.label}</small>
                <ul>
                  {group.tags.map((tag) => (
                    <li className="creator-tag" key={`${tag.type}-${tag.id}-${tag.display}`} data-type={tag.type}>
                      <a href={isRemote ? tagSearchHref(tag, isEhentai ? "ehentai" : "nhentai") : libraryTagHref(tag)}>{tag.display}</a>
                      {!isEhentai ? <CreatorSubscribeButton tag={tag} vm={subscriptions} /> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : null}
        {subscriptions.error ? <p className="creator-feedback" role="alert">{subscriptions.error}</p> : null}
      </div>

      <div className="reader-info-actions">
        {!isRemote ? (
          <>
            <button type="button" onClick={onMarkCompleted} disabled={completed}>
              {completed ? <Check size={16} /> : <Star size={16} />}
              <span>{completed ? "已读完" : "读完"}</span>
            </button>
            <button className={favorite ? "is-favorite" : ""} type="button" onClick={onToggleFavorite} aria-pressed={favorite}>
              <Heart size={16} fill={favorite ? "currentColor" : "none"} />
              <span>{favorite ? "已收藏" : "收藏"}</span>
            </button>
          </>
        ) : isEhentai ? (
          externalUrl ? (
            <a href={externalUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} /><span>原站</span>
            </a>
          ) : null
        ) : (
          <button type="button" onClick={onImport} disabled={importing || queued} aria-busy={importing}>
            {importing ? <LoaderCircle className="reader-loading-icon" size={16} /> : queued ? <Check size={16} /> : <Download size={16} />}
            <span>{queued ? "已加入" : importing ? "加入中" : "下载"}</span>
          </button>
        )}
        {galleryId != null ? (
          <a href={pageHref((detailIsEhentai ?? isEhentai) && (detailRemoteToken ?? remoteToken)
            ? { name: "gallery", galleryId, remote: "ehentai", token: (detailRemoteToken ?? remoteToken)!, returnTo }
            : { name: "gallery", galleryId, returnTo })}>
            <span>详情</span><ArrowUpRight size={14} />
          </a>
        ) : null}
        {!isRemote && workId != null ? <a href={pageHref({ name: "governance", workId })}>编辑</a> : null}
      </div>
    </>
  );
}

const READER_TAG_GROUPS = [
  { label: "作者", types: ["artist"] },
  { label: "社团", types: ["group"] },
  { label: "原作 / 角色", types: ["parody", "character"] },
  { label: "内容标签", types: ["tag"] },
  { label: "分类 / 语言", types: ["category", "language"] },
];
