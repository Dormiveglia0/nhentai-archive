import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type SettingsSummary } from "../../lib/api";
import { SETTINGS_SECTIONS, type SettingsSection } from "../folio/config";

function sectionFromLocation() {
  const hash = window.location.hash;
  if (!hash.startsWith("#settings")) return undefined;
  const selected = new URLSearchParams(hash.split("?")[1] ?? "").get("section");
  if (!selected) return "connection" as SettingsSection;
  return SETTINGS_SECTIONS.find(item => item.id === selected)?.id;
}

export type SettingsOpState = "idle" | "loading" | "saving" | "verifying" | "clearing";

export function useSettingsState(
  onBlurCoversChange: (value: boolean) => void,
) {
  const [settings, setSettings] = useState<SettingsSummary | null>(null);
  const [section, setSection] = useState<SettingsSection>(() => sectionFromLocation() ?? "connection");

  useEffect(() => {
    const sync = () => { const selected = sectionFromLocation(); if (selected) setSection(selected); };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const [apiKey, setApiKey] = useState("");
  const [ehUseExhentai, setEhUseExhentai] = useState(false);
  const [ehMemberId, setEhMemberId] = useState("");
  const [ehPassHash, setEhPassHash] = useState("");
  const [ehIgneous, setEhIgneous] = useState("");
  const [ehProxyUrl, setEhProxyUrl] = useState("");
  const [ehClearProxy, setEhClearProxy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [blurDefault, setBlurDefault] = useState(true);
  const [readerMode, setReaderMode] = useState<"single" | "scroll">("single");

  const [mtProvider, setMtProvider] = useState<"google_free" | "deepl">("google_free");
  const [deeplPlan, setDeeplPlan] = useState<"free" | "pro">("free");
  const [deeplKey, setDeeplKey] = useState("");
  const [mtTargetLang, setMtTargetLang] = useState<"zh-CN" | "zh-TW">("zh-CN");
  const [mtBatchLimit, setMtBatchLimit] = useState(20);
  const [exportDefaults, setExportDefaults] = useState({ write_comicinfo: true, keep_json: true, compress: true });

  const [opState, setOpState] = useState<SettingsOpState>("idle");
  const loading = opState !== "idle";
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const requestRef = useRef(0);

  const hydrate = useCallback((payload: SettingsSummary) => {
    const mt = payload.machine_translation;
    setSettings(payload);
    setEhUseExhentai(Boolean(payload.ehentai?.use_exhentai));
    const savedProxy = payload.ehentai?.proxy_url ?? "";
    setEhProxyUrl(savedProxy.includes("***") ? "" : savedProxy);
    setEhClearProxy(false);
    setBlurDefault(payload.privacy.blur_covers_default);
    onBlurCoversChange(payload.privacy.blur_covers_default);
    setReaderMode(payload.reader.default_mode);
    setMtProvider(mt?.provider ?? "google_free");
    setDeeplPlan(mt?.deepl_plan ?? "free");
    setMtTargetLang(mt?.target_lang === "zh-TW" ? "zh-TW" : "zh-CN");
    setMtBatchLimit(mt?.batch_limit ?? 20);
    setExportDefaults(payload.export.default_options);
  }, [onBlurCoversChange]);

  const execute = useCallback(async <T,>(
    kind: Exclude<SettingsOpState, "idle">,
    action: () => Promise<T>,
    onSuccess: (result: T) => void,
  ) => {
    const requestId = ++requestRef.current;
    if (mountedRef.current) {
      setOpState(kind);
      setError(null);
      setMessage(null);
    }
    try {
      const result = await action();
      if (!mountedRef.current || requestId !== requestRef.current) return;
      onSuccess(result);
    } catch (exc) {
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      if (mountedRef.current && requestId === requestRef.current) setOpState("idle");
    }
  }, []);

  const load = useCallback(async () => {
    await execute(
      "loading",
      () => api.settings(),
      (payload) => {
        hydrate(payload);
        setApiKey("");
        setEhMemberId("");
        setEhPassHash("");
        setEhIgneous("");
        setDeeplKey("");
        setCurrentPassword("");
        setNewPassword("");
        setPasswordConfirmation("");
      },
    );
  }, [execute, hydrate]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, [load]);

  const save = useCallback(async () => {
    const savedProxy = settings?.ehentai?.proxy_url ?? "";
    const proxyMasked = savedProxy.includes("***");
    const nextProxy = ehProxyUrl.trim();
    const ehPatch: Record<string, unknown> = {
      use_exhentai: ehUseExhentai,
    };
    if (ehMemberId.trim()) ehPatch.ipb_member_id = ehMemberId.trim();
    if (ehPassHash.trim()) ehPatch.ipb_pass_hash = ehPassHash.trim();
    if (ehIgneous.trim()) ehPatch.igneous = ehIgneous.trim();
    if (ehClearProxy) {
      ehPatch.clear_proxy = true;
    } else if (proxyMasked) {
      if (nextProxy) ehPatch.proxy_url = nextProxy;
    } else if (nextProxy !== savedProxy) {
      if (nextProxy) ehPatch.proxy_url = nextProxy;
      else ehPatch.clear_proxy = true;
    }
    await execute(
      "saving",
      () => api.updateSettings({
        nhentai_api_key: apiKey.trim() || undefined,
        ehentai: ehPatch,
        privacy: { blur_covers_default: blurDefault },
        reader: { default_mode: readerMode },
        machine_translation: {
          provider: mtProvider,
          deepl_plan: deeplPlan,
          target_lang: mtTargetLang,
          batch_limit: mtBatchLimit,
          deepl_api_key: deeplKey.trim() || undefined,
        },
        export: { default_options: exportDefaults },
      }),
      (payload) => {
        hydrate(payload);
        setApiKey("");
        setEhMemberId("");
        setEhPassHash("");
        setEhIgneous("");
        setDeeplKey("");
        setMessage("设置已保存，运行态配置已更新。");
      },
    );
  }, [apiKey, blurDefault, deeplKey, deeplPlan, ehClearProxy, ehIgneous, ehMemberId, ehPassHash, ehProxyUrl, ehUseExhentai, execute, exportDefaults, hydrate, mtBatchLimit, mtProvider, mtTargetLang, readerMode, settings?.ehentai?.proxy_url]);

  const clearKey = useCallback(async () => {
    await execute(
      "clearing",
      () => api.updateSettings({ clear_nhentai_api_key: true }),
      (payload) => {
        hydrate(payload);
        setApiKey("");
        setMessage(payload.nhentai.api_key_source === "env" ? "本地 key 已清除；环境变量 key 仍然生效。" : "NH API Key 已清除。");
      },
    );
  }, [execute, hydrate]);

  const changePassword = useCallback(async () => {
    if (!currentPassword || !newPassword) {
      setMessage(null);
      setError("当前密码和新密码不能为空。");
      return;
    }
    if (newPassword !== passwordConfirmation) {
      setMessage(null);
      setError("两次输入的新密码不一致。");
      return;
    }
    await execute(
      "saving",
      () => api.authChangePassword(currentPassword, newPassword),
      () => {
        setCurrentPassword("");
        setNewPassword("");
        setPasswordConfirmation("");
        setMessage("访问密码已修改，其他设备需要使用新密码重新登录。");
      },
    );
  }, [currentPassword, execute, newPassword, passwordConfirmation]);

  const clearDeeplKey = useCallback(async () => {
    await execute(
      "clearing",
      () => api.updateSettings({ machine_translation: { clear_deepl_api_key: true } }),
      (payload) => {
        hydrate(payload);
        setDeeplKey("");
        setMessage("DeepL Key 已清除。");
      },
    );
  }, [execute, hydrate]);

  const verify = useCallback(async () => {
    await execute(
      "verifying",
      async () => {
        const result = await api.verifyNhentaiSettings();
        const payload = await api.settings();
        return { result, payload };
      },
      ({ result, payload }) => {
        hydrate(payload);
        setMessage(result.message);
      },
    );
  }, [execute, hydrate]);

  const clearCache = useCallback(async () => {
    await execute(
      "clearing",
      () => api.clearNhentaiCache(),
      (result) => setMessage(result.message),
    );
  }, [execute]);

  const verifyEhentai = useCallback(async () => {
    await execute(
      "verifying",
      async () => {
        const result = await api.verifyEhentaiSettings();
        const payload = await api.settings();
        return { result, payload };
      },
      ({ result, payload }) => {
        hydrate(payload);
        setMessage(result.message);
      },
    );
  }, [execute, hydrate]);

  const clearEhentaiCache = useCallback(async () => {
    await execute(
      "clearing",
      () => api.clearEhentaiCache(),
      (result) => setMessage(result.message),
    );
  }, [execute]);

  const clearEhentaiCookies = useCallback(async () => {
    await execute(
      "clearing",
      () => api.updateSettings({ ehentai: { clear_cookies: true } }),
      (payload) => {
        hydrate(payload);
        setEhMemberId("");
        setEhPassHash("");
        setEhIgneous("");
        setMessage("E-Hentai Cookie 已清除。");
      },
    );
  }, [execute, hydrate]);

  const verifyTranslation = useCallback(async () => {
    await execute(
      "verifying",
      async () => {
        const result = await api.verifyTranslationSettings();
        const payload = await api.settings();
        return { result, payload };
      },
      ({ result, payload }) => {
        hydrate(payload);
        setMessage(result.ok ? `机翻连接正常（${result.provider}）：${result.sample ?? ""}` : `机翻验证失败：${result.message}`);
      },
    );
  }, [execute, hydrate]);

  const dirty = useMemo(() => {
    if (!settings) return Boolean(apiKey.trim() || deeplKey.trim() || ehMemberId.trim() || ehPassHash.trim() || ehIgneous.trim());
    const mt = settings.machine_translation;
    const defaults = settings.export.default_options;
    const eh = settings.ehentai;
    const savedProxy = eh?.proxy_url ?? "";
    const proxyDirty = ehClearProxy || (savedProxy.includes("***") ? Boolean(ehProxyUrl.trim()) : ehProxyUrl.trim() !== savedProxy);
    return Boolean(
      apiKey.trim()
      || deeplKey.trim()
      || ehMemberId.trim()
      || ehPassHash.trim()
      || ehIgneous.trim()
      || ehUseExhentai !== Boolean(eh?.use_exhentai)
      || proxyDirty
      || blurDefault !== settings.privacy.blur_covers_default
      || readerMode !== settings.reader.default_mode
      || mtProvider !== (mt?.provider ?? "google_free")
      || deeplPlan !== (mt?.deepl_plan ?? "free")
      || mtTargetLang !== (mt?.target_lang === "zh-TW" ? "zh-TW" : "zh-CN")
      || mtBatchLimit !== (mt?.batch_limit ?? 20)
      || exportDefaults.write_comicinfo !== defaults.write_comicinfo
      || exportDefaults.keep_json !== defaults.keep_json
      || exportDefaults.compress !== defaults.compress
    );
  }, [apiKey, blurDefault, deeplKey, deeplPlan, ehClearProxy, ehIgneous, ehMemberId, ehPassHash, ehProxyUrl, ehUseExhentai, exportDefaults, mtBatchLimit, mtProvider, mtTargetLang, readerMode, settings]);

  return {
    settings,
    section,
    setSection,
    apiKey,
    setApiKey,
    ehUseExhentai,
    setEhUseExhentai,
    ehMemberId,
    setEhMemberId,
    ehPassHash,
    setEhPassHash,
    ehIgneous,
    setEhIgneous,
    ehProxyUrl,
    setEhProxyUrl: (value: string) => {
      setEhProxyUrl(value);
      if (value.trim()) setEhClearProxy(false);
    },
    ehClearProxy,
    setEhClearProxy,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    passwordConfirmation,
    setPasswordConfirmation,
    blurDefault,
    setBlurDefault,
    readerMode,
    setReaderMode,
    mtProvider,
    setMtProvider,
    deeplPlan,
    setDeeplPlan,
    deeplKey,
    setDeeplKey,
    mtTargetLang,
    setMtTargetLang,
    mtBatchLimit,
    setMtBatchLimit,
    exportDefaults,
    setExportDefaults,
    opState,
    loading,
    message,
    error,
    dirty,
    load,
    save,
    clearKey,
    changePassword,
    clearDeeplKey,
    verify,
    verifyTranslation,
    clearCache,
    verifyEhentai,
    clearEhentaiCache,
    clearEhentaiCookies,
  };
}

export type SettingsVM = ReturnType<typeof useSettingsState>;
