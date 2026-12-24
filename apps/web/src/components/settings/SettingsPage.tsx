import { confirmAction } from "../folio/ui/confirmAction";
import { AlertTriangle, Check, LoaderCircle, RefreshCw, Save, Search } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { SlidingIndicator, transitionTabs } from "../../lib/motion";
import { SETTINGS_SECTIONS, type SettingsSection } from "../folio/config";
import { ConnectionSection } from "./ConnectionSection";
import { DataSection } from "./DataSection";
import { ExportDefaultsSection } from "./ExportDefaultsSection";
import { PreferencesSection } from "./PreferencesSection";
import { StorageSection } from "./StorageSection";
import { TranslationSection } from "./TranslationSection";
import { SmtpSection } from "./SmtpSection";
import { useSettingsState } from "./useSettingsState";
import "./SettingsPage.css";

const searchTerms: Record<SettingsSection, string> = {
  connection: "API Key 连接验证 远端缓存 配额 超时 User-Agent E-Hentai ExHentai Cookie 代理 proxy ipb_member_id ipb_pass_hash igneous",
  translation: "DeepL 机翻 词典 翻译建议",
  privacy: "隐私 模糊 封面 密码 漫画 翻页 主题 暗色 亮色",
  export: "压缩 导出 文件名",
  data: "阅读时长 阅读图谱 作品排行 馆藏维护 历史",
  storage: "磁盘 目录 阅读缓存 空间 媒体库",
  notifications: "邮箱 SMTP 服务器 发件 收件 测试邮件",
};

