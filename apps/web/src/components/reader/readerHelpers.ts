export type Mode = "single" | "webtoon";
export type Direction = "ltr" | "rtl";
export type Fit = "width" | "height" | "original";
export type ReaderPanel = "none" | "thumbnails" | "info" | "settings" | "jump";
export type ReaderWidth = "narrow" | "medium" | "wide" | "full";
export type ReaderGap = 0 | 12 | 24;

export type ReaderPageItem = {
  key: string;
  pageIndex: number;
  src: string;
  alternateSrc?: string;
  width?: number;
  height?: number;
  /** 缩略图地址(本地有专用缩略图端点);缺省时回退到 src。 */
  thumbSrc?: string;
  /** 进入视口附近前暂不触发真实图片请求（用于 E-Hentai 懒解析防配额雪崩）。 */
  deferUntilVisible?: boolean;
};

export type ReaderPrefs = {
  mode: Mode;
  direction: Direction;
  fit: Fit;
  width: ReaderWidth;
  gap: ReaderGap;
  spread: boolean;
};

export const DEFAULT_PREFS: ReaderPrefs = { mode: "single", direction: "rtl", fit: "height", width: "full", gap: 12, spread: false };
export const READER_WIDTHS: Record<ReaderWidth, string> = { narrow: "640px", medium: "860px", wide: "1180px", full: "100vw" };
export const PREFS_KEY = "nh.reader.prefs";
export const CHROME_IDLE_MS = 2500;
export const PERSIST_DEBOUNCE_MS = 600;
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;
export const ZOOM_STEP = 0.25;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

export function parsePrefs(raw: string | null): ReaderPrefs {
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      mode: parsed.mode === "webtoon" ? "webtoon" : "single",
      direction: parsed.direction === "ltr" ? "ltr" : "rtl",
      fit:
        parsed.fit === "width" || parsed.fit === "original" || parsed.fit === "height"
          ? parsed.fit
          : DEFAULT_PREFS.fit,
      width: parsed.width === "narrow" || parsed.width === "medium" || parsed.width === "wide" ? parsed.width : "full",
      gap: parsed.gap === 0 || parsed.gap === 24 ? parsed.gap : 12,
      spread: parsed.spread === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function serializePrefs(prefs: ReaderPrefs): string {
  return JSON.stringify(prefs);
}

/** 水平方向键 → 翻页增量（+1 下一页 / -1 上一页 / 0 非翻页键）。rtl 下左键为下一页。 */
export function arrowDelta(key: string, direction: Direction): number {
  if (key === "ArrowLeft") return direction === "rtl" ? 1 : -1;
  if (key === "ArrowRight") return direction === "rtl" ? -1 : 1;
  return 0;
}

/** 点击区 → 翻页增量。rtl 下左侧点击区为下一页。 */
export function clickZoneDelta(zone: "left" | "right", direction: Direction): number {
  if (zone === "left") return direction === "rtl" ? 1 : -1;
  return direction === "rtl" ? -1 : 1;
}
