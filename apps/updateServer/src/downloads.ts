import { readdirSync, lstatSync } from "@toonflow/file";
import { communityGroupName, communityGroupNumber } from "@toonflow/assets/community";
import { downloadNoticeScript } from "@/downloadNotice";
import { join } from "node:path";

export type DownloadPlatform = "windows" | "macos" | "linux" | "android";
export type DownloadArch = "x64" | "arm64";

export type DownloadAsset = {
  platform: DownloadPlatform;
  arch: DownloadArch;
  version: string;
  file: string;
  size: number;
  label: string;
};

const platformOrder: DownloadPlatform[] = ["windows", "macos", "linux", "android"];

// ACT: 只认打包脚本产出的安装包命名，避免把清单、补丁和更新归档暴露成下载项。
function parseAsset(name: string): Omit<DownloadAsset, "size"> | null {
  let match = /^aicci-([0-9][0-9A-Za-z.+-]*)-linux-(x64|arm64)\.deb$/i.exec(name);
  if (match) return { platform: "linux", arch: match[2]!.toLowerCase() as DownloadArch, version: match[1]!, file: name, label: "Deb 安装包" };
  match = /^aicci-([0-9][0-9A-Za-z.+-]*)-macos-(x64|arm64)\.pkg$/i.exec(name);
  if (match) return { platform: "macos", arch: match[2]!.toLowerCase() as DownloadArch, version: match[1]!, file: name, label: "PKG 安装包" };
  match = /^aicci-([0-9][0-9A-Za-z.+-]*)(?:-win-(x64|arm64))?-Setup\.exe$/i.exec(name);
  if (match) return { platform: "windows", arch: (match[2] ?? "x64").toLowerCase() as DownloadArch, version: match[1]!, file: name, label: "安装程序" };
  // ACT: Android 只构建 arm64-v8a，用独立前缀命名，与桌面包区分。
  match = /^aicci-([0-9][0-9A-Za-z.+-]*)-android-(arm64)\.apk$/i.exec(name);
  if (match) return { platform: "android", arch: "arm64", version: match[1]!, file: name, label: "APK 安装包" };
  return null;
}

function versionParts(version: string) {
  return version.split(/[.+-]/).map(part => (/^\d+$/.test(part) ? Number(part) : part));
}

function compareVersion(left: string, right: string) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const one = a[index];
    const other = b[index];
    if (one === other) continue;
    if (one === undefined) return -1;
    if (other === undefined) return 1;
    if (typeof one === "number" && typeof other === "number") return one - other;
    return String(one).localeCompare(String(other));
  }
  return 0;
}

// 同一平台同一架构只展示最高版本，旧包仍留在磁盘上供增量更新使用。
export function listDownloads(publicDirectory: string) {
  let names: string[] = [];
  try {
    names = readdirSync(publicDirectory);
  } catch {
    return [] as DownloadAsset[];
  }
  const latest = new Map<string, DownloadAsset>();
  for (const name of names.sort()) {
    const parsed = parseAsset(name);
    if (!parsed) continue;
    const info = lstatSync(join(publicDirectory, name), { throwIfNoEntry: false });
    if (!info?.isFile()) continue;
    const key = `${parsed.platform}-${parsed.arch}`;
    const existing = latest.get(key);
    if (existing && compareVersion(existing.version, parsed.version) >= 0) continue;
    latest.set(key, { ...parsed, size: info.size });
  }
  return [...latest.values()].sort((left, right) =>
    platformOrder.indexOf(left.platform) - platformOrder.indexOf(right.platform)
    || left.arch.localeCompare(right.arch));
}

export function findDownload(publicDirectory: string, name: string) {
  return listDownloads(publicDirectory).find(asset => asset.file === name) ?? null;
}

function formatSize(bytes: number) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

