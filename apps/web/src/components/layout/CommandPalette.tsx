import {
  ArrowRight,
  Clock,
  Compass,
  Eye,
  EyeOff,
  FileArchive,
  House,
  Languages,
  Library,
  Moon,
  PenLine,
  Search,
  Settings,
  Sparkles,
  Sun,
  Workflow,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { duration, ease, usePrefersReducedMotion } from "../../lib/motion";
import { navigate } from "../../lib/navigation";
import { useColorScheme } from "../../lib/theme";
import "./CommandPalette.css";

type CommandItem = {
  id: string;
  group: "搜索" | "页面" | "快捷操作";
  label: string;
  hint: string;
  keywords: string;
  icon: typeof Search;
  run: (origin?: { x: number; y: number }) => void;
};

type Props = {
  open: boolean;
  onClose: () => void;
  blurCovers?: boolean;
  onToggleBlurCovers?: () => void;
};

export function CommandPalette({ open, onClose, blurCovers, onToggleBlurCovers }: Props) {
  const reduced = usePrefersReducedMotion();
  const { resolved, toggle: toggleTheme } = useColorScheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const previous = document.activeElement;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const trimmed = query.trim();
    const dynamicSearch: CommandItem[] = trimmed
      ? [
          {
            id: "search-library",
            group: "搜索",
            label: `在「我的库」中搜索 “${trimmed}”`,
            hint: "本地作品与标签",
            keywords: trimmed,
            icon: Library,
            run: () => {
              window.location.hash = `#library?q=${encodeURIComponent(trimmed)}`;
            },
          },
          {
            id: "search-discover",
            group: "搜索",
            label: `在「发现」中搜索 “${trimmed}”`,
            hint: "远端画廊检索",
            keywords: trimmed,
            icon: Compass,
            run: () => {
              window.location.hash = `#discover?q=${encodeURIComponent(trimmed)}`;
            },
          },
        ]
      : [];

    const destinations: CommandItem[] = [
      { id: "nav-workbench", group: "页面", label: "首页", hint: "继续阅读与画廊总览", keywords: "home workbench 首页", icon: House, run: () => navigate({ name: "workbench" }) },
      { id: "nav-library", group: "页面", label: "我的库", hint: "浏览、筛选与分组管理", keywords: "library 我的库 书架 收藏", icon: Library, run: () => navigate({ name: "library" }) },
      { id: "nav-discover", group: "页面", label: "发现", hint: "热门作品、远端检索与订阅更新", keywords: "discover 发现 热门 订阅", icon: Compass, run: () => navigate({ name: "discover" }) },
      { id: "nav-history", group: "页面", label: "阅读历史", hint: "近期阅读记录与会话", keywords: "history 历史 记录", icon: Clock, run: () => navigate({ name: "history" }) },
      { id: "nav-governance", group: "页面", label: "作品整理", hint: "补全元数据、词典与文件重命名", keywords: "governance 整理 元数据 编辑", icon: PenLine, run: () => navigate({ name: "governance" }) },
      { id: "nav-scrape", group: "页面", label: "刮削审批", hint: "核对远端候选与搜图结果", keywords: "scrape 刮削 审批 搜图", icon: Sparkles, run: () => navigate({ name: "governance", view: "scrape" }) },
      { id: "nav-dictionary", group: "页面", label: "词典", hint: "管理标签翻译与别名", keywords: "dictionary 词典 翻译 标签", icon: Languages, run: () => navigate({ name: "dictionary" }) },
      { id: "nav-tasks", group: "页面", label: "任务队列", hint: "查看导入、扫描与后台任务", keywords: "tasks 队列 任务 下载", icon: Workflow, run: () => navigate({ name: "tasks" }) },
      { id: "nav-files", group: "页面", label: "文件与媒体库", hint: "目录扫描、元数据、派生文件与迁移", keywords: "files 文件 媒体库 迁移 派生", icon: FileArchive, run: () => navigate({ name: "files" }) },
      { id: "nav-settings", group: "页面", label: "设置", hint: "连接、翻译、隐私、存储与通知", keywords: "settings 设置 偏好 配置", icon: Settings, run: () => navigate({ name: "settings" }) },
    ];

    const actions: CommandItem[] = [
      {
        id: "action-theme",
        group: "快捷操作",
        label: resolved === "dark" ? "切换到素宣画廊（浅色）" : "切换到暗夜画廊（深色）",
        hint: "带光波过渡的色彩方案切换",
        keywords: "theme dark light 主题 深色 浅色 暗夜",
        icon: resolved === "dark" ? Sun : Moon,
        run: (origin) => toggleTheme(origin ? { clientX: origin.x, clientY: origin.y } : undefined),
      },
      ...(onToggleBlurCovers
        ? [
            {
              id: "action-blur",
              group: "快捷操作" as const,
              label: blurCovers ? "关闭封面隐私模糊" : "开启封面隐私模糊",
              hint: "即时切换当前会话封面清晰度",
              keywords: "blur privacy 隐私 模糊 封面",
              icon: blurCovers ? Eye : EyeOff,
              run: () => onToggleBlurCovers(),
            },
          ]
        : []),
    ];

    const q = trimmed.toLowerCase();
    const filter = (list: CommandItem[]) =>
      !q
        ? list
        : list.filter(
            (item) =>
              item.label.toLowerCase().includes(q) ||
              item.hint.toLowerCase().includes(q) ||
              item.keywords.toLowerCase().includes(q),
          );

    return [...dynamicSearch, ...filter(destinations), ...filter(actions)];
  }, [query, resolved, toggleTheme, blurCovers, onToggleBlurCovers]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, query]);

  function execute(item: CommandItem, event?: { clientX?: number; clientY?: number }) {
    const origin =
      typeof event?.clientX === "number" && typeof event?.clientY === "number" && (event.clientX > 0 || event.clientY > 0)
        ? { x: event.clientX, y: event.clientY }
        : { x: window.innerWidth / 2, y: window.innerHeight * 0.25 };
    onClose();
    window.requestAnimationFrame(() => item.run(origin));
  }

  return (
    <AnimatePresence>
      {open ? (
        <m.div
          className="atelier-palette-backdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : duration.fast }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <m.div
            className="atelier-palette"
            role="dialog"
            aria-modal="true"
            aria-label="快捷指令面板"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.97 }}
            transition={reduced ? { duration: 0 } : ease.snappy}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Tab") {
                event.preventDefault();
                inputRef.current?.focus();
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((current) => (items.length ? (current + 1) % items.length : 0));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((current) => (items.length ? (current - 1 + items.length) % items.length : 0));
              } else if (event.key === "Enter" && items[activeIndex]) {
                event.preventDefault();
                execute(items[activeIndex]);
              }
            }}
          >
            <div className="atelier-palette-input-row">
              <Search size={18} className="atelier-palette-search-icon" aria-hidden="true" />
              <input
                ref={inputRef}
                role="combobox"
                aria-expanded="true"
                aria-controls="command-results"
                aria-activedescendant={items[activeIndex]?.id}
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                placeholder="输入关键词搜索作品，或快速跳转页面、切换主题…"
                aria-label="搜索命令或作品"
              />
              <kbd className="atelier-kbd">ESC</kbd>
            </div>

            <div id="command-results" ref={listRef} className="atelier-palette-list" role="listbox" aria-label="匹配结果">
              {items.length ? (
                items.map((item, idx) => {
                  const Icon = item.icon;
                  const showGroup = idx === 0 || items[idx - 1].group !== item.group;
                  const active = idx === activeIndex;
                  return (
                    <div key={item.id} className="atelier-palette-entry">
                      {showGroup ? <div className="atelier-palette-group">{item.group}</div> : null}
                      <button
                        type="button"
                        id={item.id}
                        tabIndex={-1}
                        role="option"
                        aria-selected={active}
                        className={`atelier-palette-item${active ? " is-active" : ""}`}
                        onMouseMove={() => setActiveIndex(idx)}
                        onClick={(event) => execute(item, event)}
                      >
                        <span className="atelier-palette-item-icon" aria-hidden="true">
                          <Icon size={16} />
                        </span>
                        <span className="atelier-palette-item-copy">
                          <strong>{item.label}</strong>
                          <small>{item.hint}</small>
                        </span>
                        <ArrowRight size={14} className="atelier-palette-item-arrow" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })
              ) : (
                <div className="atelier-palette-empty">没有匹配的指令或页面</div>
              )}
            </div>

            <footer className="atelier-palette-foot">
              <span><kbd className="atelier-kbd">↑↓</kbd> 选择</span>
              <span><kbd className="atelier-kbd">↵</kbd> 执行</span>
              <span><kbd className="atelier-kbd">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd> 开关面板</span>
            </footer>
          </m.div>
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}
