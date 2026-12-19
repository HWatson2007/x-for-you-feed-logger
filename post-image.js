// Adds "Screenshot" to X's Share menu and shows the generated image.
(() => {
  "use strict";

  // Mirrors the popup's "Screenshot in Share menu" switch. While it is off
  // nothing below touches the page: no observer, no menu item, no dialog.
  const SETTING_KEY = "postToImage";
  const SHARE_MENU = "[role='menu'][data-share-menu]";
  // A post in a timeline, or the focal post of a status page.
  const POST = "[role='article'][data-href], article:not([role='none'])";
  const SCREENSHOT_ICON =
    "M3 8V5.5A2.5 2.5 0 0 1 5.5 3H8v2H5.5a.5.5 0 0 0-.5.5V8H3zm13-5h2.5A2.5 2.5 0 0 1 21 5.5V8h-2V5.5a.5.5 0 0 0-.5-.5H16V3zm5 13v2.5a2.5 2.5 0 0 1-2.5 2.5H16v-2h2.5a.5.5 0 0 0 .5-.5V16h2zM8 21H5.5A2.5 2.5 0 0 1 3 18.5V16h2v2.5a.5.5 0 0 0 .5.5H8v2zm4-13a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z";

  let closeDialog = null;

  function postOfMenu(menu) {
    const button = document.getElementById(menu.getAttribute("aria-labelledby"));

    return button?.closest(POST) ?? null;
  }

  function button(label, onClick) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.addEventListener("click", onClick);
    return el;
  }

  function openDialog() {
    closeDialog?.();

    const dialog = document.createElement("dialog");
    dialog.className = "xpti-dialog";

    const preview = document.createElement("div");
    preview.className = "xpti-preview";
    preview.textContent = "Generating…";

    const actions = document.createElement("div");
    actions.className = "xpti-actions";
    actions.append(button("Close", () => dialog.close()));

    dialog.append(preview, actions);

    let url = null;

    // Every way out ends here: the Close button, Esc, a click on the backdrop
    // (all through the close event), a newer dialog, or the switch being turned
    // off. The close event is queued and can be late, e.g. in a background tab,
    // so callers that must not wait call dismiss() and tear down at once.
    const teardown = () => {
      if (url) URL.revokeObjectURL(url);
      url = null;
      dialog.remove();

      if (closeDialog === dismiss) closeDialog = null;
    };
    const dismiss = () => {
      dialog.close();
      teardown();
    };

    dialog.addEventListener("close", teardown);
    // A click on the backdrop lands on the dialog itself.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    // Keep X's keyboard shortcuts from acting behind the dialog.
    dialog.addEventListener("keydown", (event) => event.stopPropagation());

    document.body.append(dialog);
    dialog.showModal();
    closeDialog = dismiss;

    return {
      showImage({ blob, filename }) {
        if (!dialog.isConnected) return;

        url = URL.createObjectURL(blob);

        const image = document.createElement("img");
        image.src = url;
        image.alt = "Screenshot of the post";
        preview.replaceChildren(image);

        const save = button("Save image", () => {
          const link = document.createElement("a");
          link.href = url;
          link.download = filename;
          link.click();
        });

        const copy = button("Copy to clipboard", async () => {
          try {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
            copy.textContent = "Copied";
          } catch (error) {
            console.error("[X Post to Image] Copy failed:", error);
            copy.textContent = "Copy failed";
          }
        });

        save.className = "xpti-primary";
        actions.prepend(save, copy);
      },

      showError(error) {
        if (!dialog.isConnected) return;

        preview.textContent = `Could not create the image: ${error.message}`;
      },
    };
  }

  async function screenshot(post) {
    const dialog = openDialog();

    try {
      dialog.showImage(await XPostImage.render(post));
    } catch (error) {
      console.error("[X Post to Image]", error);
      dialog.showError(error);
    }
  }

  function addMenuItem(menu) {
    const items = menu.querySelectorAll("[role='menuitem']");
    const template = items[items.length - 1];
    const post = template && postOfMenu(menu);

    if (!post) return;

    // Copy one of X's items so that ours looks the same.
    const item = template.cloneNode(true);
    item.removeAttribute("id");
    item.removeAttribute("data-highlighted");
    item.dataset.xpti = "";

    const svg = item.querySelector("svg");
    svg.removeAttribute("data-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", SCREENSHOT_ICON);
    svg.replaceChildren(path);

    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    let label = walker.nextNode();

    while (label && !label.textContent.trim()) {
      label = walker.nextNode();
    }

    if (label) label.textContent = "Screenshot";

    // X styles the hovered item through this attribute.
    const highlight = (on) => item.toggleAttribute("data-highlighted", on);
    item.addEventListener("pointerenter", () => {
      for (const other of items) other.removeAttribute("data-highlighted");
      highlight(true);
    });
    item.addEventListener("pointerleave", () => highlight(false));

    item.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      screenshot(post);
    });

    template.after(item);
  }

  let observer = null;

  function addToOpenMenu() {
    const menu = document.querySelector(SHARE_MENU);

    if (menu && !menu.querySelector("[data-xpti]")) {
      addMenuItem(menu);
    }
  }

  function enable() {
    if (observer) return;

    observer = new MutationObserver(addToOpenMenu);
    observer.observe(document.body, { childList: true, subtree: true });
    // A menu may already be open when the switch is turned on.
    addToOpenMenu();
  }

  // Undo everything enable() and the menu item left on the page.
  function disable() {
    observer?.disconnect();
    observer = null;
    closeDialog?.();

    for (const item of document.querySelectorAll("[data-xpti]")) {
      item.remove();
    }
  }

  // A change made while the first read is still pending wins over that read.
  let changedBeforeRead = false;

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SETTING_KEY in changes) {
      changedBeforeRead = true;
      (changes[SETTING_KEY].newValue ?? true) ? enable() : disable();
    }
  });

  chrome.storage.local.get({ [SETTING_KEY]: true }).then((stored) => {
    if (!changedBeforeRead && stored[SETTING_KEY]) enable();
  });
})();
