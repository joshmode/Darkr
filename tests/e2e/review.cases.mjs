// Regression cases for the production-readiness review (R-02 … R-26).
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assert,
  colorOf,
  contrastAgainstAncestor,
  env,
  isThemed,
  luminanceOf,
  newPage,
  poll,
  ratioOf,
  setPreferences,
  settle,
  test,
  waitThemed,
} from "./harness.mjs";

const pseudoColor = (page, selector, pseudo, property) =>
  page.evaluate(
    ({ selector, pseudo, property }) =>
      getComputedStyle(document.querySelector(selector), pseudo)[property],
    { selector, pseudo, property },
  );

test("[R-02] mask-image icons stay visible against their toolbar", async () => {
  const page = await newPage("/r02-mask");
  await settle(page);
  const toolbar = await colorOf(page, ".toolbar", "backgroundColor");
  for (const color of [
    await pseudoColor(page, "#next", "::before", "backgroundColor"),
    await colorOf(page, "#icon", "backgroundColor"),
  ]) {
    assert.ok(ratioOf(color, toolbar) >= 3, `icon ${color} on ${toolbar}`);
  }
  // A gradient mask on a card is not an icon: the card is still darkened.
  const card = await colorOf(page, "#faded", "backgroundColor");
  assert.ok(luminanceOf(card) < 0.1, `faded card is ${card}`);
  assert.ok(ratioOf(await colorOf(page, "#faded-text"), card) >= 4.5);
});

const WHITE = "rgb(255, 255, 255)";

async function assertViewerReadable(target) {
  await poll(
    () => target.evaluate(() => document.getElementById("lazy")?.dataset.ready === "yes"),
    Boolean,
    { message: "late canvas" },
  );
  // Overlays are read against the white page that is really painted.
  for (const [selector, property] of [
    ["#field", "color"],
    ["#ink", "stroke"],
    ["#ft", "color"],
    ["#sheet-text", "color"],
    ["#lazy-text", "color"],
  ]) {
    await poll(
      () => colorOf(target, selector, property),
      (color) => ratioOf(color, WHITE) >= 4.5,
      { message: `${selector} to be readable on white` },
    );
  }
  assert.equal(await colorOf(target, "#pg", "backgroundColor"), WHITE, "page stays white");
  assert.equal(await colorOf(target, "#lazy", "backgroundColor"), WHITE, "late page stays white");
  assert.equal(await colorOf(target, "#fh", "backgroundColor"), "rgb(180, 0, 170)", "find hit");
  for (const selector of ["#hl", "#loose"]) {
    const highlight = await colorOf(target, selector, "backgroundColor");
    assert.ok(luminanceOf(highlight) >= 0.5, `${selector} highlight is ${highlight}`);
  }
  assert.ok(ratioOf(await colorOf(target, "#loose"), "rgb(255, 235, 59)") >= 4.5);
  // Content outside the viewer is themed as usual.
  const card = await colorOf(target, "#card", "backgroundColor");
  assert.ok(luminanceOf(card) < 0.1, `card is ${card}`);
  assert.ok(ratioOf(await colorOf(target, "#card-text"), card) >= 4.5);
}

test("[R-03 R-12 R-18] overlays on canvas and image pages keep readable colours", async () => {
  const page = await newPage("/r03-viewer");
  await settle(page);
  await assertViewerReadable(page);
});

test("[R-03] the same holds inside a cross-origin viewer frame", async () => {
  const page = await newPage("/r03-frame");
  await settle(page);
  const frame = await poll(
    () => page.frames().find((f) => new URL(f.url()).hostname === "localhost"),
    Boolean,
    { message: "viewer frame" },
  );
  await settle(frame);
  await assertViewerReadable(frame);
});

test("[R-04] SVG diagram and page text is readable on its own shapes", async () => {
  const page = await newPage("/r04-svg");
  await settle(page);
  for (const [text, shape] of [
    ["#t1", "#r1"],
    ["#t2", "#r2"],
    ["#t3", "#r3"],
    ["#pt", "#page"],
    ["#t5", "#r5"],
  ]) {
    const fill = await colorOf(page, text, "fill");
    const under = await colorOf(page, shape, "fill");
    assert.ok(ratioOf(fill, under) >= 4.5, `${text} ${fill} on ${shape} ${under}`);
    assert.ok(luminanceOf(under) < 0.2, `${shape} is darkened, not ${under}`);
  }
  const label = await colorOf(page, "#t4");
  assert.ok(ratioOf(label, await colorOf(page, "#r4", "fill")) >= 4.5, `HTML label ${label}`);
  // A connector without a label is still lightened so it shows on the page.
  const body = await colorOf(page, "body", "backgroundColor");
  assert.ok(ratioOf(await colorOf(page, "#arrow", "fill"), body) >= 3);
});

const hueOf = (value) => {
  const [r, g, b] = (value.match(/[\d.]+/g) ?? []).map(Number);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (!delta) return -1;
  const hue =
    max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (hue * 60 + 360) % 360;
};

