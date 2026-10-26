import { RefreshCw } from "lucide-react";
import { useId, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useNativeDialog } from "../../lib/useNativeDialog";

export function RemoteReplaceAction({ workId }: { workId: number }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const dismiss = useNativeDialog(ref, () => setOpen(false), open, busy);
  async function replace() {
    setBusy(true); setError("");
    try { await api.replaceWithRemote(workId); setQueued(true); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" onClick={() => setOpen(true)} disabled={queued}><RefreshCw size={16} />{queued ? "替换已入队" : "远端替代"}</button>
    {queued ? <a href="#tasks">查看替换任务</a> : null}
    {open ? <dialog ref={ref} className="folio-modal folio-work-delete-dialog" aria-labelledby={titleId} aria-busy={busy}>
      <header><h2 id={titleId}>用远端替换本地版本</h2></header>
      <p>下载并校验绑定的远端归档后，替换本地文件。保留收藏和作品信息，阅读进度重置。原文件在同一目录保留 24 小时，到期自动删除；可在任务详情查看备份路径和到期时间。</p>
      <p>本地目录须允许写入；多来源作品请先在文件页保留需要替换的来源。</p>
      {error ? <p role="alert" className="folio-work-delete-error">{error}</p> : null}
      <div className="folio-work-delete-actions">
        <button type="button" onClick={() => void replace()} disabled={busy}>{busy ? "正在提交…" : "确认替换"}</button>
        <button type="button" data-dialog-focus onClick={dismiss} disabled={busy}>取消</button>
      </div>
    </dialog> : null}
  </>;
}
