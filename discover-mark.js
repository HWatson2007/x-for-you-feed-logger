// Runs in the page's own JavaScript world (see manifest.json), because only
// there can the data React keeps on a DOM node be read. content.js asks about
// one cell of the legacy post page with an event, and the answer is left on the
// cell as an attribute. Nothing else on the page is read or changed.
(() => {
  "use strict";

  const INSPECT_EVENT = "x-post-logger:inspect-cell";
  const RELATED_ATTRIBUTE = "data-post-logger-related";
  // X's id for a recommended entry. The new UI shows it as data-key.
  const RELATED_KEY_PREFIX = "tweetdetailrelatedtweets-";
  // The entry's key sits a few components above the cell.
  const MAX_DEPTH = 8;

  function isRelatedCell(cell) {
    const fiberName = Object.keys(cell).find((name) =>
      name.startsWith("__reactFiber$"),
    );

    for (
      let fiber = cell[fiberName], depth = 0;
      fiber && depth < MAX_DEPTH;
      fiber = fiber.return, depth += 1
    ) {
      if (
        typeof fiber.key === "string" &&
        fiber.key.startsWith(RELATED_KEY_PREFIX)
      ) {
        return true;
      }
    }

    return false;
  }

  document.addEventListener(
    INSPECT_EVENT,
    (event) => {
      event.target.toggleAttribute(
        RELATED_ATTRIBUTE,
        isRelatedCell(event.target),
      );
    },
    true,
  );
})();
