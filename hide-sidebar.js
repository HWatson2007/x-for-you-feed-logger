(() => {
  "use strict";

  // Mirrors the popup's "Hide right sidebar" switch onto <html>, where
  // hide-sidebar.css keys off it. Runs at document_start so the sidebar is
  // already hidden when X renders it, and follows later changes without a reload.
  const SETTING_KEY = "hideRightSidebar";
  const ATTRIBUTE = "data-post-logger-hide-sidebar";

  function apply(hidden) {
    document.documentElement.toggleAttribute(ATTRIBUTE, hidden);
  }

  chrome.storage.local.get({ [SETTING_KEY]: true }).then((stored) => {
    apply(stored[SETTING_KEY]);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SETTING_KEY in changes) {
      apply(changes[SETTING_KEY].newValue ?? true);
    }
  });
})();
