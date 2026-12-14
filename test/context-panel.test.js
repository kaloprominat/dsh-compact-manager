/**
 * The popup footer can only attach to the context dialog, and finding that
 * dialog is the fragile part.
 *
 * DSH portals the popup through `useDocumentPortal`, which appends a
 * `[data-document-portal]` wrapper to `body` and portals the dialog INSIDE that
 * wrapper. The vendored lookup scanned `body.children`, so the wrapper was all it
 * ever saw: `isContextPanel` rejected it (no `role="dialog"`), the candidate list
 * came back empty, and `contextPanel` returned undefined. The footer then had no
 * parent to mount into and the manual compaction buttons never rendered — with no
 * error in the console to point at it.
 *
 * These tests run the real functions from the built bundle against a fake DOM
 * shaped like DSH 0.3.0. The last one pins the old scan and asserts it fails, so
 * the test proves it would have caught the bug rather than just passing now.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const bundle = readFileSync(join(root, "lib", "client.js"), "utf8");

// The vendored lookup filters on `instanceof HTMLElement`, which exists in the
// browser but not in Node. The fixture class below stands in for it so the real
// function runs unmodified.
globalThis.HTMLElement = globalThis.HTMLElement ?? class HTMLElement {};

/**
 * Pull the `context-elements` region out of the built bundle.
 *
 * The region is self-contained — four functions and their comments — so it can be
 * evaluated on its own. Reading it from the built file (not the vendor source)
 * means these tests exercise what actually ships, including the build-time patch.
 */
function loadContextElements() {
  const start = bundle.indexOf("//#region src/client/context-elements.ts");
  const end = bundle.indexOf("//#endregion", start);
  if (start < 0 || end < 0) throw new Error("context-elements region not found in the bundle");
  const region = bundle.slice(start, end);
  const factory = new Function(
    `${region}\n;return { contextRoot, contextRing, isContextPanel, contextPanel };`
  );
  return { factory, region };
}

