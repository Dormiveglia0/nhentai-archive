import { confirmAction } from "../folio/ui/confirmAction";
import { Activity, BadgeCheck, Cable, CircleHelp, Database, Eraser, Eye, EyeOff, Gauge, Globe2, Hash, MessageSquareText, RefreshCw, ShieldCheck, TimerReset } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { api, type EhentaiRuntimeStats, type NhentaiRuntimeStats } from "../../lib/api";
import { FolioField, FolioToggleRow } from "../folio/ui/FolioPrimitives";
import { FolioMetricGrid, type FolioMetricItem } from "../folio/ui/FolioMetricGrid";
import { EhentaiCookieGuideDialog } from "./EhentaiCookieGuideDialog";
import { StatusDot } from "./settingsHelpers";
import type { SettingsVM } from "./useSettingsState";

export function ConnectionSection({ vm }: { vm: SettingsVM }) {
  const nh = vm.settings?.nhentai;
  const eh = vm.settings?.ehentai;
  const lastVerify = nh?.last_verify ?? null;
  const ehLastVerify = eh?.last_verify ?? null;
  const idPrefix = useId();

  const [keyVisible, setKeyVisible] = useState(false);
  const [ehMemberVisible, setEhMemberVisible] = useState(false);
  const [ehPassVisible, setEhPassVisible] = useState(false);
  const [ehIgneousVisible, setEhIgneousVisible] = useState(false);
  const [ehGuideOpen, setEhGuideOpen] = useState(false);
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
      const [nhResult, ehResult] = await Promise.allSettled([
        api.nhentaiRuntime(),
        api.ehentaiRuntime(),
      ]);
      if (!mountedRef.current || requestId !== requestRef.current) return;
      const errors: string[] = [];
      if (nhResult.status === "fulfilled") setRuntime(nhResult.value);
      else {
        setRuntime(null);
        errors.push(`nhentai：${nhResult.reason instanceof Error ? nhResult.reason.message : String(nhResult.reason)}`);
      }
      if (ehResult.status === "fulfilled") setEhRuntime(ehResult.value);
      else {
        setEhRuntime(null);
        errors.push(`E-Hentai：${ehResult.reason instanceof Error ? ehResult.reason.message : String(ehResult.reason)}`);
      }
      if (errors.length) setRuntimeError(errors.join("；"));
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
  }, [loadRuntime, vm.settings]);

  async function clearKey() {
    if (!await confirmAction("确定清除已保存的 NH API Key 吗？环境变量中的 Key 不会被删除。", "清除密钥")) return;
    void vm.clearKey().then(loadRuntime);
  }

  async function clearEhCookies() {
    if (!await confirmAction("确定清除已保存的 E-Hentai / ExHentai Cookie 吗？清除后将回退到匿名表站模式。", "清除 Cookie")) return;
    void vm.clearEhentaiCookies().then(loadRuntime);
  }

  const anyEhCredential = Boolean(
    eh?.ipb_member_id_configured || eh?.ipb_pass_hash_configured || eh?.igneous_configured,
  );
  const savedProxy = eh?.proxy_url ?? "";
  const proxyMasked = savedProxy.includes("***");

  const nhMetrics: FolioMetricItem[] = [
    {
      label: "连接状态",
      value: nh?.api_key_configured ? "已配置" : "未配置",
      detail: nh?.api_key_configured ? `来源：${nh.api_key_source}` : "nhentai 发现与导入暂不可用",
      icon: Cable,
      tone: nh?.api_key_configured ? "good" : "warning",
      valueKind: "text",
    },
    {
      label: "最近验证",
      value: lastVerify ? (lastVerify.ok ? "验证通过" : "验证失败") : "尚未验证",
      detail: lastVerify?.message ?? "点击验证连接测试",
      icon: BadgeCheck,
      tone: lastVerify ? (lastVerify.ok ? "good" : "danger") : "muted",
      valueKind: "text",
    },
    {
      label: "缓存 / 冷却",
      value: runtime ? `${runtime.cache_active_entries} / ${runtime.cache_entries}` : "—",
      detail: runtime?.cooldown_active ? `限流冷却约 ${runtime.cooldown_remaining_seconds} 秒` : (runtime?.cdn_configured ? "CDN 已解析 · 无冷却" : "无冷却"),
      icon: runtime?.cooldown_active ? TimerReset : Database,
      tone: runtime?.cooldown_active ? "warning" : "neutral",
      valueKind: "text",
    },
    {
      label: "运行状态",
      value: <StatusDot ok={Boolean(nh?.api_key_configured) && !(runtime?.cooldown_active ?? false)} />,
      detail: lastVerify?.status_code ? `HTTP ${lastVerify.status_code}` : (nh?.api_key_configured ? "就绪" : "等待 API Key"),
      icon: lastVerify?.status_code ? Hash : Activity,
      tone: Boolean(nh?.api_key_configured) && !(runtime?.cooldown_active ?? false) ? "good" : "muted",
      valueKind: "text",
    },
  ];

  const ehMetrics: FolioMetricItem[] = [
    {
      label: "当前站点",
      value: ehRuntime?.host ?? eh?.host ?? "e-hentai.org",
      detail: eh?.cookies_configured ? "已配置账号 Cookie" : (anyEhCredential ? "Cookie 未填写完整，当前匿名" : "匿名表站模式"),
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
      detail: ehLastVerify?.image_limits ? "已用 / 当前账号上限" : "配置 Cookie 并验证后显示",
      icon: Gauge,
      tone: ehLastVerify?.image_limits && ehLastVerify.image_limits.used >= ehLastVerify.image_limits.limit * 0.9 ? "warning" : "neutral",
      valueKind: "text",
    },
    {
      label: "E-Hentai 缓存",
      value: ehRuntime ? `${ehRuntime.cache_active_entries} / ${ehRuntime.cache_entries}` : "—",
      detail: ehRuntime?.cooldown_active ? `冷却 ${ehRuntime.cooldown_remaining_seconds} 秒` : `雪碧图 ${ehRuntime?.sprite_cache_entries ?? 0} 张`,
      icon: MessageSquareText,
      tone: ehRuntime?.cooldown_active ? "warning" : "neutral",
      valueKind: "text",
    },
  ];

  const nhKeyId = `${idPrefix}-nh-key`;
  const ehMemberId = `${idPrefix}-eh-member`;
  const ehPassId = `${idPrefix}-eh-pass`;
  const ehIgneousId = `${idPrefix}-eh-igneous`;
  const ehProxyId = `${idPrefix}-eh-proxy`;

  return (
    <section className="folio-settings-section settings-connection-providers" aria-label="数据源与连接配置">
      {runtimeError ? <p className="folio-settings-inline-error" role="alert">{runtimeError}</p> : null}

      {/* Provider 1: nhentai */}
      <article className="connection-provider-band" aria-label="nhentai 数据源">
        <div className="connection-provider-head">
          <div className="connection-provider-title">
            <span className="connection-provider-index" aria-hidden="true">01</span>
            <h3>nhentai</h3>
            <span className={`connection-provider-pill${nh?.api_key_configured ? " is-ready" : ""}`}>
              <StatusDot ok={Boolean(nh?.api_key_configured)} />
              {nh?.api_key_configured ? "已配置" : "未配置"}
            </span>
          </div>
          <button className="folio-settings-mini-action" type="button" onClick={() => void loadRuntime()} disabled={runtimeLoading}>
            <RefreshCw size={14} className={runtimeLoading ? "spin" : undefined} />
            刷新运行态
          </button>
        </div>

        <div className="connection-provider-grid">
          <div className="connection-provider-form">
            <div className="folio-field-matrix">
              <div className="folio-field folio-field-wide">
                <label className="connection-field-label" htmlFor={nhKeyId}>NH API Key</label>
                <div className="folio-secret">
                  <input
                    id={nhKeyId}
                    type={keyVisible ? "text" : "password"}
                    value={vm.apiKey}
                    onChange={(event) => vm.setApiKey(event.target.value)}
                    placeholder={nh?.api_key_configured ? "已配置；输入新 Key 可覆盖" : "输入 NH API Key"}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    aria-label={keyVisible ? "隐藏 NH API Key" : "显示 NH API Key"}
                    aria-pressed={keyVisible}
                    onClick={() => setKeyVisible((value) => !value)}
                  >
                    {keyVisible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <i />
              </div>
            </div>

            <div className="folio-settings-inline-actions">
              <button className="folio-line-button" type="button" onClick={() => void vm.verify().then(loadRuntime)} disabled={vm.loading || vm.dirty || !nh?.api_key_configured}>
                <RefreshCw size={15} />
                验证连接
              </button>
              <button className="folio-line-button" type="button" onClick={() => void vm.clearCache().then(loadRuntime)} disabled={vm.loading}>
                <Eraser size={15} />
                清除远端缓存
              </button>
              <button className="folio-line-button" type="button" onClick={clearKey} disabled={vm.loading || vm.dirty || !nh?.api_key_configured}>
                清除 Key
              </button>
              {vm.dirty ? <span className="folio-settings-action-hint">请先保存修改后再验证</span> : null}
            </div>

            <details className="connection-runtime">
              <summary>服务器与请求参数</summary>
              <div className="folio-field-matrix">
                <FolioField label="Base URL" value={nh?.base_url ?? ""} readOnly />
                <FolioField label="请求超时（秒）" value={nh ? String(nh.request_timeout) : ""} readOnly />
                <FolioField label="User-Agent" value={nh?.user_agent ?? ""} readOnly wide />
              </div>
            </details>
          </div>

          <div className="connection-provider-health">
            <FolioMetricGrid ariaLabel="nhentai 连接状态与运行态" className="folio-settings-metric-group" items={nhMetrics} />
          </div>
        </div>
      </article>

      {/* Provider 2: E-Hentai / ExHentai */}
      <article className="connection-provider-band" aria-label="E-Hentai 与 ExHentai 数据源">
        <div className="connection-provider-head">
          <div className="connection-provider-title">
            <span className="connection-provider-index" aria-hidden="true">02</span>
            <h3>E-Hentai / ExHentai</h3>
            <span className="connection-provider-pill is-ready">
              <StatusDot ok={true} />
              {eh?.cookies_configured ? (eh.host === "exhentai.org" ? "ExHentai 里站" : "已登录表站") : "匿名表站可用"}
            </span>
          </div>
          <button
            type="button"
            className="folio-settings-mini-action"
            onClick={() => setEhGuideOpen(true)}
          >
            <CircleHelp size={14} />
            Cookie 获取教程
          </button>
        </div>

        <div className="connection-provider-grid">
          <div className="connection-provider-form">
            <div className="folio-toggle-list folio-settings-toggle-list connection-exhentai-toggle">
              <FolioToggleRow
                label="启用 ExHentai（里站）"
                copy="需要同时配置 ipb_member_id、ipb_pass_hash 与 igneous Cookie；未配置完整时自动使用 e-hentai.org 表站。"
                checked={vm.ehUseExhentai}
                onChange={vm.setEhUseExhentai}
              />
            </div>

            <div className="folio-field-matrix">
              <div className="folio-field">
                <div className="connection-field-label-row">
                  <label className="connection-field-label" htmlFor={ehMemberId}>ipb_member_id</label>
                  <button
                    type="button"
                    className="connection-eh-help-btn"
                    aria-label="查看 E-Hentai Cookie 获取配置教程"
                    title="Cookie 获取配置教程"
                    onClick={() => setEhGuideOpen(true)}
                  >
                    <CircleHelp size={14} />
                  </button>
                </div>
                <div className="folio-secret">
                  <input
                    id={ehMemberId}
                    type={ehMemberVisible ? "text" : "password"}
                    value={vm.ehMemberId}
                    onChange={(event) => vm.setEhMemberId(event.target.value)}
                    placeholder={eh?.ipb_member_id_configured ? "已配置；输入新值可覆盖" : "可选，提升图片配额"}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    aria-label={ehMemberVisible ? "隐藏 ipb_member_id" : "显示 ipb_member_id"}
                    aria-pressed={ehMemberVisible}
                    onClick={() => setEhMemberVisible((v) => !v)}
                  >
                    {ehMemberVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <i />
              </div>

              <div className="folio-field">
                <div className="connection-field-label-row">
                  <label className="connection-field-label" htmlFor={ehPassId}>ipb_pass_hash</label>
                </div>
                <div className="folio-secret">
                  <input
                    id={ehPassId}
                    type={ehPassVisible ? "text" : "password"}
                    value={vm.ehPassHash}
                    onChange={(event) => vm.setEhPassHash(event.target.value)}
                    placeholder={eh?.ipb_pass_hash_configured ? "已配置；输入新值可覆盖" : "可选，与 member_id 成对使用"}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    aria-label={ehPassVisible ? "隐藏 ipb_pass_hash" : "显示 ipb_pass_hash"}
                    aria-pressed={ehPassVisible}
                    onClick={() => setEhPassVisible((v) => !v)}
                  >
                    {ehPassVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <i />
              </div>

              <div className="folio-field">
                <div className="connection-field-label-row">
                  <label className="connection-field-label" htmlFor={ehIgneousId}>igneous（里站）</label>
                </div>
                <div className="folio-secret">
                  <input
                    id={ehIgneousId}
                    type={ehIgneousVisible ? "text" : "password"}
                    value={vm.ehIgneous}
                    onChange={(event) => vm.setEhIgneous(event.target.value)}
                    placeholder={eh?.igneous_configured ? "已配置；输入新值可覆盖" : "仅访问 ExHentai 时需要"}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    aria-label={ehIgneousVisible ? "隐藏 igneous" : "显示 igneous"}
                    aria-pressed={ehIgneousVisible}
                    onClick={() => setEhIgneousVisible((v) => !v)}
                  >
                    {ehIgneousVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <i />
              </div>

              <div className="folio-field">
                <div className="connection-field-label-row">
                  <label className="connection-field-label" htmlFor={ehProxyId}>代理地址（可选）</label>
                  {proxyMasked && !vm.ehClearProxy ? (
                    <button
                      type="button"
                      className="connection-proxy-clear"
                      onClick={() => {
                        vm.setEhClearProxy(true);
                        vm.setEhProxyUrl("");
                      }}
                    >
                      清除代理
                    </button>
                  ) : null}
                </div>
                <input
                  id={ehProxyId}
                  type="text"
                  value={vm.ehProxyUrl}
                  onChange={(event) => vm.setEhProxyUrl(event.target.value)}
                  placeholder={
                    vm.ehClearProxy
                      ? "保存后将清除已配置的代理"
                      : proxyMasked
                        ? `已配置 ${savedProxy}；留空保留，输入新地址覆盖`
                        : "例如 http://127.0.0.1:7890，留空直连"
                  }
                  autoComplete="off"
                />
                <i />
              </div>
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
              <button className="folio-line-button" type="button" onClick={clearEhCookies} disabled={vm.loading || vm.dirty || !anyEhCredential}>
                清除 Cookie
              </button>
              {vm.dirty ? <span className="folio-settings-action-hint">请先保存修改后再验证</span> : null}
            </div>
          </div>

          <div className="connection-provider-health">
            <FolioMetricGrid ariaLabel="E-Hentai 状态与配额" className="folio-settings-metric-group" items={ehMetrics} />
          </div>
        </div>
      </article>

      {ehGuideOpen ? <EhentaiCookieGuideDialog onClose={() => setEhGuideOpen(false)} /> : null}
    </section>
  );
}