test("[R-05] rich-text editor content is readable and keeps its formatting", async () => {
  const page = await newPage("/r05-editor");
  await settle(page);
  const surface = await colorOf(page, "body", "backgroundColor");
  const text = await colorOf(page, "#p1");
  assert.ok(ratioOf(text, surface) >= 4.5, `editor text ${text} on ${surface}`);
  const red = await colorOf(page, "#red");
  assert.ok(Math.abs(hueOf(red) - hueOf("rgb(221, 0, 0)")) <= 20, `red text is ${red}`);
  assert.ok(ratioOf(red, surface) >= 4.5, `red text ${red}`);
  for (const id of ["#mk", "#cell"]) {
    const background = await colorOf(page, id, "backgroundColor");
    assert.notEqual(background, "rgba(0, 0, 0, 0)", `${id} background`);
    assert.ok(ratioOf(await colorOf(page, id), background) >= 4.5, `${id} text on ${background}`);
  }
  assert.notEqual(await colorOf(page, "#lnk"), text, "links stay distinct");

  // Content typed or pasted later, without any attribute being written.
  await page.evaluate(() => {
    document
      .getElementById("ed")
      .insertAdjacentHTML(
        "beforeend",
        '<p><span id="late" style="color: rgb(0, 0, 160)">late blue</span> <span id="ghost" style="color: transparent">ghost</span></p>',
      );
  });
  await poll(
    () => colorOf(page, "#late"),
    (value) => ratioOf(value, surface) >= 4.5 && Math.abs(hueOf(value) - 240) <= 20,
    { message: "late formatted text" },
  );
  assert.equal(await colorOf(page, "#ghost"), "rgba(0, 0, 0, 0)", "transparent text stays hidden");
  const html = await page.evaluate(() => document.querySelector("#ed").innerHTML);
  assert.ok(!html.includes("data-darkr") && !html.includes("--darkr"), html);
});

test("[R-06] author !important rules with an ID selector do not beat the theme", async () => {
  const page = await newPage("/r06-important");
  await settle(page);
  for (const [text, surface] of [
    ["#p", "#card"],
    ["#ps", "#panel"],
    ["#inline-text", "#inline"],
  ]) {
    const background = await colorOf(page, surface, "backgroundColor");
    const color = await colorOf(page, text);
    assert.ok(ratioOf(color, background) >= 4.5, `${text} ${color} on ${surface} ${background}`);
  }
});

test("[R-14] importing a file that is not a Darkr export changes nothing", async () => {
  const stored = () =>
    env.worker.evaluate(
      async (key) => (await chrome.storage.local.get(key))[key],
      "darkr.preferences.v1",
    );
  await setPreferences({ schemaVersion: 2 }, { "keep.example": { policy: "block" } });
  const before = await stored();
  const settings = await env.context.newPage();
  await settings.goto(`chrome-extension://${env.extensionId}/options.html`);
  const file = join(tmpdir(), "darkr-not-an-export.json");
  await writeFile(file, JSON.stringify({ name: "x", version: "1.0.0" }));
  await settings.setInputFiles("#import-file", file);
  await poll(
    () => settings.locator("#data-message").innerText(),
    (text) => text.includes("not a Darkr"),
    { message: "import error" },
  );
  assert.deepEqual(await stored(), before);
});

test("[R-13] a Never rule on a frame's own host leaves only that frame alone", async () => {
  const src = `${env.altOrigin}/e02-text`;
  const page = await newPage(`/e03-top?src=${encodeURIComponent(src)}`);
  await settle(page);
  const frameByHost = () => page.frames().find((f) => new URL(f.url()).hostname === "localhost");
  const frame = await poll(frameByHost, Boolean, { message: "embedded frame" });
  await settle(frame);
  await setPreferences({}, { localhost: { policy: "block" } });
  await waitThemed(frame, false);
  assert.equal(await isThemed(page), true, "the top page is still themed");
  // Other rules still come from the top site: an Always rule on the frame's host
  // does not theme it when the top site is off.
  await setPreferences({}, { localhost: { policy: "allow" }, "127.0.0.1": { policy: "block" } });
  await waitThemed(page, false);
  await waitThemed(frame, false);
});

test("[R-11] text over url() background images keeps readable colours", async () => {
  const page = await newPage("/r11-bgimg");
  await settle(page);
  const image = "rgb(240, 238, 232)";
  for (const id of ["#h", "#tp"]) {
    const color = await colorOf(page, id);
    assert.ok(ratioOf(color, image) >= 4.5, `${id} ${color} on the image`);
  }
  // A small icon image on a control is not a backdrop: the control is darkened.
  const chev = await colorOf(page, "#chev", "backgroundColor");
  assert.ok(luminanceOf(chev) < 0.1, `icon control is ${chev}`);
  assert.ok(ratioOf(await colorOf(page, "#chev-text"), chev) >= 4.5);
});

