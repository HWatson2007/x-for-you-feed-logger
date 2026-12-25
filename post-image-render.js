// Turns a post on the page into a PNG: lay out a share card from the post's own
// elements, inline every style and resource, then rasterize it through an SVG
// <foreignObject>.
globalThis.XPostImage = (() => {
  "use strict";

  const SCALE = 3;
  const CARD_PADDING = 16;
  // How wide X's desktop column makes a timeline post and the focal post of a
  // status page. Narrower ones are laid out at this width, or a long post from a
  // phone comes out as a thin strip.
  const TIMELINE_POST_WIDTH = 598;
  const FOCAL_POST_WIDTH = 566;
  const QUOTE = "[data-slot='embedded-tweet-frame']";
  const BLANK_IMAGE =
    "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
  const X_LOGO =
    "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z";
  const VIEWS_ICON = "M4 20V10h2v10H4zm5 0V4h2v16H9zm5 0v-7h2v7h-2zm5 0V8h2v12h-2z";

  const resources = new Map();

  // The post's own element, not the same kind of element inside a quoted post.
  const own = (root, selector) =>
    [...root.querySelectorAll(selector)].find((el) => !el.closest(QUOTE));

  // ---- Reading the page --------------------------------------------------

  function readPost(root) {
    // A post in a timeline carries its permalink; the focal post of a status
    // page does not.
    const permalink = root.dataset.href ?? location.pathname;
    const match = permalink.match(/^\/([^/]+)\/status\/(\d+)/);

    if (!match) {
      throw new Error("Could not find the post's permalink.");
    }

    const [, username, id] = match;
    const handleLink = [...root.querySelectorAll(`a[href="/${username}" i]`)].find(
      (a) => !a.closest(QUOTE) && a.textContent.trim().startsWith("@"),
    );
    const author = handleLink?.closest("span")?.parentElement;

    if (!author) {
      throw new Error("Could not find the post's author.");
    }

    const text = own(root, "[dir='auto'][lang]") ?? own(root, "[id$='-text']");
    let attachments = [];
    let views = "";

    if (root.dataset.href) {
      attachments = [own(root, "[id$='-attachments']")].filter(Boolean);
    } else {
      const timeRow = own(root, `a[href$="/status/${id}" i]`)?.closest("div");

      if (timeRow) {
        // Everything in the body except the text, the date line and the
        // translation controls.
        attachments = [...timeRow.parentElement.children].filter(
          (el) =>
            el !== timeRow &&
            !(text && el.contains(text)) &&
            el.childElementCount > 0 &&
            !el.querySelector(
              "[data-icon='icon-logo-grok'], [data-icon='icon-settings']",
            ),
        );
        views =
          [...timeRow.querySelectorAll("a")]
            .find((a) => a.querySelector("div"))
            ?.querySelector("div")
            .textContent.trim() ?? "";
      }
    }

    const group = own(root, "[role='group']:has([data-engagement-action='reply'])");
    const action = (name) => {
      const el = group?.querySelector(`[data-engagement-action='${name}']`);
      const icon = el?.querySelector("svg");

      return icon ? { icon, count: el.textContent.trim() } : null;
    };

    return {
      id,
      username,
      avatar:
        own(root, "[data-post-avatar] img") ??
        own(root, `img[alt="@${username}" i]`),
      name: author.firstElementChild,
      handle: handleLink,
      text,
      attachments: attachments.filter((el) => el.getBoundingClientRect().height > 0),
      actions: {
        reply: action("reply"),
        retweet: action("retweet"),
        like: action("like"),
        bookmark: action("bookmark"),
      },
      views,
    };
  }

  // Stretches a narrow post on the page so that its styles can be read at desktop
  // width, and returns the undo. The caller must run it before yielding: then the
  // stretched post is never painted.
  function widen(root) {
    const width = root.dataset.href ? TIMELINE_POST_WIDTH : FOCAL_POST_WIDTH;

    if (root.getBoundingClientRect().width >= width) {
      return () => {};
    }

    const style = root.getAttribute("style");
    const { scrollX, scrollY } = window;

    for (const [property, value] of [
      ["width", `${width}px`],
      ["min-width", `${width}px`],
      ["max-width", "none"],
      ["transition", "none"],
    ]) {
      root.style.setProperty(property, value, "important");
    }

    return () => {
      if (style === null) {
        root.removeAttribute("style");
      } else {
        root.setAttribute("style", style);
      }

      // The stretched post is shorter, which can pull the page up near its end.
      window.scrollTo(scrollX, scrollY);
    };
  }

  // ---- Resources ---------------------------------------------------------

  function toDataUrl(url) {
    if (url.startsWith("data:")) {
      return Promise.resolve(url);
    }

    if (!resources.has(url)) {
      const request = fetch(url)
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }

          return response.blob();
        })
        .then(
          (blob) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            }),
        )
        .catch((error) => {
          console.warn("[X Post to Image] Could not load", url, error);
          resources.delete(url);
          return BLANK_IMAGE;
        });

      resources.set(url, request);
    }

    return resources.get(url);
  }

  // The page loads small variants; ask for sharper ones.
  function largerImage(url) {
    const parsed = new URL(url, location.href);

    if (parsed.pathname.startsWith("/profile_images/")) {
      parsed.pathname = parsed.pathname.replace(/_(normal|bigger|x96)(\.\w+)$/, "_400x400$2");
    } else if (parsed.pathname.startsWith("/media/") && parsed.searchParams.has("name")) {
      parsed.searchParams.set("name", "large");
    }

    return parsed.href;
  }

  function videoFrame(video) {
    if (video.poster) {
      return toDataUrl(video.poster);
    }

    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      return Promise.resolve(canvas.toDataURL("image/jpeg", 0.92));
    } catch {
      return Promise.resolve(BLANK_IMAGE);
    }
  }

  // ---- Cloning with computed styles --------------------------------------

  function cssText(style) {
    let css = "";

    for (const property of style) {
      if (!property.startsWith("--")) {
        css += `${property}:${style.getPropertyValue(property)};`;
      }
    }

    return `${css}transition:none;animation:none;`;
  }

  function pseudoElement(node, pseudo, pending) {
    const style = getComputedStyle(node, pseudo);

    if (style.content === "none" || style.content === "normal") {
      return null;
    }

    const span = document.createElement("span");
    span.setAttribute("style", cssText(style));
    span.textContent = style.content.match(/^"(.*)"$/s)?.[1] ?? "";
    inlineBackground(span, style, pending);
    return span;
  }

  function inlineBackground(copy, style, pending) {
    const url = style.backgroundImage.match(/^url\("(.+)"\)$/)?.[1];

    if (url) {
      pending.push(
        toDataUrl(url).then((data) => {
          copy.style.backgroundImage = `url("${data}")`;
        }),
      );
    }
  }

  // X's icons are <use> references into a sprite elsewhere in the document, which
  // the image cannot reach, so copy the symbol in place of the reference.
  function inlineSymbol(use) {
    const href = use.getAttribute("href") ?? use.getAttribute("xlink:href");
    const symbol = href?.startsWith("#") && document.getElementById(href.slice(1));

    if (!symbol) {
      return null;
    }

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", symbol.getAttribute("viewBox") ?? "0 0 24 24");
    svg.append(...[...symbol.childNodes].map((child) => child.cloneNode(true)));
    return svg;
  }

  function cloneStyled(node, pending) {
    if (node.nodeType === Node.TEXT_NODE) {
      // Control characters are not allowed in XML.
      return document.createTextNode(
        node.textContent.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""),
      );
    }

    if (!(node instanceof Element) || node.matches("script, style, iframe, input")) {
      return null;
    }

    const style = getComputedStyle(node);

    // The quoted post's age ("9h") means nothing in a saved image.
    if (
      node.matches(`${QUOTE} span:has(> [data-base-ui-tooltip-trigger])`) &&
      /\d/.test(node.textContent)
    ) {
      return null;
    }

    // Controls laid over media: ALT badges and the video player's icon buttons.
    if (
      node.matches("button") &&
      /^(ALT)?$/.test(node.textContent.trim()) &&
      !node.querySelector("img, video")
    ) {
      return null;
    }

    if (style.display === "none") {
      return null;
    }

    if (node instanceof SVGUseElement) {
      return inlineSymbol(node);
    }

    let copy;

    if (node instanceof SVGElement) {
      copy = node.cloneNode(false);
      copy.removeAttribute("class");
    } else if (node instanceof HTMLImageElement || node instanceof HTMLVideoElement) {
      copy = document.createElement("img");
      const source =
        node instanceof HTMLVideoElement
          ? videoFrame(node)
          : toDataUrl(largerImage(node.currentSrc || node.src));
      pending.push(source.then((data) => copy.setAttribute("src", data)));
    } else {
      // Links and buttons become plain boxes; the styles keep their look.
      const tag = node.localName;
      copy = document.createElement(tag === "a" || tag === "button" ? "span" : tag);
    }

    copy.setAttribute("style", cssText(style));

    if (node instanceof HTMLElement) {
      inlineBackground(copy, style, pending);
    }

    if (copy.localName !== "img") {
      for (const child of node.childNodes) {
        const clone = cloneStyled(child, pending);

        if (clone) {
          copy.append(clone);
        }
      }

      if (node instanceof HTMLElement) {
        const before = pseudoElement(node, "::before", pending);
        const after = pseudoElement(node, "::after", pending);

        if (before) copy.prepend(before);
        if (after) copy.append(after);

        // A box that only held removed controls would still paint its background.
        if (node.childElementCount && !copy.hasChildNodes()) {
          return null;
        }
      }
    }

    return copy;
  }

  // ---- The card ----------------------------------------------------------

  function element(tag, style, ...children) {
    const el = document.createElement(tag);
    el.setAttribute("style", style);
    el.append(...children.filter(Boolean));
    return el;
  }

  function icon(path, size, color) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("style", `display:block;width:${size}px;height:${size}px;fill:${color};flex:none`);
    const shape = document.createElementNS(ns, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    return svg;
  }

  function avatarRadius(img) {
    // Organisation avatars are rounded squares, everyone else's are round.
    for (let el = img, depth = 0; el && depth < 3; el = el.parentElement, depth += 1) {
      const radius = getComputedStyle(el).borderTopLeftRadius;

      if (radius !== "0px") {
        return radius;
      }
    }

    return "50%";
  }

  function buildCard(post, theme, pending) {
    const { secondary } = theme;
    const widths = [post.text, ...post.attachments]
      .filter(Boolean)
      .map((el) => el.getBoundingClientRect().width);
    const width = Math.ceil(widths.length ? Math.max(...widths) : 480);

    const avatar = element("img", "display:block;width:44px;height:44px;flex:none;object-fit:cover");

    if (post.avatar) {
      avatar.style.borderRadius = avatarRadius(post.avatar);
      pending.push(
        toDataUrl(largerImage(post.avatar.src)).then((data) => avatar.setAttribute("src", data)),
      );
    }

    const name = cloneStyled(post.name, pending);
    const handle = cloneStyled(post.handle, pending);

    const header = element(
      "div",
      "display:flex;align-items:center;gap:10px",
      avatar,
      element(
        "div",
        "display:flex;flex-direction:column;align-items:flex-start;flex:1;min-width:0;white-space:nowrap",
        name,
        handle,
      ),
      element("div", "align-self:flex-start", icon(X_LOGO, 24, theme.primary)),
    );

    for (const part of [name, handle]) {
      for (const el of [part, ...part.querySelectorAll("*")]) {
        if (!(el instanceof SVGElement) && el.localName !== "img") {
          el.style.width = "auto";
          el.style.maxWidth = "none";
        }
      }
    }

    const body = [post.text, ...post.attachments]
      .filter(Boolean)
      .map((source) => {
        const clone = cloneStyled(source, pending);
        clone.style.margin = "0";
        return clone;
      });

    const stats = [];
    const addStat = (svg, count) =>
      stats.push(
        element(
          "span",
          "display:flex;align-items:center;gap:5px",
          svg,
          count ? element("span", "", count) : null,
        ),
      );
    const addAction = (entry) => {
      if (!entry) return;

      const svg = cloneStyled(entry.icon, pending);
      svg.style.width = "18px";
      svg.style.height = "18px";
      addStat(svg, entry.count);
    };

    addAction(post.actions.reply);
    addAction(post.actions.retweet);
    addAction(post.actions.like);
    if (post.views) addStat(icon(VIEWS_ICON, 18, secondary), post.views);
    addAction(post.actions.bookmark);

    // The card is the whole image: no frame around it and no rounded corners.
    return element(
      "div",
      `box-sizing:border-box;display:flex;flex-direction:column;gap:12px;width:${width + CARD_PADDING * 2}px;` +
        `padding:${CARD_PADDING}px;background:${theme.background};color:${theme.primary};` +
        `font-family:${theme.font};font-size:15px;line-height:20px;text-align:left`,
      header,
      ...body,
      element(
        "div",
        `display:flex;justify-content:space-between;align-items:center;padding:2px 2px 0;color:${secondary};font-size:13px;line-height:18px`,
        ...stats,
      ),
    );
  }

  function readTheme(post) {
    const handle = getComputedStyle(post.handle.firstElementChild ?? post.handle);
    const name = getComputedStyle(post.name.querySelector("a") ?? post.name);

    return {
      background: getComputedStyle(document.body).backgroundColor,
      primary: name.color,
      secondary: handle.color,
      font: name.fontFamily,
    };
  }

  // ---- Fonts -------------------------------------------------------------

  function coversAny(unicodeRange, codePoints) {
    return unicodeRange.split(",").some((part) => {
      const [from, to] = part.trim().slice(2).split("-");
      const low = parseInt(from.replaceAll("?", "0"), 16);
      const high = parseInt(to ?? from.replaceAll("?", "f"), 16);

      return codePoints.some((point) => point >= low && point <= high);
    });
  }

  // An SVG image cannot use the page's web fonts, so embed the ones needed.
  async function fontCss(text) {
    const codePoints = [...new Set(text)].map((char) => char.codePointAt(0));
    const rules = [];

    for (const sheet of document.styleSheets) {
      let cssRules;

      try {
        cssRules = sheet.cssRules;
      } catch {
        continue;
      }

      for (const rule of cssRules) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        if (!/Chirp|XEmoji/.test(rule.style.getPropertyValue("font-family"))) continue;

        const range = rule.style.getPropertyValue("unicode-range");

        if (range && !coversAny(range, codePoints)) continue;

        rules.push({ css: rule.cssText, base: sheet.href ?? location.href });
      }
    }

    const embedded = await Promise.all(
      rules.map(async ({ css, base }) => {
        let result = css;

        for (const [match, url] of css.matchAll(/url\("?([^")]+)"?\)/g)) {
          const data = await toDataUrl(new URL(url, base).href);
          result = result.replace(match, `url("${data}")`);
        }

        return result;
      }),
    );

    return embedded.join("\n");
  }

  // ---- Rasterizing -------------------------------------------------------

  async function rasterize(card, width, height, css) {
    const xml = new XMLSerializer().serializeToString(card);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width * SCALE}" height="${height * SCALE}" viewBox="0 0 ${width} ${height}">` +
      `<style><![CDATA[${css}]]></style>` +
      `<foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;

    const image = new Image();
    // A data: URL, because a blob: URL would taint the canvas.
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = width * SCALE;
    canvas.height = height * SCALE;
    canvas.getContext("2d").drawImage(image, 0, 0);

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("The image is too large."))),
        "image/png",
      );
    });
  }

  async function render(root) {
    const post = readPost(root);
    const theme = readTheme(post);
    const pending = [];
    const restore = widen(root);
    let card;

    try {
      card = buildCard(post, theme, pending);
    } finally {
      restore();
    }

    // Lay the card out off screen, away from the page's CSS, to measure it.
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-100000px;top:0";
    host.attachShadow({ mode: "open" }).append(card);

    try {
      document.body.append(host);
      const [, css] = await Promise.all([Promise.all(pending), fontCss(card.textContent)]);
      await Promise.all([...card.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));

      const box = card.getBoundingClientRect();
      const height = Math.ceil(box.height);
      // Media can make the height fractional; stretch the card so that the last
      // row of pixels is not left partly transparent.
      card.style.height = `${height}px`;
      const blob = await rasterize(card, Math.ceil(box.width), height, css);

      return { blob, filename: `${post.username}-${post.id}.png` };
    } finally {
      host.remove();
    }
  }

  return { render };
})();
