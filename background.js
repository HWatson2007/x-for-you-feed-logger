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

// "Hide right sidebar" has two halves: hide-sidebar.js/css hides the column on
// the page, and the "sidebar" ruleset blocks the requests that only feed it.
// The popup stores the switch in chrome.storage.local; this keeps the ruleset
// in line with it. Chrome does not keep ruleset changes across extension
// updates, so it is also applied every time the service worker starts.
const HIDE_SIDEBAR_KEY = "hideRightSidebar";
const SIDEBAR_RULESET_ID = "sidebar";

let initializationPromise = null;
let sidebarSyncQueue = Promise.resolve();

function syncSidebarRuleset() {
  sidebarSyncQueue = sidebarSyncQueue
    .then(async () => {
      const stored = await chrome.storage.local.get({ [HIDE_SIDEBAR_KEY]: true });
      const ids = [SIDEBAR_RULESET_ID];

      await chrome.declarativeNetRequest.updateEnabledRulesets(
        stored[HIDE_SIDEBAR_KEY]
          ? { enableRulesetIds: ids }
          : { disableRulesetIds: ids },
      );
    })
    .catch((error) => {
      console.error(LOG_PREFIX, "Could not update the sidebar rules:", error);
    });

  return sidebarSyncQueue;
}

syncSidebarRuleset();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && HIDE_SIDEBAR_KEY in changes) {
    syncSidebarRuleset();
  }
});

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
