import {
  appendRecord,
  clearAllData,
  createSession,
  exportAllData,
  getSessionWithRecords,
  getStats,
  migrateLegacyStorage,
} from "./db.js";

const LOG_PREFIX = "[X Post Logger]";

let initializationPromise = null;

function ensureInitialized() {
  if (!initializationPromise) {
    initializationPromise = migrateLegacyStorage().catch((error) => {
      initializationPromise = null;
      throw error;
    });
  }

  return initializationPromise;
}

chrome.runtime.onInstalled.addListener(() => {
  ensureInitialized().catch((error) => {
    console.error(LOG_PREFIX, "Migration failed:", error);
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureInitialized().catch((error) => {
    console.error(LOG_PREFIX, "Migration failed:", error);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message)
    .then((result) => {
      sendResponse({
        ok: true,
        result,
      });
    })
    .catch((error) => {
      console.error(LOG_PREFIX, error);
      sendResponse({
        ok: false,
        error: error.message || String(error),
      });
    });

  return true;
});

async function handleMessage(message) {
  await ensureInitialized();

  switch (message?.type) {
    case "CREATE_SESSION":
      await createSession(message.session);
      return null;

    case "APPEND_RECORD":
      return appendRecord(message.sessionId, message.record);

    case "GET_STATS":
      return getStats();

    case "EXPORT_ALL_DATA":
      return exportAllData();

    case "GET_SESSION":
      return getSessionWithRecords(message.sessionId);

    case "CLEAR_ALL_DATA":
      await clearAllData();
      return null;

    default:
      throw new Error(`Unknown message type: ${message?.type}`);
  }
}
