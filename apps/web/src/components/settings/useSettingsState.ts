import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type SettingsSummary } from "../../lib/api";
import { SETTINGS_SECTIONS, type SettingsSection } from "../folio/config";

function sectionFromLocation() {
  const selected = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("section");
  return SETTINGS_SECTIONS.find(item => item.id === selected)?.id;
}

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
  const [qbEnabled, setQbEnabled] = useState(false);
  const [qbUrl, setQbUrl] = useState("");
  const [qbUsername, setQbUsername] = useState("");
  const [qbPassword, setQbPassword] = useState("");
  const [qbCategory, setQbCategory] = useState("nh-archive");
  const [qbTempPath, setQbTempPath] = useState("");
  const [qbHandoffHostPath, setQbHandoffHostPath] = useState("");
  const [qbHandoffContainerPath, setQbHandoffContainerPath] = useState("");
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

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const requestRef = useRef(0);

  const hydrate = useCallback((payload: SettingsSummary) => {
    const mt = payload.machine_translation;
    setSettings(payload);
    setEhUseExhentai(Boolean(payload.ehentai?.use_exhentai));
    setEhProxyUrl(payload.ehentai?.proxy_url ?? "");
    const qb = payload.qbittorrent;
    setQbEnabled(Boolean(qb?.enabled));
    setQbUrl(qb?.url ?? "");
    setQbUsername(qb?.username ?? "");
    setQbCategory(qb?.category ?? "nh-archive");
    setQbTempPath(qb?.temp_path ?? "");
    setQbHandoffHostPath(qb?.handoff_host_path ?? "");
    setQbHandoffContainerPath(qb?.handoff_container_path ?? "");
    setBlurDefault(payload.privacy.blur_covers_default);
    onBlurCoversChange(payload.privacy.blur_covers_default);
    setReaderMode(payload.reader.default_mode);
    setMtProvider(mt?.provider ?? "google_free");
    setDeeplPlan(mt?.deepl_plan ?? "free");
    setMtTargetLang(mt?.target_lang === "zh-TW" ? "zh-TW" : "zh-CN");
    setMtBatchLimit(mt?.batch_limit ?? 20);
    setExportDefaults(payload.export.default_options);
  }, [onBlurCoversChange]);

  const execute = useCallback(async <T,>(action: () => Promise<T>, onSuccess: (result: T) => void) => {
    const requestId = ++requestRef.current;
    if (mountedRef.current) {
      setLoading(true);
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
      if (mountedRef.current && requestId === requestRef.current) setLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    await execute(
      () => api.settings(),
      (payload) => {
        hydrate(payload);
        setApiKey("");
        setEhMemberId("");
        setEhPassHash("");
        setEhIgneous("");
        setQbPassword("");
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
    const nextProxy = ehProxyUrl.trim();
    const ehPatch: Record<string, unknown> = {
      use_exhentai: ehUseExhentai,
    };
    if (ehMemberId.trim()) ehPatch.ipb_member_id = ehMemberId.trim();
    if (ehPassHash.trim()) ehPatch.ipb_pass_hash = ehPassHash.trim();
    if (ehIgneous.trim()) ehPatch.igneous = ehIgneous.trim();
    if (nextProxy !== savedProxy) {
      if (nextProxy) ehPatch.proxy_url = nextProxy;
      else ehPatch.clear_proxy = true;
    }
    const qbPatch: Record<string, unknown> = {
      enabled: qbEnabled,
      url: qbUrl.trim(),
      username: qbUsername.trim(),
      category: qbCategory.trim() || "nh-archive",
      temp_path: qbTempPath.trim(),
      handoff_host_path: qbHandoffHostPath.trim(),
      handoff_container_path: qbHandoffContainerPath.trim(),
    };
    if (qbPassword) qbPatch.password = qbPassword;
    await execute(
      () => api.updateSettings({
        nhentai_api_key: apiKey.trim() || undefined,
        ehentai: ehPatch,
        qbittorrent: qbPatch,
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
        setQbPassword("");
        setDeeplKey("");
        setMessage("设置已保存，运行态配置已更新。");
      },
    );
  }, [apiKey, blurDefault, deeplKey, deeplPlan, ehIgneous, ehMemberId, ehPassHash, ehProxyUrl, ehUseExhentai, execute, exportDefaults, hydrate, mtBatchLimit, mtProvider, mtTargetLang, qbCategory, qbEnabled, qbHandoffContainerPath, qbHandoffHostPath, qbPassword, qbTempPath, qbUrl, qbUsername, readerMode, settings?.ehentai?.proxy_url]);

  const clearKey = useCallback(async () => {
    await execute(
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
      () => api.clearNhentaiCache(),
      (result) => setMessage(result.message),
    );
  }, [execute]);

  const verifyEhentai = useCallback(async () => {
    await execute(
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
      () => api.clearEhentaiCache(),
      (result) => setMessage(result.message),
    );
  }, [execute]);

  const clearEhentaiCookies = useCallback(async () => {
    await execute(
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

  const verifyQBittorrent = useCallback(async () => {
    await execute(
      async () => {
        const result = await api.verifyQBittorrentSettings();
        const payload = await api.settings();
        return { result, payload };
      },
      ({ result, payload }) => {
        hydrate(payload);
        setMessage(result.message);
      },
    );
  }, [execute, hydrate]);

  const clearQBittorrentPassword = useCallback(async () => {
    await execute(
      () => api.updateSettings({ qbittorrent: { clear_password: true } }),
      (payload) => {
        hydrate(payload);
        setQbPassword("");
        setMessage("qBittorrent 密码已清除。");
      },
    );
  }, [execute, hydrate]);

  const verifyTranslation = useCallback(async () => {
    await execute(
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
    if (!settings) return Boolean(apiKey.trim() || deeplKey.trim() || ehMemberId.trim() || ehPassHash.trim() || ehIgneous.trim() || qbPassword);
    const mt = settings.machine_translation;
    const defaults = settings.export.default_options;
    const eh = settings.ehentai;
    const qb = settings.qbittorrent;
    return Boolean(
      apiKey.trim()
      || deeplKey.trim()
      || ehMemberId.trim()
      || ehPassHash.trim()
      || ehIgneous.trim()
      || ehUseExhentai !== Boolean(eh?.use_exhentai)
      || ehProxyUrl.trim() !== (eh?.proxy_url ?? "")
      || qbEnabled !== Boolean(qb?.enabled)
      || qbUrl.trim() !== (qb?.url ?? "")
      || qbUsername.trim() !== (qb?.username ?? "")
      || Boolean(qbPassword)
      || (qbCategory.trim() || "nh-archive") !== (qb?.category ?? "nh-archive")
      || qbTempPath.trim() !== (qb?.temp_path ?? "")
      || qbHandoffHostPath.trim() !== (qb?.handoff_host_path ?? "")
      || qbHandoffContainerPath.trim() !== (qb?.handoff_container_path ?? "")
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
  }, [apiKey, blurDefault, deeplKey, deeplPlan, ehIgneous, ehMemberId, ehPassHash, ehProxyUrl, ehUseExhentai, exportDefaults, mtBatchLimit, mtProvider, mtTargetLang, qbCategory, qbEnabled, qbHandoffContainerPath, qbHandoffHostPath, qbPassword, qbTempPath, qbUrl, qbUsername, readerMode, settings]);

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
    setEhProxyUrl,
    qbEnabled,
    setQbEnabled,
    qbUrl,
    setQbUrl,
    qbUsername,
    setQbUsername,
    qbPassword,
    setQbPassword,
    qbCategory,
    setQbCategory,
    qbTempPath,
    setQbTempPath,
    qbHandoffHostPath,
    setQbHandoffHostPath,
    qbHandoffContainerPath,
    setQbHandoffContainerPath,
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
    verifyQBittorrent,
    clearQBittorrentPassword,
  };
}

export type SettingsVM = ReturnType<typeof useSettingsState>;