/** Minimal DOM: parent/child links plus the handful of selectors these functions use. */
class El extends globalThis.HTMLElement {
  constructor(tag, attrs = {}, text = "") {
    super();
    this.tag = tag;
    this.attrs = { ...attrs };
    this.text = text;
    this.childNodes = [];
    this.parentNode = null;
    this.ownerDocument = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      node.attachDoc(this.ownerDocument);
      this.childNodes.push(node);
    }
    return this;
  }
  attachDoc(doc) {
    this.ownerDocument = doc;
    for (const child of this.childNodes) child.attachDoc(doc);
  }
  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }
  /** What the vendored predicates read for the percentage and the `used / window` figure. */
  get textContent() {
    if (this.childNodes.length === 0) return this.text;
    return this.childNodes.map((child) => child.textContent).join("");
  }
  get firstElementChild() {
    return this.childNodes[0] ?? null;
  }
  get children() {
    return this.childNodes;
  }
  get parentElement() {
    return this.parentNode;
  }
  get nextElementSibling() {
    if (this.parentNode === null) return null;
    const siblings = this.parentNode.childNodes;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  matches(selector) {
    const match = /^([a-zA-Z]*)((?:\[[^\]]+\])*)$/.exec(selector);
    if (match === null) throw new Error(`unsupported selector: ${selector}`);
    const [, tag, attrPart] = match;
    if (tag !== "" && this.tag !== tag) return false;
    // `[name="value"]` compares the value; a bare `[name]` only requires presence.
    for (const [, name, value] of attrPart.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      const actual = this.getAttribute(name);
      if (actual === null) return false;
      if (value !== undefined && actual !== value) return false;
    }
    return true;
  }
  descendants() {
    return this.childNodes.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelectorAll(selector) {
    return this.descendants().filter((node) => node.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(selector) {
    let node = this;
    while (node instanceof El) {
      if (node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  getElementById() {
    return null;
  }
}

/**
 * Build the DSH 0.3.0 shape: the dialog lives inside a body-level portal wrapper,
 * while the ring sits in the composer dock, outside the card.
 */
function buildDocument() {
  const doc = new El("#document");
  doc.ownerDocument = doc;
  // `document.querySelectorAll` has to reach the body, exactly as it does in a
  // real document: the ring lookup runs from the document, not from the body.
  doc.append(new El("body"));
  doc.body = doc.childNodes[0];

  // The dialog, nested in the portal wrapper the harness appends to body.
  const header = new El("div", { class: "header" });
  header.append(
    new El("span", {}, ""),
    new El("span", {}, "42%"),
    new El("span", {}, ""),
    new El("span", {}, "~420K / 1M")
  );
  const bar = new El("div", { class: "bar" });
  const dialog = new El("div", { role: "dialog", "aria-label": "used" });
  dialog.append(header, bar);

  const wrapper = new El("div", { "data-document-portal": "" });
  wrapper.append(dialog);
  doc.body.append(wrapper);

  // The application root, holding the composer card and the dock with the meter.
  const markup = new El("circle");
  const svg = new El("svg", { viewBox: "0 0 14 14" });
  svg.append(new El("circle"), new El("circle"));
  const ring = new El("button", { "aria-haspopup": "dialog", "aria-expanded": "true" });
  ring.append(svg);
  const meterRoot = new El("span", { class: "ContextMeter_root" });
  meterRoot.append(ring);
  const dock = new El("div", { "data-composer-dock": "" });
  dock.append(meterRoot);
  const card = new El("div", { "data-composer-card": "" });
  const composerRoot = new El("div", { class: "root" });
  composerRoot.append(card, dock);
  const app = new El("div", { id: "root" });
  app.append(composerRoot);
  doc.body.append(app);

  card.append(new El("span", {}));
  return { doc, ring, dialog, wrapper, card, composerRoot, markup };
}

test("contextPanel finds the dialog even when it is nested in a portal wrapper", () => {
  const { factory } = loadContextElements();
  const { contextPanel } = factory();
  const { ring, dialog } = buildDocument();

  assert.equal(ring.getAttribute("aria-expanded"), "true", "the ring stub must be open");
  assert.equal(contextPanel(ring), dialog, "the nested dialog must be found");
});

test("isContextPanel accepts the harness header and rejects anything else", () => {
  const { factory } = loadContextElements();
  const { isContextPanel } = factory();
  const { dialog } = buildDocument();

  assert.equal(isContextPanel(dialog), true, "the real header shape must pass");
  assert.equal(isContextPanel(new El("div", { "data-document-portal": "" })), false, "the wrapper carries no dialog role");
});

test("a dialog nested in a wrapper is invisible to a body-children scan", () => {
  // This pins the defect itself: the shipped lookup used to scan `body.children`.
  // If a future harness restyle moves the dialog back under body directly, the
  // test above keeps passing on its own — this one records why the patch exists.
  const { region } = loadContextElements();
  const oldScan = region.replace(
    '[...doc.body.querySelectorAll("[role=\\"dialog\\"]")]',
    "[...doc.body.children]"
  );
  assert.notEqual(oldScan, region, "the old scan must be reproducible from the built bundle");
  const oldFactory = new Function(`${oldScan}\n;return contextPanel;`);
  const { ring } = buildDocument();

  assert.equal(
    oldFactory()(ring),
    undefined,
    "the previous lookup silently found nothing, which is the bug being fixed"
  );
});

test("contextRoot still resolves the composer root from the slot anchor", () => {
  const { factory } = loadContextElements();
  const { contextRoot } = factory();
  const { card, composerRoot } = buildDocument();

  // The slot anchor renders inside a child of the card, not the card itself, so
  // `closest` stops at the card and `parentElement` is the composer root.
  const seat = new El("div", {});
  const anchor = new El("span", {});
  seat.append(anchor);
  card.append(seat);
  assert.equal(contextRoot(anchor), composerRoot);
});
