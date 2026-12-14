// Regression cases for the production-readiness review (R-02 … R-26).
import { assert, colorOf, luminanceOf, newPage, ratioOf, settle, test } from "./harness.mjs";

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