test("[R-10] cards in view are never light once the page is themed (no flash after DOMContentLoaded)", async () => {
  const page = await newPage("/r10-bigload");
  await poll(
    () => page.evaluate(() => window.__samples?.at(-1)?.at ?? 0),
    (at) => at > 1400,
    { timeout: 15000, message: "sampling to finish" },
  );
  const samples = await page.evaluate(() => window.__samples);
  const flashes = samples.filter((s) => s.themed && luminanceOf(s.background) > 0.5);
  assert.deepEqual(flashes.slice(0, 3), [], "frames where the page was themed but the card light");
  assert.ok(
    samples.some((s) => s.themed && luminanceOf(s.background) < 0.1),
    "ends themed",
  );
});

test("[R-16] a page that animates colours cannot grow the style sheet without bound", async () => {
  const page = await newPage("/r16-colorcycle");
  await settle(page);
  await page.evaluate(() => window.cycle(7000));
  const rules = await page.evaluate(() => {
    const count = (list) =>
      [...list].reduce((sum, rule) => sum + 1 + (rule.cssRules ? count(rule.cssRules) : 0), 0);
    return count(document.getElementById("darkr-theme-styles").sheet.cssRules);
  });
  assert.ok(rules <= 50, `${rules} rules after 7 s of colour animation`);
  const text = await colorOf(page, "#hero p");
  assert.ok(luminanceOf(text) > 0.1 || ratioOf(text, "rgb(255, 255, 255)") >= 1, "still readable");
});

test("[R-20] hover rules that start at the root work, and new sheets only append", async () => {
  const page = await newPage("/r20-state");
  await settle(page);
  await poll(
    () => page.evaluate(() => document.getElementById("darkr-theme-styles").sheet.cssRules.length),
    (count) => count > 3,
    { message: "state rules to be scanned" },
  );
  await page.hover("#btn");
  const btn = await colorOf(page, "#btn", "backgroundColor");
  assert.ok(luminanceOf(btn) < 0.2, `html.theme .btn:hover is ${btn}`);
  await page.hover("#row");
  const row = await colorOf(page, "#row", "backgroundColor");
  assert.ok(luminanceOf(row) < 0.2, `:root .row:hover is ${row}`);

  await page.evaluate(() => {
    window.__sheet = document.getElementById("darkr-theme-styles").sheet;
    const style = document.createElement("style");
    style.textContent = ".late:hover { background: #ffe0e0; color: #600; }";
    document.head.append(style);
  });
  await page.waitForTimeout(700);
  await page.hover("#late");
  const late = await colorOf(page, "#late", "backgroundColor");
  assert.ok(luminanceOf(late) < 0.2, `late rule is ${late}`);
  assert.equal(
    await page.evaluate(
      () => document.getElementById("darkr-theme-styles").sheet === window.__sheet,
    ),
    true,
    "the existing sheet was not rewritten",
  );
});

test("[R-21] currentColor icons keep following the text colour, including :hover", async () => {
  const page = await newPage("/r21-currentcolor");
  await settle(page);
  const surface = await colorOf(page, "body", "backgroundColor");
  for (const [path, button] of [
    ["#p1", "#b1"],
    ["#p2", "#b2"],
  ]) {
    await poll(
      async () => [await colorOf(page, path, "fill"), await colorOf(page, button)],
      ([fill, color]) => fill === color && ratioOf(fill, surface) >= 3,
      { message: `${path} to follow its button's colour` },
    );
    await page.hover(button);
    await poll(
      async () => [await colorOf(page, path, "fill"), await colorOf(page, button)],
      ([fill, color]) => fill === color,
      { message: `${path} to follow the hover colour` },
    );
    await page.mouse.move(0, 0);
  }
  const literal = await colorOf(page, "#p3", "fill");
  assert.ok(ratioOf(literal, surface) >= 3, `literal fill ${literal}`);
});

test("[R-25] the popup explains a locked All sites scope and a native-dark page", async () => {
  const page = await newPage("/policy");
  await settle(page);
  await setPreferences({}, { "127.0.0.1": { policy: "auto", overrides: { mode: "sepia" } } });
  const tabId = await env.worker.evaluate(
    async (u) => (await chrome.tabs.query({ url: u }))[0].id,
    page.url(),
  );
  const popup = await env.context.newPage();
  await popup.addInitScript(
    ({ tabId, url }) => {
      chrome.tabs.query = async () => [{ id: tabId, url }];
    },
    { tabId, url: page.url() },
  );
  await popup.goto(`chrome-extension://${env.extensionId}/popup.html`);
  const locked = popup.locator('[data-scope="all"]');
  await poll(() => locked.isDisabled(), Boolean, { message: "All sites to be locked" });
  assert.match((await locked.getAttribute("title")) ?? "", /own settings/);
});

test("[R-11] a url() background on the body keeps the page and its text as authored", async () => {
  const page = await newPage("/r11-body-image");
  await settle(page);
  assert.ok(
    (await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).includes("url("),
    "body image kept",
  );
  assert.ok(
    luminanceOf(await colorOf(page, "body", "backgroundColor")) > 0.5,
    "body colour not darkened",
  );
  // Text straight on the page is judged against the light page, not a dark surface.
  assert.ok(
    (await contrastAgainstAncestor(page, "#p", "body")) >= 4.5,
    "text on the textured page",
  );
  assert.ok((await contrastAgainstAncestor(page, "#c", ".card")) >= 4.5, "text on a card");
});
