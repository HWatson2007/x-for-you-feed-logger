const processedArticles = new WeakSet();

function isHomePage() {
  return location.pathname === "/home";
}

function extractPost(article) {
  // Prefer the timestamp link, which usually points to the current post itself.
  const timeElement = article.querySelector("a[href*='/status/'] time");
  const link = timeElement?.closest("a");

  if (!link) {
    return null;
  }

  const url = new URL(link.href);
  const match = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/);

  if (!match) {
    return null;
  }

  return {
    postId: match[2],
    username: match[1],
    url: `https://x.com/${match[1]}/status/${match[2]}`,
  };
}

async function savePost(post) {
  const record = {
    ...post,
    appearedAt: new Date().toISOString(),
  };

  console.log("[X Post Logger]", record);

  const result = await chrome.storage.local.get({
    records: [],
  });

  const records = result.records;
  records.push(record);

  await chrome.storage.local.set({ records });
}

function processArticle(article) {
  // This only prevents the exact same DOM element from being processed twice.
  // It does not deduplicate by post ID.
  if (processedArticles.has(article)) {
    return;
  }

  processedArticles.add(article);

  const post = extractPost(article);

  if (!post) {
    return;
  }

  savePost(post).catch((error) => {
    console.error("[X Post Logger] Save failed:", error);
  });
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
  const articles = document.querySelectorAll("article[data-testid='tweet']");

  for (const article of articles) {
    processArticle(article);
  }
}

function startObserver() {
  scanExistingPosts();

  const observer = new MutationObserver((mutations) => {
    if (!isHomePage()) {
      return;
    }

    for (const mutation of mutations) {
      for (const addedNode of mutation.addedNodes) {
        scanNode(addedNode);
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  console.log("[X Post Logger] Observer started.");
}

if (isHomePage()) {
  startObserver();
} else {
  console.log("[X Post Logger] Open https://x.com/home to start logging.");
}