export function SettingsPage({
  blurCovers,
  onBlurCoversChange,
}: {
  blurCovers: boolean;
  onBlurCoversChange: (value: boolean) => void;
}) {
  const vm = useSettingsState(onBlurCoversChange);
  const [query, setQuery] = useState("");
  const [footerRaised, setFooterRaised] = useState(false);
  const matching = SETTINGS_SECTIONS.filter(item =>
    [item.label, item.description, searchTerms[item.id]].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const currentIndex = Math.max(0, SETTINGS_SECTIONS.findIndex(section => section.id === vm.section));
  const current = SETTINGS_SECTIONS[currentIndex]!;
  const sectionNumber = String(currentIndex + 1).padStart(2, "0");
  const formRef = useRef<HTMLFormElement>(null);
  const sentinelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const nav = formRef.current?.querySelector<HTMLElement>(".folio-settings-nav");
    const active = nav?.querySelector<HTMLElement>("[aria-current='page']");
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const left = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    nav.scrollTo({ left: Math.max(0, left), behavior: "auto" });
  }, [vm.section]);

  const showActions = vm.dirty || !["data", "storage", "notifications"].includes(vm.section);

  useEffect(() => {
    if (!showActions) {
      setFooterRaised(false);
      return;
    }
    const sentinel = sentinelRef.current;
    const scrollRoot = formRef.current?.closest<HTMLElement>(".folio-scroll") ?? null;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setFooterRaised(!entry?.isIntersecting);
      },
      { root: scrollRoot, threshold: 0, rootMargin: "0px 0px -4px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [showActions, vm.section]);

  function selectSection(section: SettingsSection) {
    setQuery("");
    transitionTabs(SETTINGS_SECTIONS.map(item => item.id), vm.section, section, target => {
      vm.setSection(target);
      window.history.replaceState(null, "", "#settings?section=" + target);
    }, "settings");
    const form = formRef.current;
    const scroll = form?.closest<HTMLElement>(".folio-scroll");
    if (!form || !scroll) return;
    const top = scroll.scrollTop + form.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    if (scroll.scrollTop > top) scroll.scrollTo({ top, behavior: "auto" });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (vm.dirty && !vm.loading) void vm.save();
  }

  async function reload() {
    if (vm.dirty && !await confirmAction("重新读取会放弃尚未保存的设置，确定继续吗？", "放弃修改")) return;
    void vm.load();
  }

  const statusText = vm.opState === "saving"
    ? "正在保存设置…"
    : vm.opState === "verifying"
      ? "正在验证连接…"
      : vm.opState === "clearing"
        ? "正在清理配置…"
        : vm.opState === "loading"
          ? "正在读取配置…"
          : vm.dirty
            ? "有未保存的修改"
            : vm.settings
              ? "配置已同步"
              : "等待配置";

  return (
    <form ref={formRef} className={`folio-page-body folio-settings-body folio-settings-page${showActions ? "" : " is-readonly"}`} onSubmit={onSubmit}>
      <div className="settings-finder">
        <div className="settings-finder-heading">
          <div className="settings-finder-title-row">
            <span className="settings-section-kicker" aria-hidden="true">{sectionNumber}</span>
            <h2>{current.label}</h2>
          </div>
          <span className="settings-finder-desc">{current.description}</span>
        </div>
        <label>
          <Search size={16} />
          <input type="search" placeholder="查找设置（如 E-Hentai、Cookie、代理）" aria-label="查找设置" value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") setQuery("");
              if (event.key === "Enter") {
                event.preventDefault();
                if (query.trim() && matching.length) selectSection(matching[0].id);
              }
            }} />
        </label>
      </div>
      <nav className="folio-settings-nav" aria-label="设置章节">
        {!matching.length && <p role="status">未找到相关设置</p>}
        {matching.map((item) => {
          const Icon = item.icon;
          const active = vm.section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={active ? "is-active" : ""}
              aria-current={active ? "page" : undefined}
              onClick={() => selectSection(item.id)}
            >
              {active ? (
                <SlidingIndicator className="folio-settings-nav-active" layoutId="formal-settings-nav-active" />
              ) : null}
              <Icon size={16} />
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </button>
          );
        })}
      </nav>

      <section className="folio-settings-stage" aria-label={current.label}>
        {vm.section === "connection" ? <ConnectionSection vm={vm} /> : null}
        {vm.section === "translation" ? <TranslationSection vm={vm} /> : null}
        {vm.section === "privacy" ? <PreferencesSection vm={vm} /> : null}
        {vm.section === "export" ? <ExportDefaultsSection vm={vm} /> : null}
        {vm.section === "data" ? <DataSection blurCovers={blurCovers} /> : null}
        {vm.section === "storage" ? <StorageSection vm={vm} /> : null}
        {vm.section === "notifications" ? <SmtpSection /> : null}
      </section>

      <span ref={sentinelRef} className="folio-settings-sentinel" aria-hidden="true" />

      {showActions ? (
        <footer className="folio-settings-actions" data-raised={footerRaised ? "true" : "false"}>
          <AnimatePresence mode="popLayout">
            {vm.error ? (
              <m.div
                key={`error-${vm.error}`}
                className="folio-settings-feedback is-error"
                role="alert"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
              >
                <AlertTriangle size={15} />
                <span>{vm.error}</span>
              </m.div>
            ) : null}
            {vm.message ? (
              <m.div
                key={`message-${vm.message}`}
                className="folio-settings-feedback"
                role="status"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
              >
                <i />
                <span>{vm.message}</span>
              </m.div>
            ) : null}
          </AnimatePresence>
          <div className="folio-settings-actions-inner">
            <div className="folio-settings-action-state" role="status" aria-live="polite">
              {vm.loading ? (
                <LoaderCircle size={15} className="folio-settings-state-icon spin" />
              ) : vm.dirty ? (
                <span className="folio-settings-state-dot is-dirty" aria-hidden="true" />
              ) : (
                <Check size={15} className="folio-settings-state-icon is-synced" />
              )}
              <strong>{statusText}</strong>
            </div>
            <div className="folio-settings-action-buttons">
              <button className="folio-settings-action" type="button" onClick={reload} disabled={vm.loading}>
                <RefreshCw size={15} className={vm.opState === "loading" ? "spin" : undefined} />
                重新读取
              </button>
              <button className="folio-settings-action is-primary" type="submit" disabled={vm.loading || !vm.dirty || !vm.settings}>
                {vm.opState === "saving" ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
                {vm.opState === "saving" ? "保存中…" : "保存设置"}
              </button>
            </div>
          </div>
        </footer>
      ) : null}
    </form>
  );
}
