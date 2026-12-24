import type { RemoteSource, RemoteTag } from "./api";

export type Page =
  | { name: "workbench" }
  | { name: "discover"; source?: RemoteSource; tag?: RemoteTag & { excluded?: boolean } }
  | { name: "library" }
  | { name: "reader"; workId: number }
  | { name: "readerRemote"; galleryId: number; remote?: RemoteSource; token?: string }
  | { name: "gallery"; galleryId: number; remote?: RemoteSource; token?: string; returnTo?: string }
  | { name: "governance"; workId?: number; view?: "scrape" }
  | { name: "export"; workId?: number }
  | { name: "dictionary" }
  | { name: "tasks" }
  | { name: "files" }
  | { name: "history" }
  | { name: "settings" };

export function pageFromLocation(): Page {
  const hash = window.location.hash.replace(/^#/, "");
  const [route, rawQuery = ""] = hash.split("?");
  const query = new URLSearchParams(rawQuery);
  const ehReaderMatch = route.match(/^reader\/ehentai\/(\d+)\/([0-9a-f]+)$/i);
  if (ehReaderMatch) return { name: "readerRemote", galleryId: Number(ehReaderMatch[1]), remote: "ehentai", token: ehReaderMatch[2].toLowerCase() };
  const remoteReaderMatch = hash.match(/^reader\/remote\/(\d+)$/);
  if (remoteReaderMatch) return { name: "readerRemote", galleryId: Number(remoteReaderMatch[1]), remote: "nhentai" };
  const readerMatch = hash.match(/^reader\/(\d+)$/);
  if (readerMatch) return { name: "reader", workId: Number(readerMatch[1]) };
  const ehGalleryMatch = route.match(/^gallery\/ehentai\/(\d+)\/([0-9a-f]+)$/i);
  if (ehGalleryMatch) return { name: "gallery", galleryId: Number(ehGalleryMatch[1]), remote: "ehentai", token: ehGalleryMatch[2].toLowerCase(), returnTo: query.get("return_to") || undefined };
  const galleryMatch = route.match(/^gallery\/(\d+)$/);
  if (galleryMatch) return { name: "gallery", galleryId: Number(galleryMatch[1]), remote: "nhentai", returnTo: query.get("return_to") || undefined };
  const governanceMatch = route.match(/^governance\/(\d+)$/);
  if (governanceMatch) return { name: "governance", workId: Number(governanceMatch[1]) };
  const exportMatch = hash.match(/^export\/(\d+)$/);
  if (exportMatch) return { name: "export", workId: Number(exportMatch[1]) };
  if (!route || route === "workbench") return { name: "workbench" };
  if (route === "library") return { name: "library" };
  if (route === "scrape") return { name: "governance", view: "scrape" };
  if (route === "governance") return { name: "governance", view: query.get("view") === "scrape" ? "scrape" : undefined };
  if (route === "dictionary") return { name: "dictionary" };
  if (route === "tasks") return { name: "tasks" };
  if (route === "export") return { name: "export" };
  if (route === "files") return { name: "files" };
  if (route === "history") return { name: "history" };
  if (route === "settings") return { name: "settings" };
  if (route === "discover") {
    const source: RemoteSource | undefined = query.get("source") === "ehentai" ? "ehentai" : query.get("source") === "nhentai" ? "nhentai" : undefined;
    const tagId = Number(query.get("tag_id"));
    if (Number.isFinite(tagId) && tagId > 0) {
      return {
        name: "discover",
        source,
        tag: {
          id: tagId,
          type: query.get("tag_type") || undefined,
          namespace: query.get("tag_ns") || undefined,
          name: query.get("tag_name") || undefined,
          slug: query.get("tag_slug") || undefined,
          display: query.get("tag_display") || undefined,
          excluded: query.get("tag_excluded") === "true",
        },
      };
    }
    return { name: "discover", source };
  }
  return { name: "discover" };
}

export function navigate(page: Page) {
  window.location.hash = pageHref(page).slice(1);
}

export function goBack() {
  window.history.back();
}

export function pageHref(page: Page) {
  const hash =
    page.name === "reader"
      ? `reader/${page.workId}`
      : page.name === "readerRemote"
        ? page.remote === "ehentai" && page.token
          ? `reader/ehentai/${page.galleryId}/${page.token}`
          : `reader/remote/${page.galleryId}`
        : page.name === "gallery"
          ? page.remote === "ehentai" && page.token
            ? `gallery/ehentai/${page.galleryId}/${page.token}${page.returnTo ? `?return_to=${encodeURIComponent(page.returnTo)}` : ""}`
            : `gallery/${page.galleryId}${page.returnTo ? `?return_to=${encodeURIComponent(page.returnTo)}` : ""}`
          : page.name === "governance" && page.workId
            ? `governance/${page.workId}`
            : page.name === "governance" && page.view === "scrape"
              ? "governance?view=scrape"
            : page.name === "export" && page.workId
              ? `export/${page.workId}`
            : page.name === "discover" && (page.tag || page.source === "ehentai")
              ? `discover?${discoverPageQuery(page.source, page.tag)}`
            : page.name;
  return `#${hash}`;
}

export function tagSearchHref(tag: {
  id?: number | null;
  type?: string | null;
  namespace?: string | null;
  name?: string | null;
  slug?: string | null;
  display?: string | null;
}, source: RemoteSource = "nhentai") {
  const id = Number(tag.id);
  if (Number.isFinite(id) && id > 0) {
    return `#discover?${discoverPageQuery(source, {
      id,
      type: tag.type || undefined,
      namespace: tag.namespace || undefined,
      name: tag.name || undefined,
      slug: tag.slug || undefined,
      display: tag.display || undefined,
    })}`;
  }
  const query = tag.name || tag.slug || tag.display;
  const params = new URLSearchParams();
  if (source === "ehentai") params.set("source", "ehentai");
  if (query) params.set("q", query);
  return `#discover${params.size ? `?${params.toString()}` : ""}`;
}

export function librarySearchHref(query: string) {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  return `#library${params.size ? `?${params.toString()}` : ""}`;
}

export function libraryTagHref(tag: {
  id?: number | null;
  type?: string | null;
  name?: string | null;
  slug?: string | null;
  display?: string | null;
  key?: string;
}) {
  const params = new URLSearchParams();
  const id = Number(tag.id);
  if (tag.key) params.set("tag_key", tag.key);
  if (Number.isFinite(id) && id > 0) params.set("tag_id", String(id));
  if (tag.type) params.set("tag_type", tag.type);
  if (tag.name) params.set("tag_name", tag.name);
  if (tag.slug) params.set("tag_slug", tag.slug);
  if (tag.display) params.set("tag_display", tag.display);
  if (!params.has("tag_id") && !params.has("tag_key")) {
    const query = tag.name || tag.slug || tag.display;
    return librarySearchHref(query || "");
  }
  return `#library?${params.toString()}`;
}

export function libraryTagKey(tag: { id?: number | null; key?: string; type?: string; name?: string; slug?: string }) {
  return tag.key || (tag.id ? "remote:" + tag.id : "local:" + (tag.type || "tag") + ":" + (tag.slug || tag.name?.trim().toLowerCase() || ""));
}

function discoverPageQuery(source: RemoteSource | undefined, tag?: RemoteTag & { excluded?: boolean }) {
  const query = new URLSearchParams();
  if (source === "ehentai") query.set("source", "ehentai");
  if (tag) {
    query.set("tag_id", String(tag.id));
    if (tag.type) query.set("tag_type", tag.type);
    if (tag.namespace) query.set("tag_ns", tag.namespace);
    if (tag.name) query.set("tag_name", tag.name);
    if (tag.slug) query.set("tag_slug", tag.slug);
    if (tag.display) query.set("tag_display", tag.display);
    if (tag.excluded) query.set("tag_excluded", "true");
  }
  return query.toString();
}
