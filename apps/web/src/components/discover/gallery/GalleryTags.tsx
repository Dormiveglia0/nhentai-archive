import { ArrowUpRight, Tags } from "lucide-react";
import { m } from "motion/react";

import type { GalleryDetail } from "../../../lib/api";
import { Stagger, StaggerItem } from "../../../lib/motion";
import { tagSearchHref } from "../../../lib/navigation";
import { defaultDisplayTag } from "../../folio/ui/TagScroller";
import { CreatorSubscribeButton, isCreatorTag, useCreatorSubscriptions } from "../../subscriptions/CreatorSubscribeButton";
import { TAG_GROUPS } from "./galleryDetailModel";
import "./GalleryTags.css";

export function GalleryTags({ detail }: { detail: GalleryDetail }) {
  const isEh = detail.remote === "ehentai";
  const subscriptions = useCreatorSubscriptions(!isEh && detail.tags.some(isCreatorTag));
  const groups = TAG_GROUPS.map((group) => ({
    ...group,
    tags: detail.tags.filter((tag) => group.types.includes(tag.type)),
  })).filter((group) => group.tags.length > 0);

  if (!groups.length) return null;

  return (
    <section className="folio-gallery-tags">
      <header className="folio-gallery-section-head">
        <div><Tags size={18} /><span><h2>标签索引</h2></span></div>
        <small>{detail.tags.length} 个标签</small>
      </header>
      <Stagger className="folio-gallery-tag-groups">
        {groups.map((group) => (
          <StaggerItem key={group.key} className="folio-gallery-tag-group">
            <h3>{group.label}</h3>
            <div>
              {group.tags.map((tag) => (
                <span className="creator-tag" key={`${tag.id}-${tag.slug}`}>
                  <m.a
                    layout
                    key={tag.id}
                    href={tagSearchHref(tag, isEh ? "ehentai" : "nhentai")}
                    whileTap={{ scale: 0.97 }}
                  >
                    <span>{defaultDisplayTag(tag)}</span>
                    <ArrowUpRight size={12} />
                  </m.a>
                  {!isEh ? <CreatorSubscribeButton tag={{ ...tag, display: defaultDisplayTag(tag) }} vm={subscriptions} /> : null}
                </span>
              ))}
            </div>
          </StaggerItem>
        ))}
      </Stagger>
      {!isEh && subscriptions.error ? <p className="creator-feedback" role="alert">{subscriptions.error}</p> : null}
    </section>
  );
}
