import { confirmAction } from "../folio/ui/confirmAction";
import { Activity, BadgeCheck, Cable, Database, Download, Eraser, Eye, EyeOff, FolderSync, Gauge, Globe2, Hash, MessageSquareText, RefreshCw, ShieldCheck, TimerReset } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, type EhentaiRuntimeStats, type MediaLibrary, type NhentaiRuntimeStats } from "../../lib/api";
import { FolioField, FolioToggleRow } from "../folio/ui/FolioPrimitives";
import { FolioMetricGrid, type FolioMetricItem } from "../folio/ui/FolioMetricGrid";
import { StatusDot } from "./settingsHelpers";
import type { SettingsVM } from "./useSettingsState";

export function ConnectionSection({ vm }: { vm: SettingsVM }) {
  const nh = vm.settings?.nhentai;
  const eh = vm.settings?.ehentai;
  const qb = vm.settings?.qbittorrent;
  const lastVerify = nh?.last_verify ?? null;
  const ehLastVerify = eh?.last_verify ?? null;
  const qbLastVerify = qb?.last_verify ?? null;
  const [keyVisible, setKeyVisible] = useState(false);
  const [ehCookieVisible, setEhCookieVisible] = useState(false);
  const [qbPassVisible, setQbPassVisible] = useState(false);
  const [writableLibs, setWritableLibs] = useState<MediaLibrary[]>([]);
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
      const [payload, ehPayload, libsPayload] = await Promise.all([
        api.nhentaiRuntime(),
        api.ehentaiRuntime().catch(() => null),
        api.mediaLibraries().catch(() => null),
      ]);
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setRuntime(payload);
      setEhRuntime(ehPayload);
      if (libsPayload?.result) {
        setWritableLibs(libsPayload.result.filter(lib => lib.enabled && !lib.read_only));
      }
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

  async function clearQbPass() {
    if (!await confirmAction("确定清除已保存的 qBittorrent 登录密码吗？", "清除密码")) return;
    void vm.clearQBittorrentPassword();
  }

  const qbMetrics: FolioMetricItem[] = [
    {
      label: "qBittorrent",
      value: qb?.enabled ? (qb.ready ? "已就绪" : "待补全路径") : "未启用",
      detail: qb?.url || "支持免挂 qB 下载目录的 Docker 交接",
      icon: Download,
      tone: qb?.ready ? "good" : qb?.enabled ? "warning" : "muted",
      valueKind: "text",
    },
    {
      label: "交接与验证",
      value: qbLastVerify ? (qbLastVerify.ok ? `${qbLastVerify.version || "正常"}` : "验证未通过") : "尚未验证",
      detail: qbLastVerify?.message ?? "保存后点击「验证 qBittorrent」探测",
      icon: FolderSync,
      tone: qbLastVerify ? (qbLastVerify.ok ? "good" : "warning") : "muted",
      valueKind: "text",
    },
  ];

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
      <div className="folio-field-matrix">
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

      <div className="connection-ehentai">
        <h3>qBittorrent 种子下载（Docker / rclone 适配）</h3>
        <div className="folio-toggle-list folio-settings-toggle-list">
          <FolioToggleRow
            label="启用 qBittorrent 种子下载"
            copy="无需把宿主机 qBittorrent 下载目录挂载进本容器。下载期在宿主机本地暂存，完成后由 qB 顺序移入下方已映射的交接目录，本应用校验打包 CBZ 迁移入库并自动删除 qB 种子与全部残留。"
            checked={vm.qbEnabled}
            onChange={vm.setQbEnabled}
          />
        </div>
        <div className="folio-field-matrix">
          <label className="folio-field">
            <span>WebUI 地址</span>
            <input
              type="text"
              value={vm.qbUrl}
              onChange={(event) => vm.setQbUrl(event.target.value)}
              placeholder="例如 http://172.17.0.1:8080"
              autoComplete="off"
            />
            <i />
          </label>
          <label className="folio-field">
            <span>分类（Category）</span>
            <input
              type="text"
              value={vm.qbCategory}
              onChange={(event) => vm.setQbCategory(event.target.value)}
              placeholder="默认 nh-archive"
              autoComplete="off"
            />
            <i />
          </label>
          <label className="folio-field">
            <span>用户名</span>
            <input
              type="text"
              value={vm.qbUsername}
              onChange={(event) => vm.setQbUsername(event.target.value)}
              placeholder="qBittorrent WebUI 用户名"
              autoComplete="off"
            />
            <i />
          </label>
          <label className="folio-field">
            <span>密码</span>
            <div className="folio-secret">
              <input
                type={qbPassVisible ? "text" : "password"}
                value={vm.qbPassword}
                onChange={(event) => vm.setQbPassword(event.target.value)}
                placeholder={qb?.password_configured ? "已配置；输入新密码可覆盖" : "qBittorrent WebUI 密码"}
                autoComplete="off"
              />
              <button type="button" aria-label={qbPassVisible ? "隐藏密码" : "显示密码"} onClick={() => setQbPassVisible((v) => !v)}>
                {qbPassVisible ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <i />
          </label>
          <label className="folio-field folio-field-wide">
            <span>宿主机本地暂存目录（可选，不挂载进容器）</span>
            <input
              type="text"
              value={vm.qbTempPath}
              onChange={(event) => vm.setQbTempPath(event.target.value)}
              placeholder="如 /var/lib/qbittorrent/incomplete（留空沿用 qB 默认未完成目录，避免碎片直写 rclone）"
              autoComplete="off"
            />
            <i />
          </label>
          <label className="folio-field folio-field-wide">
            <span>容器内交接目录（使用已映射进容器的 rclone 媒体库或 /data 目录）</span>
            <input
              type="text"
              value={vm.qbHandoffContainerPath}
              onChange={(event) => vm.setQbHandoffContainerPath(event.target.value)}
              placeholder={qb?.default_data_handoff_path || "/data/tmp/qb-handoff"}
              autoComplete="off"
            />
            <i />
          </label>
        </div>

        <div className="connection-qb-presets">
          <span>快选已映射目录：</span>
          {qb?.default_data_handoff_path ? (
            <button type="button" onClick={() => vm.setQbHandoffContainerPath(qb.default_data_handoff_path)}>
              本地暂存 ({qb.default_data_handoff_path})
            </button>
          ) : null}
          {writableLibs.map((lib) => (
            <button key={lib.id} type="button" onClick={() => vm.setQbHandoffContainerPath(lib.root_path)}>
              {lib.name} ({lib.root_path})
            </button>
          ))}
        </div>

        <div className="folio-field-matrix">
          <label className="folio-field folio-field-wide">
            <span>宿主机对应交接路径（上面容器目录在宿主机上的真实路径）</span>
            <input
              type="text"
              value={vm.qbHandoffHostPath}
              onChange={(event) => vm.setQbHandoffHostPath(event.target.value)}
              placeholder="例如宿主机 /mnt/rclone/comics 或 /opt/nhentai/data/tmp/qb-handoff"
              autoComplete="off"
            />
            <i />
          </label>
        </div>

        <div className="folio-settings-inline-actions">
          <button className="folio-line-button" type="button" onClick={() => void vm.verifyQBittorrent()} disabled={vm.loading || vm.dirty || !qb?.url}>
            <RefreshCw size={15} />
            验证 qBittorrent
          </button>
          <button className="folio-line-button" type="button" onClick={clearQbPass} disabled={vm.loading || vm.dirty || !qb?.password_configured}>
            清除密码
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
      <FolioMetricGrid ariaLabel="qBittorrent 状态" className="folio-settings-metric-group is-runtime" items={qbMetrics} />

      <div className={`folio-settings-status-band${nh?.api_key_configured ? " is-ready" : " is-attention"}`}>
        <StatusDot ok={Boolean(nh?.api_key_configured)} />
        <span>{nh?.api_key_configured ? "连接配置已就绪，可进行发现与导入。" : "尚未配置 API Key，发现与导入将不可用。"}</span>
      </div>
      </div>
    </section>
  );
}
