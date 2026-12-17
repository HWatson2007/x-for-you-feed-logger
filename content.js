(() => {
  "use strict";

  const LOG_PREFIX = "[X Post Logger]";
  // X serves two different timeline UIs depending on region, so match both.
  const POST_SELECTOR = [
    "article[data-testid='tweet']", // legacy UI
    "[role='article'][data-href]", // new UI
  ].join(",");
  const processedArticles = new WeakSet();
  const recordedPostIds = new Set();

  const sessionId = crypto.randomUUID();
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

  async function createCurrentSession() {
    await sendMessage({
      type: "CREATE_SESSION",
      session: {
        sessionId,
        startedAt,
      },
    });

    sessionReady = true;
    log("Session created:", sessionId);
  }

  // Returns the post's own permalink and whether it is an ad, or null for
  // unrecognized markup. Neither UI renders a timestamp on ads.
  function findPermalink(article) {
    // New UI: the permalink is on the container, and the "Ad" marker and the
    // timestamp are elements listed in aria-labelledby.
    if (article.dataset.href) {
      const labelIds = article.getAttribute("aria-labelledby")?.split(" ") ?? [];
      const hasLabel = (name) =>
        labelIds.some(
          (id) =>
            id.endsWith(`-${name}`) &&
            article.querySelector(`#${CSS.escape(id)}`),
        );
      const isAd = hasLabel("promoted");

      if (!isAd && !hasLabel("time")) {
        return null;
      }

      return { href: article.dataset.href, isAd };
    }

    const timeLink = article
      .querySelector("a[href*='/status/'] time")
      ?.closest("a");

    if (timeLink) {
      return { href: timeLink.href, isAd: false };
    }

    // Legacy UI ad: take a status link under the author's own name (such as a
    // photo link), not a link to someone else's post.
    const authorPath = article
      .querySelector("[data-testid='User-Name'] a[href]")
      ?.getAttribute("href");
    const adLink =
      authorPath && article.querySelector(`a[href^='${authorPath}/status/']`);

    return adLink ? { href: adLink.href, isAd: true } : null;
  }

  // Name of the selected Home tab, as displayed ("For you", "Following", ...).
  function currentTab() {
    const tab = document.querySelector(
      "[role='tablist'] [role='tab'][aria-selected='true']",
    );

    if (!tab) {
      return "";
    }

    // The new UI renders the label twice, so take only the first text node.
    const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);

    return walker.nextNode()?.textContent.trim() ?? "";
  }

  function extractPost(article) {
    const permalink = findPermalink(article);

    if (!permalink) {
      return null;
    }

    const url = new URL(permalink.href, location.origin);
    const match = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/);

    if (!match) {
      return null;
    }

    const [, username, postId] = match;

    return {
      postId,
      username,
      url: `https://x.com/${username}/status/${postId}`,
      isAd: permalink.isAd,
      tab: currentTab(),
    };
  }

  async function appendPostToSession(post) {
    if (!sessionReady) {
      throw new Error("Session is not ready.");
    }

    const savedRecord = await sendMessage({
      type: "APPEND_RECORD",
      sessionId,
      record: {
        postId: post.postId,
        username: post.username,
        url: post.url,
        isAd: post.isAd,
        tab: post.tab,
        appearedAt: new Date().toISOString(),
      },
    });

    log("Saved:", savedRecord);
  }

  function enqueuePost(post) {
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

    if (node.matches(POST_SELECTOR)) {
      processArticle(node);
    }

    const articles = node.querySelectorAll(POST_SELECTOR);

    for (const article of articles) {
      processArticle(article);
    }
  }

  function scanExistingPosts() {
    if (!isHomePage()) {
      return;
    }

    const articles = document.querySelectorAll(POST_SELECTOR);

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

    window.setInterval(handleRouteChange, 1000);
  }

  async function initialize() {
    await createCurrentSession();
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
