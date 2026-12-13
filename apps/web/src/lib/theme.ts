import { useCallback, useEffect, useState } from "react";

export type ColorSchemePreference = "system" | "dark" | "light";
export type ResolvedColorScheme = "dark" | "light";

const STORAGE_KEY = "color-scheme";
const CHANGE_EVENT = "nh-color-scheme-changed";

function readStoredPreference(): ColorSchemePreference {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "dark" || raw === "light") return raw;
  } catch {
    // Ignore restricted storage access.
  }
  return "system";
}

function getSystemScheme(): ResolvedColorScheme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function syncMeta(pref: ColorSchemePreference) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const value = pref === "system" ? "light dark" : pref;
  if (meta) {
    meta.content = value;
  } else {
    const next = document.createElement("meta");
    next.name = "color-scheme";
    next.content = value;
    document.head.appendChild(next);
  }
}

export function resolveColorScheme(pref: ColorSchemePreference): ResolvedColorScheme {
  return pref === "system" ? getSystemScheme() : pref;
}

export function setColorSchemePreference(next: ColorSchemePreference) {
  try {
    if (next === "system") window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Keep applying even if persistence is blocked.
  }
  syncMeta(next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function toggleColorSchemeWithWave(origin?: { x: number; y: number }) {
  const currentPref = readStoredPreference();
  const rendered = resolveColorScheme(currentPref);
  const target: ResolvedColorScheme = rendered === "dark" ? "light" : "dark";
  const system = getSystemScheme();
  // Two-state toggle semantics: reverting to system removes stored override.
  const nextPref: ColorSchemePreference = target === system ? "system" : target;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || typeof document.startViewTransition !== "function") {
    setColorSchemePreference(nextPref);
    return;
  }

  const x = origin?.x ?? window.innerWidth - 48;
  const y = origin?.y ?? 32;
  const maxRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  const root = document.documentElement;
  root.dataset.themeWave = "1";
  const transition = document.startViewTransition(() => {
    setColorSchemePreference(nextPref);
  });

  void transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${Math.ceil(maxRadius)}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 540,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => undefined);

  void transition.finished.finally(() => {
    delete root.dataset.themeWave;
  });
}

export function useColorScheme() {
  const [preference, setPreference] = useState<ColorSchemePreference>(() => readStoredPreference());
  const [systemScheme, setSystemScheme] = useState<ResolvedColorScheme>(() => getSystemScheme());

  useEffect(() => {
    syncMeta(preference);
  }, [preference]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMedia = () => setSystemScheme(media.matches ? "dark" : "light");
    const onCustom = () => setPreference(readStoredPreference());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STORAGE_KEY) {
        const next = readStoredPreference();
        syncMeta(next);
        setPreference(next);
      }
    };
    media.addEventListener("change", onMedia);
    window.addEventListener(CHANGE_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onMedia);
      window.removeEventListener(CHANGE_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const resolved: ResolvedColorScheme = preference === "system" ? systemScheme : preference;

  const setScheme = useCallback((next: ColorSchemePreference) => {
    setColorSchemePreference(next);
  }, []);

  const toggle = useCallback((event?: { clientX?: number; clientY?: number }) => {
    const origin =
      typeof event?.clientX === "number" && typeof event?.clientY === "number" && (event.clientX > 0 || event.clientY > 0)
        ? { x: event.clientX, y: event.clientY }
        : undefined;
    toggleColorSchemeWithWave(origin);
  }, []);

  return { preference, resolved, systemScheme, setScheme, toggle };
}
