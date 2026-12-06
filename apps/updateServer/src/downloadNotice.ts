// 下载页没有前端框架，脚本只在页面可见时检查同源发布信息。
export const downloadNoticeScript = String.raw`
(() => {
  const support = document.querySelector("[data-support-dialog]");
  for (const button of document.querySelectorAll("[data-open-support]")) {
    button.addEventListener("click", () => support.showModal());
  }
  for (const button of document.querySelectorAll("[data-copy-group]")) {
    button.addEventListener("click", async () => {
      const status = button.parentElement.querySelector("[data-copy-status]");
      try {
        await navigator.clipboard.writeText(button.dataset.copyGroup);
        status.textContent = "已复制群号";
      } catch {
        status.textContent = "请手动复制 " + button.dataset.copyGroup;
      }
    });
  }

  const alert = document.querySelector("[data-release-notice]");
  const checkInterval = 10 * 60 * 1000;
  const minimumGap = 24 * 60 * 60 * 1000;
  const historyKey = "aicci:updateNotice";
  const previousKey = "aicci:downloadRevision";
  const loadedRevision = document.body.dataset.releaseRevision;
  const loadedVersion = document.body.dataset.releaseVersion;
  let history = { seen: [], lastAt: 0 };
  let previous;
  let lastCheck = -Infinity;

  try { previous = localStorage.getItem(previousKey); } catch {}
  function remember(revision) {
    previous = revision;
    try { localStorage.setItem(previousKey, revision); } catch {}
  }
  if (!previous && loadedRevision) remember(loadedRevision);

  function show(revision, version) {
    if (!revision || revision === previous || document.hidden || !alert.hidden) return;
    const id = "download:" + revision;
    try {
      const saved = JSON.parse(localStorage.getItem(historyKey) || "null");
      if (Array.isArray(saved?.seen) && typeof saved.lastAt === "number") history = saved;
    } catch {}
    if (history.seen.includes(id)) {
      remember(revision);
      return;
    }
    const now = Date.now();
    if (history.lastAt <= now && now - history.lastAt < minimumGap) return;
    history = { seen: [...history.seen.slice(-31), id], lastAt: now };
    try { localStorage.setItem(historyKey, JSON.stringify(history)); } catch {}
    remember(revision);

    const refresh = revision !== loadedRevision;
    alert.querySelector("[data-release-message]").textContent = version
      ? "下载页已更新。最新客户端为 v" + version + "，方便时记得更新。"
      : "下载页已更新，可以查看最新内容。";
    alert.querySelector("[data-visit-update]").textContent = refresh ? "刷新下载页" : "查看下载";
    alert.querySelector("[data-visit-update]").onclick = () => {
      alert.hidden = true;
      if (refresh) window.location.reload();
      else document.querySelector("#clientDownloads").scrollIntoView();
    };
    alert.hidden = false;
  }

  function consider(revision, version) {
    if (navigator.locks) void navigator.locks.request(historyKey, () => show(revision, version)).catch(() => show(revision, version));
    else show(revision, version);
  }

  async function check() {
    if (document.hidden || Date.now() - lastCheck < checkInterval) return;
    lastCheck = Date.now();
    try {
      const response = await fetch("downloads.json", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const release = (await response.json()).release;
      if (typeof release?.id === "string" && /^[\w.+:-]{1,160}$/.test(release.id))
        consider(release.id, typeof release.version === "string" ? release.version : "");
    } catch {}
  }

  alert.querySelector("[data-dismiss-update]").addEventListener("click", () => { alert.hidden = true; });
  setTimeout(() => {
    if (loadedRevision) consider(loadedRevision, loadedVersion);
    void check();
  }, 1800);
  setInterval(check, checkInterval);
  document.addEventListener("visibilitychange", check);
})();
`;
