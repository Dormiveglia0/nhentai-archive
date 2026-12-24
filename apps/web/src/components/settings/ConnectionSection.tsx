import { confirmAction } from "../folio/ui/confirmAction";
import { Activity, BadgeCheck, BookOpen, Cable, Database, Eraser, Eye, EyeOff, Gauge, Globe2, Hash, MessageSquareText, RefreshCw, ShieldCheck, TimerReset } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, type EhentaiRuntimeStats, type NhentaiRuntimeStats } from "../../lib/api";
import { FolioField, FolioToggleRow } from "../folio/ui/FolioPrimitives";
import { FolioMetricGrid, type FolioMetricItem } from "../folio/ui/FolioMetricGrid";
import { StatusDot } from "./settingsHelpers";
import type { SettingsVM } from "./useSettingsState";

export function ConnectionSection({ vm }: { vm: SettingsVM }) {
  const nh = vm.settings?.nhentai;
  const eh = vm.settings?.ehentai;
  const lastVerify = nh?.last_verify ?? null;
  const ehLastVerify = eh?.last_verify ?? null;
  const [keyVisible, setKeyVisible] = useState(false);
  const [ehCookieVisible, setEhCookieVisible] = useState(false);
  const [runtime, setRuntime] = useState<NhentaiRuntimeStats | null>(null);
  const [ehRuntime, setEhRuntime] = useState<EhentaiRuntimeStats | null>(null);
  const [runtimeLoading, setRuntimeLoading] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const requestRef = useRef(0);

  const loadRuntime = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (mountedRef.current) {
      setRuntimeLoading(true);
      setRuntimeError(null);
    }
    try {
      const [payload, ehPayload] = await Promise.all([
        api.nhentaiRuntime(),
        api.ehentaiRuntime().catch(() => null),
      ]);
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setRuntime(payload);
      setEhRuntime(ehPayload);
    } catch (exc) {
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setRuntime(null);
      setRuntimeError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      if (mountedRef.current && requestId === requestRef.current) setRuntimeLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadRuntime();
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, [loadRuntime]);

  async function clearKey() {
    if (!await confirmAction("确定清除已保存的 NH API Key 吗？环境变量中的 Key 不会被删除。", "清除密钥")) return;
    void vm.clearKey();
  }

  async function clearEhCookies() {
    if (!await confirmAction("确定清除已保存的 E-Hentai / ExHentai Cookie 吗？清除后将回退到匿名表站模式。", "清除 Cookie")) return;
    void vm.clearEhentaiCookies();
  }

  const ehMetrics: FolioMetricItem[] = [
    {
      label: "E-Hentai 站点",
      value: ehRuntime?.host ?? eh?.host ?? "e-hentai.org",
      detail: eh?.cookies_configured ? "已配置账号 Cookie" : "匿名表站模式",
      icon: Globe2,
      tone: "good",
      valueKind: "text",
    },
    {
      label: "最近验证",
      value: ehLastVerify ? (ehLastVerify.ok ? "连接正常" : "验证失败") : "尚未验证",
      detail: ehLastVerify?.message ?? "点击验证测试可达性",
      icon: ShieldCheck,
      tone: ehLastVerify ? (ehLastVerify.ok ? "good" : "danger") : "muted",
      valueKind: "text",
    },
    {
      label: "图片配额",
      value: ehLastVerify?.image_limits ? `${ehLastVerify.image_limits.used} / ${ehLastVerify.image_limits.limit}` : "—",
      detail: ehLastVerify?.image_limits ? "已用 / 上限" : "配置 Cookie 后验证可见",
      icon: Gauge,
      tone: ehLastVerify?.image_limits && ehLastVerify.image_limits.used >= ehLastVerify.image_limits.limit * 0.9 ? "warning" : "neutral",
      valueKind: "text",
    },
    {
      label: "E-Hentai 缓存",
      value: ehRuntime ? `${ehRuntime.cache_active_entries} / ${ehRuntime.cache_entries}` : "—",
      detail: ehRuntime?.cooldown_active ? `冷却 ${ehRuntime.cooldown_remaining_seconds} 秒` : `雪碧图 ${ehRuntime?.sprite_cache_entries ?? 0} 张`,
      icon: Database,
      tone: ehRuntime?.cooldown_active ? "warning" : "neutral",
      valueKind: "text",
    },
  ];

  const connectionMetrics: FolioMetricItem[] = [
    {
      label: "连接状态",
      value: nh?.api_key_configured ? "已配置" : "未配置",
      detail: nh?.api_key_configured ? `来源：${nh.api_key_source}` : "发现与导入暂不可用",
      icon: Cable,
      tone: nh?.api_key_configured ? "good" : "danger",
      valueKind: "text",
    },
    {
      label: "最近验证",
      value: lastVerify ? (lastVerify.ok ? "验证通过" : "验证失败") : "尚未验证",
      icon: BadgeCheck,
      tone: lastVerify ? (lastVerify.ok ? "good" : "danger") : "muted",
      valueKind: "text",
    },
    {
      label: "返回状态码",
      value: lastVerify?.status_code ?? "—",
      icon: Hash,
      tone: lastVerify?.ok ? "good" : lastVerify ? "danger" : "muted",
    },
    {
      label: "验证信息",
      value: lastVerify?.message ?? "暂无验证信息",
      icon: MessageSquareText,
      tone: lastVerify?.ok ? "good" : lastVerify ? "warning" : "muted",
      valueKind: "text",
    },
  ];
  const runtimeMetrics: FolioMetricItem[] = [
    {
      label: "缓存条目",
      value: runtime ? `${runtime.cache_active_entries} / ${runtime.cache_entries}` : "—",
      detail: "有效 / 总数",
      icon: Database,
      tone: "neutral",
      valueKind: "text",
    },
    {
      label: "限流冷却",
      value: runtime ? (runtime.cooldown_active ? `约 ${runtime.cooldown_remaining_seconds} 秒` : "正常") : "—",
      detail: runtime?.cooldown_active ? "请求暂缓" : "当前没有限流",
      icon: TimerReset,
      tone: runtime?.cooldown_active ? "warning" : "good",
      valueKind: "text",
    },
    {
      label: "CDN 配置",
      value: runtime ? (runtime.cdn_configured ? "已解析" : "未解析") : "—",
      icon: Globe2,
      tone: runtime?.cdn_configured ? "good" : "muted",
      valueKind: "text",
    },
    {
      label: "运行就绪",
      value: <StatusDot ok={Boolean(nh?.api_key_configured) && !(runtime?.cooldown_active ?? false)} />,
      icon: Activity,
      tone: Boolean(nh?.api_key_configured) && !(runtime?.cooldown_active ?? false) ? "good" : "danger",
      valueKind: "text",
    },
  ];

  return (
    <section className="folio-settings-section settings-connection" aria-label="数据源与连接配置">
      <div className="connection-edit">
      <h3>远端访问</h3>
      <div className="folio-field-matrix">
        <label className="folio-field folio-field-wide">
          <span>NH API Key</span>
          <div className="folio-secret">
            <input
              type={keyVisible ? "text" : "password"}
              value={vm.apiKey}
              onChange={(event) => vm.setApiKey(event.target.value)}
              placeholder={nh?.api_key_configured ? "已配置；输入新 Key 可覆盖" : "输入 NH API Key"}
              autoComplete="off"
            />
            <button type="button" aria-label={keyVisible ? "隐藏密钥" : "显示密钥"} onClick={() => setKeyVisible((value) => !value)}>
              {keyVisible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          <i />
        </label>
      </div>

      <div className="folio-settings-inline-actions">
        <button className="folio-line-button" type="button" onClick={() => void vm.verify()} disabled={vm.loading || vm.dirty || !nh?.api_key_configured}>
          <RefreshCw size={15} />
          验证连接
        </button>
        <button className="folio-line-button" type="button" onClick={() => void vm.clearCache()} disabled={vm.loading}>
          <Eraser size={15} />
          清除远端缓存
        </button>
        <button className="folio-line-button" type="button" onClick={clearKey} disabled={vm.loading || vm.dirty || !nh?.api_key_configured}>
          清除 Key
        </button>
        {vm.dirty ? <span className="folio-settings-action-hint">请先保存或重新读取当前配置</span> : null}
      </div>

      <details className="connection-runtime">
        <summary>服务器与请求参数</summary>
        <div className="folio-field-matrix">
        <FolioField label="Base URL" value={nh?.base_url ?? ""} readOnly />
        <FolioField label="请求超时（秒）" value={nh ? String(nh.request_timeout) : ""} readOnly />
        <FolioField label="User-Agent" value={nh?.user_agent ?? ""} readOnly wide />
        </div>
      </details>

      <div className="connection-ehentai">
      <h3>E-Hentai / ExHentai</h3>
      <div className="folio-toggle-list folio-settings-toggle-list">
        <FolioToggleRow
          label="启用 ExHentai（里站）"
          copy="需要同时配置 ipb_member_id、ipb_pass_hash 与 igneous Cookie；未配置完整时自动使用 e-hentai.org 表站。"
          checked={vm.ehUseExhentai}
          onChange={vm.setEhUseExhentai}
        />
      </div>
      <div className="connection-eh-cookie-layout">
        <div className="connection-eh-cookie-fields">
          <label className="folio-field">
            <span>ipb_member_id</span>
            <div className="folio-secret">
              <input
                type={ehCookieVisible ? "text" : "password"}
                value={vm.ehMemberId}
                onChange={(event) => vm.setEhMemberId(event.target.value)}
                placeholder={eh?.ipb_member_id_configured ? "已配置；输入新值可覆盖" : "可选，提升图片配额"}
                autoComplete="off"
              />
              <button type="button" aria-label={ehCookieVisible ? "隐藏 Cookie" : "显示 Cookie"} onClick={() => setEhCookieVisible((value) => !value)}>
                {ehCookieVisible ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <i />
          </label>
          <label className="folio-field">
            <span>ipb_pass_hash</span>
            <div className="folio-secret">
              <input
                type={ehCookieVisible ? "text" : "password"}
                value={vm.ehPassHash}
                onChange={(event) => vm.setEhPassHash(event.target.value)}
                placeholder={eh?.ipb_pass_hash_configured ? "已配置；输入新值可覆盖" : "可选，与 member_id 成对使用"}
                autoComplete="off"
              />
            </div>
            <i />
          </label>
          <label className="folio-field">
            <span>igneous（里站）</span>
            <div className="folio-secret">
              <input
                type={ehCookieVisible ? "text" : "password"}
                value={vm.ehIgneous}
                onChange={(event) => vm.setEhIgneous(event.target.value)}
                placeholder={eh?.igneous_configured ? "已配置；输入新值可覆盖" : "仅访问 ExHentai 时需要"}
                autoComplete="off"
              />
            </div>
            <i />
          </label>
          <label className="folio-field">
            <span>代理地址（可选）</span>
            <input
              type="text"
              value={vm.ehProxyUrl}
              onChange={(event) => vm.setEhProxyUrl(event.target.value)}
              placeholder="例如 http://127.0.0.1:7890，留空直连"
              autoComplete="off"
            />
            <i />
          </label>
        </div>

        <aside className="connection-eh-cookie-guide" aria-label="E-Hentai Cookie 获取配置教程">
          <div className="connection-eh-guide-head">
            <BookOpen size={15} />
            <strong>Cookie 获取配置教程</strong>
          </div>
          <ol className="connection-eh-guide-steps">
            <li>
              在浏览器登录 <a href="https://e-hentai.org" target="_blank" rel="noopener noreferrer">e-hentai.org</a>；如需里站，再访问一次 <a href="https://exhentai.org" target="_blank" rel="noopener noreferrer">exhentai.org</a> 确认可正常进入。
            </li>
            <li>
              按 <kbd>F12</kbd>（macOS <kbd>⌥⌘I</kbd>）打开开发者工具，切换到 <strong>Application → Cookies</strong>（Firefox 为 <strong>存储 → Cookie</strong>）。
            </li>
            <li>
              选中对应域名，依次复制 <code>ipb_member_id</code> 与 <code>ipb_pass_hash</code> 填入左侧（每日浏览/下载配额可提升至约 5,000 点）。
            </li>
            <li>
              若启用里站，再复制 <code>igneous</code>（排除 <code>mystery</code>）并打开上方「启用 ExHentai」开关。
            </li>
          </ol>
          <p className="connection-eh-guide-tip">
            小技巧：也可在登录后的 Console 输入 <code>document.cookie</code> 快速查看；保存后点「验证 E-Hentai」可查看当前剩余配额，切勿外泄 Cookie。
          </p>
        </aside>
      </div>

      <div className="folio-settings-inline-actions">
        <button className="folio-line-button" type="button" onClick={() => void vm.verifyEhentai().then(loadRuntime)} disabled={vm.loading || vm.dirty}>
          <RefreshCw size={15} />
          验证 E-Hentai
        </button>
        <button className="folio-line-button" type="button" onClick={() => void vm.clearEhentaiCache().then(loadRuntime)} disabled={vm.loading}>
          <Eraser size={15} />
          清除 E-Hentai 缓存
        </button>
        <button className="folio-line-button" type="button" onClick={clearEhCookies} disabled={vm.loading || vm.dirty || !eh?.cookies_configured}>
          清除 Cookie
        </button>
      </div>
      </div>
      </div>
      <div className="connection-health">

      <div className="folio-settings-subhead">
        <h3><Gauge size={16} />连接状态与配额</h3>
        <button className="folio-settings-mini-action" type="button" onClick={() => void loadRuntime()} disabled={runtimeLoading}>
          <RefreshCw size={14} className={runtimeLoading ? "spin" : undefined} />
          刷新状态
        </button>
      </div>
      <FolioMetricGrid ariaLabel="连接状态" className="folio-settings-metric-group" items={connectionMetrics} />
      {runtimeError ? <p className="folio-settings-inline-error" role="alert">{runtimeError}</p> : null}
      <FolioMetricGrid ariaLabel="连接状态与配额" className="folio-settings-metric-group is-runtime" items={runtimeMetrics} />
      <FolioMetricGrid ariaLabel="E-Hentai 状态与配额" className="folio-settings-metric-group is-runtime" items={ehMetrics} />

      <div className={`folio-settings-status-band${nh?.api_key_configured ? " is-ready" : " is-attention"}`}>
        <StatusDot ok={Boolean(nh?.api_key_configured)} />
        <span>{nh?.api_key_configured ? "连接配置已就绪，可进行发现与导入。" : "尚未配置 API Key，发现与导入将不可用。"}</span>
      </div>
      </div>
    </section>
  );
}
