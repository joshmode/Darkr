/**
 * Diagrams, charts and SVG-rendered pages carry their own labels on their own
 * shapes. Mapping every fill as text lightens both and leaves them unreadable,
 * so for an <svg> with labels this works out which shape each label sits on.
 * Icons (no labels) are not affected.
 */

const SHAPES = "rect, circle, ellipse, path, polygon";
const LABELS = "text, foreignObject";
/** Pathological drawings are left to the plain text mapping. */
const MAX_PARTS = 4000;

export interface LabelLayout {
  /** The shape painted under each `text` / `foreignObject`. */
  readonly under: Map<Element, Element>;
}

/** The outermost <svg> an element belongs to, or null. */
export function outermostSvg(element: Element): SVGSVGElement | null {
  if (!(element instanceof SVGElement)) {
    return null;
  }
  let svg = element.localName === "svg" ? (element as SVGSVGElement) : element.ownerSVGElement;
  while (svg?.ownerSVGElement) {
    svg = svg.ownerSVGElement;
  }
  return svg ?? null;
}

/**
 * Reads geometry, so call it while nothing is being written. Returns null when
 * the drawing has no layout yet (hidden), to be asked again later.
 */
export function layoutLabels(svg: Element): LabelLayout | null {
  const under = new Map<Element, Element>();
  const labels = svg.querySelectorAll(LABELS);
  if (labels.length === 0) {
    return { under };
  }
  const shapes = svg.querySelectorAll(SHAPES);
  if (labels.length + shapes.length > MAX_PARTS) {
    return { under };
  }
  const boxes = Array.from(shapes, (shape) => ({ shape, box: shape.getBoundingClientRect() }));
  let laidOut = false;
  for (const label of labels) {
    const box = label.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) {
      continue;
    }
    laidOut = true;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    // Later elements paint over earlier ones: take the last preceding match.
    for (let index = boxes.length - 1; index >= 0; index -= 1) {
      const candidate = boxes[index]!;
      if (
        x >= candidate.box.left &&
        x <= candidate.box.right &&
        y >= candidate.box.top &&
        y <= candidate.box.bottom &&
        label.compareDocumentPosition(candidate.shape) & Node.DOCUMENT_POSITION_PRECEDING &&
        getComputedStyle(candidate.shape).fill !== "none"
      ) {
        under.set(label, candidate.shape);
        break;
      }
    }
  }
  return laidOut ? { under } : null;
}