const platformMeta: Record<DownloadPlatform, { name: string; icon: string; note: string }> = {
  windows: {
    name: "Windows",
    icon: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><path d="M3 5.6l7.4-1v7.1H3zM11.6 4.4L21 3.2v8.5h-9.4zM3 12.9h7.4v7.1L3 19zM11.6 12.9H21v8.5l-9.4-1.2z"/></svg>',
    note: "Windows 10 / 11",
  },
  macos: {
    name: "macOS",
    icon: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><path d="M16.4 12.7c0-2.2 1.8-3.2 1.9-3.3-1-1.5-2.6-1.7-3.2-1.7-1.3-.1-2.6.8-3.3.8-.7 0-1.7-.8-2.9-.8-1.5 0-2.8.9-3.6 2.2-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4-.1 0-2.1-.9-2.1-3.4zM14.3 6.1c.6-.7 1-1.8.9-2.8-1 0-2.1.6-2.8 1.4-.6.7-1.1 1.8-1 2.8 1.1.1 2.2-.6 2.9-1.4z"/></svg>',
    note: "Apple 芯片与 Intel",
  },
  linux: {
    name: "Linux",
    icon: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7.2 9.4l3.1 2.6-3.1 2.6M13.2 15h3.8"/></svg>',
    note: "Debian / Ubuntu",
  },
  android: {
    name: "Android",
    icon: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="7" width="12" height="13" rx="2.5"/><path d="M9 7l-1.2-2M15 7l1.2-2M3.5 12v4M20.5 12v4"/></svg>',
    note: "Android 8+ · ARM64 手机 / 平板",
  },
};

const archName: Record<DownloadArch, string> = { x64: "x64", arm64: "ARM64" };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

function renderPlatform(platform: DownloadPlatform, assets: DownloadAsset[], mirrorBase: string) {
  const meta = platformMeta[platform];
  // ACT: 火山 TOS 默认/传输加速域名禁止公网分发 APK（合规要求绑定 CNAME 自定义域名），
  // 因此 Android 固定走本站下载，不启用镜像；其余桌面平台照常走 TOS 加速。
  const useMirror = Boolean(mirrorBase) && platform !== "android";
  const own = assets.filter(asset => asset.platform === platform);
  const body = own.length
    ? own.map(asset => {
        const primaryHref = useMirror
          ? `${mirrorBase}/${encodeURIComponent(asset.file)}`
          : `download/${encodeURIComponent(asset.file)}`;
        const backup = useMirror
          ? `<a class="backupLink" href="download/${encodeURIComponent(asset.file)}" download>备用线路（本站）</a>`
          : "";
        return `
        <div class="asset">
          <a class="downloadButton" href="${escapeHtml(primaryHref)}" download${useMirror ? ' rel="noopener"' : ""}>
            <span class="arch">${archName[asset.arch]}</span>
            <span class="meta">${escapeHtml(asset.version)} · ${formatSize(asset.size)}</span>
            <span class="action">${useMirror ? "高速下载" : "下载"}</span>
          </a>${backup}
        </div>`;
      }).join("")
    : `<div class="empty">暂未提供，稍后开放</div>`;
  // ACT: 各平台补充安装说明，避免用户误以为需要编译或不清楚如何安装。
  let hint = "";
  if (platform === "linux" && own.length) {
    hint = `<p class="cardHint">下载后双击或用 <code>sudo apt install ./${escapeHtml(own[0]!.file)}</code> 安装，首次安装会自动补齐运行时（约 51 MB），无需编译。</p>`;
  } else if (platform === "android" && own.length) {
    hint = `<p class="cardHint">下载 APK 到手机直接安装，首次需允许「安装未知来源应用」。仅支持 ARM64 设备（绝大多数 Android 8+ 手机 / 平板），使用内置默认签名，覆盖安装不会清除数据。</p>`;
  }
  return `
      <section class="card">
        <header>
          <span class="platformIcon" aria-hidden="true">${meta.icon}</span>
          <div>
            <h2>${meta.name}</h2>
            <p>${meta.note}</p>
          </div>
        </header>
        <div class="buttons">${body}</div>${hint}
      </section>`;
}

export function latestDownloadVersion(assets: DownloadAsset[]) {
  return assets.map(asset => asset.version).sort(compareVersion).at(-1) ?? "";
}

