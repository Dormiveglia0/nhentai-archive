import { useCallback, useEffect, useRef, useState } from "react";

import { api, type GalleryDetail, type RemoteSource } from "../../../lib/api";
import { galleryTitle } from "./galleryDetailModel";

export function useGalleryDetail(
  galleryId: number,
  initialDetail?: GalleryDetail,
  remote: RemoteSource = "nhentai",
  token?: string,
) {
  const [detail, setDetail] = useState<GalleryDetail | null>(initialDetail ?? null);
  const [loading, setLoading] = useState(!initialDetail);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [queued, setQueued] = useState(false);
  const [revision, setRevision] = useState(0);
  const detailRequest = useRef(0);
  const importRequest = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      detailRequest.current += 1;
      importRequest.current += 1;
    };
  }, []);

  useEffect(() => {
    const request = ++detailRequest.current;
    const matchesInitial =
      revision === 0 &&
      initialDetail?.gallery_id === galleryId &&
      (initialDetail.remote ?? "nhentai") === remote &&
      (remote !== "ehentai" || initialDetail.remote_token === token);
    if (matchesInitial) {
      setDetail(initialDetail!); setLoading(false); setError(null); setNotice(null); setQueued(false);
      return;
    }
    setDetail(null);
    setLoading(true);
    setError(null);
    setNotice(null);
    setQueued(false);
    if (remote === "ehentai" && !token) {
      setError("缺少 E-Hentai 作品访问凭证（token），无法读取详情。");
      setLoading(false);
      return;
    }
    const fetcher = remote === "ehentai" && token
      ? api.ehentaiGallery(galleryId, token)
      : api.gallery(galleryId);
    fetcher
      .then((payload) => {
        if (request === detailRequest.current) setDetail(payload);
      })
      .catch((reason: Error) => {
        if (request === detailRequest.current) setError(reason.message);
      })
      .finally(() => {
        if (request === detailRequest.current) setLoading(false);
      });
    return () => { detailRequest.current += 1; };
  }, [galleryId, remote, token, revision, initialDetail]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const enqueue = useCallback(async () => {
    if (!detail || importing || queued) return;
    if (detail.remote === "ehentai" && !detail.remote_token) return;
    const request = ++importRequest.current;
    setImporting(true);
    setError(null);
    try {
      if (detail.remote === "ehentai" && detail.remote_token) {
        const job = await api.importEhentaiGallery(detail.gallery_id, detail.remote_token);
        if (!mounted.current || request !== importRequest.current) return;
        setQueued(true);
        setNotice(`已创建 E-Hentai 下载任务 #${job.id}，完成后将自动打包迁移至默认媒体库并清理临时文件。`);
      } else {
        await api.importGallery(detail.gallery_id);
        if (!mounted.current || request !== importRequest.current) return;
        setQueued(true);
        setNotice("已加入导入队列。");
      }
    } catch (reason) {
      if (mounted.current && request === importRequest.current) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (mounted.current && request === importRequest.current) setImporting(false);
    }
  }, [detail, importing, queued]);

  return {
    detail,
    title: detail ? galleryTitle(detail) : "",
    loading,
    error,
    notice,
    importing,
    queued,
    enqueue,
    notify: setNotice,
    reload: () => setRevision((value) => value + 1),
  };
}
