export type Platform = "chrome" | "safari-mac" | "safari-ios";

/** Which browser's words to use: where Nero's controls live differs between them. */
export function platform(
  protocol: string = location.protocol,
  touchPoints: number = navigator.maxTouchPoints,
): Platform {
  if (protocol !== "safari-web-extension:") {
    return "chrome";
  }
  // iPads ask for desktop pages and report a Mac; only they have a touch screen.
  return touchPoints > 1 ? "safari-ios" : "safari-mac";
}

/** Shows the `[data-platform]` elements written for this browser, hides the rest. */
export function showPlatformText(
  root: ParentNode = document,
  current: Platform = platform(),
): void {
  for (const element of root.querySelectorAll<HTMLElement>("[data-platform]")) {
    element.hidden = !(element.dataset.platform ?? "").split(" ").includes(current);
  }
}
