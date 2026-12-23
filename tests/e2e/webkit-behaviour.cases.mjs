// Behaviour Safari needs that Chromium never triggers by itself. WebKit applies
// a page's security policy to content scripts; Chromium does not. Running the
// built content script in the page's own world, with a stand-in extension API,
// puts it under the same rule.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { after, before } from "node:test";
import { PREFERENCES_KEY, assert, env, inlinePages, poll, test } from "./harness.mjs";

const PAGE = `<!doctype html><meta charset="utf-8"><title>strict</title>
<link rel="stylesheet" href="/strict.css"><body>
<p id="text">Readable text <a href="#a">link</a></p>
<div class="card" id="card"><p id="card-text">Card text</p></div>
<div id="host"></div><script src="/strict.js"></script></body>`;
inlinePages["/strict.css"] = [
  "text/css",
  "body{background:#fff;color:#222}.card{background:#f4f4f4;color:#333;padding:8px}",
];
inlinePages["/strict.js"] = [
  "text/javascript",
  `const root = document.getElementById("host").attachShadow({ mode: "open" });
   root.innerHTML = '<p id="inner">Shadow text</p>';`,
];
inlinePages["/strict"] = [
  "text/html; charset=utf-8",
  PAGE,
  { "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'" },
];
inlinePages["/lax"] = PAGE;

const stub = (preferences) => `(() => {
  const listeners = [];
  let stored = ${JSON.stringify(preferences)};
  window.__neroStore = (next) => {
    stored = next;
    for (const f of listeners) f({ "${PREFERENCES_KEY}": { newValue: next } }, "local");
  };
  globalThis.browser = {
    runtime: { id: "test", onMessage: { addListener() {} }, sendMessage: async () => undefined },
    storage: {
      local: { get: async () => ({ "${PREFERENCES_KEY}": stored }), set: async () => {} },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
  };
})();`;

const ON = { schemaVersion: 2, enabled: true, sites: {} };
let browser;
let script;

before(async () => {
  browser = await chromium.launch();
  script = await readFile(join(process.cwd(), "dist/chrome-extension/content.js"), "utf8");
});
after(async () => {
  await browser?.close();
});

async function open(path) {
  const page = await browser.newPage();
  // Playwright runs init scripts before the page has a root element; an
  // extension's document_start script always has one.
  await page.addInitScript({
    content: `new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      observer.disconnect();
      ${stub(ON)}
      ${script}
    }).observe(document, { childList: true });`,
  });
  await page.goto(`${env.origin}${path}`);
  return page;
}

const look = (page) =>
  page.evaluate(() => ({
    body: getComputedStyle(document.body).backgroundColor,
    card: getComputedStyle(document.getElementById("card")).backgroundColor,
    shadow: getComputedStyle(document.getElementById("host").shadowRoot.getElementById("inner"))
      .color,
    element: Boolean(document.querySelector("#nero-theme-styles")),
    adopted: document.adoptedStyleSheets.length,
    hold: getComputedStyle(document.documentElement).visibility,
  }));

const themed = (value) =>
  value.body !== "rgb(255, 255, 255)" && value.card !== "rgb(244, 244, 244)";

test("a page that forbids inline styles is themed through constructed sheets", async () => {
  const page = await open("/strict");
  const result = await poll(() => look(page), themed, { message: "strict page to be themed" });
  assert.equal(result.element, false, "the refused <style> element is removed");
  assert.equal(result.adopted, 1);
  assert.equal(result.hold, "visible");
  await poll(
    () => look(page),
    (v) => v.shadow !== "rgb(34, 34, 34)",
    { message: "shadow text to be themed" },
  );

  // Page code that replaces the list of adopted sheets drops Nero's with it.
  await page.evaluate(() => {
    document.adoptedStyleSheets = [];
  });
  await poll(() => look(page), themed, { message: "theme to be re-adopted", timeout: 4000 });

  await page.evaluate(() => window.__neroStore({ schemaVersion: 2, enabled: false, sites: {} }));
  await poll(
    () => look(page),
    (v) => v.body === "rgb(255, 255, 255)" && v.adopted === 0,
    { message: "theme to be removed" },
  );
  await page.close();
});

test("a page that allows inline styles keeps a <style> element", async () => {
  const page = await open("/lax");
  const result = await poll(() => look(page), themed, { message: "page to be themed" });
  assert.equal(result.element, true);
  assert.equal(result.adopted, 0);
  await page.close();
});
