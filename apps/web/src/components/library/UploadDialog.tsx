import { Check, ImageOff, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type MediaLibrary, type MetadataFieldDiff } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { useNativeDialog } from "../../lib/useNativeDialog";
import { FolioSelect, FolioToggleRow } from "../folio/ui/FolioPrimitives";
import { MetadataScrapePanel } from "./MetadataScrapePanel";
import { MetadataCard } from "../governance/MetadataEditor";
import { buildInitialEdits, normalize, type FieldEdit } from "../governance/governanceHelpers";
import "../governance/GovernanceEditor.css";
import "../settings/StorageSection.css";
import "./UploadDialog.css";

type Imported = Awaited<ReturnType<typeof api.uploadArchive>>;

export function UploadDialog({ blurCovers, onClose, onImported }: { blurCovers: boolean; onClose: () => void; onImported: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [libraries, setLibraries] = useState<MediaLibrary[]>([]);
  const [libraryId, setLibraryId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [autoScrape, setAutoScrape] = useState(true);
  const [bind, setBind] = useState(true);
  const [working, setWorking] = useState(false);
  const [scrapeBusy, setScrapeBusy] = useState(false);
  const busy = working || scrapeBusy;
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [imported, setImported] = useState<Imported | null>(null);
  const [tab, setTab] = useState("remote");
  const [fields, setFields] = useState<MetadataFieldDiff[]>([]);
  const [edits, setEdits] = useState<Record<string, FieldEdit>>({});
  const [coverFailed, setCoverFailed] = useState(false);
  const dismiss = useNativeDialog(dialog, onClose, true, busy);

  useEffect(() => {
    let active = true;
    void api.mediaLibraries().then(result => {
      if (!active) return;
      const writable = result.result.filter(row => row.enabled && !row.read_only && row.health !== "offline");
      setLibraries(writable);
      setLibraryId(String(writable.find(row => row.id === result.default_download_library_id)?.id ?? writable[0]?.id ?? ""));
      if (!writable.length) setError("请先在文件 → 媒体库中启用一个可存入文件的目录。");
    }).catch(exc => { if (active) setError(String(exc.message || exc)); });
    return () => { active = false; };
  }, []);

  async function upload() {
    if (!file || !libraryId) return;
    setWorking(true); setError(""); setUploadedBytes(0);
    try {
      const result = await api.uploadArchive(file, libraryId, loaded => setUploadedBytes(loaded));
      setImported(result); setTab(autoScrape ? "remote" : "manual");
      onImported();
      await loadMetadata(result.work_id);
    } catch (exc) { setError(exc instanceof Error ? exc.message : String(exc)); }
    finally { setWorking(false); }
  }

  async function loadMetadata(workId: number) {
    const result = await api.workGovernance(workId);
    setFields(result.metadata.fields); setEdits(buildInitialEdits(result.metadata.fields));
  }

  async function applied() {
    onImported();
    if (!imported) return;
    setWorking(true);
    try {
      await loadMetadata(imported.work_id);
    } catch (exc) { setError(exc instanceof Error ? exc.message : String(exc)); }
    finally { setWorking(false); }
  }

  async function save() {
    if (!imported) return;
    setWorking(true); setError(""); setNotice("");
    try {
      const changed = fields.filter(field => normalize(edits[field.field]?.value) !== normalize(field.working_value) || edits[field.field]?.source !== field.working_source);
      const result = await api.applyWorkGovernance(imported.work_id, { metadata: changed.map(field => ({ field: field.field, ...edits[field.field] })) });
      setFields(result.governance.metadata.fields); setEdits(buildInitialEdits(result.governance.metadata.fields));
      setNotice("元数据已保存"); onImported();
    } catch (exc) { setError(exc instanceof Error ? exc.message : String(exc)); }
    finally { setWorking(false); }
  }

  return createPortal(<dialog ref={dialog} className="folio-media-editor folio-upload" aria-label="上传作品" aria-busy={busy}>
    <header><h2>{imported ? "整理作品" : "上传作品"}</h2><button className="folio-media-icon-button" type="button" aria-label="关闭上传" disabled={busy} onClick={dismiss}><X size={19} /></button></header>
    <div className="folio-upload-body">
      {!imported ? <fieldset disabled={busy}>
        <label className="folio-upload-file"><Upload size={24} /><strong>选择 ZIP 或 CBZ</strong><span>ZIP 会自动保存为 CBZ · 最大 2 GB</span>
          <input type="file" accept=".zip,.cbz" data-dialog-focus aria-label="选择归档文件" onChange={event => { setFile(event.target.files?.[0] ?? null); setError(""); }} />
          <span className="folio-upload-picker" aria-hidden="true"><span>选择文件</span><span title={file?.name}>{file?.name ?? '未选择文件'}</span></span>
        </label>
        <FolioSelect label="存入媒体库" value={libraryId} onChange={setLibraryId} options={libraries.length ? libraries.map(row => ({ value: String(row.id), label: row.name })) : [{ value: "", label: "暂无可用媒体库" }]} />
        <div className="folio-toggle-list">
          <FolioToggleRow label="自动刮削" copy="上传后搜索匹配作品，确认后应用元数据。" checked={autoScrape} onChange={setAutoScrape} />
          <FolioToggleRow label="绑定远端作品" copy="确认匹配时建立关联；关闭时只应用元数据。" checked={bind} onChange={setBind} />
        </div>
      </fieldset> : <>
        <div className="folio-upload-imported">
          <div className="folio-upload-cover">{coverFailed ? <><ImageOff size={22} /><button type="button" onClick={() => setCoverFailed(false)}>重试封面</button></> : <img src={`/api/works/${imported.work_id}/cover?w=384`} alt="上传作品封面" className={blurCovers ? "folio-media-blurred" : undefined} onError={() => setCoverFailed(true)} />}</div>
          <div><p className="folio-upload-success"><Check size={17} /><span>已导入 {imported.filename}<small>{imported.page_count} 页 · 关闭窗口后仍保留在我的库</small></span></p><p>确认远端匹配，或继续完善本地元数据。</p></div>
        </div>
        {imported.warnings.map((warning, index) => <p key={index}>{warning}</p>)}
        <div className="folio-upload-tabs" role="group" aria-label="元数据填写方式">
          <button type="button" disabled={busy} aria-pressed={tab === "remote"} onClick={() => { setTab("remote"); setNotice(""); }}>远端匹配</button>
          <button type="button" disabled={busy} aria-pressed={tab === "manual"} onClick={() => { setTab("manual"); setNotice(""); }}>手动填写</button>
        </div>
        <div hidden={tab !== "remote"}>
          <fieldset disabled={busy}><FolioToggleRow label="绑定远端作品" copy="匹配不满意时，可更换关键词或输入作品 ID。" checked={bind} onChange={setBind} /></fieldset>
          <fieldset disabled={working}><MetadataScrapePanel embedded workId={imported.work_id} title={imported.title} blurCovers={blurCovers} bind={bind} autoSearch={autoScrape} onBusyChange={setScrapeBusy} onApplied={() => void applied()} onClose={dismiss} /></fieldset>
        </div>
        {tab === "manual" ? <form id="upload-metadata" onSubmit={event => { event.preventDefault(); void save(); }}>
          <fieldset disabled={busy}>
            <div className="folio-upload-field-heading"><h3>自定义元数据</h3><span>与整理页同步 · {fields.length} 项字段</span></div>
            {fields.length ? <div className="folio-governance-field-grid">{fields.map(field => <div className="folio-governance-field-cell" key={field.field}><MetadataCard field={field} edit={edits[field.field]} onChange={edit => setEdits(current => ({ ...current, [field.field]: edit }))} /></div>)}</div> : <button type="button" className="folio-line-button" disabled={busy} onClick={() => void loadMetadata(imported.work_id).catch(exc => setError(String(exc.message || exc)))}>{working ? "正在读取元数据…" : "重新读取元数据"}</button>}
          </fieldset>
        </form> : null}
      </>}
      {!imported && working && file ? <div className="folio-upload-progress" role="status" aria-live="polite">
        <div><strong>{uploadedBytes >= file.size ? "上传完成，正在校验并导入…" : "正在上传"}</strong><span>{Math.min(100, Math.round(uploadedBytes / (file.size || 1) * 100))}%</span></div>
        <progress aria-label="文件上传进度" value={uploadedBytes} max={file.size || 1} />
        <small>{formatBytes(uploadedBytes)} / {formatBytes(file.size)}</small>
      </div> : null}
      {error ? <p className="folio-media-error" role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </div>
    <footer>
      <button type="button" className="folio-line-button" disabled={busy} onClick={dismiss}>{imported ? "完成" : "取消"}</button>
      {!imported ? <button type="button" className="folio-line-button is-primary" disabled={busy || !file || !libraryId} onClick={() => void upload()}><Upload size={15} />{busy ? "上传中…" : "上传"}</button> : tab === "manual" ? <button type="submit" form="upload-metadata" className="folio-line-button is-primary" disabled={busy || !fields.length}>{busy ? "保存中…" : "保存元数据"}</button> : null}
    </footer>
  </dialog>, document.querySelector(".folio") ?? document.body);
}
