/**
 * Regions Darkr leaves as authored: pages whose real content is painted by a
 * canvas or an image (PDF viewers, scanned or converted documents, annotation
 * layers). The colours under an overlay there are pixels Darkr cannot change,
 * so darkening the container or lightening the overlay makes it unreadable.
 */

/** Containers of well-known viewers, matched even before their canvas exists. */
export const VIEWER_SELECTOR = [
  ".pdfViewer .page",
  ".textLayer",
  ".annotationLayer",
  ".annotationEditorLayer",
  "#page-container > .pf",
].join(",");

export const MEDIA_SELECTOR = "canvas, img";

/** Smaller boxes are icons, avatars and thumbnails, not document pages. */
const MIN_WIDTH = 200;
const MIN_HEIGHT = 150;
/** Share of the container the picture must cover. */
const COVERAGE = 0.8;

/**
 * The parent or grandparent of `media` that is, to the eye, that picture: it is
 * page-sized and the picture covers most of it. A canvas can be transparent, so
 * its container must also paint its own background.
 */
export function pictureContainer(
  media: Element,
  hasOwnBackground: (element: Element) => boolean,
): Element | null {
  const box = media.getBoundingClientRect();
  if (box.width < MIN_WIDTH || box.height < MIN_HEIGHT) {
    return null;
  }
  const view = media.ownerDocument.defaultView;
  // A fixed picture is a backdrop effect behind the whole page, not a page.
  if (view?.getComputedStyle(media).position === "fixed") {
    return null;
  }
  const needsBackground = media.localName === "canvas";
  let candidate = media.parentElement;
  for (let level = 0; level < 2 && candidate; level += 1, candidate = candidate.parentElement) {
    if (
      candidate === media.ownerDocument.body ||
      candidate === media.ownerDocument.documentElement
    ) {
      return null;
    }
    const outer = candidate.getBoundingClientRect();
    const width = Math.min(box.right, outer.right) - Math.max(box.left, outer.left);
    const height = Math.min(box.bottom, outer.bottom) - Math.max(box.top, outer.top);
    if (
      outer.width >= MIN_WIDTH &&
      outer.height >= MIN_HEIGHT &&
      width > 0 &&
      height > 0 &&
      width * height >= outer.width * outer.height * COVERAGE &&
      (!needsBackground || hasOwnBackground(candidate))
    ) {
      return candidate;
    }
  }
  return null;
}
