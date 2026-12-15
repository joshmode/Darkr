// Performance budgets (`npm run test:perf`). Each scenario prints its numbers
// and the script exits non-zero when a budget is exceeded. Budgets leave a wide
// margin over what a healthy build measures, so slow CI machines do not flake;
// they exist to catch order-of-magnitude regressions (R-08, R-09, R-17).
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import process from "node:process";

const root = process.cwd();
const extensionPath = join(root, "dist/chrome-extension");
const KEY = "darkr.preferences.v1";

const cardsPage = (count) => {
  const cards = Array.from(
    { length: count },
    (_, i) => `<div class="card"><p>Card ${i} <b>bold</b> <a href="#">link</a></p></div>`,
  ).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{background:#fff;color:#111;font-family:system-ui;margin:0}
.card{background:#fafafa;border:1px solid #ddd;padding:2px 8px;margin:2px}
</style></head><body><div id="cards">${cards}</div>
<script>
window.__rootWrites = 0;
new MutationObserver((records) => {
  for (const r of records) if (r.attributeName === "data-darkr") window.__rootWrites += 1;
}).observe(document.documentElement, { attributes: true, attributeFilter: ["data-darkr"] });
window.__long = [];
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) window.__long.push(Math.round(e.duration));
}).observe({ type: "longtask", buffered: true });
// Mean frame time over \`frames\` frames while \`each\` runs on every frame.
window.measureFrames = (frames, each) =>
  new Promise((done) => {
    let last = performance.now();
    let count = 0;
    let total = 0;
    const step = (now) => {
      total += now - last;
      last = now;
      if (count < frames) {
        each(count);
        count += 1;
        requestAnimationFrame(step);
      } else {
        done(total / frames);
      }
    };
    requestAnimationFrame(step);
  });
</script></body></html>`;
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/cards") {
    response
      .writeHead(200, { "content-type": "text/html" })
      .end(cardsPage(Number(url.searchParams.get("n") ?? 5000)));
    return;
  }
  response
    .writeHead(200, { "content-type": "text/html" })
    .end(await readFile(join(root, "tests/fixtures/article.html")));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), "darkr-perf-"));
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
});
let [worker] = context.serviceWorkers();
if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 10000 });

const failures = [];
const report = (name, value, limit, unit = "") => {
  const ok = value <= limit;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}: ${value.toFixed?.(1) ?? value}${unit} (limit ${limit}${unit})`,
  );
  if (!ok) failures.push(name);
};
const setSites = (sites) =>
  worker.evaluate(
    async ({ key, sites }) => {
      const stored = (await chrome.storage.local.get(key))[key] ?? {};
      await chrome.storage.local.set({
        [key]: { ...stored, schemaVersion: 2, enabled: true, sites },
      });
    },
    { key: KEY, sites },
  );
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// Close the Settings tab a fresh profile opens.
await sleep(1500);
for (const page of context.pages()) {
  if (page.url().startsWith("chrome-extension://")) await page.close();
}

async function openCards(count, blocked) {
  await setSites(blocked ? { "127.0.0.1": { policy: "block" } } : {});
  const page = await context.newPage();
  await page.goto(`${origin}/cards?n=${count}`, { waitUntil: "load" });
  if (!blocked) {
    await page.waitForFunction(
      () => document.querySelector(".card:last-child")?.hasAttribute("data-darkr"),
      null,
      { timeout: 60000 },
    );
  }
  await sleep(500);
  return page;
}

// -------------------------------------------------------------- startup
{
  await setSites({});
  const page = await context.newPage();
  await page.goto(`${origin}/`, { waitUntil: "load" });
  await sleep(500);
  const startup = await page.evaluate(() => ({
    themedElements: document.querySelectorAll("body [data-darkr]").length,
    styles: document.querySelectorAll("style#darkr-theme-styles").length,
  }));
  console.log("startup", JSON.stringify(startup));
  if (startup.themedElements === 0 || startup.styles !== 1) failures.push("startup");
  await page.close();
}

