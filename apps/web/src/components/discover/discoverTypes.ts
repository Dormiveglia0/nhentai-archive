import type { GallerySummary, RemoteSource, RemoteTag } from "../../lib/api";

export type DiscoverSurface = "feed" | "upload" | "scan";

export type TagFilter = RemoteTag & {
  display?: string;
  excluded?: boolean;
};

export type DiscoverPagePayload = {
  remote?: RemoteSource;
  result: GallerySummary[];
  total: number | null;
  total_approx?: boolean;
  num_pages: number;
  per_page: number;
  next_cursor?: string | null;
  prev_cursor?: string | null;
  reason?: string;
  query?: string;
  source?: string;
};
