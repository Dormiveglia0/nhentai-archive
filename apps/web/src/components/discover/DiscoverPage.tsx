import type { RemoteSource, RemoteTag } from "../../lib/api";
import { useEffect, useState } from "react";
import { Bell, Compass, Users } from "lucide-react";
import { SlidingIndicator, transitionTabs } from "../../lib/motion";
import { SubscriptionsPanel } from "../subscriptions/SubscriptionsPanel";
import { SubscriptionUpdates } from "../subscriptions/SubscriptionUpdates";
import { useSubscriptionUpdates } from "../subscriptions/useSubscriptionUpdates";
import { balanceGridRows, useGridColumns } from "../../lib/useGridColumns";
import { DiscoverFeed } from "./DiscoverFeed";
import { DiscoverToolbar } from "./DiscoverToolbar";
import { PopularFan } from "./PopularFan";
import { useDiscoverState } from "./useDiscoverState";
import "./DiscoverPage.css";

export function DiscoverPage({
  blurCovers,
  initialSource,
  initialTag,
}: {
  blurCovers: boolean;
  initialSource?: RemoteSource;
  initialTag?: RemoteTag;
}) {
  const readView = (): "works" | "updates" | "subscriptions" => {
    const value = new URLSearchParams(window.location.hash.split("?")[1]).get("view");
    return value === "subscriptions" || value === "updates" ? value : "works";
  };
  const [view, setView] = useState(readView);
  const { updates } = useSubscriptionUpdates();
  const [gridRef, gridColumns] = useGridColumns();
  const discover = useDiscoverState(initialSource, initialTag, gridColumns * 4, view === "works");
  const gridRows = balanceGridRows(discover.items.length, gridColumns);

  useEffect(() => {
    const change = () => setView(readView());
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  return (
    <section className="folio-page-body folio-discover-page">
      <div className="folio-discover-head">
        <nav className="folio-discover-tabs" aria-label="发现内容">
          {([
            { id: "works", label: "作品", icon: Compass },
            { id: "updates", label: "更新", icon: Bell },
            { id: "subscriptions", label: "订阅", icon: Users },
          ] as const).map(tab => (
            <button
              key={tab.id}
              type="button"
              aria-current={view === tab.id ? "page" : undefined}
              onClick={() => transitionTabs(["works", "updates", "subscriptions"] as const, view, tab.id, value => {
                setView(value);
                window.history.replaceState(null, "", value === "works" ? discover.currentHash() : "#discover?view=" + value);
              }, "discover")}
            >
              {view === tab.id ? <SlidingIndicator className="folio-control-active" layoutId="discover-views" /> : null}
              <tab.icon size={16} />
              <span>{tab.label}</span>
              {tab.id === "updates" && !!updates?.unread_count ? <b>{updates.unread_count}</b> : null}
            </button>
          ))}
        </nav>

        {view === "works" ? (
          <div className="folio-discover-source-bar" role="group" aria-label="远端数据源">
            <div className="folio-discover-source-switch">
              {([
                { id: "nhentai", label: "nhentai", title: "nhentai 数据源" },
                { id: "ehentai", label: discover.ehHost === "exhentai.org" ? "ExHentai" : "E-Hentai", title: `当前站点：${discover.ehHost}` },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  title={option.title}
                  aria-pressed={discover.remoteSource === option.id}
                  className={discover.remoteSource === option.id ? "is-active" : undefined}
                  onClick={() => discover.setRemoteSource(option.id)}
                >
                  {discover.remoteSource === option.id ? (
                    <SlidingIndicator className="folio-control-active" layoutId="discover-source" />
                  ) : null}
                  <i className="folio-discover-source-dot" aria-hidden="true" />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="folio-discover-stage">
        {view === "works" ? (
          <div className="folio-discover-works">
            <DiscoverToolbar
              remoteSource={discover.remoteSource}
              query={discover.query}
              language={discover.language}
              kind={discover.kind}
              sort={discover.sort}
              minRating={discover.minRating}
              unimportedOnly={discover.unimportedOnly}
              selectedTags={discover.selectedTags}
              onQuery={discover.setQuery}
              onLanguage={discover.setLanguage}
              onKind={discover.setKind}
              onSort={discover.setSort}
              onMinRating={discover.setMinRating}
              onUnimportedOnly={discover.setUnimportedOnly}
              onTags={discover.setSelectedTags}
              onSubmit={discover.submitToolbar}
              onClearQuery={discover.clearQuery}
              onRandom={discover.openRandom}
            />

            {discover.showPopular && (
              <PopularFan
                loading={discover.popularLoading}
                items={discover.popularItems}
                blurCovers={blurCovers}
                onOpen={discover.openDetail}
                hrefFor={discover.detailHref}
                onImport={discover.enqueueGallery}
                isImporting={discover.isImporting}
                isQueued={discover.isQueued}
              />
            )}

            <DiscoverFeed
              remoteSource={discover.remoteSource}
              gridRef={gridRef}
              gridRows={gridRows}
              items={discover.items}
              total={discover.total}
              totalApprox={discover.totalApprox}
              page={discover.page}
              totalPages={discover.totalPages}
              ehNextCursor={discover.ehNextCursor}
              ehPrevCursor={discover.ehPrevCursor}
              loading={discover.loading}
              error={discover.error}
              notice={discover.notice}
              blurCovers={blurCovers}
              onOpen={discover.openDetail}
              hrefFor={discover.detailHref}
              onImport={discover.enqueueGallery}
              isImporting={discover.isImporting}
              isQueued={discover.isQueued}
              onPickTag={discover.pickTag}
              onPage={discover.loadPage}
              onEhCursor={discover.navigateEhCursor}
            />
          </div>
        ) : view === "subscriptions" ? (
          <SubscriptionsPanel blurCovers={blurCovers} />
        ) : (
          <SubscriptionUpdates blurCovers={blurCovers} />
        )}
      </div>
    </section>
  );
}
