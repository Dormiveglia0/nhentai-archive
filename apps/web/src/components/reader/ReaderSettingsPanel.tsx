import { Minus, Plus, RotateCcw } from "lucide-react";

import { SlidingIndicator } from "../../lib/motion";
import { DEFAULT_PREFS, ZOOM_MAX, ZOOM_MIN, type ReaderPrefs } from "./readerHelpers";

type Props = {
  prefs: ReaderPrefs;
  zoom: number;
  canSpread: boolean;
  onChange: (patch: Partial<ReaderPrefs>) => void;
  onZoom: (delta: number) => void;
  onResetZoom: () => void;
};

export function ReaderSettingsPanel({ prefs, zoom, canSpread, onChange, onZoom, onResetZoom }: Props) {
  return <>
    <div className="reader-settings-body">
      <section className="reader-option-row">
        <span>阅读模式</span>
        <div className="reader-mode-choice reader-setting-choice" role="group" aria-label="阅读模式">
          {([["single", "单页"], ["webtoon", "连续"]] as const).map(([mode, label]) => <button key={mode} className="folio-slide-choice" type="button" aria-pressed={prefs.mode === mode} onClick={() => onChange({ mode })}>
            {prefs.mode === mode ? <SlidingIndicator layoutId="reader-mode-choice" /> : null}{label}
          </button>)}
        </div>
      </section>
      <section className="reader-option-row">
        <span>页面适配</span>
        <div className="reader-setting-choice" role="group" aria-label="页面适配">
          {([["height", "适高"], ["width", "适宽"], ["original", "原图"]] as const).map(([fit, label]) => <button key={fit} type="button" aria-pressed={prefs.fit === fit} onClick={() => onChange({ fit })}>{label}</button>)}
        </div>
      </section>
      <section className="reader-option-row">
        <span>显示宽度 {prefs.fit === "original" ? <small>原图保留实际尺寸</small> : null}</span>
        <div className="reader-setting-choice" role="group" aria-label="显示宽度">
          {([["narrow", "窄"], ["medium", "中"], ["wide", "宽"], ["full", "全宽"]] as const).map(([width, label]) => <button key={width} type="button" disabled={prefs.fit === "original"} aria-pressed={prefs.width === width} onClick={() => onChange({ width })}>{label}</button>)}
        </div>
      </section>
      <section className="reader-option-row">
        <span>阅读方向</span>
        <div className="reader-setting-choice" role="group" aria-label="阅读方向">
          {([["rtl", "右 → 左"], ["ltr", "左 → 右"]] as const).map(([direction, label]) => <button key={direction} type="button" disabled={prefs.mode !== "single"} aria-pressed={prefs.direction === direction} onClick={() => onChange({ direction })}>{label}</button>)}
        </div>
      </section>
      <section className="reader-option-row">
        <span>图片间距</span>
        <div className="reader-setting-choice" role="group" aria-label="图片间距">
          {([[0, "无"], [12, "小"], [24, "大"]] as const).map(([gap, label]) => <button key={gap} type="button" aria-pressed={prefs.gap === gap} onClick={() => onChange({ gap })}>{label}</button>)}
        </div>
      </section>
      <section className="reader-option-row">
        <span>双页显示 <small>{canSpread ? "桌面" : "仅桌面单页"}</small></span>
        <div className="reader-setting-choice" role="group" aria-label="双页显示">
          <button type="button" disabled={!canSpread} aria-pressed={!prefs.spread} onClick={() => onChange({ spread: false })}>关闭</button>
          <button type="button" disabled={!canSpread} aria-pressed={prefs.spread} onClick={() => onChange({ spread: true })}>开启</button>
        </div>
      </section>
      <section className="reader-option-row">
        <span>缩放</span>
        <div className="reader-zoom-group" role="group" aria-label="缩放">
          <button type="button" disabled={prefs.mode !== "single" || zoom <= ZOOM_MIN} onClick={() => onZoom(-1)} aria-label="缩小"><Minus size={16} /></button>
          <button type="button" disabled={prefs.mode !== "single"} onClick={onResetZoom} aria-label="重置缩放">{Math.round(zoom * 100)}%</button>
          <button type="button" disabled={prefs.mode !== "single" || zoom >= ZOOM_MAX} onClick={() => onZoom(1)} aria-label="放大"><Plus size={16} /></button>
        </div>
      </section>
    </div>
    <footer className="reader-settings-footer">
      <span>模式与布局自动保存</span>
      <button type="button" onClick={() => { onChange(DEFAULT_PREFS); onResetZoom(); }}><RotateCcw size={14} />恢复默认</button>
    </footer>
  </>;
}
