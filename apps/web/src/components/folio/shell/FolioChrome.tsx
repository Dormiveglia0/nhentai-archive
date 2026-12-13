import {
  Clock,
  Command,
  Eye,
  EyeOff,
  LogOut,
  Search,
  Menu,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  X,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { duration, ease, SlidingIndicator, usePrefersReducedMotion } from "../../../lib/motion";
import { pageHref } from "../../../lib/navigation";
import { useColorScheme } from "../../../lib/theme";
import { CommandPalette } from "../../layout/CommandPalette";
import { FOLIO_PAGES, type FolioPageId } from "../config";
import { NavigationIcon, PageNavigation } from "./PageNavigation";
import "../Folio.css";

const SIDEBAR_STORAGE_KEY = "nh-atelier-sidebar-collapsed";
const MOBILE_DOCK_PAGES: FolioPageId[] = ["workbench", "library", "discover", "governance"];

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function FolioChrome({
  page,
  heading,
  onNavigate,
  children,
  footer,
  overlay,
  scrollKey,
  onLogout,
  blurCovers,
  onToggleBlurCovers,
}: {
  page: FolioPageId;
  heading?: string;
  onNavigate: (page: FolioPageId) => void;
  children: ReactNode;
  footer?: ReactNode;
  overlay?: ReactNode;
  scrollKey?: string | number;
  onLogout?: () => void | Promise<void>;
  blurCovers?: boolean;
  onToggleBlurCovers?: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { resolved: colorScheme, toggle: toggleTheme } = useColorScheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readCollapsed());
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollIdleRef = useRef(0);
  const menuRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const bindingRef = useRef<HTMLDivElement>(null);
  const scrollPositionsRef = useRef(new Map<string, number>());
  const animatedRouteRef = useRef<string | null>(null);
  const current = FOLIO_PAGES.find((item) => item.id === page) ?? FOLIO_PAGES[0];
  const routeKey = `${page}:${String(scrollKey ?? "")}`;

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (rootRef.current?.closest("[inert]") || document.querySelector("dialog[open]")) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenuOpen(false);
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const scroll = scrollRef.current;
    if (scroll) scroll.inert = true;
    drawerRef.current?.querySelector<HTMLElement>("a.is-active, a")?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
      if (event.key !== "Tab") return;
      const controls = [
        menuRef.current,
        ...Array.from(drawerRef.current?.querySelectorAll<HTMLElement>("a, button") ?? []),
      ].filter((node): node is HTMLElement => Boolean(node));
      const index = controls.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
    };
    const desktop = window.matchMedia("(min-width: 981px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMenuOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("keydown", close);
      desktop.removeEventListener("change", closeOnDesktop);
      if (scroll) scroll.inert = false;
      menuRef.current?.focus({ preventScroll: true });
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [page, scrollKey]);

  const updateBindingProgress = useCallback(() => {
    const scroll = scrollRef.current;
    const binding = bindingRef.current;
    if (!scroll || !binding) return;
    const max = scroll.scrollHeight - scroll.clientHeight;
    const ratio = max <= 1 ? 0 : Math.min(1, Math.max(0, scroll.scrollTop / max));
    const size = max <= 1 ? 1 : Math.max(0.12, scroll.clientHeight / scroll.scrollHeight);
    const offset = max <= 1 ? 0 : (scroll.scrollTop / max) * (1 - size);
    binding.style.setProperty("--folio-scroll-ratio", String(ratio));
    binding.style.setProperty("--folio-scroll-size", String(size));
    binding.style.setProperty("--folio-scroll-offset", String(offset));
    setScrolled(scroll.scrollTop > 8);
  }, []);

  const restoreRouteScroll = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !scrollRef.current) return;
      scrollRef.current.scrollTop = scrollPositionsRef.current.get(routeKey) ?? 0;
      window.requestAnimationFrame(updateBindingProgress);
    },
    [routeKey, updateBindingProgress],
  );

  useEffect(() => {
    const previousRoute = animatedRouteRef.current;
    animatedRouteRef.current = routeKey;
    const scroll = scrollRef.current;
    if (
      !scroll ||
      previousRoute === null ||
      previousRoute === routeKey ||
      reduceMotion ||
      typeof document.startViewTransition === "function"
    ) {
      return;
    }
    const animation = scroll.animate(
      [
        { opacity: 0.3, transform: "translateY(12px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: duration.base * 1000, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    animation.finished.then(updateBindingProgress, () => undefined);
    return () => animation.cancel();
  }, [routeKey, reduceMotion, updateBindingProgress]);

  useEffect(() => () => window.clearTimeout(scrollIdleRef.current), []);

  function handleScroll() {
    if (!scrollIdleRef.current) rootRef.current?.classList.add("is-scrolling");
    window.clearTimeout(scrollIdleRef.current);
    scrollIdleRef.current = window.setTimeout(() => {
      rootRef.current?.classList.remove("is-scrolling");
      scrollIdleRef.current = 0;
    }, 150);
    if (scrollRef.current) scrollPositionsRef.current.set(routeKey, scrollRef.current.scrollTop);
    updateBindingProgress();
  }

  const brand = (
    <a
      className="folio-brand" aria-label="NH Archive 首页"
      href={pageHref({ name: "workbench" })}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        setMenuOpen(false);
        onNavigate("workbench");
      }}
    >
      <span className="archive-signature"><b>NH</b><span>Archive</span></span>
    </a>
  );

  return (
    <div
      ref={rootRef}
      className={`folio folio-app folio-page-${page}${footer ? "" : " folio-no-command"}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
    >
      <div ref={bindingRef} className="folio-binding" aria-hidden="true">
        <span className="folio-binding-progress" />
      </div>

      <aside className="atelier-sidebar" aria-label="侧边导航栏">
        <div className="atelier-sidebar-head">
          {brand}
          <button
            type="button"
            className="atelier-sidebar-toggle"
            aria-label={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
            title={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        <div className="atelier-sidebar-scroll">
          <PageNavigation
            page={page}
            onNavigate={onNavigate}
            grouped
            collapsed={sidebarCollapsed}
          />
        </div>

        <div className="atelier-sidebar-foot">
          <a
            className="atelier-rail-utility"
            href={pageHref({ name: "history" })}
            title="阅读历史"
            aria-label="阅读历史"
          >
            <Clock size={16} aria-hidden="true" />
            <span>阅读历史</span>
          </a>
        </div>
      </aside>

      <header className={`folio-topbar${scrolled ? " is-scrolled" : ""}`}>
        <div className="atelier-topbar-left">
          <div className="atelier-mobile-brand">{brand}</div>
          <div className="atelier-route-heading" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={current.id}
                className="atelier-route-heading-inner"
                initial={reduceMotion ? false : { opacity: 0, y: 7 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? undefined : { opacity: 0, y: -7 }}
                transition={{ duration: duration.fast, ease: ease.standard }}
              >
                <strong>{heading ?? current.title}</strong>
                <span>{heading ? current.title : current.description}</span>
              </m.div>
            </AnimatePresence>
          </div>
        </div>

        <div className="folio-top-actions">
          <button
            type="button"
            className="atelier-command-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="打开快捷指令面板"
          >
            <Search size={16} aria-hidden="true" />
            <span>搜索作品或跳转…</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
          </button>

          {onToggleBlurCovers ? (
            <button
              type="button"
              className={`atelier-icon-action${blurCovers ? " is-active" : ""}`}
              aria-label={blurCovers ? "关闭封面模糊" : "开启封面模糊"}
              aria-pressed={Boolean(blurCovers)}
              title={blurCovers ? "封面模糊：开（点击切换）" : "封面模糊：关（点击切换）"}
              onClick={onToggleBlurCovers}
            >
              {blurCovers ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          ) : null}

          <button
            type="button"
            className="atelier-icon-action atelier-theme-toggle"
            aria-label={colorScheme === "dark" ? "切换到浅色主题" : "切换到暗夜主题"}
            title={colorScheme === "dark" ? "切换至浅色" : "切换至深色"}
            onClick={(event) => toggleTheme(event)}
          >
            <AnimatePresence mode="wait" initial={false}>
              <m.span
                key={colorScheme}
                className="atelier-theme-icon"
                initial={reduceMotion ? false : { opacity: 0, rotate: -45, scale: 0.7 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, rotate: 45, scale: 0.7 }}
                transition={{ duration: 0.2, ease: ease.standard }}
              >
                {colorScheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
              </m.span>
            </AnimatePresence>
          </button>

          {onLogout ? (
            <button
              className="folio-session-button"
              type="button"
              aria-label="登出并锁定本地作品"
              title="登出"
              onClick={() => void onLogout()}
            >
              <LogOut size={16} />
              <span>登出</span>
            </button>
          ) : null}

          <button
            ref={menuRef}
            className="folio-menu-button"
            type="button"
            aria-label={menuOpen ? "关闭导航" : "打开导航"}
            aria-controls={menuOpen ? "folio-mobile-nav" : undefined}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </header>

      <div className="folio-workspace">
        <AnimatePresence>
          {menuOpen ? (
            <m.div
              key="scrim"
              className="folio-nav-scrim"
              aria-hidden="true"
              onClick={() => setMenuOpen(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: duration.fast }}
            />
          ) : null}
          {menuOpen ? (
            <m.div
              key="drawer"
              id="folio-mobile-nav"
              className="folio-mobile-nav"
              initial={{ opacity: 0, y: reduceMotion ? 0 : -14, scale: reduceMotion ? 1 : 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : -10, scale: reduceMotion ? 1 : 0.98 }}
              transition={{ duration: duration.fast, ease: ease.standard }}
            >
              <div ref={drawerRef}>
                <PageNavigation
                  page={page}
                  onNavigate={(next) => {
                    setMenuOpen(false);
                    onNavigate(next);
                  }}
                />
                <div className="atelier-mobile-nav-extras">
                  <a href={pageHref({ name: "history" })} onClick={() => setMenuOpen(false)}>
                    <Clock size={15} />
                    <span>阅读历史</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setPaletteOpen(true);
                    }}
                  >
                    <Command size={15} />
                    <span>快捷指令</span>
                  </button>
                </div>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>

        <main
          ref={scrollRef}
          className="folio-scroll"
          aria-label={current.label}
          tabIndex={-1}
          onScroll={handleScroll}
        >
          <div key={routeKey} className="folio-page" ref={restoreRouteScroll}>
            {children}
          </div>
        </main>

        <nav className="atelier-mobile-dock" aria-label="底部快捷导航">
          {MOBILE_DOCK_PAGES.map((id) => {
            const def = FOLIO_PAGES.find((item) => item.id === id)!;
            const active = page === id;
            return (
              <a
                key={id}
                href={pageHref({ name: id })}
                className={active ? "is-active" : ""}
                aria-current={active ? "page" : undefined}
                onClick={(event) => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onNavigate(id);
                }}
              >
                {active ? <SlidingIndicator className="atelier-dock-pill" layoutId="atelier-mobile-dock" /> : null}
                <NavigationIcon page={id} />
                <span>{def.label}</span>
              </a>
            );
          })}
          <button
            type="button"
            className={menuOpen || !MOBILE_DOCK_PAGES.includes(page) ? "is-active" : ""}
            aria-label="更多页面"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <MoreHorizontal size={18} />
            <span>更多</span>
          </button>
        </nav>
      </div>

      {footer}
      {overlay}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        blurCovers={blurCovers}
        onToggleBlurCovers={onToggleBlurCovers}
      />
    </div>
  );
}
