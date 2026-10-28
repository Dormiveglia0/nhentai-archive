import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../lib/api";
import {
  DEFAULT_PREFS,
  PREFS_KEY,
  parsePrefs,
  serializePrefs,
  type ReaderPrefs,
} from "./readerHelpers";

export function useReaderPrefs() {
  const modeChanged = useRef(false);
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => {
    if (typeof window === "undefined") return DEFAULT_PREFS;
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      modeChanged.current = saved?.mode === "single" || saved?.mode === "webtoon";
      return parsePrefs(raw);
    } catch { return DEFAULT_PREFS; }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, serializePrefs(prefs));
    } catch {
      /* localStorage 不可用时静默降级为仅内存 */
    }
  }, [prefs]);

  useEffect(() => {
    let active = true;
    void api.settings().then((settings) => {
      if (!active || modeChanged.current) return;
      setPrefs((current) => ({
        ...current,
        mode: settings.reader.default_mode === "scroll" ? "webtoon" : "single",
      }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const updatePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    if (patch.mode !== undefined) modeChanged.current = true;
    setPrefs(current => ({ ...current, ...patch }));
  }, []);

  return { prefs, updatePrefs };
}
