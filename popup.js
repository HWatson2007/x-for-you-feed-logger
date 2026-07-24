"use strict";
const $ = (id) => document.getElementById(id);
const sessionCount = $("session-count"),
  recordCount = $("record-count"),
  latestSession = $("latest-session"),
  status = $("status");
const exportAll = $("export-all-json"),
  exportLatestJson = $("export-latest-json"),
  exportLatestCsv = $("export-latest-csv"),
  refreshButton = $("refresh-stats"),
  clearAll = $("clear-all");
let cacheData = null,
  cacheSessions = [];
function setStatus(message, type = "") {
  status.textContent = message;
  status.className = type;
}
function safeTimestamp(value = new Date().toISOString()) {
  return value.replaceAll(":", "-").replaceAll(".", "-");
}
function normalize(data) {
  const index = Array.isArray(data.sessionIndex) ? data.sessionIndex : [];
  const sessions = index
    .map((id) => data[`session:${id}`])
    .filter((s) => s && Array.isArray(s.records));
  return { index, sessions };
}
function latest(sessions) {
  return sessions.length
    ? [...sessions]
        .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
        .at(-1)
    : null;
}
function setButtons(enabled) {
  for (const b of [exportAll, exportLatestJson, exportLatestCsv, clearAll])
    b.disabled = !enabled;
}
async function refreshStats() {
  setStatus("正在读取本地数据…");
  const data = await chrome.storage.local.get(null);
  const { sessions } = normalize(data);
  const newest = latest(sessions);
  const total = sessions.reduce((n, s) => n + s.records.length, 0);
  cacheData = data;
  cacheSessions = sessions;
  sessionCount.textContent = String(sessions.length);
  recordCount.textContent = String(total);
  latestSession.textContent = newest
    ? `${newest.records.length} 条 · ${new Date(newest.startedAt).toLocaleString()}`
    : "暂无数据";
  setButtons(sessions.length > 0);
  setStatus("统计已更新。", "success");
}
async function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({ url, filename, saveAs: true });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
function bundle(data, sessions) {
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    extensionVersion: "0.3.0",
    sessionCount: sessions.length,
    totalRecordCount: sessions.reduce((n, s) => n + s.records.length, 0),
    sessionIndex: Array.isArray(data.sessionIndex) ? data.sessionIndex : [],
    sessions,
  };
}
function csvEscape(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}
function toCsv(session) {
  const columns = [
    "sessionId",
    "sessionStartedAt",
    "sessionLastUpdatedAt",
    "sequence",
    "postId",
    "username",
    "url",
    "appearedAt",
  ];
  const rows = session.records.map((r) => [
    session.sessionId,
    session.startedAt,
    session.lastUpdatedAt,
    r.sequence,
    r.postId,
    r.username,
    r.url,
    r.appearedAt,
  ]);
  return [
    columns.map(csvEscape).join(","),
    ...rows.map((row) => row.map(csvEscape).join(",")),
  ].join("\n");
}
async function ensureData() {
  await refreshStats();
  if (!cacheData || !cacheSessions.length)
    throw new Error("没有可导出的会话。");
}
exportAll.addEventListener("click", async () => {
  try {
    setStatus("正在准备全部数据…");
    await ensureData();
    const b = bundle(cacheData, cacheSessions);
    await downloadText(
      `x-home-post-logger-all-${safeTimestamp(b.exportedAt)}.json`,
      JSON.stringify(b, null, 2),
      "application/json;charset=utf-8",
    );
    setStatus("全部数据导出已开始。", "success");
  } catch (e) {
    console.error(e);
    setStatus(e.message || "导出失败。", "error");
  }
});
exportLatestJson.addEventListener("click", async () => {
  try {
    setStatus("正在准备最新会话…");
    await ensureData();
    const s = latest(cacheSessions);
    await downloadText(
      `x-home-post-logger-session-${safeTimestamp(s.startedAt)}.json`,
      JSON.stringify(s, null, 2),
      "application/json;charset=utf-8",
    );
    setStatus("最新会话 JSON 导出已开始。", "success");
  } catch (e) {
    console.error(e);
    setStatus(e.message || "导出失败。", "error");
  }
});
exportLatestCsv.addEventListener("click", async () => {
  try {
    setStatus("正在准备最新会话 CSV…");
    await ensureData();
    const s = latest(cacheSessions);
    await downloadText(
      `x-home-post-logger-session-${safeTimestamp(s.startedAt)}.csv`,
      "\uFEFF" + toCsv(s),
      "text/csv;charset=utf-8",
    );
    setStatus("最新会话 CSV 导出已开始。", "success");
  } catch (e) {
    console.error(e);
    setStatus(e.message || "导出失败。", "error");
  }
});
refreshButton.addEventListener("click", () =>
  refreshStats().catch((e) => setStatus(e.message || "读取失败。", "error")),
);
clearAll.addEventListener("click", async () => {
  if (
    !confirm(
      "确定清空 X Home Post Logger 的全部本地会话和记录吗？此操作无法撤销。",
    )
  )
    return;
  try {
    setStatus("正在清空本地数据…");
    await chrome.storage.local.clear();
    await refreshStats();
    setStatus("全部本地数据已清空。", "success");
  } catch (e) {
    console.error(e);
    setStatus(e.message || "清空失败。", "error");
  }
});
refreshStats().catch((e) => {
  console.error(e);
  setStatus(e.message || "读取失败。", "error");
});
