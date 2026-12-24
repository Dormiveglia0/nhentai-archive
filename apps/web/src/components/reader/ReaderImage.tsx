import { type CSSProperties, forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import "./ReaderPanels.css";

type ReaderImageProps = {
  src: string; alternateSrc?: string; alt: string; className?: string; style?: CSSProperties;
  width?: number; height?: number; loading?: "lazy" | "eager"; deferUntilVisible?: boolean;
  pageIndex?: number; onRetry: () => Promise<boolean>;
};

type Status = "loading" | "slow" | "error" | "ready";

// A fresh URL detaches a stalled request; only this page receives the retry parameter.
function imageAttempt(src: string, attempt: number) {
  if (!src || !attempt || !src.startsWith("/api/")) return src;
  return `${src}${src.includes("?") ? "&" : "?"}reader_retry=${attempt}`;
}

export const ReaderImage = forwardRef<HTMLElement, ReaderImageProps>(function ReaderImage(
  { src, alternateSrc, alt, className, style, width, height, loading, deferUntilVisible, pageIndex, onRetry }, ref
) {
  const [displayedSrc, setDisplayedSrc] = useState(src);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [retrying, setRetrying] = useState(false);
  const [active, setActive] = useState(loading !== "lazy");
  const imageNode = useRef<HTMLImageElement | null>(null);
  const winner = useRef("");
  const primaryFailed = useRef(false);
  const alternateFailed = useRef(false);
  const lastAttempt = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useLayoutEffect(() => {
    const retained = alternateSrc && winner.current === alternateSrc && lastAttempt.current === attempt;
    lastAttempt.current = attempt;
    if (retained) return;
    winner.current = ""; primaryFailed.current = false; alternateFailed.current = false;
    setDisplayedSrc(imageAttempt(src, attempt)); setStatus("loading");
  }, [src, attempt]);

  useEffect(() => {
    const node = imageNode.current;
    if (loading !== "lazy") { setActive(true); return; }
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setActive(true); observer.disconnect(); }
    }, { rootMargin: "300px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, src]);

  useEffect(() => {
    if (!active || !alternateSrc || winner.current || !src) return;
    let alive = true;
    const next = new Image();
    next.onload = () => { void next.decode().then(() => {
      if (alive && !winner.current) {
        winner.current = alternateSrc;
        setDisplayedSrc(imageAttempt(alternateSrc, attempt)); setStatus("ready");
      }
    }).catch(() => { if (alive) { alternateFailed.current = true; if (primaryFailed.current) setStatus("error"); } }); };
    next.onerror = () => { if (alive) { alternateFailed.current = true; if (primaryFailed.current) setStatus("error"); } };
    next.src = imageAttempt(alternateSrc, attempt);
    return () => { alive = false; next.onload = null; next.onerror = null; next.src = ""; };
  }, [active, alternateSrc, src, attempt]);

  useEffect(() => {
    if (!active || status !== "loading") return;
    const timer = window.setTimeout(() => setStatus(previous => previous === "loading" ? "slow" : previous), 12_000);
    return () => window.clearTimeout(timer);
  }, [active, status, src, attempt]);

  useLayoutEffect(() => {
    // Cached loads can finish before an effect; never hide an already decoded image.
    const node = imageNode.current;
    if (node?.complete && node.naturalWidth && node.getAttribute("src") === displayedSrc) {
      winner.current ||= displayedSrc === imageAttempt(src, attempt) ? src : alternateSrc || displayedSrc;
      setStatus("ready");
    }
  }, [displayedSrc, attempt]);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try { if (await onRetry() && mounted.current) setAttempt(value => value + 1); }
    finally { if (mounted.current) setRetrying(false); }
  }

  const pending = status !== "ready";
  const reserved = { ...(pending ? { aspectRatio: `${width || 867} / ${height || 1226}` } : {}),
    "--reader-page-ratio": (width || 867) / (height || 1226),
    "--reader-page-width": `${width || 867}px`, "--reader-page-height": `${height || 1226}px`, ...style } as CSSProperties;
  const effectiveSrc = deferUntilVisible && !active ? undefined : displayedSrc || undefined;
  return <div className="reader-image-frame">
    <img key={attempt} ref={node => {
      imageNode.current = node;
      if (typeof ref === "function") ref(node); else if (ref) ref.current = node;
    }} className={`${className || ""}${pending ? status === "error" ? " reader-img-error" : " reader-image-loading" : ""}`} style={reserved}
      src={effectiveSrc} alt={alt} loading={loading} width={width} height={height}
      onLoad={event => {
        const node = event.currentTarget;
        void node.decode().then(() => {
          if (node !== imageNode.current || node.getAttribute("src") !== displayedSrc) return;
          winner.current ||= displayedSrc === imageAttempt(src, attempt) ? src : alternateSrc || displayedSrc;
          setStatus("ready");
        }).catch(() => { if (node === imageNode.current && node.getAttribute("src") === displayedSrc) setStatus("error"); });
      }}
      decoding="async" draggable={false} data-page-index={pageIndex} onError={event => {
        if (event.currentTarget.getAttribute("src") !== displayedSrc) return;
        primaryFailed.current = true;
        if (!alternateSrc || alternateFailed.current || winner.current) setStatus("error");
      }} />
    {pending ? <div className="reader-image-status" role="status" aria-live={active ? "polite" : "off"}><div className="reader-image-status-card">
      {status !== "error" ? <span className="reader-page-loader" aria-hidden="true"><i /><i /><i /></span> : <RotateCw size={23} />}
      <strong>{pageIndex ? `第 ${pageIndex} 页` : alt}</strong>
      <span>{status === "error" ? "图片加载失败" : status === "slow" ? "加载较慢，可重试本页" : "正在加载图片…"}</span>
      {status === "error" || status === "slow" ? <button type="button" disabled={retrying} onClick={event => { event.stopPropagation(); void retry(); }}><RotateCw size={15} />{retrying ? "正在重试…" : "重试本页"}</button> : null}
    </div></div> : null}
  </div>;
});
