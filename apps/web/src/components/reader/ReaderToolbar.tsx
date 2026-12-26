import { ArrowLeft, Download, Image as ImageIcon, Info, LoaderCircle, Maximize, SlidersHorizontal } from "lucide-react";
import { FadeInOut, Presence } from "../../lib/motion";
import type { ReaderPanel } from "./readerHelpers";
import "./ReaderToolbar.css";

type Props = {
  visible: boolean; title: string; isRemote: boolean; canImport?: boolean;
  importing: boolean; queued: boolean; activePanel: ReaderPanel;
  onBack: () => void; onToggleFullscreen: () => void;
  onOpenPanel: (panel: ReaderPanel) => void; onImport: () => void; onPanelHoverChange: (active: boolean) => void;
};
export function ReaderToolbar(props: Props) {
  function pin(active: boolean, node: HTMLElement) {
    props.onPanelHoverChange(active || Boolean(node.querySelector(":focus-visible")));
  }
  return <Presence>{props.visible ? <FadeInOut y={-12} className="reader-chrome reader-toolbar" role="toolbar" aria-label="阅读控制栏"
    onMouseEnter={event => pin(true, event.currentTarget)} onMouseLeave={event => pin(false, event.currentTarget)}
    onFocusCapture={event => pin(true, event.currentTarget)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) props.onPanelHoverChange(false); }}>
    <div className="reader-toolbar-identity">
      <button className="reader-back-button" type="button" onClick={props.onBack} aria-label={props.isRemote ? "返回发现" : "返回我的库"}><ArrowLeft size={20} /><span>返回</span></button>
      <span className="reader-title"><strong title={props.title}>{props.title}</strong></span>
    </div>
    <div className="reader-toolbar-controls">
      <div className="reader-control-group" aria-label="辅助控制">
        <button type="button" className={props.activePanel === "thumbnails" ? "is-active" : ""} aria-pressed={props.activePanel === "thumbnails"} onClick={() => props.onOpenPanel("thumbnails")} aria-label="页面索引" title="页面索引"><ImageIcon size={18} /><span>索引</span></button>
        <button type="button" className={props.activePanel === "info" ? "is-active" : ""} aria-pressed={props.activePanel === "info"} onClick={() => props.onOpenPanel("info")} aria-label="作品信息" title="作品信息"><Info size={18} /><span>信息</span></button>
        <button type="button" className={props.activePanel === "settings" ? "is-active" : ""} aria-pressed={props.activePanel === "settings"} onClick={() => props.onOpenPanel("settings")} aria-label="阅读设置" title="阅读设置"><SlidersHorizontal size={18} /><span>设置</span></button>
        <button type="button" onClick={props.onToggleFullscreen} aria-label="全屏" title="全屏"><Maximize size={18} /><span>全屏</span></button>
      </div>
      {props.isRemote && (props.canImport ?? true) ? <button className="reader-import-button" type="button" onClick={props.onImport} disabled={props.importing || props.queued} aria-label={props.queued ? "已加入队列" : "加入队列"} aria-busy={props.importing}>
        {props.importing ? <LoaderCircle className="reader-loading-icon" size={17} /> : <Download size={17} />}<span>{props.queued ? "已加入" : props.importing ? "正在加入" : "加入队列"}</span>
      </button> : null}
    </div>
  </FadeInOut> : null}</Presence>;
}
