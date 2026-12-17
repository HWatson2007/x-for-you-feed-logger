"use strict";

const sessionCountElement = document.getElementById("session-count");
const recordCountElement = document.getElementById("record-count");
const latestSessionElement = document.getElementById("latest-session");
const statusElement = document.getElementById("status");

const exportAllJsonButton = document.getElementById("export-all-json");
const exportLatestJsonButton = document.getElementById("export-latest-json");
const exportLatestCsvButton = document.getElementById("export-latest-csv");
const refreshStatsButton = document.getElementById("refresh-stats");
const clearAllButton = document.getElementById("clear-all");

let latestSessionId = null;

function setStatus(message, type = "") {
  statusElement.textContent = message;
  statusElement.className = type;
}

function safeTimestampForFilename(value = new Date().toISOString()) {
  return value.replaceAll(":", "-").replaceAll(".", "-");
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
        return;
      }

      if (!response?.ok) {
        reject(new Error(response?.error ?? "Unknown extension error."));
        return;
      }

      resolve(response.result);
    });
  });
}

async function downloadText(filename, text, mimeType) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);

  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: true,
    });
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function sessionToCsv(session) {
  const columns = [
    "sessionId",
    "sessionStartedAt",
    "sessionLastUpdatedAt",
    "sequence",
    "postId",
    "username",
    "url",
    "tab",
    "isAd",
    "appearedAt",
  ];

  const rows = session.records.map((record) => [
    session.sessionId,
    session.startedAt,
    session.lastUpdatedAt,
    record.sequence,
    record.postId,
    record.username,
    record.url,
    record.tab,
    record.isAd,
    record.appearedAt,
  ]);

  return [
    columns.map(escapeCsv).join(","),
    ...rows.map((row) => row.map(escapeCsv).join(",")),
  ].join("\n");
}

function updateButtonStates(hasSessions) {
  exportAllJsonButton.disabled = !hasSessions;
  exportLatestJsonButton.disabled = !hasSessions;
  exportLatestCsvButton.disabled = !hasSessions;
  clearAllButton.disabled = !hasSessions;
}

async function refreshStats() {
  setStatus("正在读取 IndexedDB…");

  const stats = await sendMessage({
    type: "GET_STATS",
  });

  latestSessionId = stats.latestSession?.sessionId ?? null;

  sessionCountElement.textContent = String(stats.sessionCount);
  recordCountElement.textContent = String(stats.totalRecordCount);
  latestSessionElement.textContent = stats.latestSession
    ? `${stats.latestSession.recordCount} 条 · ${new Date(stats.latestSession.startedAt).toLocaleString()}`
    : "暂无数据";

  updateButtonStates(stats.sessionCount > 0);
  setStatus("统计已更新。", "success");
}

exportAllJsonButton.addEventListener("click", async () => {
  try {
    setStatus("正在读取并整理全部数据…");

    const data = await sendMessage({
      type: "EXPORT_ALL_DATA",
    });

    if (data.sessionCount === 0) {
      throw new Error("没有可导出的会话。");
    }

    await downloadText(
      `x-home-post-logger-all-${safeTimestampForFilename(data.exportedAt)}.json`,
      JSON.stringify(data, null, 2),
      "application/json;charset=utf-8",
    );

    setStatus("全部数据导出已开始。", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "导出失败。", "error");
  }
});

exportLatestJsonButton.addEventListener("click", async () => {
  try {
    await refreshStats();

    if (!latestSessionId) {
      throw new Error("没有可导出的会话。");
    }

    setStatus("正在读取最新会话…");

    const session = await sendMessage({
      type: "GET_SESSION",
      sessionId: latestSessionId,
    });

    if (!session) {
      throw new Error("最新会话不存在。");
    }

    await downloadText(
      `x-home-post-logger-session-${safeTimestampForFilename(session.startedAt)}.json`,
      JSON.stringify(session, null, 2),
      "application/json;charset=utf-8",
    );

    setStatus("最新会话 JSON 导出已开始。", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "导出失败。", "error");
  }
});

exportLatestCsvButton.addEventListener("click", async () => {
  try {
    await refreshStats();

    if (!latestSessionId) {
      throw new Error("没有可导出的会话。");
    }

    setStatus("正在读取最新会话 CSV…");

    const session = await sendMessage({
      type: "GET_SESSION",
      sessionId: latestSessionId,
    });

    if (!session) {
      throw new Error("最新会话不存在。");
    }

    await downloadText(
      `x-home-post-logger-session-${safeTimestampForFilename(session.startedAt)}.csv`,
      "\uFEFF" + sessionToCsv(session),
      "text/csv;charset=utf-8",
    );

    setStatus("最新会话 CSV 导出已开始。", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "导出失败。", "error");
  }
});

refreshStatsButton.addEventListener("click", () => {
  refreshStats().catch((error) => {
    console.error(error);
    setStatus(error.message || "读取失败。", "error");
  });
});

clearAllButton.addEventListener("click", async () => {
  const confirmed = window.confirm(
    "确定清空 X Home Post Logger 的全部 IndexedDB 会话和记录吗？此操作无法撤销。",
  );

  if (!confirmed) {
    return;
  }

  try {
    setStatus("正在清空 IndexedDB…");

    await sendMessage({
      type: "CLEAR_ALL_DATA",
    });

    await refreshStats();
    setStatus("全部本地数据已清空。", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "清空失败。", "error");
  }
});

refreshStats().catch((error) => {
  console.error(error);
  setStatus(error.message || "读取失败。", "error");
});
