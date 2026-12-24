import { BookOpen, X } from "lucide-react";
import { useRef } from "react";
import { createPortal } from "react-dom";

import { useNativeDialog } from "../../lib/useNativeDialog";

export function EhentaiCookieGuideDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dismiss = useNativeDialog(dialogRef, onClose);

  return createPortal(
    <dialog ref={dialogRef} className="connection-eh-guide-dialog" aria-label="E-Hentai Cookie 获取配置教程">
      <header className="connection-eh-guide-dialog-head">
        <div>
          <h3><BookOpen size={17} />E-Hentai / ExHentai Cookie 获取教程</h3>
          <p>配置个人账号 Cookie 后可按账号等级获得更高的每日浏览与下载配额，保存后点击验证可查看实际额度。</p>
        </div>
        <button type="button" aria-label="关闭教程窗口" onClick={dismiss}>
          <X size={18} />
        </button>
      </header>

      <div className="connection-eh-guide-dialog-body">
        <ol className="connection-eh-guide-steps">
          <li>
            <strong>登录 E-Hentai 账号</strong>：在浏览器打开并登录{" "}
            <a href="https://e-hentai.org" target="_blank" rel="noopener noreferrer">e-hentai.org</a>。
            如需使用里站，登录后再打开一次{" "}
            <a href="https://exhentai.org" target="_blank" rel="noopener noreferrer">exhentai.org</a>{" "}
            确认能够正常显示页面（非 Sad Panda）。
          </li>
          <li>
            <strong>打开浏览器开发者工具</strong>：在页面按 <kbd>F12</kbd>（macOS 为 <kbd>⌥⌘I</kbd>），切换到{" "}
            <strong>Application → Cookies</strong>（Firefox 为 <strong>存储 → Cookie</strong>）。
          </li>
          <li>
            <strong>复制对应字段填入设置页</strong>（在左侧域名列表中选中 <code>e-hentai.org</code>，里站请选中 <code>exhentai.org</code>）：
            <ul className="connection-eh-guide-fields">
              <li><code>ipb_member_id</code>：账号数字 ID（表站 / 里站均需填写）</li>
              <li><code>ipb_pass_hash</code>：登录哈希凭证（与 <code>ipb_member_id</code> 成对使用）</li>
              <li><code>igneous</code>：仅访问 ExHentai 里站需要（注意不要填 <code>mystery</code>，且需开启「启用 ExHentai」开关）</li>
            </ul>
          </li>
          <li>
            <strong>保存并验证</strong>：关闭本窗口后点击页面底部「保存设置」，再点击「验证 E-Hentai」即可查看连接状态与当前账号的实时图片配额。
          </li>
        </ol>

        <div className="connection-eh-guide-tip">
          <strong>安全提示：</strong>Cookie 等同于账号登录凭证，仅保存在本机 SQLite 配置中且接口不会回传明文，请勿随意截图或泄露给他人。
        </div>
      </div>

      <footer className="connection-eh-guide-dialog-foot">
        <button type="button" className="folio-line-button is-primary" data-dialog-focus="" onClick={dismiss}>
          我知道了
        </button>
      </footer>
    </dialog>,
    document.querySelector(".folio") ?? document.body,
  );
}
