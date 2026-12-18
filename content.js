(() => {
  "use strict";

  const LOG_PREFIX = "[X Post Logger]";
  // X serves two different timeline UIs depending on region, so match both.
  const POST_SELECTOR = [
    "article[data-testid='tweet']", // legacy UI
    "[role='article'][data-href]", // new UI
  ].join(",");
  // How long to wait after the page has loaded for the first record before
  // warning that nothing is being recorded.
  const NO_POSTS_DELAY_MS = 8000;
  const processedArticles = new WeakSet();
  const recordedPostIds = new Set();

  const sessionId = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  let observer = null;
  let currentUrl = location.href;
  let writeQueue = Promise.resolve();
  let sessionReady = false;
  let savedCount = 0;
  let noticeTimer = null;
  let noticeHost = null;
  let noticeDismissed = false;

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

  const NOTICE_CSS = `
    .toast {
      position: fixed;
      top: 16px;
      left: 50%;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 12px;
      width: max-content;
      max-width: min(92vw, 560px);
      padding: 10px 10px 10px 16px;
      border-radius: 16px;
      background: rgb(64 64 64 / 92%);
      color: #fff;
      font: 500 15px/20px TwitterChirp, -apple-system, BlinkMacSystemFont,
        "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
      backdrop-filter: blur(16px);
      transform: translateX(-50%);
      animation: drop 0.2s cubic-bezier(0.4, 0, 0.2, 1);
    }
    svg {
      flex: none;
      width: 22px;
      height: 22px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    button {
      border: 0;
      outline: 0;
      color: inherit;
      font: inherit;
      cursor: pointer;
      transition: background-color 0.15s cubic-bezier(0.4, 0, 0.2, 1);
    }
    .action {
      padding: 8px 14px;
      border-radius: 10px;
      background: rgb(255 255 255 / 16%);
    }
    .close {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border-radius: 999px;
      background: transparent;
    }
    .close svg {
      width: 18px;
      height: 18px;
    }
    button:hover,
    button:focus-visible {
      background: rgb(255 255 255 / 26%);
    }
    @keyframes drop {
      from {
        opacity: 0;
        transform: translate(-50%, -8px);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .toast {
        animation: none;
      }
    }
  `;

  function createIcon(...paths) {
    const svgNamespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNamespace, "svg");

    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");

    for (const definition of paths) {
      const path = document.createElementNS(svgNamespace, "path");
      path.setAttribute("d", definition);
      svg.append(path);
    }

    return svg;
  }

  function showNotice() {
    if (noticeHost || noticeDismissed) {
      return;
    }

    // A shadow root keeps X's own styles out of the notice, and vice versa.
    const host = document.createElement("div");
    host.id = "x-post-logger-notice";
    const root = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = NOTICE_CSS;

    const toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "alert");

    const message = document.createElement("span");
    message.textContent = "Post Logger hasn't recorded any posts yet.";

    const reload = document.createElement("button");
    reload.className = "action";
    reload.textContent = "Reload";
    reload.addEventListener("click", () => location.reload());

    const close = document.createElement("button");
    close.className = "close";
    close.setAttribute("aria-label", "Dismiss");
    close.append(createIcon("M6 6l12 12M18 6 6 18"));
    close.addEventListener("click", () => {
      noticeDismissed = true;
      hideNotice();
    });

    toast.append(
      createIcon("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "M12 7.5v5.5M12 16.5h.01"),
      message,
      reload,
      close,
    );
    root.append(style, toast);
    document.documentElement.append(host);
    noticeHost = host;
    log("No posts recorded yet; notice shown.");
  }

  function hideNotice() {
    noticeHost?.remove();
    noticeHost = null;
  }

  // Warns when Home has finished loading but nothing has been recorded: the
  // markup may have changed again, or the extension may not be responding.
  function scheduleNoPostsCheck() {
    window.clearTimeout(noticeTimer);

    const start = () => {
      window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(check, NO_POSTS_DELAY_MS);
    };

    const check = () => {
      if (!isHomePage() || savedCount > 0) {
        return;
      }

      // Background tabs may not have rendered the timeline yet.
      if (document.hidden) {
        document.addEventListener("visibilitychange", scheduleNoPostsCheck, {
          once: true,
        });
        return;
      }

      showNotice();
    };

    if (document.readyState === "complete") {
      start();
    } else {
      window.addEventListener("load", start, { once: true });
    }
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

    savedCount += 1;
    hideNotice();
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

  // scanExisting is only safe on a direct page load. When returning to Home
  // from another page (Back in particular), the previous page's posts can
  // still be in the DOM at that moment, and scanning would record them as
  // Home posts. Home's own posts are then picked up as they are rendered.
  function enterHomePage({ scanExisting }) {
    log("Entered Home.");
    startObserver();

    if (scanExisting) {
      scanExistingPosts();
    }

    scheduleNoPostsCheck();
  }

  function leaveHomePage() {
    log("Left Home. Collection paused; session retained.");
    window.clearTimeout(noticeTimer);
    hideNotice();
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
      enterHomePage({ scanExisting: false });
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
      enterHomePage({ scanExisting: true });
    } else {
      log("Session active. Open Home to begin collection.");
    }
  }

  initialize().catch((initializationError) => {
    error("Initialization failed:", initializationError);

    // Nothing will be recorded on this page, so say so.
    if (isHomePage()) {
      scheduleNoPostsCheck();
    }
  });
})();
