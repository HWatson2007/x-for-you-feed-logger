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

// Each switch is a boolean in chrome.storage.local, on unless stored otherwise.
// hideRightSidebar is read by hide-sidebar.js and background.js (the blocking
// rules); postToImage by post-image.js.
const SETTINGS = [
  {
    input: document.getElementById("hide-sidebar"),
    key: "hideRightSidebar",
    onMessage: "Right sidebar hidden.",
    offMessage: "Right sidebar shown. Reload X to load its content.",
  },
  {
    input: document.getElementById("post-image"),
    key: "postToImage",
    onMessage: "Screenshot added to the Share menu.",
    offMessage: "Screenshot removed from the Share menu.",
  },
];

let latestSessionId = null;
let statusTimer = null;

document.getElementById("version").textContent =
  chrome.runtime.getManifest().version;

// Success messages fade away; progress and errors stay until replaced.
function setStatus(message, type = "") {
  window.clearTimeout(statusTimer);
  statusElement.textContent = message;
  statusElement.className = type;

  if (type === "success") {
    statusTimer = window.setTimeout(() => setStatus(""), 2500);
  }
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
    "origin",
    "sourcePostId",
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
    record.origin,
    record.sourcePostId,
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
  const stats = await sendMessage({
    type: "GET_STATS",
  });

  latestSessionId = stats.latestSession?.sessionId ?? null;

  sessionCountElement.textContent = stats.sessionCount.toLocaleString("en-US");
  recordCountElement.textContent =
    stats.totalRecordCount.toLocaleString("en-US");
  latestSessionElement.textContent = stats.latestSession
    ? formatSession(stats.latestSession)
    : "No data yet";

  updateButtonStates(stats.sessionCount > 0);
}

function formatSession({ recordCount, startedAt }) {
  const started = new Date(startedAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return `${recordCount} ${recordCount === 1 ? "post" : "posts"} · ${started}`;
}

exportAllJsonButton.addEventListener("click", async () => {
  try {
    setStatus("Preparing all data…");

    const data = await sendMessage({
      type: "EXPORT_ALL_DATA",
    });

    if (data.sessionCount === 0) {
      throw new Error("No sessions to export.");
    }

    await downloadText(
      `x-home-post-logger-all-${safeTimestampForFilename(data.exportedAt)}.json`,
      JSON.stringify(data, null, 2),
      "application/json;charset=utf-8",
    );

    setStatus("Export started.", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Export failed.", "error");
  }
});

exportLatestJsonButton.addEventListener("click", async () => {
  try {
    await refreshStats();

    if (!latestSessionId) {
      throw new Error("No sessions to export.");
    }

    setStatus("Reading latest session…");

    const session = await sendMessage({
      type: "GET_SESSION",
      sessionId: latestSessionId,
    });

    if (!session) {
      throw new Error("Latest session not found.");
    }

    await downloadText(
      `x-home-post-logger-session-${safeTimestampForFilename(session.startedAt)}.json`,
      JSON.stringify(session, null, 2),
      "application/json;charset=utf-8",
    );

    setStatus("JSON export started.", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Export failed.", "error");
  }
});

exportLatestCsvButton.addEventListener("click", async () => {
  try {
    await refreshStats();

    if (!latestSessionId) {
      throw new Error("No sessions to export.");
    }

    setStatus("Reading latest session…");

    const session = await sendMessage({
      type: "GET_SESSION",
      sessionId: latestSessionId,
    });

    if (!session) {
      throw new Error("Latest session not found.");
    }

    await downloadText(
      `x-home-post-logger-session-${safeTimestampForFilename(session.startedAt)}.csv`,
      "\uFEFF" + sessionToCsv(session),
      "text/csv;charset=utf-8",
    );

    setStatus("CSV export started.", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Export failed.", "error");
  }
});

refreshStatsButton.addEventListener("click", () => {
  refreshStatsButton.classList.add("spinning");
  refreshStats()
    .then(() => setStatus("Stats updated.", "success"))
    .catch((error) => {
      console.error(error);
      setStatus(error.message || "Could not read data.", "error");
    });
});

refreshStatsButton.addEventListener("animationend", () => {
  refreshStatsButton.classList.remove("spinning");
});

clearAllButton.addEventListener("click", async () => {
  const confirmed = window.confirm(
    "Delete every session and record stored by X Home Post Logger? This cannot be undone.",
  );

  if (!confirmed) {
    return;
  }

  try {
    setStatus("Clearing…");

    await sendMessage({
      type: "CLEAR_ALL_DATA",
    });

    await refreshStats();
    setStatus("All data cleared.", "success");
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Could not clear data.", "error");
  }
});

for (const setting of SETTINGS) {
  setting.input.addEventListener("change", async () => {
    const enabled = setting.input.checked;

    try {
      await chrome.storage.local.set({ [setting.key]: enabled });
      setStatus(enabled ? setting.onMessage : setting.offMessage, "success");
    } catch (error) {
      console.error(error);
      setting.input.checked = !enabled;
      setStatus(error.message || "Could not save the setting.", "error");
    }
  });
}

async function loadSettings() {
  try {
    const defaults = Object.fromEntries(SETTINGS.map(({ key }) => [key, true]));
    const stored = await chrome.storage.local.get(defaults);

    for (const { input, key } of SETTINGS) {
      input.checked = stored[key];
    }
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Could not read settings.", "error");
  } finally {
    document.querySelector(".settings").classList.add("ready");
  }
}

loadSettings();

refreshStats().catch((error) => {
  console.error(error);
  setStatus(error.message || "Could not read data.", "error");
});