// -------------------------------------------------- R-08: class churn
const results = {};
for (const blocked of [true, false]) {
  const page = await openCards(5000, blocked);
  const label = blocked ? "blocked" : "themed";
  results[label] = {};
  results[label].bodyChurn = await page.evaluate(() =>
    window.measureFrames(120, (i) => {
      document.body.className = i % 2 ? "a" : "b";
    }),
  );
  await sleep(500);
  results[label].containerChurn = await page.evaluate(() =>
    window.measureFrames(120, (i) => {
      document.getElementById("cards").className = i % 2 ? "a" : "b";
    }),
  );
  if (!blocked) {
    await sleep(600);
    await page.evaluate(() => {
      window.__rootWrites = 0;
    });
    await page.evaluate(() => document.body.classList.add("js-loaded"));
    await sleep(1500);
    results.themed.addClassWrites = await page.evaluate(() => window.__rootWrites);
  }
  // R-09: inline style churn on <html>.
  await sleep(500);
  await page.evaluate(() => {
    window.__rootWrites = 0;
  });
  results[label].styleChurn = await page.evaluate(() =>
    window.measureFrames(180, (i) => {
      document.documentElement.style.setProperty("--scroll", String(i));
    }),
  );
  if (!blocked) {
    await sleep(1500);
    results.themed.styleChurnWrites = await page.evaluate(() => window.__rootWrites);
  }
  await page.close();
}
console.log(JSON.stringify(results, null, 2));
report(
  "R-08 body class churn, frame-time ratio vs blocked",
  results.themed.bodyChurn / results.blocked.bodyChurn,
  1.6,
);
report(
  "R-08 container class churn, ratio",
  results.themed.containerChurn / results.blocked.containerChurn,
  1.6,
);
report("R-08 one body.classList.add, root attribute writes", results.themed.addClassWrites, 4);
report(
  "R-09 <html> style churn, ratio",
  results.themed.styleChurn / results.blocked.styleChurn,
  1.6,
);
report("R-09 <html> style churn, root attribute writes", results.themed.styleChurnWrites, 6);

// ---------------------------------------- B3: long tasks while theming
{
  await setSites({});
  const page = await context.newPage();
  await page.goto(`${origin}/cards?n=12000`, { waitUntil: "load" });
  await page.waitForFunction(
    () => document.querySelector(".card:last-child")?.hasAttribute("data-darkr"),
    null,
    { timeout: 60000 },
  );
  await sleep(500);
  const long = await page.evaluate(() => window.__long);
  console.log("12,000 cards: long tasks (ms)", JSON.stringify(long));
  report("B3 longest task while theming 12,000 cards", Math.max(0, ...long), 250, " ms");
  await page.close();
}

// ------------------------------------- R-17: configuration changes
{
  await setSites({});
  const page = await openCards(20000, false);
  await page.evaluate(() => {
    window.__long = [];
  });
  for (let step = 0; step < 8; step += 1) {
    await worker.evaluate(
      async ({ key, step }) => {
        const stored = (await chrome.storage.local.get(key))[key];
        await chrome.storage.local.set({
          [key]: { ...stored, defaults: { ...stored.defaults, darkBackground: 10 + step * 6 } },
        });
      },
      { key: KEY, step },
    );
    await sleep(150);
  }
  await sleep(500);
  const long = await page.evaluate(() => window.__long);
  console.log("20,000-element page, 8 previews: long tasks (ms)", JSON.stringify(long));
  report("R-17 longest task while previewing", Math.max(0, ...long), 70, " ms");
  await page.close();
}

await context.close();
server.close();
await rm(profile, { recursive: true, force: true });
if (failures.length > 0) {
  console.error(`Over budget: ${failures.join(", ")}`);
  process.exitCode = 1;
}
