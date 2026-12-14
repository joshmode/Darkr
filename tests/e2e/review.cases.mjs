// Regression cases for the production-readiness review (R-02 … R-26).
import { assert, colorOf, luminanceOf, newPage, poll, ratioOf, settle, test } from "./harness.mjs";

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
