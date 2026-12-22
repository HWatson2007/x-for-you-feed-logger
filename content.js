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
  // Post pages (/<user>/status/<id>) can end with a "Discover more" section
  // of recommended posts. Not every post page has one.
  const DISCOVER_LABEL = "Discover more";
  const DETAIL_PATH = /^\/[^/]+\/status\/(\d+)\/?$/;
  const DISCOVER_MODULE_SELECTOR = "li[data-key^='tweetdetailrelatedtweets']";
  // Legacy UI: the post page is a flat list of cells, one per post.
  const CELL_SELECTOR = "[data-testid='cellInnerDiv']";
  // How long to wait for posts to show up once the section is on the page.
  const DISCOVER_DELAY_MS = 3000;
  // The legacy list only keeps the cells near the viewport mounted, so a
  // recommendation can be rendered before the heading above it. Posts that did
  // not qualify yet are looked at again this long after the page changed.
  const RESCAN_DELAY_MS = 500;
  const processedArticles = new WeakSet();
  const recordedKeys = new Set();

  const sessionId = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  let observer = null;
  let currentUrl = location.href;
  let writeQueue = Promise.resolve();
  let sessionReady = false;
  let homeSavedCount = 0;
  let noticeTimer = null;
  let noticeHost = null;
  let noticeKind = null;
  let noticeDismissKey = null;
  const dismissedNotices = new Set();
  let discoverTimer = null;
  let rescanTimer = null;
  // Posts read from the Discover more section, per post page.
  const discoverCounts = new Map();
  let currentPage = describePage(location.pathname);

  function pageTypeOf(pathname) {
    if (pathname === "/home") {
      return "home";
    }

    return DETAIL_PATH.test(pathname) ? "detail" : "other";
  }

  // "key" tells pages apart: each post page is its own page.
  function describePage(pathname) {
    const type = pageTypeOf(pathname);

    return {
      type,
      key: type === "detail" ? pathname.replace(/\/$/, "") : type,
    };
  }

  function isHomePage() {
    return pageTypeOf(location.pathname) === "home";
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

  // Only one notice is shown at a time. kind says which check raised it, and
  // dismissKey (default: kind) what a click on the close button silences.
  function showNotice(kind, text, dismissKey = kind) {
    if (noticeHost || dismissedNotices.has(dismissKey)) {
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
    message.textContent = text;

    const reload = document.createElement("button");
    reload.className = "action";
    reload.textContent = "Reload";
    reload.addEventListener("click", () => location.reload());

    const close = document.createElement("button");
    close.className = "close";
    close.setAttribute("aria-label", "Dismiss");
    close.append(createIcon("M6 6l12 12M18 6 6 18"));
    close.addEventListener("click", () => {
      dismissedNotices.add(dismissKey);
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
    noticeKind = kind;
    log(`Notice shown (${kind}).`);
  }

  // With a kind, hides the notice only if that check raised it.
  function hideNotice(kind) {
    if (kind && kind !== noticeKind) {
      return;
    }

    noticeHost?.remove();
    noticeHost = null;
    noticeKind = null;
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
      if (!isHomePage() || homeSavedCount > 0) {
        return;
      }

      // Background tabs may not have rendered the timeline yet.
      if (document.hidden) {
        document.addEventListener("visibilitychange", scheduleNoPostsCheck, {
          once: true,
        });
        return;
      }

      showNotice("home", "Post Logger hasn't recorded any posts yet.");
    };

    if (document.readyState === "complete") {
      start();
    } else {
      window.addEventListener("load", start, { once: true });
    }
  }

  function isDiscoverHeading(heading) {
    return (
      heading.textContent.trim().toLowerCase() === DISCOVER_LABEL.toLowerCase()
    );
  }

  function findDiscoverHeading() {
    return [...document.querySelectorAll("h2")].find(isDiscoverHeading);
  }

  // Legacy UI: the heading has a cell of its own, and each recommended post is
  // the cell after it, one after another. So a post is a recommendation when
  // the cells directly above it are all posts, up to the heading's cell. The
  // reply posts above the section end at a cell that holds no post ("Show
  // replies", a spacer), so they never reach the heading.
  function followsLegacyDiscoverHeading(article) {
    const cell = article.closest(CELL_SELECTOR);

    for (
      let sibling = cell?.previousElementSibling;
      sibling;
      sibling = sibling.previousElementSibling
    ) {
      if (!sibling.querySelector(POST_SELECTOR)) {
        return [...sibling.querySelectorAll("h2")].some(isDiscoverHeading);
      }
    }

    return false;
  }

  // A recommended post is either inside X's related-posts item, or follows the
  // "Discover more" heading within the same list item. The second form covers
  // the variant where the section holds a single post by the same author and
  // sits inside the last reply's item. The legacy UI has neither kind of list
  // item; see followsLegacyDiscoverHeading.
  function isDiscoverPost(article) {
    if (article.closest(DISCOVER_MODULE_SELECTOR)) {
      return true;
    }

    if (followsLegacyDiscoverHeading(article)) {
      return true;
    }

    const heading = findDiscoverHeading();
    const item = heading?.closest("li");

    return Boolean(
      item &&
        item.contains(article) &&
        heading.compareDocumentPosition(article) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    );
  }

  // Warns when the Discover more section is on the page but no post could be
  // read from it, which means its markup has probably changed. A page without
  // the section is normal and not reported.
  function scheduleDiscoverCheck() {
    if (discoverTimer) {
      return;
    }

    discoverTimer = window.setTimeout(() => {
      discoverTimer = null;

      const page = describePage(location.pathname);

      if (page.type !== "detail" || discoverCounts.get(page.key) > 0) {
        return;
      }

      if (!document.querySelector(DISCOVER_MODULE_SELECTOR) && !findDiscoverHeading()) {
        return;
      }

      // Background tabs may not have rendered the section yet.
      if (document.hidden) {
        document.addEventListener("visibilitychange", scheduleDiscoverCheck, {
          once: true,
        });
        return;
      }

      showNotice(
        "discover",
        "Post Logger couldn't read the Discover more section.",
        `discover@${page.key}`,
      );
    }, DISCOVER_DELAY_MS);
  }

  // Looks again at the posts on a post page that did not qualify as
  // recommendations when they were rendered, because the heading above them
  // was not on the page yet.
  function scheduleDetailRescan() {
    if (rescanTimer) {
      return;
    }

    rescanTimer = window.setTimeout(() => {
      rescanTimer = null;
      scanExistingPosts("detail");
    }, RESCAN_DELAY_MS);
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

  function extractPost(article, pageType) {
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
    const fromPostPage = pageType === "detail";

    // Three independent tags: isAd, tab (the Home tab it was shown in), and
    // origin (the Home timeline, or the Discover more section of a post page).
    return {
      postId,
      username,
      url: `https://x.com/${username}/status/${postId}`,
      isAd: permalink.isAd,
      origin: fromPostPage ? "discover" : "home",
      tab: fromPostPage ? "" : currentTab(),
      // The post whose page the recommendation was shown on.
      sourcePostId: fromPostPage ? DETAIL_PATH.exec(location.pathname)[1] : "",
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
        origin: post.origin,
        tab: post.tab,
        sourcePostId: post.sourcePostId,
        appearedAt: new Date().toISOString(),
      },
    });

    if (post.origin === "home") {
      homeSavedCount += 1;
      hideNotice("home");
    }

    log("Saved:", savedRecord);
  }

  // A post is recorded once per place it appeared: in the Home timeline, or
  // under each post page whose Discover more section recommended it. That
  // keeps every "recommended under" link, which is what rebuilds the chains.
  function dedupKey(post) {
    return `${post.postId}|${post.sourcePostId}`;
  }

  function enqueuePost(post) {
    recordedKeys.add(dedupKey(post));

    writeQueue = writeQueue
      .then(() => appendPostToSession(post))
      .catch((writeError) => {
        recordedKeys.delete(dedupKey(post));
        error("Write failed:", post.postId, writeError);
      });
  }

  function processArticle(article, pageType) {
    if (processedArticles.has(article)) {
      return;
    }

    // On post pages only the recommendations count, not the post or replies.
    // Skipped articles are not marked, so they can still qualify later.
    if (pageType === "detail" && !isDiscoverPost(article)) {
      return;
    }

    processedArticles.add(article);

    const post = extractPost(article, pageType);

    if (!post) {
      debug("Could not extract a post from article.");
      return;
    }

    if (pageType === "detail") {
      const { key } = describePage(location.pathname);

      discoverCounts.set(key, (discoverCounts.get(key) ?? 0) + 1);
      hideNotice("discover");
    }

    if (recordedKeys.has(dedupKey(post))) {
      debug("Duplicate skipped:", post.postId);
      return;
    }

    enqueuePost(post);
  }

  function scanNode(node, pageType) {
    if (!(node instanceof Element)) {
      return;
    }

    if (node.matches(POST_SELECTOR)) {
      processArticle(node, pageType);
    }

    const articles = node.querySelectorAll(POST_SELECTOR);

    for (const article of articles) {
      processArticle(article, pageType);
    }
  }

  function scanExistingPosts(pageType) {
    if (pageTypeOf(location.pathname) !== pageType) {
      return;
    }

    const articles = document.querySelectorAll(POST_SELECTOR);

    for (const article of articles) {
      processArticle(article, pageType);
    }
  }

  function startObserver() {
    if (observer) {
      return;
    }

    observer = new MutationObserver((mutations) => {
      const pageType = pageTypeOf(location.pathname);

      if (pageType === "other") {
        return;
      }

      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          scanNode(addedNode, pageType);
        }
      }

      if (pageType === "detail") {
        scheduleDiscoverCheck();
        scheduleDetailRescan();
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
      scanExistingPosts("home");
    }

    scheduleNoPostsCheck();
  }

  function leaveHomePage() {
    log("Left Home. Collection paused; session retained.");
    window.clearTimeout(noticeTimer);
    hideNotice("home");
  }

  function enterDetailPage({ scanExisting }) {
    log("Entered a post page.");
    startObserver();

    if (scanExisting) {
      scanExistingPosts("detail");
    }

    scheduleDiscoverCheck();
  }

  function leaveDetailPage() {
    log("Left a post page.");
    window.clearTimeout(discoverTimer);
    discoverTimer = null;
    window.clearTimeout(rescanTimer);
    rescanTimer = null;
    hideNotice("discover");
  }

  function enterPage(page, options) {
    if (page.type === "home") {
      enterHomePage(options);
    } else if (page.type === "detail") {
      enterDetailPage(options);
    }
  }

  function leavePage(page) {
    if (page.type === "home") {
      leaveHomePage();
    } else if (page.type === "detail") {
      leaveDetailPage();
    }
  }

  function handleRouteChange() {
    const newUrl = location.href;

    if (newUrl === currentUrl) {
      return;
    }

    currentUrl = newUrl;

    const previousPage = currentPage;
    currentPage = describePage(location.pathname);

    if (currentPage.key === previousPage.key) {
      return;
    }

    leavePage(previousPage);
    enterPage(currentPage, { scanExisting: false });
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

    if (currentPage.type === "other") {
      log("Session active. Open Home or a post to begin collection.");
    } else {
      enterPage(currentPage, { scanExisting: true });
    }
  }

  initialize().catch((initializationError) => {
    error("Initialization failed:", initializationError);

    // Nothing will be recorded on this page, so say so.
    if (currentPage.type === "home") {
      scheduleNoPostsCheck();
    } else if (currentPage.type === "detail") {
      scheduleDiscoverCheck();
    }
  });
})();