export function renderDownloadPage(assets: DownloadAsset[], mirrorBase = "", revision = "") {
  const mirror = mirrorBase.replace(/\/+$/, "");
  const version = latestDownloadVersion(assets);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>AICCI 客户端下载</title>
<style>
  :root { color-scheme: dark; --bg: #0c0d10; --panel: #15171c; --panel-hover: #1c1f26; --line: #262a33; --text: #f2f4f8; --muted: #9aa3b2; --brand: #4c8dff; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: radial-gradient(1200px 600px at 50% -10%, #16203a 0%, var(--bg) 60%); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  main { width: min(920px, calc(100% - 40px)); margin: 0 auto; padding: 72px 0 56px; }
  .brand { display: flex; align-items: center; gap: 12px; justify-content: center; font-size: 15px; letter-spacing: .18em; color: var(--muted); text-transform: uppercase; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--brand); box-shadow: 0 0 22px var(--brand); }
  h1 { margin: 22px 0 10px; text-align: center; font-size: clamp(28px, 5vw, 40px); font-weight: 650; letter-spacing: -.02em; }
  .lead { margin: 0 0 8px; text-align: center; color: var(--muted); font-size: 15px; }
  .version { margin: 0 0 44px; text-align: center; color: var(--muted); font-size: 13px; }
  .grid { display: grid; gap: 16px; }
  .supportCard { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; margin-bottom: 22px; padding: 18px 22px; border: 1px solid #3f5e8b; border-radius: 18px; background: linear-gradient(115deg, #172641, #151b27); }
  .supportIcon { display: grid; flex: none; width: 48px; height: 48px; place-items: center; border-radius: 14px; color: #b2d4ff; background: #254671; }
  .supportCopy { flex: 1 1 230px; }
  .supportCopy h2 { margin: 0; font-size: 16px; }
  .supportNumber { display: flex; gap: 8px 12px; flex-wrap: wrap; align-items: baseline; margin: 4px 0; }
  .supportNumber strong { font-size: 27px; font-variant-numeric: tabular-nums; }
  .supportCopy p, .supportNumber small { margin: 0; color: #b4c4db; font-size: 13px; }
  .supportActions, .noticeActions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .supportActions [role="status"] { width: 100%; color: var(--muted); font-size: 12px; }
  .supportActions [role="status"]:empty { display: none; }
  .control { color: var(--text); padding: 9px 13px; border: 1px solid #44638b; border-radius: 9px; background: #1e2b3e; font: inherit; font-size: 13px; cursor: pointer; }
  .control:hover { background: #2a4262; }
  .control.primary { color: #0c1830; background: #a8caff; border-color: transparent; font-weight: 650; }
  .control:focus-visible { outline: 2px solid #a8caff; outline-offset: 2px; }
  .supportDialog { max-width: min(388px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); padding: 18px; border: 1px solid #3f5e8b; border-radius: 16px; background: var(--panel); color: var(--text); text-align: center; }
  .supportDialog::backdrop { background: #05090cbb; }
  .supportDialog h2 { margin: 0 0 6px; font-size: 19px; }
  .supportDialog p { margin: 8px 0; color: var(--muted); font-size: 13px; }
  .supportDialog img { display: block; width: min(100%, 310px); height: auto; max-height: 65vh; object-fit: contain; background: #fff; border-radius: 8px; }
  .supportDialog form { margin-top: 12px; }
  .releaseNotice { position: fixed; inset-inline-end: 16px; bottom: 16px; width: min(340px, calc(100vw - 32px)); padding: 16px; border: 1px solid #3f5e8b; border-radius: 12px; background: #182133; box-shadow: 0 8px 26px #05070c90; }
  .releaseNotice p { margin: 6px 0 12px; color: #b4c4db; font-size: 13px; }
  .noticeActions { justify-content: flex-end; }
  .card { border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, rgba(255,255,255,.02), transparent), var(--panel); padding: 22px; }
  .card header { display: flex; align-items: center; gap: 14px; margin-bottom: 18px; }
  .platformIcon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px; background: #20242c; font-size: 21px; }
  .card h2 { margin: 0 0 3px; font-size: 17px; font-weight: 620; }
  .card p { margin: 0; color: var(--muted); font-size: 13px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 10px; }
  .downloadButton { display: flex; align-items: center; gap: 12px; flex: 1 1 240px; padding: 12px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-hover); color: inherit; text-decoration: none; transition: border-color .15s, background-color .15s, transform .15s; }
  .downloadButton:hover { border-color: #3d4a63; background: #22262f; transform: translateY(-1px); }
  .downloadButton:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
  .asset { flex: 1 1 240px; display: flex; flex-direction: column; gap: 6px; }
  .asset .downloadButton { flex: 1 1 auto; }
  .backupLink { align-self: flex-start; color: var(--muted); font-size: 12px; text-decoration: none; border-bottom: 1px dashed var(--line); }
  .backupLink:hover { color: var(--brand); border-color: var(--brand); }
  .backupLink:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
  .arch { font-weight: 620; font-size: 14px; min-width: 52px; }
  .meta { color: var(--muted); font-size: 12.5px; flex: 1; }
  .action { color: var(--brand); font-size: 13.5px; font-weight: 600; }
  .empty { flex: 1; padding: 12px 16px; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); font-size: 13px; }
  .cardHint { margin: 14px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
  .cardHint code { padding: 2px 6px; border: 1px solid var(--line); border-radius: 6px; background: #1b1f27; color: #cfd8e6; font-size: 12px; word-break: break-all; }
  footer { margin-top: 40px; text-align: center; color: var(--muted); font-size: 12.5px; line-height: 1.9; }
  footer a { color: #a9c4ff; text-decoration: none; }
  footer a:hover { text-decoration: underline; }
  @media (max-width: 560px) { main { padding-top: 40px; } .card, .supportCard { padding: 15px; } .supportCopy { flex-basis: calc(100% - 64px); } }
</style>
</head>
<body data-release-revision="${escapeHtml(revision)}" data-release-version="${escapeHtml(version)}">
<main>
  <div class="brand"><span class="dot"></span> AICCI</div>
  <h1>下载 AICCI 客户端</h1>
  <p class="lead">选择你的系统，安装后填入 AICCI API 密钥即可使用。</p>
  <p class="version">${version ? `最新版本 v${escapeHtml(version)}` : "安装包正在准备中"}</p>
  <section class="supportCard" aria-labelledby="communityTitle">
    <span class="supportIcon" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10a7 7 0 0 1-7 7H8l-4 3v-6a6 6 0 0 1 6-11h3a7 7 0 0 1 7 7Z"/><path d="M8 9h8m-8 4h5"/></svg></span>
    <div class="supportCopy">
      <h2 id="communityTitle">AICCI 官方 QQ 群</h2>
      <div class="supportNumber"><strong>${communityGroupNumber}</strong><small>${communityGroupName}</small></div>
      <p>更新通知、安装答疑与客服支持</p>
    </div>
    <div class="supportActions">
      <button class="control primary" type="button" data-open-support>扫码加群</button>
      <button class="control" type="button" data-copy-group="${communityGroupNumber}">复制群号</button>
      <span role="status" data-copy-status></span>
    </div>
  </section>
  <div id="clientDownloads" class="grid">${platformOrder.map(platform => renderPlatform(platform, assets, mirror)).join("")}</div>
  <footer>
    安装包内已内置更新通道，后续版本可在客户端内直接升级。<br>
    <button class="control" type="button" data-open-support>扫码找客服</button><br>
    接口文档：<a href="https://api.lolol1010.icu/docs/" rel="noopener">api.lolol1010.icu/docs</a>
  </footer>
</main>
<dialog class="supportDialog" data-support-dialog aria-labelledby="supportTitle">
  <h2 id="supportTitle">扫码找客服</h2>
  <p>${communityGroupName} · ${communityGroupNumber}</p>
  <img src="supportQr.jpg" loading="lazy" alt="扫描二维码加入 AICCI 官方 QQ 群 ${communityGroupNumber}" width="1151" height="2048">
  <p>打开 QQ 扫码或搜索群号，进群后可咨询客服。</p>
  <form method="dialog"><button class="control" type="submit">关闭</button></form>
</dialog>
<section class="releaseNotice" data-release-notice aria-label="更新提醒" aria-live="polite" hidden>
  <strong>有新版本</strong>
  <p data-release-message></p>
  <div class="noticeActions">
    <button class="control" type="button" data-dismiss-update>稍后</button>
    <button class="control primary" type="button" data-visit-update>查看下载</button>
  </div>
</section>
<script>${downloadNoticeScript}</script>
</body>
</html>`;
}
