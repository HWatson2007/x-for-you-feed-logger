(() => {
  "use strict";

  const LOG_PREFIX = "[X Post Logger]";

  // Prevents the exact same DOM element from being parsed more than once.
  const processedArticles = new WeakSet();

  // Deduplicates posts within this content-script lifetime.
  // A full page reload creates a new session and clears this Set.
  const recordedPostIds = new Set();

  const sessionId = crypto.randomUUID();
  const sessionKey = `session:${sessionId}`;
  const startedAt = new Date().toISOString();

  let observer = null;
  let currentUrl = location.href;
  let writeQueue = Promise.resolve();
  let sessionReady = false;

  function isHomePage() {
    return location.pathname === "/home";
  }

  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  function debug(...args) {
    console.debug(LOG_PREFIX, ...args);
  }

  function error(...args) {
    console.error(LOG_PREFIX, ...args);
  }

  async function createSession() {
    const indexResult = await chrome.storage.local.get({
      sessionIndex: [],
    });

    const sessionIndex = indexResult.sessionIndex;

    if (!sessionIndex.includes(sessionId)) {
      sessionIndex.push(sessionId);
    }

    const session = {
      sessionId,
      startedAt,
      lastUpdatedAt: startedAt,
      recordCount: 0,
      records: [],
    };

    await chrome.storage.local.set({
      sessionIndex,
      [sessionKey]: session,
    });

    sessionReady = true;
    log("Session created:", sessionId);
  }

  function extractPost(article) {
    const timeElements = article.querySelectorAll("a[href*='/status/'] time");

    for (const timeElement of timeElements) {
      const link = timeElement.closest("a");

      if (!link) {
        continue;
      }

      const url = new URL(link.href, location.origin);
      const match = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/);

      if (!match) {
        continue;
      }

      const [, username, postId] = match;

      return {
        postId,
        username,
        url: `https://x.com/${username}/status/${postId}`,
      };
    }

    return null;
  }

  async function appendPostToSession(post) {
    if (!sessionReady) {
      throw new Error("Session is not ready.");
    }

    const result = await chrome.storage.local.get(sessionKey);
    const session = result[sessionKey];

    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const appearedAt = new Date().toISOString();

    const record = {
      sequence: session.records.length,
      postId: post.postId,
      username: post.username,
      url: post.url,
      appearedAt,
    };

    session.records.push(record);
    session.recordCount = session.records.length;
    session.lastUpdatedAt = appearedAt;

    await chrome.storage.local.set({
      [sessionKey]: session,
    });

    log("Saved:", record);
  }

  function enqueuePost(post) {
    // Add before the async write starts, preventing near-simultaneous duplicates.
    recordedPostIds.add(post.postId);

    writeQueue = writeQueue
      .then(() => appendPostToSession(post))
      .catch((writeError) => {
        recordedPostIds.delete(post.postId);
        error("Write failed:", post.postId, writeError);
      });
  }

  function processArticle(article) {
    if (processedArticles.has(article)) {
      return;
    }

    processedArticles.add(article);

    const post = extractPost(article);

    if (!post) {
      debug("Could not extract a post from article.");
      return;
    }

    if (recordedPostIds.has(post.postId)) {
      debug("Duplicate skipped:", post.postId);
      return;
    }

    enqueuePost(post);
  }

  function scanNode(node) {
    if (!(node instanceof Element)) {
      return;
    }

    if (node.matches("article[data-testid='tweet']")) {
      processArticle(node);
    }

    const articles = node.querySelectorAll("article[data-testid='tweet']");

    for (const article of articles) {
      processArticle(article);
    }
  }

  function scanExistingPosts() {
    if (!isHomePage()) {
      return;
    }

    const articles = document.querySelectorAll("article[data-testid='tweet']");

    for (const article of articles) {
      processArticle(article);
    }
  }

  function startObserver() {
    if (observer) {
      return;
    }

    observer = new MutationObserver((mutations) => {
      if (!isHomePage()) {
        return;
      }

      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          scanNode(addedNode);
        }
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    log("Observer started.");
  }

  function enterHomePage() {
    log("Entered Home.");
    startObserver();

    // X may restore an already-rendered timeline when returning from a post page.
    scanExistingPosts();
  }

  function leaveHomePage() {
    log("Left Home. Collection paused; session retained.");
  }

  function handleRouteChange() {
    const newUrl = location.href;

    if (newUrl === currentUrl) {
      return;
    }

    const wasHome = new URL(currentUrl).pathname === "/home";
    const nowHome = isHomePage();

    currentUrl = newUrl;

    if (!wasHome && nowHome) {
      enterHomePage();
    } else if (wasHome && !nowHome) {
      leaveHomePage();
    }
  }

  function installRouteHooks() {
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function (...args) {
      const result = originalPushState.apply(this, args);
      queueMicrotask(handleRouteChange);
      return result;
    };

    history.replaceState = function (...args) {
      const result = originalReplaceState.apply(this, args);
      queueMicrotask(handleRouteChange);
      return result;
    };

    window.addEventListener("popstate", () => {
      queueMicrotask(handleRouteChange);
    });

    // Fallback for route changes not caught by the History API hooks.
    window.setInterval(handleRouteChange, 1000);
  }

  async function initialize() {
    await createSession();
    installRouteHooks();
    startObserver();

    if (isHomePage()) {
      enterHomePage();
    } else {
      log("Session active. Open Home to begin collection.");
    }
  }

  initialize().catch((initializationError) => {
    error("Initialization failed:", initializationError);
  });
})();
